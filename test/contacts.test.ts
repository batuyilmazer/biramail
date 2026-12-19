import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { suppressions } from '../src/db/schema.js'
import { parseCsv, toCsv } from '../src/lib/csv.js'
import { appFeatures } from '../src/lib/features.js'
import { setupTestApp } from './helpers.js'

let t: Awaited<ReturnType<typeof setupTestApp>>
beforeAll(async () => {
  t = await setupTestApp()
})
beforeEach(() => t.reset())
afterAll(() => t.close())

const api = (key: string) => (method: string, path: string, body?: unknown) =>
  t.request(method, path, { token: key, body })

describe('csv', () => {
  it('parses quotes, CRLF and ; separators and writes safe fields', () => {
    expect(parseCsv('\ufeffemail,name\r\n"a@x.com","Ali ""K"", Jr"\n\nb@x.com,\n')).toEqual([
      ['email', 'name'],
      ['a@x.com', 'Ali "K", Jr'],
      ['b@x.com', ''],
    ])
    expect(parseCsv('email;plan\na@x.com;pro, yearly')).toEqual([
      ['email', 'plan'],
      ['a@x.com', 'pro, yearly'],
    ])
    expect(toCsv([['=1+1', 'a,b', null]])).toBe('\'=1+1,"a,b",\r\n')
  })
})

describe('audiences feature', () => {
  it('is off by default for guest apps only', () => {
    expect(appFeatures({ features: {} }).audiences).toBe(true)
    expect(appFeatures({ features: {}, ownerPassId: 'p' }).audiences).toBe(false)
    expect(appFeatures({ features: { audiences: true }, ownerPassId: 'p' }).audiences).toBe(true)
  })
})

describe('contacts API', () => {
  it('creates, finds, updates, lists and deletes contacts', async () => {
    const shop = await t.appWithKey('shop')
    const req = api(shop.key)
    const created = await req('POST', '/v1/contacts', {
      email: 'Ayse@Example.com',
      first_name: 'Ayşe',
      language: 'tr',
      properties: { plan: 'pro', seats: 3 },
    })
    expect(created.status).toBe(201)
    const { contact } = await created.json()
    expect(contact).toMatchObject({
      email: 'ayse@example.com',
      status: 'subscribed',
      unsubscribed: false,
      source: 'api',
      properties: { plan: 'pro', seats: 3 },
    })
    expect((await req('POST', '/v1/contacts', { email: 'ayse@example.com' })).status).toBe(409)
    expect(
      (await req('POST', '/v1/contacts', { email: 'x@example.com', properties: { 'bad key': 1 } }))
        .status,
    ).toBe(400)

    const byEmail = await req('GET', '/v1/contacts/AYSE@example.com')
    expect((await byEmail.json()).contact.id).toBe(contact.id)

    const patched = await req('PATCH', `/v1/contacts/${contact.id}`, {
      last_name: 'Y',
      properties: { seats: null, city: 'İzmir' },
      unsubscribed: true,
    })
    const p = (await patched.json()).contact
    expect(p.properties).toEqual({ plan: 'pro', city: 'İzmir' })
    expect(p.status).toBe('unsubscribed')
    expect(p.unsubscribed_at).not.toBeNull()
    const again = await req('PATCH', `/v1/contacts/${contact.id}`, { unsubscribed: false })
    expect((await again.json()).contact.status).toBe('subscribed')

    for (const e of ['b@example.com', 'c@example.com', 'mehmet@example.com']) {
      await req('POST', '/v1/contacts', { email: e })
    }
    const page1 = await (await req('GET', '/v1/contacts?limit=2')).json()
    expect(page1.data).toHaveLength(2)
    const page2 = await (
      await req('GET', `/v1/contacts?limit=2&cursor=${page1.next_cursor}`)
    ).json()
    expect(page2.data).toHaveLength(2)
    expect(page2.next_cursor).toBeNull()
    const found = await (await req('GET', '/v1/contacts?search=mehm')).json()
    expect(found.data.map((x: { email: string }) => x.email)).toEqual(['mehmet@example.com'])

    expect((await req('DELETE', '/v1/contacts/b@example.com')).status).toBe(204)
    expect((await req('GET', '/v1/contacts/b@example.com')).status).toBe(404)
  })

  it('keeps contacts per app and honours the feature switch', async () => {
    const shop = await t.appWithKey('shop')
    const blog = await t.appWithKey('blog')
    await api(shop.key)('POST', '/v1/contacts', { email: 'a@example.com' })
    expect((await api(blog.key)('GET', '/v1/contacts/a@example.com')).status).toBe(404)
    expect((await (await api(blog.key)('GET', '/v1/contacts')).json()).data).toEqual([])
    await t.admin('PATCH', `/admin/apps/${blog.app.id}`, { features: { audiences: false } })
    expect((await api(blog.key)('GET', '/v1/contacts')).status).toBe(403)
  })

  it('follows the suppression list', async () => {
    const shop = await t.appWithKey('shop')
    const req = api(shop.key)
    await req('POST', '/v1/contacts', { email: 'bounce@example.com' })
    await req('POST', '/v1/contacts', { email: 'gone@example.com', unsubscribed: true })
    await t.db.insert(suppressions).values([
      { appId: shop.app.id, address: 'bounce@example.com', reason: 'hard_bounce' },
      { appId: shop.app.id, address: 'gone@example.com', reason: 'complaint' },
      { appId: shop.app.id, address: 'later@example.com', reason: 'unsubscribe' },
    ])
    const get = async (e: string) => (await (await req('GET', `/v1/contacts/${e}`)).json()).contact
    expect((await get('bounce@example.com')).status).toBe('bounced')
    expect((await get('gone@example.com')).status).toBe('complained')
    // Added after it was suppressed.
    await req('POST', '/v1/contacts', { email: 'later@example.com' })
    expect((await get('later@example.com')).status).toBe('unsubscribed')
    const resub = await req('PATCH', '/v1/contacts/bounce@example.com', { unsubscribed: false })
    expect(resub.status).toBe(422)
  })

  it('imports JSON and CSV and exports', async () => {
    const shop = await t.appWithKey('shop')
    const req = api(shop.key)
    await req('POST', '/v1/contacts', {
      email: 'old@example.com',
      first_name: 'Old',
      properties: { plan: 'free', city: 'Ankara' },
    })
    const json = await req('POST', '/v1/contacts/import', {
      contacts: [
        { email: 'new@example.com', first_name: 'New' },
        { email: 'old@example.com', properties: { plan: 'pro' } },
        { email: 'not-an-email' },
        { email: 'NEW@example.com' },
      ],
    })
    expect(await json.json()).toEqual({
      created: 1,
      updated: 1,
      skipped: 1,
      errors: [{ row: 3, message: expect.stringContaining('email') }],
    })
    const old = (await (await req('GET', '/v1/contacts/old@example.com')).json()).contact
    expect(old.first_name).toBe('Old')
    expect(old.properties).toEqual({ plan: 'pro', city: 'Ankara' })

    const csv = await t.request('POST', '/v1/contacts/import?on_conflict=skip', {
      token: shop.key,
      raw: 'Email;First Name;Plan;Unsubscribed\nold@example.com;X;gold;\ncsv@example.com;Can;basic;evet\n',
      contentType: 'text/csv',
    })
    expect(await csv.json()).toMatchObject({ created: 1, updated: 0, skipped: 1 })
    const c = (await (await req('GET', '/v1/contacts/csv@example.com')).json()).contact
    expect(c).toMatchObject({
      first_name: 'Can',
      properties: { plan: 'basic' },
      status: 'unsubscribed',
      source: 'import',
    })

    const out = await req('GET', '/v1/contacts/export')
    expect(out.headers.get('content-type')).toContain('text/csv')
    const rows = parseCsv(await out.text())
    expect(rows[0]).toEqual([
      'email',
      'first_name',
      'last_name',
      'language',
      'status',
      'source',
      'created_at',
      'city',
      'plan',
    ])
    expect(rows).toHaveLength(4)
    const asJson = await (await req('GET', '/v1/contacts/export?format=json')).json()
    expect(asJson.data).toHaveLength(3)
  })
})
