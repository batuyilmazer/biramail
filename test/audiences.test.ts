import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { setupTestApp } from './helpers.js'

let t: Awaited<ReturnType<typeof setupTestApp>>
beforeAll(async () => {
  t = await setupTestApp()
})
beforeEach(() => t.reset())
afterAll(() => t.close())

const api = (key: string) => async (method: string, path: string, body?: unknown) =>
  t.request(method, path, { token: key, body })

async function seed(key: string) {
  const req = await api(key)
  const people = [
    {
      email: 'ayse@example.com',
      first_name: 'Ayşe',
      language: 'tr',
      properties: { plan: 'pro', seats: 12, beta: true },
    },
    {
      email: 'bob@example.com',
      first_name: 'Bob',
      language: 'en',
      properties: { plan: 'free', seats: 1 },
    },
    {
      email: 'can@example.org',
      first_name: 'Can',
      language: 'tr',
      properties: { plan: 'pro', seats: 3 },
    },
    { email: 'dora@example.com', unsubscribed: true, properties: { plan: 'pro' } },
  ]
  for (const p of people) await req('POST', '/v1/contacts', p)
}

const emails = (list: { data: { email: string }[] }) => list.data.map((c) => c.email).sort()

describe('topics', () => {
  it('manages topics and contact preferences', async () => {
    const shop = await t.appWithKey('shop')
    const req = await api(shop.key)
    await seed(shop.key)
    const weekly = (await (await req('POST', '/v1/topics', { name: 'Haftalık bülten' })).json())
      .topic
    expect(weekly).toMatchObject({ default_subscription: 'opt_in', visible: true })
    const beta = (
      await (
        await req('POST', '/v1/topics', {
          name: 'Beta',
          default_subscription: 'opt_out',
          visible: false,
        })
      ).json()
    ).topic
    expect((await req('POST', '/v1/topics', { name: 'Beta' })).status).toBe(409)
    expect((await (await req('GET', '/v1/topics')).json()).data).toHaveLength(2)

    const prefs = await (await req('GET', '/v1/contacts/bob@example.com/topics')).json()
    expect(
      prefs.data.map((x: { name: string; subscribed: boolean }) => [x.name, x.subscribed]),
    ).toEqual([
      ['Haftalık bülten', true],
      ['Beta', false],
    ])
    const changed = await req('PATCH', '/v1/contacts/bob@example.com/topics', {
      topics: [
        { id: weekly.id, subscribed: false },
        { id: beta.id, subscribed: true },
      ],
    })
    expect((await changed.json()).data.map((x: { subscribed: boolean }) => x.subscribed)).toEqual([
      false,
      true,
    ])

    const other = await t.appWithKey('other')
    const foreign = (
      await (await (await api(other.key))('POST', '/v1/topics', { name: 'X' })).json()
    ).topic
    const bad = await req('PATCH', '/v1/contacts/bob@example.com/topics', {
      topics: [{ id: foreign.id, subscribed: true }],
    })
    expect(bad.status).toBe(422)
    expect((await req('GET', `/v1/topics/${foreign.id}`)).status).toBe(404)

    const renamed = await req('PATCH', `/v1/topics/${beta.id}`, {
      name: 'Beta testleri',
      visible: true,
    })
    expect((await renamed.json()).topic).toMatchObject({ name: 'Beta testleri', visible: true })
    expect((await req('DELETE', `/v1/topics/${beta.id}`)).status).toBe(204)
    expect(
      (await (await req('GET', '/v1/contacts/bob@example.com/topics')).json()).data,
    ).toHaveLength(1)
  })
})

describe('segments', () => {
  it('combines manual members and filters', async () => {
    const shop = await t.appWithKey('shop')
    const req = await api(shop.key)
    await seed(shop.key)

    const manual = await req('POST', '/v1/segments', { name: 'VIP' })
    const vip = (await manual.json()).segment
    expect(vip.contact_count).toBe(0)
    const added = await req('POST', `/v1/segments/${vip.id}/contacts`, {
      contacts: ['BOB@example.com', 'nobody@example.com'],
    })
    expect(await added.json()).toEqual({ added: 1, not_found: ['nobody@example.com'] })
    expect(emails(await (await req('GET', `/v1/segments/${vip.id}/contacts`)).json())).toEqual([
      'bob@example.com',
    ])

    const pro = (
      await (
        await req('POST', '/v1/segments', {
          name: 'TR pro',
          filter: {
            conditions: [
              { field: 'properties.plan', op: 'eq', value: 'pro' },
              { field: 'language', op: 'eq', value: 'tr' },
            ],
          },
        })
      ).json()
    ).segment
    expect(pro.contact_count).toBe(2)

    const check = async (filter: unknown) => {
      const s = await req('PATCH', `/v1/segments/${pro.id}`, { filter })
      expect(s.status).toBe(200)
      return emails(await (await req('GET', `/v1/segments/${pro.id}/contacts`)).json())
    }
    expect(
      await check({ conditions: [{ field: 'properties.seats', op: 'gt', value: 2 }] }),
    ).toEqual(['ayse@example.com', 'can@example.org'])
    expect(await check({ conditions: [{ field: 'properties.beta', op: 'exists' }] })).toEqual([
      'ayse@example.com',
    ])
    expect(
      await check({ conditions: [{ field: 'properties.beta', op: 'eq', value: true }] }),
    ).toEqual(['ayse@example.com'])
    expect(
      await check({ conditions: [{ field: 'email', op: 'contains', value: '.ORG' }] }),
    ).toEqual(['can@example.org'])
    expect(
      await check({
        match: 'any',
        conditions: [
          { field: 'first_name', op: 'starts_with', value: 'b' },
          { field: 'status', op: 'eq', value: 'unsubscribed' },
        ],
      }),
    ).toEqual(['bob@example.com', 'dora@example.com'])
    expect(await check({ conditions: [{ field: 'language', op: 'neq', value: 'tr' }] })).toEqual([
      'bob@example.com',
      'dora@example.com',
    ])
    expect(
      await check({
        conditions: [{ field: 'created_at', op: 'lt', value: '2000-01-01T00:00:00Z' }],
      }),
    ).toEqual([])
    // Hand-added members stay in a filtered segment.
    await req('POST', `/v1/segments/${pro.id}/contacts`, { contacts: ['bob@example.com'] })
    expect(
      await check({ conditions: [{ field: 'properties.plan', op: 'eq', value: 'none' }] }),
    ).toEqual(['bob@example.com'])
    const subscribed = await req('GET', `/v1/segments/${pro.id}/contacts?status=subscribed`)
    expect((await subscribed.json()).data).toHaveLength(1)

    const bad = await req('POST', '/v1/segments', {
      name: 'bad',
      filter: { conditions: [{ field: 'password', op: 'eq', value: 'x' }] },
    })
    expect(bad.status).toBe(400)
    const noValue = await req('POST', '/v1/segments', {
      name: 'bad',
      filter: { conditions: [{ field: 'email', op: 'eq' }] },
    })
    expect(noValue.status).toBe(400)

    expect((await req('DELETE', `/v1/segments/${vip.id}/contacts/bob@example.com`)).status).toBe(
      204,
    )
    expect((await (await req('GET', `/v1/segments/${vip.id}`)).json()).segment.contact_count).toBe(
      0,
    )
    const list = await (await req('GET', '/v1/segments')).json()
    expect(list.data.map((s: { name: string }) => s.name)).toEqual(['VIP', 'TR pro'])
    expect((await req('DELETE', `/v1/segments/${vip.id}`)).status).toBe(204)
  })

  it('keeps segments per app', async () => {
    const shop = await t.appWithKey('shop')
    const blog = await t.appWithKey('blog')
    await seed(shop.key)
    const s = (await (await (await api(shop.key))('POST', '/v1/segments', { name: 'All' })).json())
      .segment
    const req = await api(blog.key)
    expect((await req('GET', `/v1/segments/${s.id}`)).status).toBe(404)
    const own = (
      await (
        await req('POST', '/v1/segments', {
          name: 'Everyone',
          filter: { conditions: [{ field: 'email', op: 'exists' }] },
        })
      ).json()
    ).segment
    expect(own.contact_count).toBe(0)
    const add = await req('POST', `/v1/segments/${own.id}/contacts`, {
      contacts: ['ayse@example.com'],
    })
    expect((await add.json()).added).toBe(0)
  })
})
