import { createHmac } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AudienceTokens } from '../src/audiences/tokens.js'
import { emailEvents, webhookDeliveries } from '../src/db/schema.js'
import { recordEmailEvents } from '../src/webhooks/events.js'
import { ADMIN_TOKEN, setupTestApp } from './helpers.js'

let t: Awaited<ReturnType<typeof setupTestApp>>
beforeAll(async () => {
  t = await setupTestApp()
})
beforeEach(() => t.reset())
afterAll(() => t.close())

const FROM = 'Shop News <news@shop.mail.example.test>'
const EVENTS = [
  'contact.created',
  'contact.updated',
  'contact.deleted',
  'contact.subscribed',
  'contact.unsubscribed',
  'broadcast.sent',
]

async function setup() {
  const shop = await t.appWithKey('shop')
  const req = (method: string, path: string, body?: unknown) =>
    t.request(method, path, { token: shop.key, body })
  const hook = await req('POST', '/v1/webhooks', { url: 'https://hooks.example/x', events: EVENTS })
  expect(hook.status).toBe(201)
  return { shop, req }
}

async function deliveries(type?: string) {
  const rows = await t.db.select().from(webhookDeliveries)
  return rows
    .filter((r) => !type || r.eventType === type)
    .map((r) => (r.payload as { data: Record<string, unknown> }).data)
}

describe('audience webhooks and stats', () => {
  it('announces contact changes', async () => {
    const { req } = await setup()
    await req('POST', '/v1/contacts', { email: 'ayse@example.com', first_name: 'Ayşe' })
    await req('POST', '/v1/contacts/import', {
      contacts: [{ email: 'bob@example.com' }, { email: 'ayse@example.com' }],
    })
    expect((await deliveries('contact.created')).map((d) => d.email).sort()).toEqual([
      'ayse@example.com',
      'bob@example.com',
    ])

    await req('PATCH', '/v1/contacts/ayse@example.com', { unsubscribed: true })
    const [left] = await deliveries('contact.unsubscribed')
    expect(left).toMatchObject({ email: 'ayse@example.com', scope: 'all', status: 'unsubscribed' })
    expect(await deliveries('contact.updated')).toHaveLength(1)

    await req('PATCH', '/v1/contacts/ayse@example.com', { unsubscribed: false })
    expect(await deliveries('contact.subscribed')).toHaveLength(1)

    const topic = (await (await req('POST', '/v1/topics', { name: 'Weekly' })).json()).topic
    await req('PATCH', '/v1/contacts/bob@example.com/topics', {
      topics: [{ id: topic.id, subscribed: false }],
    })
    // Same choice again: no new event.
    await req('PATCH', '/v1/contacts/bob@example.com/topics', {
      topics: [{ id: topic.id, subscribed: false }],
    })
    const topicLeft = (await deliveries('contact.unsubscribed')).filter((d) => d.scope === 'topic')
    expect(topicLeft).toHaveLength(1)
    expect(topicLeft[0]).toMatchObject({
      email: 'bob@example.com',
      topics: [{ id: topic.id, name: 'Weekly' }],
    })

    await req('DELETE', '/v1/contacts/bob@example.com')
    expect((await deliveries('contact.deleted'))[0]).toMatchObject({ email: 'bob@example.com' })

    const stats = await (await req('GET', '/v1/contacts/stats')).json()
    expect(stats).toMatchObject({
      object: 'contact_stats',
      total: 1,
      subscribed: 1,
      unsubscribed: 0,
      last_30_days: { created: 1 },
    })
  })

  it('counts broadcast engagement and unsubscribes, then sends broadcast.sent', async () => {
    const { shop, req } = await setup()
    await req('POST', '/v1/contacts', { email: 'ayse@example.com' })
    await req('POST', '/v1/contacts', { email: 'can@example.com' })
    const b = (
      await (
        await req('POST', '/v1/broadcasts', { name: 'N', from: FROM, subject: 'Hi', markdown: 'x' })
      ).json()
    ).broadcast
    await req('POST', `/v1/broadcasts/${b.id}/send`, {})
    await t.jobs.broadcasts?.tick()

    const state = (await (await req('GET', `/v1/broadcasts/${b.id}`)).json()).broadcast
    expect(state.recipients.sent).toBe(2)
    const ids = (
      await t.db
        .select({ id: emailEvents.messageId, to: emailEvents.recipient })
        .from(emailEvents)
        .where(eq(emailEvents.appId, shop.app.id))
    ).filter((e, i, all) => all.findIndex((x) => x.id === e.id) === i)
    expect(ids).toHaveLength(2)
    await recordEmailEvents(
      t.db,
      ids.flatMap((e) => [
        { appId: shop.app.id, messageId: e.id, recipient: e.to, type: 'delivered' },
        { appId: shop.app.id, messageId: e.id, recipient: e.to, type: 'opened' },
        { appId: shop.app.id, messageId: e.id, recipient: e.to, type: 'opened' },
      ]),
    )

    // Ayşe uses the List-Unsubscribe link of the mail.
    const contact = (await (await req('GET', '/v1/contacts/ayse@example.com')).json()).contact
    const tokens = new AudienceTokens(
      createHmac('sha256', ADMIN_TOKEN).update('audiences').digest('hex'),
    )
    const token = tokens.preferences({ appId: shop.app.id, contactId: contact.id })
    const res = await t.request('POST', `/p/${token}/unsubscribe?b=${b.id}`)
    expect(res.status).toBe(200)
    const [left] = await deliveries('contact.unsubscribed')
    expect(left).toMatchObject({ email: 'ayse@example.com', scope: 'all', broadcast_id: b.id })

    await t.jobs.broadcasts?.tick()
    const done = (await (await req('GET', `/v1/broadcasts/${b.id}`)).json()).broadcast
    expect(done.status).toBe('sent')
    expect(done.engagement).toEqual({
      delivered: 2,
      bounced: 0,
      complained: 0,
      opened: 2,
      clicked: 0,
      unsubscribed: 1,
    })
    const [sent] = await deliveries('broadcast.sent')
    expect(sent).toMatchObject({ id: b.id, status: 'sent', recipients: { sent: 2 } })
  })
})
