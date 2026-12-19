import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { emailEvents, outboundMessages, warmupReports } from '../src/db/schema.js'
import { Throttle } from '../src/outbound/throttle.js'
import { computeBudget, WARMUP_PRIORITY, WarmupService, warmupDay } from '../src/services/warmup.js'
import { setupTestApp } from './helpers.js'

const base = {
  seedingEnabled: true,
  volumeMode: 'fill',
  volumeValue: 0,
  perSeedCap: 10,
  taperedAt: null,
}

describe('computeBudget', () => {
  it('fills the room real traffic leaves, within the per-seed ceiling', () => {
    const b = computeBudget({ settings: base, cap: 200, real: 120, sentToday: 5, seeds: 4 })
    expect(b).toMatchObject({ target: 80, today: 40, remaining: 35, reason: null })
    expect(
      computeBudget({ settings: base, cap: 200, real: 120, sentToday: 0, seeds: null }).today,
    ).toBe(80)
  })

  it('gives real traffic priority in every mode', () => {
    const fixed = { ...base, volumeMode: 'fixed', volumeValue: 500 }
    expect(
      computeBudget({ settings: fixed, cap: 200, real: 150, sentToday: 0, seeds: null }).today,
    ).toBe(50)
    expect(
      computeBudget({ settings: fixed, cap: 1000, real: 0, sentToday: 0, seeds: null }).today,
    ).toBe(500)
    const percent = { ...base, volumeMode: 'percent', volumeValue: 25 }
    expect(
      computeBudget({ settings: percent, cap: 200, real: 100, sentToday: 0, seeds: null }).today,
    ).toBe(25)
    const full = computeBudget({ settings: base, cap: 100, real: 130, sentToday: 0, seeds: 5 })
    expect(full).toMatchObject({ today: 0, reason: 'real traffic uses the whole daily cap' })
  })

  it('halves after the taper and stops when switched off', () => {
    const tapered = { ...base, taperedAt: new Date() }
    expect(
      computeBudget({ settings: tapered, cap: 100, real: 0, sentToday: 0, seeds: null }).today,
    ).toBe(50)
    const off = { ...base, seedingEnabled: false }
    expect(
      computeBudget({ settings: off, cap: 100, real: 0, sentToday: 0, seeds: 3 }),
    ).toMatchObject({
      today: 0,
      remaining: 0,
      reason: 'seeding switched off',
    })
  })

  it('counts warm-up days from day 1', () => {
    expect(warmupDay('2026-12-01', new Date('2026-12-01T10:00:00Z'))).toBe(1)
    expect(warmupDay('2026-12-01', new Date('2026-12-05T00:00:00Z'))).toBe(5)
    expect(warmupDay(null, new Date())).toBeNull()
  })
})

let t: Awaited<ReturnType<typeof setupTestApp>>
beforeAll(async () => {
  t = await setupTestApp()
})
beforeEach(async () => {
  await t.reset()
  await t.db.execute(sql`truncate table warmup_settings, warmup_reports`)
})
afterAll(() => t.close())

const today = () => new Date().toISOString().slice(0, 10)
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)

describe('IP warm-up settings', () => {
  it('starts from the defaults and edits the schedule in the panel', async () => {
    const first = await (await t.admin('GET', '/admin/warmup')).json()
    expect(first.settings).toMatchObject({
      start_date: null,
      day: null,
      volume_mode: 'fill',
      per_seed_cap: 10,
      seeding_enabled: true,
      schedule_end_day: 35,
    })
    expect(first.settings.schedule[0]).toEqual([1, 50])
    expect(first.budget.cap).toBe(25000)

    const res = await t.admin('PATCH', '/admin/warmup', {
      start_date: today(),
      schedule: '1:20, 3:40, 10:100',
      volume_mode: 'percent',
      volume_value: 50,
      per_seed_cap: 5,
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.settings).toMatchObject({ day: 1, schedule_end_day: 10, volume_mode: 'percent' })
    expect(body.settings.schedule).toEqual([
      [1, 20],
      [3, 40],
      [10, 100],
    ])
    expect(body.budget).toMatchObject({ cap: 20, target: 10, today: 10 })

    expect((await t.admin('PATCH', '/admin/warmup', { schedule: '2:10' })).status).toBe(400)
    expect((await t.admin('PATCH', '/admin/warmup', { volume_mode: 'all' })).status).toBe(400)
  })

  it('feeds the delivery throttle from the database', async () => {
    const warmup = new WarmupService(t.db)
    const throttle = new Throttle(t.db, { settings: (now) => warmup.throttleSettings(now) })
    const now = new Date()
    expect((await throttle.acquire('other', now, 'example.com')).ok).toBe(true)
    await warmup.update({ start_date: today(), schedule: '1:1' })
    const a = await t.appWithKey('bira')
    const [m] = await t.db
      .insert(outboundMessages)
      .values({ appId: a.app.id, mailFrom: 'x@mail.example.test', blobId: 'b', size: 1 })
      .returning()
    await t.db.insert(emailEvents).values({
      appId: a.app.id,
      messageId: m?.id ?? '',
      recipient: 'r@example.com',
      type: 'delivered',
    })
    const denied = await throttle.acquire('other', now, 'example.com')
    expect(denied).toMatchObject({ ok: false, reason: 'warm-up daily cap 1 reached' })
  })
})

describe('warm-up add-on API', () => {
  it('is only for the base domain app', async () => {
    const shop = await t.appWithKey('shop')
    const res = await t.request('GET', '/v1/warmup/budget', { token: shop.key })
    expect(res.status).toBe(403)
  })

  it('queues seed mail behind real mail and reports the budget', async () => {
    const bira = await t.appWithKey('bira')
    await t.admin('PATCH', '/admin/warmup', { start_date: today(), schedule: '1:50' })
    const send = (tags?: { name: string; value: string }[]) =>
      t.request('POST', '/v1/emails', {
        token: bira.key,
        body: {
          from: 'hello@mail.example.test',
          to: 'seed@example.org',
          subject: 'Hi',
          text: 'Hi',
          tags,
        },
      })
    const seed = await (await send([{ name: 'warmup', value: 'seed' }])).json()
    const real = await (await send()).json()
    const priorities = await t.db
      .select({ id: outboundMessages.id, priority: outboundMessages.priority })
      .from(outboundMessages)
    expect(priorities.find((p) => p.id === seed.id)?.priority).toBe(WARMUP_PRIORITY)
    expect(priorities.find((p) => p.id === real.id)?.priority).toBe(0)

    const res = await t.request('GET', '/v1/warmup/budget?seeds=3', { token: bira.key })
    expect(res.status).toBe(200)
    const b = await res.json()
    // Cap 50, one real mail queued: room 49, three seeds x 10 = 30, one seed mail already sent.
    expect(b).toMatchObject({
      cap: 50,
      real: 1,
      target: 49,
      today: 30,
      sent_today: 1,
      remaining: 29,
      per_seed_cap: 10,
      tag: { name: 'warmup', value: 'seed' },
    })

    const off = await t.admin('PATCH', '/admin/warmup', { seeding_enabled: false })
    expect((await off.json()).budget.remaining).toBe(0)
  })

  it('stores placement reports and shows them in the panel', async () => {
    const bira = await t.appWithKey('bira')
    const res = await t.request('POST', '/v1/warmup/reports', {
      token: bira.key,
      body: {
        seeds: [
          { seed: 'A@gmail.com', inbox: 8, spam: 2, replied: 3 },
          { seed: 'b@yahoo.com', inbox: 10, spam: 0 },
        ],
      },
    })
    expect(res.status).toBe(200)
    // A second report of the day replaces the first.
    await t.request('POST', '/v1/warmup/reports', {
      token: bira.key,
      body: { seeds: [{ seed: 'a@gmail.com', inbox: 9, spam: 1 }] },
    })
    const w = await (await t.admin('GET', '/admin/warmup')).json()
    expect(w.seeds).toBe(2)
    expect(w.placement[0]).toMatchObject({ day: today(), seeds: 2, inbox: 19, spam: 1 })
    expect(w.placement[0].spam_rate).toBeCloseTo(0.05)
    const rows = await t.db
      .select()
      .from(warmupReports)
      .where(eq(warmupReports.seed, 'a@gmail.com'))
    expect(rows).toHaveLength(1)
  })
})

describe('taper rule', () => {
  const report = (day: string, inbox: number, spam: number) =>
    t.db.insert(warmupReports).values({ day, seed: 's@gmail.com', inbox, spam })

  it('halves the volume after the schedule once spam stays under 5% for 14 days', async () => {
    const warmup = new WarmupService(t.db)
    await warmup.update({ start_date: daysAgo(40), schedule: '1:50,35:100' })
    for (let d = 1; d <= 13; d++) await report(daysAgo(d), 99, 1)
    expect((await warmup.budget()).settings.taperedAt).toBeNull()
    await report(daysAgo(14), 99, 1)
    const b = await warmup.budget()
    expect(b.settings.taperedAt).not.toBeNull()
    // Half of the 100 cap, then the one reported seed inbox's ceiling of 10.
    expect(b.budget.target).toBe(50)
    expect(b.budget.today).toBe(10)
    // Switching the rule off lifts the taper.
    const off = await warmup.update({ taper_enabled: false })
    expect(off.taperedAt).toBeNull()
  })

  it('waits while spam placement is too high or the schedule runs', async () => {
    const warmup = new WarmupService(t.db)
    await warmup.update({ start_date: daysAgo(40), schedule: '1:50,35:100' })
    for (let d = 1; d <= 14; d++) await report(daysAgo(d), d === 7 ? 90 : 99, d === 7 ? 10 : 1)
    expect((await warmup.budget()).settings.taperedAt).toBeNull()

    await t.db.execute(sql`truncate table warmup_reports`)
    await warmup.update({ start_date: daysAgo(20) })
    for (let d = 1; d <= 14; d++) await report(daysAgo(d), 99, 1)
    expect((await warmup.budget()).settings.taperedAt).toBeNull()
  })
})
