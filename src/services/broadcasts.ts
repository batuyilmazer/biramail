import { and, asc, count, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db/client.js'
import {
  type App,
  type AppTemplate,
  apps,
  type Broadcast,
  type BroadcastContent,
  broadcastRecipients,
  broadcasts,
  type Contact,
  contacts,
  emailEvents,
  type Segment,
  type TemplateVariant,
  type Topic,
} from '../db/schema.js'
import { language as installLanguage, t } from '../i18n/index.js'
import { ApiError, notFound } from '../lib/errors.js'
import type { Logger } from '../lib/logger.js'
import type { OutboundQueue } from '../outbound/queue.js'
import { escapeHtml, type Language, TemplateError } from '../templates/index.js'
import { renderContent } from '../templates/stored.js'
import { recordAudienceEvents } from '../webhooks/events.js'
import type { AudienceService } from './audiences.js'
import { assertOwnAddress } from './domains.js'
import type { EmailService } from './emails.js'
import type { SubscriptionService } from './subscriptions.js'
import type { TemplateService } from './templates.js'

/** Queue priority of broadcast mail: transactional (0) goes first (decision B6). */
export const BROADCAST_PRIORITY = 10
/** Recipients queued per broadcast and tick. */
const BATCH = 100
const MAX_TEST_RECIPIENTS = 5

export const BROADCAST_STATUSES = ['draft', 'scheduled', 'sending', 'sent', 'canceled'] as const

const fields = {
  name: z.string().trim().min(1).max(200),
  from: z.string().trim().min(3).max(320),
  reply_to: z.union([z.string().max(320), z.array(z.string().max(320)).max(5)]).optional(),
  /** null: the stored template's subject. */
  subject: z.string().trim().min(1).max(500).nullable().optional(),
  preview_text: z.string().trim().max(300).nullable().optional(),
  markdown: z.string().min(1).max(200_000).optional(),
  html: z.string().min(1).max(500_000).optional(),
  text: z.string().min(1).max(200_000).nullable().optional(),
  template: z.string().min(1).max(64).optional(),
  segment_id: z.uuid().nullable().optional(),
  topic_id: z.uuid().nullable().optional(),
  tracking: z
    .object({ opens: z.boolean().optional(), clicks: z.boolean().optional() })
    .strict()
    .optional(),
}
export const createBroadcastSchema = z.object(fields).strict()
export const updateBroadcastSchema = z.object(fields).partial().strict()
type Input = z.infer<typeof updateBroadcastSchema>

/** Delivery events counted once per recipient mail. */
const ENGAGEMENT = [
  'delivered',
  'bounced',
  'complained',
  'opened',
  'clicked',
  'unsubscribed',
] as const

export interface BroadcastStats {
  recipients: { pending: number; sent: number; skipped: number; failed: number }
  engagement: Record<(typeof ENGAGEMENT)[number], number>
}

export function serializeBroadcast(b: Broadcast, stats?: BroadcastStats) {
  return {
    object: 'broadcast' as const,
    id: b.id,
    name: b.name,
    from: b.fromAddress,
    reply_to: b.replyTo,
    subject: b.subject,
    preview_text: b.previewText,
    ...b.content,
    segment_id: b.segmentId,
    topic_id: b.topicId,
    tracking: { opens: b.trackOpens, clicks: b.trackClicks },
    status: b.status,
    scheduled_at: b.scheduledAt?.toISOString() ?? null,
    started_at: b.startedAt?.toISOString() ?? null,
    completed_at: b.completedAt?.toISOString() ?? null,
    canceled_at: b.canceledAt?.toISOString() ?? null,
    recipient_count: b.recipientCount,
    ...(stats ?? {}),
    created_at: b.createdAt.toISOString(),
    updated_at: b.updatedAt.toISOString(),
  }
}

const list = (v: string | string[] | undefined) => (v === undefined ? [] : [v].flat())

/** Values a broadcast can use for each contact: `{{first_name}}`, `{{properties.plan}}`, ... */
function contactValues(c: Pick<Contact, 'email' | 'firstName' | 'lastName' | 'properties'>) {
  const out: Record<string, string> = {
    email: c.email,
    first_name: c.firstName ?? '',
    last_name: c.lastName ?? '',
  }
  for (const [k, v] of Object.entries(c.properties ?? {})) {
    if (v === null || v === undefined || typeof v === 'object') continue
    out[`properties.${k}`] = String(v)
    if (!(k in out)) out[k] = String(v)
  }
  return out
}

/**
 * Broadcasts (`/v1/broadcasts`) and the engine that sends them: when one starts, its audience
 * is fixed (subscribed contacts in the segment, and in the topic when set); every tick then
 * queues a batch of personalised mails at low priority, within the app's broadcast share of the
 * daily limit (decision B6). Every mail carries one-click leave (topic, or all) and a
 * preference center link (decision B3).
 */
export class BroadcastService {
  constructor(
    private readonly db: Db,
    private readonly deps: {
      audiences: AudienceService
      templates: TemplateService
      subscriptions: SubscriptionService
      emails: EmailService
      queue: OutboundQueue
      logger: Logger
      now?: () => Date
    },
  ) {}

  private now() {
    return this.deps.now?.() ?? new Date()
  }

  // ---------- CRUD ----------

  async list(app: App) {
    return this.db
      .select()
      .from(broadcasts)
      .where(eq(broadcasts.appId, app.id))
      .orderBy(desc(broadcasts.createdAt))
      .limit(200)
  }

  async get(app: App, id: string): Promise<Broadcast> {
    if (!z.uuid().safeParse(id).success) throw notFound('Broadcast')
    const [b] = await this.db
      .select()
      .from(broadcasts)
      .where(and(eq(broadcasts.appId, app.id), eq(broadcasts.id, id)))
    if (!b) throw notFound('Broadcast')
    return b
  }

  /** How many people would get the broadcast if it started now, and today's room for it. */
  async audience(app: App, id: string): Promise<{ count: number; daily_share: number }> {
    const b = await this.get(app, id)
    const { audiences } = this.deps
    const segment = b.segmentId ? await audiences.getSegment(app, b.segmentId) : undefined
    const topic = b.topicId ? await audiences.getTopic(app, b.topicId) : undefined
    const [row] = await this.db
      .select({ n: count() })
      .from(contacts)
      .where(audiences.audienceWhere(app, { segment, topic, onlySubscribed: true }))
    return {
      count: row?.n ?? 0,
      daily_share: Math.floor((app.dailySendLimit * app.broadcastShare) / 100),
    }
  }

  async stats(b: Broadcast): Promise<BroadcastStats> {
    const [rows, events] = await Promise.all([
      this.db
        .select({ status: broadcastRecipients.status, n: count() })
        .from(broadcastRecipients)
        .where(eq(broadcastRecipients.broadcastId, b.id))
        .groupBy(broadcastRecipients.status),
      this.db
        .select({
          type: emailEvents.type,
          n: sql<number>`count(distinct ${emailEvents.messageId})::int`,
        })
        .from(broadcastRecipients)
        .innerJoin(emailEvents, eq(emailEvents.messageId, broadcastRecipients.emailId))
        .where(
          and(
            eq(broadcastRecipients.broadcastId, b.id),
            inArray(emailEvents.type, [...ENGAGEMENT]),
          ),
        )
        .groupBy(emailEvents.type),
    ])
    const by = Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]))
    const ev = Object.fromEntries(events.map((r) => [r.type, Number(r.n)]))
    return {
      recipients: {
        pending: by.pending ?? 0,
        sent: by.sent ?? 0,
        skipped: by.skipped ?? 0,
        failed: by.failed ?? 0,
      },
      engagement: Object.fromEntries(
        ENGAGEMENT.map((k) => [k, ev[k] ?? 0]),
      ) as BroadcastStats['engagement'],
    }
  }

  private content(input: Input, current?: BroadcastContent): BroadcastContent | undefined {
    const kinds = (['markdown', 'html', 'template'] as const).filter((k) => input[k] !== undefined)
    if (kinds.length > 1) {
      throw new ApiError(422, 'validation_error', 'Give one of markdown, html or template')
    }
    if (!kinds.length && input.text === undefined) return undefined
    const base: BroadcastContent = kinds.length ? {} : { ...current }
    const kind = kinds[0]
    if (kind) base[kind] = input[kind] as string
    if (input.text !== undefined) {
      if (input.text === null) delete base.text
      else base.text = input.text
    }
    return base
  }

  private async check(
    app: App,
    input: Input,
    merged: { content: BroadcastContent; subject: string | null },
  ) {
    if (input.from !== undefined) {
      const address = input.from.match(/<([^>]+)>\s*$/)?.[1] ?? input.from
      await assertOwnAddress(this.db, app, address.trim().toLowerCase())
    }
    if (input.segment_id) await this.deps.audiences.getSegment(app, input.segment_id)
    if (input.topic_id) await this.deps.audiences.getTopic(app, input.topic_id)
    if (input.template !== undefined) {
      const tpl = await this.deps.templates.find(app, input.template)
      if (!tpl) throw new ApiError(422, 'validation_error', `Unknown template ${input.template}`)
    }
    if (!merged.content.markdown && !merged.content.html && !merged.content.template) {
      throw new ApiError(422, 'validation_error', 'Give one of markdown, html or template')
    }
    if (!merged.subject && !merged.content.template) {
      throw new ApiError(422, 'validation_error', 'subject is required')
    }
  }

  async create(app: App, input: z.infer<typeof createBroadcastSchema>) {
    const content = this.content(input) ?? {}
    await this.check(app, input, { content, subject: input.subject ?? null })
    const [b] = await this.db
      .insert(broadcasts)
      .values({
        appId: app.id,
        name: input.name,
        fromAddress: input.from,
        replyTo: list(input.reply_to),
        subject: input.subject ?? null,
        previewText: input.preview_text ?? null,
        content,
        segmentId: input.segment_id ?? null,
        topicId: input.topic_id ?? null,
        trackOpens: input.tracking?.opens ?? null,
        trackClicks: input.tracking?.clicks ?? null,
      })
      .returning()
    if (!b) throw new Error('insert returned no row')
    return b
  }

  async update(app: App, id: string, input: Input) {
    const current = await this.get(app, id)
    if (current.status !== 'draft' && current.status !== 'scheduled') {
      throw new ApiError(409, 'broadcast_started', `The broadcast is ${current.status}`)
    }
    const content = this.content(input, current.content)
    await this.check(app, input, {
      content: content ?? current.content,
      subject: input.subject !== undefined ? input.subject : current.subject,
    })
    const set: Partial<typeof broadcasts.$inferInsert> = {}
    if (input.name !== undefined) set.name = input.name
    if (input.from !== undefined) set.fromAddress = input.from
    if (input.reply_to !== undefined) set.replyTo = list(input.reply_to)
    if (input.subject !== undefined) set.subject = input.subject
    if (input.preview_text !== undefined) set.previewText = input.preview_text
    if (content) set.content = content
    if (input.segment_id !== undefined) set.segmentId = input.segment_id
    if (input.topic_id !== undefined) set.topicId = input.topic_id
    if (input.tracking?.opens !== undefined) set.trackOpens = input.tracking.opens
    if (input.tracking?.clicks !== undefined) set.trackClicks = input.tracking.clicks
    if (!Object.keys(set).length) return current
    const [b] = await this.db
      .update(broadcasts)
      .set(set)
      .where(and(eq(broadcasts.appId, app.id), eq(broadcasts.id, current.id)))
      .returning()
    if (!b) throw notFound('Broadcast')
    return b
  }

  async delete(app: App, id: string) {
    const current = await this.get(app, id)
    if (current.status === 'sending') {
      throw new ApiError(409, 'broadcast_started', 'Cancel the broadcast before deleting it')
    }
    await this.db
      .delete(broadcasts)
      .where(and(eq(broadcasts.appId, app.id), eq(broadcasts.id, current.id)))
  }

  /** Starts sending at `at` (now when missing or past). */
  async schedule(app: App, id: string, at?: string) {
    const current = await this.get(app, id)
    if (current.status !== 'draft' && current.status !== 'scheduled') {
      throw new ApiError(409, 'broadcast_started', `The broadcast is ${current.status}`)
    }
    const when = at ? new Date(at) : this.now()
    if (when.getTime() > this.now().getTime() + 30 * 86_400_000) {
      throw new ApiError(422, 'validation_error', 'scheduled_at can be at most 30 days ahead')
    }
    // Fails now rather than for every recipient later.
    await this.renderFor(app, current, await this.loadTemplate(app, current), {
      email: 'preview@example.com',
      firstName: null,
      lastName: null,
      properties: {},
      language: null,
      id: '00000000-0000-0000-0000-000000000000',
    })
    const [b] = await this.db
      .update(broadcasts)
      .set({ status: 'scheduled', scheduledAt: when })
      .where(and(eq(broadcasts.appId, app.id), eq(broadcasts.id, current.id)))
      .returning()
    return b as Broadcast
  }

  /** Stops a scheduled or running broadcast; mail already queued is still delivered. */
  async cancel(app: App, id: string) {
    const current = await this.get(app, id)
    if (current.status !== 'scheduled' && current.status !== 'sending') {
      throw new ApiError(409, 'not_cancelable', `The broadcast is ${current.status}`)
    }
    return this.db.transaction(async (tx) => {
      await tx
        .update(broadcastRecipients)
        .set({ status: 'skipped', error: 'canceled', updatedAt: sql`now()` })
        .where(
          and(
            eq(broadcastRecipients.broadcastId, current.id),
            eq(broadcastRecipients.status, 'pending'),
          ),
        )
      const [b] = await tx
        .update(broadcasts)
        .set({ status: 'canceled', canceledAt: this.now() })
        .where(and(eq(broadcasts.appId, app.id), eq(broadcasts.id, current.id)))
        .returning()
      return b as Broadcast
    })
  }

  // ---------- rendering ----------

  private async loadTemplate(app: App, b: Broadcast): Promise<AppTemplate | undefined> {
    if (!b.content.template) return undefined
    const tpl = await this.deps.templates.find(app, b.content.template)
    if (!tpl) throw new ApiError(422, 'validation_error', `Unknown template ${b.content.template}`)
    return tpl
  }

  private async renderFor(
    app: App,
    b: Broadcast,
    tpl: AppTemplate | undefined,
    contact: Pick<Contact, 'id' | 'email' | 'firstName' | 'lastName' | 'properties' | 'language'>,
    links?: { unsubscribe: string; preferences: string },
  ) {
    const lang = (contact.language as Language | null) ?? installLanguage()
    const footer = links
      ? {
          html:
            `${escapeHtml(t('You get this email because you subscribed to {app}.', lang).replace('{app}', app.name))}<br>` +
            `<a href="${escapeHtml(links.unsubscribe)}" style="color:#59636e">${escapeHtml(t('Unsubscribe', lang))}</a> · ` +
            `<a href="${escapeHtml(links.preferences)}" style="color:#59636e">${escapeHtml(t('Manage preferences', lang))}</a>`,
          text: `${t('Unsubscribe', lang)}: ${links.unsubscribe}\n${t('Manage preferences', lang)}: ${links.preferences}`,
        }
      : undefined
    let variants: Record<string, TemplateVariant>
    let defaultLanguage: string = installLanguage()
    if (tpl) {
      variants = Object.fromEntries(
        Object.entries(tpl.variants).map(([l, v]) => [
          l,
          { ...v, subject: b.subject ?? v.subject },
        ]),
      )
      defaultLanguage = tpl.defaultLanguage
    } else {
      variants = {
        [defaultLanguage]: {
          subject: b.subject ?? '',
          ...(b.content.markdown ? { markdown: b.content.markdown } : {}),
          ...(b.content.html ? { html: b.content.html } : {}),
          ...(b.content.text ? { text: b.content.text } : {}),
        },
      }
    }
    const rendered = renderContent(
      variants,
      defaultLanguage,
      {},
      {
        language: lang,
        appName: app.name,
        builtins: {
          ...contactValues(contact),
          ...(links
            ? { unsubscribe_url: links.unsubscribe, preferences_url: links.preferences }
            : {}),
        },
        footer,
        lenient: true,
      },
    )
    if (b.previewText) {
      const hidden = `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(b.previewText)}</div>`
      rendered.html = /<body[^>]*>/i.test(rendered.html)
        ? rendered.html.replace(/<body[^>]*>/i, (m) => m + hidden)
        : hidden + rendered.html
    }
    return rendered
  }

  /** Renders for one contact (or a stand-in) without sending: the panel's preview. */
  async preview(app: App, id: string, email?: string) {
    const b = await this.get(app, id)
    const contact = email ? await this.deps.audiences.findContactByEmail(app, email) : undefined
    const who = contact ?? {
      id: '00000000-0000-0000-0000-000000000000',
      email: email ?? 'preview@example.com',
      firstName: null,
      lastName: null,
      properties: {},
      language: null,
    }
    return this.renderFor(app, b, await this.loadTemplate(app, b), who, {
      unsubscribe: '#unsubscribe',
      preferences: '#preferences',
    })
  }

  private async sendOne(
    app: App,
    b: Broadcast,
    tpl: AppTemplate | undefined,
    contact: Pick<Contact, 'id' | 'email' | 'firstName' | 'lastName' | 'properties' | 'language'>,
    opts: { test?: boolean; topic?: Topic | null },
  ) {
    const prefs = this.deps.subscriptions.preferenceUrl(app, contact)
    const query = new URLSearchParams({ ...(opts.topic ? { topic: opts.topic.id } : {}), b: b.id })
    const unsubscribe = `${prefs}/unsubscribe?${query}`
    const rendered = await this.renderFor(app, b, tpl, contact, {
      unsubscribe,
      preferences: prefs,
    })
    const built = await this.deps.emails.build(
      app,
      {
        from: b.fromAddress,
        to: contact.email,
        subject: opts.test ? `[${t('Test')}] ${rendered.subject}` : rendered.subject,
        html: rendered.html,
        text: rendered.text,
        ...(b.replyTo.length ? { reply_to: b.replyTo } : {}),
        headers: {
          'List-Unsubscribe': `<${unsubscribe}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          'List-Id': `<${b.id}.broadcasts.${app.mailDomain}>`,
        },
        tags: [
          { name: 'category', value: opts.test ? 'broadcast_test' : 'broadcast' },
          { name: 'broadcast_id', value: b.id },
        ],
        tracking: {
          ...(b.trackOpens !== null ? { opens: b.trackOpens } : {}),
          ...(b.trackClicks !== null ? { clicks: b.trackClicks } : {}),
        },
      },
      false,
    )
    const { message } = await this.deps.queue.enqueue({
      ...(built.id ? { id: built.id } : {}),
      app,
      accountId: null,
      mailFrom: built.mailFrom,
      recipients: built.recipients,
      raw: built.raw,
      expiresAt: built.expiresAt,
      summary: built.summary,
      priority: BROADCAST_PRIORITY,
    })
    return message
  }

  /** Sends the broadcast now to up to 5 addresses, as their contact when they are one. */
  async test(app: App, id: string, to: string[]) {
    if (!to.length || to.length > MAX_TEST_RECIPIENTS) {
      throw new ApiError(422, 'validation_error', `1 to ${MAX_TEST_RECIPIENTS} test addresses`)
    }
    const b = await this.get(app, id)
    const tpl = await this.loadTemplate(app, b)
    const topic = b.topicId ? await this.deps.audiences.getTopic(app, b.topicId) : null
    const ids: string[] = []
    for (const address of to) {
      const email = address.trim().toLowerCase()
      const contact = (await this.deps.audiences.findContactByEmail(app, email)) ?? {
        id: '00000000-0000-0000-0000-000000000000',
        email,
        firstName: null,
        lastName: null,
        properties: {},
        language: null,
      }
      ids.push((await this.sendOne(app, b, tpl, contact, { test: true, topic })).id)
    }
    return ids
  }

  // ---------- engine ----------

  /** Starts due broadcasts and queues the next batch of each running one. */
  async tick(): Promise<number> {
    const now = this.now()
    const due = await this.db
      .select({ b: broadcasts, app: apps })
      .from(broadcasts)
      .innerJoin(apps, eq(apps.id, broadcasts.appId))
      .where(
        and(inArray(broadcasts.status, ['scheduled', 'sending']), lte(broadcasts.scheduledAt, now)),
      )
      .orderBy(asc(broadcasts.scheduledAt))
      .limit(20)
    let queued = 0
    for (const { b, app } of due) {
      try {
        const running = b.status === 'scheduled' ? await this.start(app, b) : b
        queued += await this.step(app, running)
      } catch (err) {
        this.deps.logger.error('broadcast step failed', {
          app_id: app.id,
          broadcast_id: b.id,
          error: String(err),
        })
      }
    }
    return queued
  }

  /** Fixes the audience: subscribed contacts of the segment (and topic) at this moment. */
  private async start(app: App, b: Broadcast): Promise<Broadcast> {
    const segment: Segment | undefined = b.segmentId
      ? await this.deps.audiences.getSegment(app, b.segmentId).catch(() => undefined)
      : undefined
    const topic: Topic | undefined = b.topicId
      ? await this.deps.audiences.getTopic(app, b.topicId).catch(() => undefined)
      : undefined
    return this.db.transaction(async (tx) => {
      const [claimed] = await tx
        .update(broadcasts)
        .set({ status: 'sending', startedAt: this.now() })
        .where(and(eq(broadcasts.id, b.id), eq(broadcasts.status, 'scheduled')))
        .returning()
      if (!claimed) return b
      await tx.insert(broadcastRecipients).select(
        tx
          .select({
            broadcastId: sql<string>`${b.id}::uuid`.as('broadcast_id'),
            contactId: sql<string>`${contacts.id}`.as('contact_id'),
            email: sql<string>`${contacts.email}`.as('email'),
            status: sql<string>`'pending'`.as('status'),
            emailId: sql<string | null>`null::uuid`.as('email_id'),
            error: sql<string | null>`null::text`.as('error'),
            updatedAt: sql<Date>`now()`.as('updated_at'),
          })
          .from(contacts)
          .where(this.deps.audiences.audienceWhere(app, { segment, topic, onlySubscribed: true })),
      )
      const [row] = await tx
        .select({ n: count() })
        .from(broadcastRecipients)
        .where(eq(broadcastRecipients.broadcastId, b.id))
      const [updated] = await tx
        .update(broadcasts)
        .set({ recipientCount: Number(row?.n ?? 0) })
        .where(eq(broadcasts.id, b.id))
        .returning()
      this.deps.logger.info('broadcast started', {
        app_id: app.id,
        broadcast_id: b.id,
        recipients: Number(row?.n ?? 0),
      })
      return updated as Broadcast
    })
  }

  /** How many broadcast mails the app may still queue now. */
  private async budget(app: App): Promise<number> {
    if (app.sendingPausedAt || app.status !== 'active') return 0
    const since = new Date(this.now().getTime() - 86_400_000)
    const [sentRow] = await this.db
      .select({ n: count() })
      .from(broadcastRecipients)
      .innerJoin(broadcasts, eq(broadcasts.id, broadcastRecipients.broadcastId))
      .where(
        and(
          eq(broadcasts.appId, app.id),
          eq(broadcastRecipients.status, 'sent'),
          gte(broadcastRecipients.updatedAt, since),
        ),
      )
    const share = Math.floor((app.dailySendLimit * app.broadcastShare) / 100)
    const total = app.dailySendLimit - (await this.deps.queue.countLast24h(app.id))
    return Math.max(0, Math.min(share - Number(sentRow?.n ?? 0), total))
  }

  private async step(app: App, b: Broadcast): Promise<number> {
    if (b.status !== 'sending') return 0
    const pending = await this.db
      .select({ contact: contacts, email: broadcastRecipients.email })
      .from(broadcastRecipients)
      .leftJoin(contacts, eq(contacts.id, broadcastRecipients.contactId))
      .where(
        and(eq(broadcastRecipients.broadcastId, b.id), eq(broadcastRecipients.status, 'pending')),
      )
      .limit(BATCH)
    if (!pending.length) {
      const [done] = await this.db
        .update(broadcasts)
        .set({ status: 'sent', completedAt: this.now() })
        .where(and(eq(broadcasts.id, b.id), eq(broadcasts.status, 'sending')))
        .returning()
      if (done) {
        this.deps.logger.info('broadcast sent', { app_id: app.id, broadcast_id: b.id })
        await recordAudienceEvents(this.db, app.id, 'broadcast.sent', [
          serializeBroadcast(done, await this.stats(done)),
        ])
      }
      return 0
    }
    let budget = await this.budget(app)
    if (budget <= 0) return 0
    const tpl = await this.loadTemplate(app, b)
    const topic = b.topicId
      ? await this.deps.audiences.getTopic(app, b.topicId).catch(() => null)
      : null
    // Who is still subscribed (and in the topic) right now: leaving mid-send is honoured.
    const stillIn = new Set(
      (
        await this.db
          .select({ id: contacts.id })
          .from(contacts)
          .where(
            and(
              this.deps.audiences.audienceWhere(app, {
                topic: topic ?? undefined,
                onlySubscribed: true,
              }),
              inArray(
                contacts.id,
                pending.flatMap((p) => (p.contact ? [p.contact.id] : [])),
              ),
            ),
          )
      ).map((r) => r.id),
    )
    let queued = 0
    for (const p of pending) {
      if (budget <= 0) break
      const contactId = p.contact?.id
      if (!p.contact || !contactId || !stillIn.has(contactId)) {
        if (p.contact) await this.mark(b, p.contact.id, 'skipped', null, 'not subscribed')
        else await this.markByEmail(b, p.email, 'skipped', 'contact deleted')
        continue
      }
      try {
        const message = await this.sendOne(app, b, tpl, p.contact, { topic })
        await this.mark(b, contactId, 'sent', message.id, null)
        budget--
        queued++
      } catch (err) {
        if (err instanceof ApiError && (err.status === 429 || err.code === 'sending_paused')) break
        const msg =
          err instanceof ApiError || err instanceof TemplateError ? err.message : String(err)
        await this.mark(b, contactId, 'failed', null, msg.slice(0, 500))
      }
    }
    return queued
  }

  private async mark(
    b: Broadcast,
    contactId: string,
    status: string,
    emailId: string | null,
    error: string | null,
  ) {
    await this.db
      .update(broadcastRecipients)
      .set({ status, emailId, error, updatedAt: sql`now()` })
      .where(
        and(
          eq(broadcastRecipients.broadcastId, b.id),
          eq(broadcastRecipients.contactId, contactId),
        ),
      )
  }

  private async markByEmail(b: Broadcast, email: string, status: string, error: string) {
    await this.db
      .update(broadcastRecipients)
      .set({ status, error, updatedAt: sql`now()` })
      .where(and(eq(broadcastRecipients.broadcastId, b.id), eq(broadcastRecipients.email, email)))
  }

  /** Runs `tick` every `intervalMs` until stopped. */
  startLoop(intervalMs = 15_000) {
    let stopped = false
    let timer: NodeJS.Timeout | null = null
    let running: Promise<unknown> = Promise.resolve()
    const loop = () => {
      if (stopped) return
      running = this.tick()
        .catch((err) => this.deps.logger.error('broadcast tick failed', { error: String(err) }))
        .finally(() => {
          if (!stopped) timer = setTimeout(loop, intervalMs)
        })
    }
    loop()
    return async () => {
      stopped = true
      if (timer) clearTimeout(timer)
      await running
    }
  }
}
