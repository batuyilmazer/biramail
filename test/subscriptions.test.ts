import { desc, eq } from 'drizzle-orm'
import { simpleParser } from 'mailparser'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AudienceTokens } from '../src/audiences/tokens.js'
import { outboundMessages, outboundRecipients } from '../src/db/schema.js'
import { setupTestApp } from './helpers.js'

let t: Awaited<ReturnType<typeof setupTestApp>>
beforeAll(async () => {
  t = await setupTestApp()
})
beforeEach(() => t.reset())
afterAll(() => t.close())

const api = (key: string) => (method: string, path: string, body?: unknown) =>
  t.request(method, path, { token: key, body })

const form = (path: string, fields: Record<string, string | string[]>, ip = '198.51.100.1') => {
  const body = new URLSearchParams()
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) body.append(k, x)
  return t.request('POST', path, {
    raw: body.toString(),
    contentType: 'application/x-www-form-urlencoded',
    headers: { 'x-forwarded-for': ip },
  })
}

/** Mails sent to an address, newest first. */
async function mailsTo(address: string) {
  const rows = await t.db
    .select({ m: outboundMessages })
    .from(outboundMessages)
    .innerJoin(outboundRecipients, eq(outboundRecipients.messageId, outboundMessages.id))
    .where(eq(outboundRecipients.address, address))
    .orderBy(desc(outboundMessages.createdAt))
  return Promise.all(
    rows.map(async (r) => simpleParser((await t.blobs.get(r.m.blobId)) ?? Buffer.alloc(0))),
  )
}

async function confirmPath(address: string) {
  const [m] = await mailsTo(address)
  const link = m?.text?.match(/https?:\/\/\S+\/s\/confirm\/\S+/)?.[0]
  if (!link) throw new Error(`no confirmation link for ${address}`)
  return new URL(link).pathname
}

async function setup() {
  const shop = await t.appWithKey('shop')
  const req = api(shop.key)
  const weekly = (await (await req('POST', '/v1/topics', { name: 'Weekly' })).json()).topic
  const news = (
    await (
      await req('POST', '/v1/topics', { name: 'News', default_subscription: 'opt_out' })
    ).json()
  ).topic
  const seg = (await (await req('POST', '/v1/segments', { name: 'Signups' })).json()).segment
  return { shop, req, weekly, news, seg }
}

describe('signup forms', () => {
  it('manages forms and checks their references', async () => {
    const { req, weekly, seg } = await setup()
    const created = await req('POST', '/v1/forms', {
      name: 'Footer',
      title: 'Join us',
      topic_ids: [weekly.id],
      segment_id: seg.id,
      ask_name: true,
      redirect_url: 'https://shop.example/thanks',
    })
    expect(created.status).toBe(201)
    const f = (await created.json()).form
    expect(f.url).toMatch(new RegExp(`/s/${f.id}$`))
    expect(f.embed_html).toContain(`action="${f.url}"`)
    expect(f.embed_html).toContain('name="first_name"')

    const other = await t.appWithKey('other')
    const foreignTopic = (await (await api(other.key)('POST', '/v1/topics', { name: 'X' })).json())
      .topic
    expect(
      (await req('POST', '/v1/forms', { name: 'x', topic_ids: [foreignTopic.id] })).status,
    ).toBe(422)
    expect(
      (await req('POST', '/v1/forms', { name: 'x', from: 'news@elsewhere.example' })).status,
    ).toBe(422)
    expect(
      (await req('POST', '/v1/forms', { name: 'x', redirect_url: 'http://127.0.0.1/x' })).status,
    ).toBe(400)
    expect((await api(other.key)('GET', `/v1/forms/${f.id}`)).status).toBe(404)
    const patched = await req('PATCH', `/v1/forms/${f.id}`, { enabled: false })
    expect((await patched.json()).form.enabled).toBe(false)
    expect((await t.request('GET', `/s/${f.id}`)).status).toBe(404)
    expect((await req('DELETE', `/v1/forms/${f.id}`)).status).toBe(204)
  })

  it('runs the hosted form through double opt-in', async () => {
    const { req, weekly, news, seg } = await setup()
    const f = (
      await (
        await req('POST', '/v1/forms', {
          name: 'Page',
          topic_ids: [weekly.id, news.id],
          segment_id: seg.id,
          ask_name: true,
          language: 'tr',
        })
      ).json()
    ).form
    const pageRes = await t.request('GET', `/s/${f.id}`)
    expect(pageRes.status).toBe(200)
    const html = await pageRes.text()
    expect(html).toContain('E-posta adresi')
    expect(html).toContain('value="' + news.id + '"')

    const bad = await form(`/s/${f.id}`, { email: 'nope' })
    expect(bad.status).toBe(400)

    const ok = await form(`/s/${f.id}`, {
      email: 'Ayse@Example.com',
      first_name: 'Ayşe',
      topic_ids: [news.id],
    })
    expect(ok.status).toBe(200)
    expect(await ok.text()).toContain('Gelen kutuna bak')
    const pending = (await (await req('GET', '/v1/contacts/ayse@example.com')).json()).contact
    expect(pending).toMatchObject({
      status: 'pending',
      source: 'form',
      first_name: 'Ayşe',
      language: 'tr',
    })

    const [mail] = await mailsTo('ayse@example.com')
    expect(mail?.subject).toBe('News: aboneliğini onayla')
    const path = await confirmPath('ayse@example.com')
    // GET only shows a button: link scanners must not confirm.
    expect((await t.request('GET', path)).status).toBe(200)
    expect((await (await req('GET', '/v1/contacts/ayse@example.com')).json()).contact.status).toBe(
      'pending',
    )
    const confirmed = await t.request('POST', path)
    expect(confirmed.status).toBe(200)
    expect(await confirmed.text()).toContain('/p/')
    const c = (await (await req('GET', '/v1/contacts/ayse@example.com')).json()).contact
    expect(c.status).toBe('subscribed')
    const topics = (await (await req('GET', '/v1/contacts/ayse@example.com/topics')).json()).data
    expect(
      topics.map((x: { name: string; subscribed: boolean }) => [x.name, x.subscribed]),
    ).toEqual([
      ['Weekly', true],
      ['News', true],
    ])
    const members = (await (await req('GET', `/v1/segments/${seg.id}/contacts`)).json()).data
    expect(members.map((m: { email: string }) => m.email)).toEqual(['ayse@example.com'])

    expect((await t.request('POST', `${path.slice(0, -4)}xxxx`)).status).toBe(404)
  })

  it('answers bots, JSON clients and repeated signups quietly', async () => {
    const { req, weekly } = await setup()
    const f = (
      await (
        await req('POST', '/v1/forms', {
          name: 'Embed',
          topic_ids: [weekly.id],
          redirect_url: 'https://shop.example/thanks',
        })
      ).json()
    ).form
    const bot = await form(`/s/${f.id}`, { email: 'bot@example.com', website: 'spam' })
    expect(bot.status).toBe(303)
    expect(bot.headers.get('location')).toBe('https://shop.example/thanks?status=pending')
    expect((await req('GET', '/v1/contacts/bot@example.com')).status).toBe(404)

    const json = await t.request('POST', `/s/${f.id}`, { body: { email: 'js@example.com' } })
    expect(json.status).toBe(200)
    expect(json.headers.get('access-control-allow-origin')).toBe('*')
    expect(await json.json()).toEqual({ status: 'pending' })

    for (let i = 0; i < 5; i++) await form(`/s/${f.id}`, { email: 'js@example.com' }, '203.0.113.9')
    expect(await mailsTo('js@example.com')).toHaveLength(3)
  })
})

describe('API double opt-in', () => {
  it('creates pending contacts with a confirmation mail', async () => {
    const { req, weekly, news, seg } = await setup()
    const res = await req('POST', '/v1/contacts', {
      email: 'can@example.com',
      double_opt_in: true,
      topics: [news.id],
      segments: [seg.id],
      redirect_url: 'https://shop.example/ok',
    })
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.contact.status).toBe('pending')
    expect(body.confirmation_email_id).toEqual(expect.any(String))
    const done = await t.request('POST', await confirmPath('can@example.com'))
    expect(done.status).toBe(303)
    expect(done.headers.get('location')).toBe('https://shop.example/ok?status=confirmed')
    const topics = (await (await req('GET', '/v1/contacts/can@example.com/topics')).json()).data
    expect(topics.find((x: { id: string }) => x.id === news.id).subscribed).toBe(true)

    const direct = await req('POST', '/v1/contacts', {
      email: 'dora@example.com',
      topics: [news.id],
      segments: [seg.id],
    })
    expect((await direct.json()).contact.status).toBe('subscribed')
    const members = (await (await req('GET', `/v1/segments/${seg.id}/contacts`)).json()).data
    expect(members).toHaveLength(2)
    expect(weekly.id).toBeTruthy()
  })
})

describe('preference center', () => {
  it('changes topics, leaves and rejoins', async () => {
    const { shop, req, weekly, news } = await setup()
    const contact = (await (await req('POST', '/v1/contacts', { email: 'eda@example.com' })).json())
      .contact
    // Signed the same way the service does (secret derived from the admin token).
    const { createHmac } = await import('node:crypto')
    const { ADMIN_TOKEN } = await import('./helpers.js')
    const tokens = new AudienceTokens(
      createHmac('sha256', ADMIN_TOKEN).update('audiences').digest('hex'),
    )
    const token = tokens.preferences({ appId: shop.app.id, contactId: contact.id })

    const view = await t.request('GET', `/p/${token}`)
    expect(view.status).toBe(200)
    const html = await view.text()
    expect(html).toContain('eda@example.com')
    expect(html).toContain(`value="${weekly.id}" checked`)

    await form(`/p/${token}`, { action: 'save', topic_ids: [news.id] })
    const topics = (await (await req('GET', '/v1/contacts/eda@example.com/topics')).json()).data
    expect(topics.map((x: { subscribed: boolean }) => x.subscribed)).toEqual([false, true])

    const leaveTopic = await t.request('POST', `/p/${token}/unsubscribe?topic=${news.id}`, {
      raw: 'List-Unsubscribe=One-Click',
      contentType: 'application/x-www-form-urlencoded',
    })
    expect(await leaveTopic.text()).toContain('News')
    const after = (await (await req('GET', '/v1/contacts/eda@example.com/topics')).json()).data
    expect(after.find((x: { id: string }) => x.id === news.id).subscribed).toBe(false)
    expect((await (await req('GET', '/v1/contacts/eda@example.com')).json()).contact.status).toBe(
      'subscribed',
    )

    expect((await t.request('GET', `/p/${token}/unsubscribe`)).status).toBe(200)
    await t.request('POST', `/p/${token}/unsubscribe`)
    expect((await (await req('GET', '/v1/contacts/eda@example.com')).json()).contact.status).toBe(
      'unsubscribed',
    )
    await form(`/p/${token}`, { action: 'resubscribe' })
    expect((await (await req('GET', '/v1/contacts/eda@example.com')).json()).contact.status).toBe(
      'subscribed',
    )

    // A confirmation token never opens the preference center, and tampering fails.
    const confirm = tokens.confirm({
      appId: shop.app.id,
      contactId: contact.id,
      topicIds: [],
      segmentId: null,
      redirectUrl: null,
    })
    expect((await t.request('GET', `/p/${confirm}`)).status).toBe(404)
    expect((await t.request('GET', `/p/${token}x`)).status).toBe(404)
  })
})
