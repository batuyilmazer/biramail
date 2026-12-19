import { and, count, countDistinct, desc, eq, gte, inArray, not, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db/client.js'
import {
  emailEvents,
  outboundMessages,
  outboundRecipients,
  type WarmupSettings,
  warmupReports,
  warmupSettings,
} from '../db/schema.js'
import { ApiError } from '../lib/errors.js'
import {
  DEFAULT_WARMUP_SCHEDULE,
  dailyCap,
  parseWarmupSchedule,
  type WarmupSchedule,
} from '../outbound/throttle.js'

/**
 * IP warm-up (decided by Batu, 2026-12-19): the daily cap schedule lives in the database and is
 * edited in the admin panel; the seed add-on asks here how many seed mails it may send today
 * and reports where they landed.
 *
 * Seed mails are send-API mails with the tag `warmup`. They queue behind real mail and the
 * budget only gives them the room that real traffic leaves under the day's cap.
 */

/** Tag name the add-on puts on seed mails. */
export const WARMUP_TAG = 'warmup'
/** Queue priority of seed mails: after transactional (0) and broadcast (10) mail. */
export const WARMUP_PRIORITY = 20
/** Taper rule: the schedule is over and spam placement stayed under this rate ... */
export const TAPER_MAX_SPAM_RATE = 0.05
/** ... on each of this many days in a row. */
export const TAPER_DAYS = 14

export const VOLUME_MODES = ['fixed', 'percent', 'fill'] as const
export type VolumeMode = (typeof VOLUME_MODES)[number]

const DAY_MS = 86_400_000
const ATTEMPT_TYPES = ['delivered', 'bounced', 'deferred']
const isWarmup = sql`${outboundMessages.tags} @> ${JSON.stringify([{ name: WARMUP_TAG }])}::jsonb`

export const isWarmupTags = (tags: { name: string }[] | undefined) =>
  !!tags?.some((t) => t.name === WARMUP_TAG)

export const WarmupPatch = z
  .object({
    start_date: z.iso.date().nullable(),
    /** `"1:50,2:100,..."` or `[[1,50],[2,100]]`. */
    schedule: z.union([
      z.string().min(1).max(2000),
      z
        .array(z.tuple([z.number().int().min(1), z.number().int().min(1)]))
        .min(1)
        .max(200),
    ]),
    seeding_enabled: z.boolean(),
    volume_mode: z.enum(VOLUME_MODES),
    volume_value: z.number().int().min(0).max(1_000_000),
    per_seed_cap: z.number().int().min(1).max(1000),
    taper_enabled: z.boolean(),
  })
  .partial()
  .strict()

export const WarmupReport = z.object({
  /** UTC day the counts are for; defaults to today. */
  day: z.iso.date().optional(),
  seeds: z
    .array(
      z.object({
        seed: z.string().trim().min(3).max(320),
        inbox: z.number().int().min(0).max(100_000),
        spam: z.number().int().min(0).max(100_000),
        missing: z.number().int().min(0).max(100_000).default(0),
        replied: z.number().int().min(0).max(100_000).default(0),
      }),
    )
    .min(1)
    .max(500),
})

export interface WarmupDefaults {
  start: string | null
  schedule: WarmupSchedule
}

export interface Budget {
  /** Daily cap of the schedule today (the last step's cap when the warm-up is not started). */
  cap: number
  /** Delivery attempts of real mail in the last 24h plus real mail still queued. */
  real: number
  /** What the volume setting asks for today, before the per-seed ceiling. */
  target: number
  /** Seed mails allowed today in total, and still allowed now. */
  today: number
  sent_today: number
  remaining: number
  reason: string | null
}

const utcDay = (d: Date) => d.toISOString().slice(0, 10)
const midnight = (d: Date) => new Date(`${utcDay(d)}T00:00:00Z`)

export function warmupDay(start: string | null, now: Date): number | null {
  if (!start) return null
  return Math.floor((now.getTime() - new Date(`${start}T00:00:00Z`).getTime()) / DAY_MS) + 1
}

/**
 * The day's seed budget. Real traffic goes first: percent and fill modes only share out the room
 * under the cap that real mail leaves. Pure, so the rule is easy to test.
 */
export function computeBudget(input: {
  settings: Pick<
    WarmupSettings,
    'seedingEnabled' | 'volumeMode' | 'volumeValue' | 'perSeedCap' | 'taperedAt'
  >
  cap: number
  real: number
  sentToday: number
  seeds: number | null
}): Budget {
  const s = input.settings
  const room = Math.max(0, input.cap - input.real)
  let target =
    s.volumeMode === 'fixed'
      ? s.volumeValue
      : s.volumeMode === 'percent'
        ? Math.floor((room * Math.min(100, s.volumeValue)) / 100)
        : room
  target = Math.min(target, room)
  if (s.taperedAt) target = Math.floor(target / 2)
  let today = target
  let reason: string | null = null
  if (input.seeds !== null) today = Math.min(today, input.seeds * s.perSeedCap)
  if (!s.seedingEnabled) {
    today = 0
    reason = 'seeding switched off'
  } else if (room === 0) reason = 'real traffic uses the whole daily cap'
  else if (input.seeds === 0) reason = 'no seed inboxes'
  return {
    cap: input.cap,
    real: input.real,
    target,
    today,
    sent_today: input.sentToday,
    remaining: Math.max(0, today - input.sentToday),
    reason,
  }
}

export class WarmupService {
  private cache: { at: number; value: WarmupSettings } | null = null

  constructor(
    private readonly db: Db,
    private readonly defaults: WarmupDefaults = { start: null, schedule: [] },
  ) {}

  /** The settings row, created from the env defaults on first use. */
  async get(): Promise<WarmupSettings> {
    const [row] = await this.db.select().from(warmupSettings).where(eq(warmupSettings.id, 1))
    if (row) return row
    const schedule = this.defaults.schedule.length
      ? this.defaults.schedule
      : DEFAULT_WARMUP_SCHEDULE
    await this.db
      .insert(warmupSettings)
      .values({ id: 1, startDate: this.defaults.start, schedule })
      .onConflictDoNothing()
    const [created] = await this.db.select().from(warmupSettings).where(eq(warmupSettings.id, 1))
    if (!created) throw new Error('warmup_settings row missing')
    return created
  }

  /** For the delivery throttle: the schedule and start, cached for a minute. */
  async throttleSettings(
    now = new Date(),
  ): Promise<{ schedule: WarmupSchedule; warmupStart: Date | null }> {
    if (!this.cache || now.getTime() - this.cache.at > 60_000) {
      this.cache = { at: now.getTime(), value: await this.get() }
    }
    const s = this.cache.value
    return {
      schedule: s.schedule,
      warmupStart: s.startDate ? new Date(`${s.startDate}T00:00:00Z`) : null,
    }
  }

  async update(patch: z.infer<typeof WarmupPatch>): Promise<WarmupSettings> {
    await this.get()
    const values: Partial<typeof warmupSettings.$inferInsert> = { updatedAt: new Date() }
    if (patch.start_date !== undefined) values.startDate = patch.start_date
    if (patch.schedule !== undefined) {
      const text =
        typeof patch.schedule === 'string'
          ? patch.schedule
          : patch.schedule.map(([d, c]) => `${d}:${c}`).join(',')
      try {
        values.schedule = parseWarmupSchedule(text)
      } catch (err) {
        throw new ApiError(400, 'validation_error', (err as Error).message)
      }
    }
    if (patch.seeding_enabled !== undefined) values.seedingEnabled = patch.seeding_enabled
    if (patch.volume_mode !== undefined) values.volumeMode = patch.volume_mode
    if (patch.volume_value !== undefined) values.volumeValue = patch.volume_value
    if (patch.per_seed_cap !== undefined) values.perSeedCap = patch.per_seed_cap
    if (patch.taper_enabled !== undefined) {
      values.taperEnabled = patch.taper_enabled
      // Switching the rule off also lifts a taper that already happened.
      if (!patch.taper_enabled) values.taperedAt = null
    }
    const [row] = await this.db
      .update(warmupSettings)
      .set(values)
      .where(eq(warmupSettings.id, 1))
      .returning()
    this.cache = null
    if (!row) throw new Error('warmup_settings row missing')
    return row
  }

  /** Stores the add-on's per-seed counts for a day (replacing earlier counts of that day). */
  async report(input: z.infer<typeof WarmupReport>, now = new Date()): Promise<number> {
    const day = input.day ?? utcDay(now)
    for (const s of input.seeds) {
      const values = {
        inbox: s.inbox,
        spam: s.spam,
        missing: s.missing,
        replied: s.replied,
        updatedAt: now,
      }
      await this.db
        .insert(warmupReports)
        .values({ day, seed: s.seed.toLowerCase(), ...values })
        .onConflictDoUpdate({ target: [warmupReports.day, warmupReports.seed], set: values })
    }
    return input.seeds.length
  }

  /** Per day placement totals, newest first. */
  async placement(days: number, now = new Date()) {
    const since = utcDay(new Date(now.getTime() - (days - 1) * DAY_MS))
    const rows = await this.db
      .select({
        day: warmupReports.day,
        seeds: count(),
        inbox: sql<number>`sum(${warmupReports.inbox})::int`,
        spam: sql<number>`sum(${warmupReports.spam})::int`,
        missing: sql<number>`sum(${warmupReports.missing})::int`,
        replied: sql<number>`sum(${warmupReports.replied})::int`,
      })
      .from(warmupReports)
      .where(gte(warmupReports.day, since))
      .groupBy(warmupReports.day)
      .orderBy(desc(warmupReports.day))
    return rows.map((r) => ({
      ...r,
      spam_rate: r.inbox + r.spam > 0 ? r.spam / (r.inbox + r.spam) : null,
    }))
  }

  /**
   * Taper rule: once the schedule is over and seed spam placement stayed under 5% on each of
   * the last 14 days (yesterday back), the volume halves for good. Only the operator switches
   * seeding off entirely.
   */
  async evaluateTaper(settings: WarmupSettings, now = new Date()): Promise<WarmupSettings> {
    if (!settings.taperEnabled || settings.taperedAt) return settings
    const day = warmupDay(settings.startDate, now)
    const lastStep = settings.schedule[settings.schedule.length - 1]?.[0] ?? 1
    if (day === null || day < lastStep) return settings
    const yesterday = new Date(midnight(now).getTime() - DAY_MS)
    const days = (await this.placement(TAPER_DAYS + 1, now)).filter(
      (d) => d.day <= utcDay(yesterday),
    )
    if (days.length < TAPER_DAYS) return settings
    const ok = days
      .slice(0, TAPER_DAYS)
      .every((d) => d.spam_rate !== null && d.spam_rate < TAPER_MAX_SPAM_RATE)
    if (!ok) return settings
    const [row] = await this.db
      .update(warmupSettings)
      .set({ taperedAt: now, updatedAt: now })
      .where(eq(warmupSettings.id, 1))
      .returning()
    return row ?? settings
  }

  /** Delivery attempts in the last 24h, split into real and seed mail. */
  private async attempts24h(now: Date) {
    const rows = await this.db
      .select({ warmup: sql<boolean>`${isWarmup}`, n: count() })
      .from(emailEvents)
      .innerJoin(outboundMessages, eq(outboundMessages.id, emailEvents.messageId))
      .where(
        and(
          inArray(emailEvents.type, ATTEMPT_TYPES),
          gte(emailEvents.createdAt, new Date(now.getTime() - DAY_MS)),
        ),
      )
      .groupBy(sql`1`)
    return {
      real: Number(rows.find((r) => !r.warmup)?.n ?? 0),
      warmup: Number(rows.find((r) => r.warmup)?.n ?? 0),
    }
  }

  private async realQueued(): Promise<number> {
    const [row] = await this.db
      .select({ n: count() })
      .from(outboundRecipients)
      .innerJoin(outboundMessages, eq(outboundMessages.id, outboundRecipients.messageId))
      .where(and(eq(outboundRecipients.status, 'queued'), not(isWarmup)))
    return Number(row?.n ?? 0)
  }

  /** Seed recipients accepted since UTC midnight (queued or already tried). */
  private async seedSentToday(now: Date): Promise<number> {
    const [row] = await this.db
      .select({ n: count() })
      .from(outboundRecipients)
      .innerJoin(outboundMessages, eq(outboundMessages.id, outboundRecipients.messageId))
      .where(and(isWarmup, gte(outboundMessages.createdAt, midnight(now))))
    return Number(row?.n ?? 0)
  }

  /** Seed inboxes in the latest report (null before the first one). */
  private async latestSeedCount(): Promise<number | null> {
    const [last] = await this.db
      .select({ day: warmupReports.day })
      .from(warmupReports)
      .orderBy(desc(warmupReports.day))
      .limit(1)
    if (!last) return null
    const [row] = await this.db
      .select({ n: countDistinct(warmupReports.seed) })
      .from(warmupReports)
      .where(eq(warmupReports.day, last.day))
    return Number(row?.n ?? 0)
  }

  /** The day's seed budget, recomputed on every call (the add-on asks hourly). */
  async budget(opts: { seeds?: number; now?: Date } = {}) {
    const now = opts.now ?? new Date()
    const settings = await this.evaluateTaper(await this.get(), now)
    const schedule = settings.schedule
    const start = settings.startDate ? new Date(`${settings.startDate}T00:00:00Z`) : null
    const cap = dailyCap(schedule, start, now) ?? schedule[schedule.length - 1]?.[1] ?? 0
    const [attempts, queued, sentToday, reported] = await Promise.all([
      this.attempts24h(now),
      this.realQueued(),
      this.seedSentToday(now),
      opts.seeds === undefined ? this.latestSeedCount() : Promise.resolve(opts.seeds),
    ])
    const budget = computeBudget({
      settings,
      cap,
      real: attempts.real + queued,
      sentToday,
      seeds: reported,
    })
    return { settings, attempts, seeds: reported, budget }
  }
}

export function serializeSettings(s: WarmupSettings, now = new Date()) {
  const lastStep = s.schedule[s.schedule.length - 1]?.[0] ?? 1
  return {
    start_date: s.startDate,
    day: warmupDay(s.startDate, now),
    schedule: s.schedule,
    schedule_end_day: lastStep,
    seeding_enabled: s.seedingEnabled,
    volume_mode: s.volumeMode,
    volume_value: s.volumeValue,
    per_seed_cap: s.perSeedCap,
    taper_enabled: s.taperEnabled,
    tapered_at: s.taperedAt,
    updated_at: s.updatedAt,
  }
}
