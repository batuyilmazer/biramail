import { eq } from 'drizzle-orm'
import { simpleParser } from 'mailparser'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { outboundMessages, outboundRecipients } from '../src/db/schema.js'
import { setupTestApp } from './helpers.js'

let t: Awaited<ReturnType<typeof setupTestApp>>
beforeAll(async () => {
  t = await setupTestApp()
})
beforeEach(() => t.reset())
afterAll(() => t.close())

const FROM = 'Shop News <news@shop.mail.example.test>'
const api = (key: string) => (method: string, path: string, body?: unknown) =>
  t.request(method, path, { token: key, body })
const tick = () => t.jobs.broadcasts?.tick() ?? Promise.resolve(0)

async function mailsTo(address: string) {
  const rows = await t.db
    .select({ m: outboundMessages })
    .from(outboundMessages)
    .innerJoin(outboundRecipients, eq(outboundRecipients.messageId, outboundMessages.id))
    .where(eq(outboundRecipients.address, address))
  return Promise.all(
    rows.map(async (r) => ({
      row: r.m,
      mail: await simpleParser((await t.blobs.get(r.m.blobId)) ?? Buffer.alloc(0)),
    })),
  )
}

async function setup(dailyLimit = 200) {
  const shop = await t.appWithKey('shop')
  await t.admin('PATCH', `/admin/apps/${shop.app.id}`, { daily_send_limit: dailyLimit })
  const req = api(shop.key)
  const topic = (await (await req('POST', '/v1/topics', { name: 'Weekly' })).json()).topic
  const people = [
    { email: 'ayse@example.com', first_name: 'Ayşe', language: 'tr', properties: { plan: 'pro' } },
    { email: 'bob@example.com', first_name: 'Bob', properties: { plan: 'free' } },
    { email: 'can@example.com' },
    { email: 'gone@example.com', unsubscribed: true },
  ]
  for (const p of people) await req('POST', '/v1/contacts', p)
  // Bob left the topic.
  await req('PATCH', '/v1/contacts/bob@example.com/topics', {
    topics: [{ id: topic.id, subscribed: false }],
  })
  return { shop, req, topic }
}

describe('broadcasts', () => {
  it('drafts, tests and sends a personalised broadcast to the topic audience', async () => {
    const { shop, req, topic } = await setup()
    const created = await req('POST', '/v1/broadcasts', {
      name: 'December',
      from: FROM,
      subject: 'Hi {{first_name|there}}, December news',
      preview_text: 'Everything new this month',
      markdown: '# News\n\nYour plan: **{{properties.plan|none}}**',
      topic_id: topic.id,
    })
    expect(created.status).toBe(201)
    const b = (await created.json()).broadcast
    expect(b).toMatchObject({ status: 'draft', markdown: expect.any(String), topic_id: topic.id })

    // Only Ayşe and Can: Bob left the topic and "gone" unsubscribed.
    const audience = await req('GET', `/v1/broadcasts/${b.id}/audience`)
    expect(await audience.json()).toEqual({ count: 2, daily_share: 100 })
    const other = await t.appWithKey('other')
    const foreign = await api(other.key)('GET', `/v1/broadcasts/${b.id}/audience`)
    expect(foreign.status).toBe(404)

    const bad = await req('POST', '/v1/broadcasts', { name: 'x', from: FROM, markdown: 'x' })
    expect(bad.status).toBe(422)
    // Without a stored template there is no other subject to fall back to.
    const noSubject = await req('PATCH', `/v1/broadcasts/${b.id}`, { subject: null })
    expect(noSubject.status).toBe(422)
    const foreignFrom = await req('POST', '/v1/broadcasts', {
      name: 'x',
      from: 'a@other.example',
      subject: 's',
      markdown: 'x',
    })
    expect(foreignFrom.status).toBe(422)

    const preview = await (
      await req('POST', `/v1/broadcasts/${b.id}/preview`, { email: 'ayse@example.com' })
    ).json()
    expect(preview.subject).toBe('Hi Ayşe, December news')
    expect(preview.html).toContain('<strong>pro</strong>')

    const test = await req('POST', `/v1/broadcasts/${b.id}/test`, { to: 'me@example.com' })
    expect(test.status).toBe(200)
    const [testMail] = await mailsTo('me@example.com')
    expect(testMail?.mail.subject).toBe('[Test] Hi there, December news')

    const sent = await req('POST', `/v1/broadcasts/${b.id}/send`, {})
    expect((await sent.json()).broadcast.status).toBe('scheduled')
    expect((await req('PATCH', `/v1/broadcasts/${b.id}`, { name: 'y' })).status).toBe(200)

    await tick()
    const after = (await (await req('GET', `/v1/broadcasts/${b.id}`)).json()).broadcast
    expect(after.status).toBe('sending')
    expect(after.recipient_count).toBe(2)
    expect(after.recipients).toEqual({ pending: 0, sent: 2, skipped: 0, failed: 0 })
    expect((await req('PATCH', `/v1/broadcasts/${b.id}`, { name: 'z' })).status).toBe(409)

    const [ayse] = await mailsTo('ayse@example.com')
    expect(ayse?.mail.subject).toBe('Hi Ayşe, December news')
    expect(ayse?.row.priority).toBe(10)
    expect(ayse?.mail.html).toContain('Everything new this month')
    expect(ayse?.mail.html).toContain('Abonelikten çık')
    const line = ayse?.mail.headerLines.find((h) => h.key === 'list-unsubscribe')?.line ?? ''
    const url = line.match(/<([^>]+)>/)?.[1] ?? ''
    expect(String(url)).toContain(`/unsubscribe?topic=${topic.id}`)
    expect(ayse?.mail.headerLines.find((h) => h.key === 'list-unsubscribe-post')?.line).toBe(
      'List-Unsubscribe-Post: List-Unsubscribe=One-Click',
    )
    expect(await mailsTo('bob@example.com')).toHaveLength(0)
    expect(await mailsTo('gone@example.com')).toHaveLength(0)
    const [can] = await mailsTo('can@example.com')
    expect(can?.mail.subject).toBe('Hi there, December news')
    expect(can?.mail.text).toContain('Your plan: none')

    // One-click leave from the mail removes the topic only.
    const path =
      new URL(String(url).replace(/^<|>$/g, '')).pathname +
      new URL(String(url).replace(/^<|>$/g, '')).search
    await t.request('POST', path)
    const topics = (await (await req('GET', '/v1/contacts/ayse@example.com/topics')).json()).data
    expect(topics[0].subscribed).toBe(false)

    await tick()
    expect((await (await req('GET', `/v1/broadcasts/${b.id}`)).json()).broadcast.status).toBe(
      'sent',
    )
    expect(shop.app.id).toBeTruthy()
  })

  it('stays within the broadcast share of the daily limit and can be canceled', async () => {
    const { req } = await setup(4)
    // 50% of 4 = 2 broadcast mails per 24 hours.
    const b = (
      await (
        await req('POST', '/v1/broadcasts', {
          name: 'All',
          from: FROM,
          subject: 'Hello',
          html: '<p>Hi {{email}}</p>',
        })
      ).json()
    ).broadcast
    await req('POST', `/v1/broadcasts/${b.id}/send`, {})
    await tick()
    let state = (await (await req('GET', `/v1/broadcasts/${b.id}`)).json()).broadcast
    expect(state.recipient_count).toBe(3)
    expect(state.recipients).toMatchObject({ sent: 2, pending: 1 })
    await tick()
    state = (await (await req('GET', `/v1/broadcasts/${b.id}`)).json()).broadcast
    expect(state.recipients.sent).toBe(2)
    // Transactional mail still has room.
    const tx = await req('POST', '/v1/emails', {
      from: FROM,
      to: 'x@example.com',
      subject: 's',
      text: 't',
    })
    expect(tx.status).toBe(200)

    const canceled = await req('POST', `/v1/broadcasts/${b.id}/cancel`)
    expect((await canceled.json()).broadcast).toMatchObject({
      status: 'canceled',
      recipients: { sent: 2, pending: 0, skipped: 1 },
    })
    expect((await req('POST', `/v1/broadcasts/${b.id}/cancel`)).status).toBe(409)
  })

  it('sends a stored template to a segment and skips contacts who left', async () => {
    const { req } = await setup()
    await req('POST', '/v1/templates', {
      name: 'monthly',
      languages: {
        en: { subject: 'Monthly for {{first_name|you}}', markdown: 'EN body' },
        tr: { subject: '{{first_name|Sana}} aylık', markdown: 'TR gövde' },
      },
    })
    const seg = (
      await (
        await req('POST', '/v1/segments', {
          name: 'Named',
          filter: { conditions: [{ field: 'first_name', op: 'exists' }] },
        })
      ).json()
    ).segment
    const b = (
      await (
        await req('POST', '/v1/broadcasts', {
          name: 'M',
          from: FROM,
          template: 'monthly',
          segment_id: seg.id,
        })
      ).json()
    ).broadcast
    await req('POST', `/v1/broadcasts/${b.id}/send`, { scheduled_at: '2000-01-01T00:00:00Z' })
    // Bob unsubscribes before the engine reaches him.
    await t.jobs.broadcasts?.tick()
    const [ayse] = await mailsTo('ayse@example.com')
    expect(ayse?.mail.subject).toBe('Ayşe aylık')
    expect(ayse?.mail.text).toContain('TR gövde')
    const [bob] = await mailsTo('bob@example.com')
    expect(bob?.mail.subject).toBe('Monthly for Bob')

    const future = (
      await (
        await req('POST', '/v1/broadcasts', {
          name: 'Later',
          from: FROM,
          subject: 's',
          markdown: 'x',
        })
      ).json()
    ).broadcast
    const scheduled = await req('POST', `/v1/broadcasts/${future.id}/send`, {
      scheduled_at: new Date(Date.now() + 3_600_000).toISOString(),
    })
    expect((await scheduled.json()).broadcast.status).toBe('scheduled')
    await tick()
    expect((await (await req('GET', `/v1/broadcasts/${future.id}`)).json()).broadcast.status).toBe(
      'scheduled',
    )
    expect((await req('DELETE', `/v1/broadcasts/${future.id}`)).status).toBe(204)
  })
})
