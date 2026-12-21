import { once } from 'node:events'
import { serve } from '@hono/node-server'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { Biramail } from '../sdk/src/index.js'
import { apiKeys } from '../src/db/schema.js'
import { presets } from '../src/lib/scopes.js'
import { list, overlaps, parseContent, repository, write } from '../src/services/dav.js'
import { setupTestApp } from './helpers.js'

let t: Awaited<ReturnType<typeof setupTestApp>>
beforeAll(async () => {
  t = await setupTestApp()
})
beforeEach(() => t.reset())
afterAll(() => t.close())
const raw =
  'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:demo\r\nDTSTART;VALUE=DATE:20260101\r\nRRULE:FREQ=DAILY;COUNT=3\r\nEXDATE;VALUE=DATE:20260102\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n'
const timed = (details: string) =>
  raw.replace(
    'DTSTART;VALUE=DATE:20260101',
    'DTSTART;TZID=America/New_York:20260307T090000' + details,
  )

it('uses the elapsed time between independently zoned endpoints across recurrences', () => {
  const event = timed('\r\nDTEND;TZID=America/Chicago:20260307T093000')
  for (const end of [Date.UTC(2026, 2, 7, 15, 30), Date.UTC(2026, 2, 8, 14, 30)]) {
    expect(overlaps(event, end / 1000 - 1, end / 1000)).toBe(true)
    expect(overlaps(event, end / 1000, end / 1000 + 1)).toBe(false)
  }
})
it.each(['-PT1H', 'PT0S'])('rejects explicit duration %s', (duration) => {
  expect(() => parseContent('calendars', timed('\r\nDURATION:' + duration))).toThrow(
    'Invalid DAV data',
  )
})
it('keeps implicit instants and positive durations in the start zone', () => {
  const start = Date.UTC(2026, 2, 7, 14) / 1000
  expect(overlaps(timed(''), start, start + 1)).toBe(true)
  expect(overlaps(timed(''), start + 1, start + 2)).toBe(false)
  expect(overlaps(timed('\r\nDURATION:PT1H'), start + 1, start + 2)).toBe(true)
})
it('filters recurring all day events', () => {
  const day = Date.UTC(2026, 0, 1) / 1000
  expect(overlaps(raw, day + 86400, day + 172800)).toBe(false)
  expect(overlaps(raw, day + 172800, day + 259200)).toBe(true)
})
it('shares DAV with REST, isolates keys and serializes writes', async () => {
  const { app, key: token, keyId } = await t.appWithKey('davtest')
  const { account, password } = await (
    await t.request('POST', '/v1/accounts', { token, body: { local_part: 'alice' } })
  ).json()
  const headers = {
    authorization: 'Basic ' + Buffer.from(account.address + ':' + password).toString('base64'),
  }
  const rest = '/v1/accounts/' + account.id + '/calendars'
  const path = '/dav/' + account.id + '/calendars/default/'
  expect((await t.request('GET', rest, { token })).status).toBe(403)
  await t.admin('PATCH', '/admin/apps/' + app.id, { features: { calendars: true, contacts: true } })
  expect((await t.request('PROPFIND', path, { headers })).status).toBe(207)
  const put = await t.request('PUT', path + 'a.ics', { headers, raw })
  expect(put.status, await put.text()).toBe(201)
  const url = rest + '/default/a.ics'
  const row = await (await t.request('GET', url, { token })).json()
  expect(row.content).toBe(raw)
  const statuses = await Promise.all(
    ['B', 'C'].map(
      async (s) =>
        (
          await t.request('PUT', url, {
            token,
            headers: { 'if-match': row.etag },
            body: { content: raw.replace('END:VEVENT', 'SUMMARY:' + s + '\r\nEND:VEVENT') },
          })
        ).status,
    ),
  )
  expect(statuses.sort()).toEqual([200, 412])
  const sync = async (value = '') =>
    (
      await t.request('REPORT', path, {
        headers,
        raw:
          '<sync-collection xmlns="DAV:"><sync-token>' + value + '</sync-token></sync-collection>',
      })
    ).text()
  const value = (await sync()).match(/<d:sync-token>([^<]+)/)?.[1]
  expect(value).toBeTruthy()
  expect((await t.request('DELETE', url, { token })).status).toBe(204)
  expect(await sync(value)).toContain('404 Not Found')
  const card = 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Alice\r\nUID:1\r\nX-TEST:ok\r\nEND:VCARD\r\n'
  const vcf = path.replace('calendars', 'contacts') + 'a.vcf'
  expect((await t.request('PUT', vcf, { headers, raw: card })).status).toBe(201)
  expect(await (await t.request('GET', vcf, { headers })).text()).toBe(card)
  const limited = (
    await (
      await t.admin('POST', '/admin/apps/' + app.id + '/keys', {
        name: 'limited',
        permissions: ['accounts.write', 'calendars.read'],
      })
    ).json()
  ).api_key.key
  expect((await t.request('GET', rest, { token: limited })).status).toBe(200)
  expect((await t.request('DELETE', url, { token: limited })).status).toBe(403)
  expect(
    (
      await t.request('PATCH', '/v1/accounts/' + account.id, {
        token: limited,
        body: { password: 'abcdefgh123456' },
      })
    ).status,
  ).toBe(403)
  await t.db.update(apiKeys).set({ permissions: null }).where(eq(apiKeys.id, keyId))
  expect((await t.request('GET', rest, { token })).status).toBe(403)
  expect((await t.request('GET', '/v1/accounts', { token })).status).toBe(200)
})
it('applies daylight saving at each occurrence', () => {
  const event = raw.replace(
    'DTSTART;VALUE=DATE:20260101',
    'DTSTART;TZID=America/New_York:20260307T090000',
  )
  const start = Date.UTC(2026, 2, 8, 13) / 1000
  expect(overlaps(event, start, start + 1)).toBe(true)
  expect(overlaps(event, start + 3600, start + 3601)).toBe(false)
})
it('isolates principals and preserves SDK data when disabled', async () => {
  const { app, key: token } = await t.appWithKey('books')
  const other = await t.appWithKey('other')
  await t.admin('PATCH', '/admin/apps/' + app.id, { features: { contacts: true } })
  await t.admin('PATCH', '/admin/apps/' + other.app.id, { features: { contacts: true } })
  const sdk = new Biramail(token, {
    baseUrl: 'https://test.local',
    fetch: async (url, opts) => t.app.request(String(url), opts),
  })
  const create = async (local_part: string) =>
    (await t.request('POST', '/v1/accounts', { token, body: { local_part } })).json()
  const a = await create('alice'),
    b = await create('bob')
  const headers = {
    authorization: 'Basic ' + Buffer.from(a.account.address + ':' + a.password).toString('base64'),
  }
  expect(
    (await t.request('PROPFIND', '/dav/' + b.account.id + '/contacts/', { headers })).status,
  ).toBe(404)
  expect(
    (await t.request('GET', '/v1/accounts/' + a.account.id + '/contacts', { token: other.key }))
      .status,
  ).toBe(404)
  const books = sdk.addressBooks(a.account.id)
  const created = await books.create('Friends')
  if (!created.data) throw Error(created.error.message)
  const slug = created.data.slug
  const content =
    'BEGIN:VCARD\r\nVERSION:4.0\r\nUID:demo\r\nFN:Bob\r\nPHOTO:data:image/jpeg;base64,AA==\r\nX-CLIENT:42\r\nEND:VCARD\r\n'
  expect((await books.put(slug, 'a.vcf', content, { ifNoneMatch: '*' })).error).toBeNull()
  expect((await books.put(slug, 'b.vcf', content)).error?.statusCode).toBe(409)
  const path = '/dav/' + a.account.id + '/contacts/' + slug + '/'
  expect((await t.request('GET', path + 'a.vcf', { headers })).status).toBe(200)
  await sdk.accounts.update(a.account.id, { contacts: false })
  expect((await books.list()).error?.statusCode).toBe(403)
  expect((await t.request('GET', path + 'a.vcf', { headers })).status).toBe(403)
  await sdk.accounts.update(a.account.id, { contacts: true })
  expect((await books.get(slug, 'a.vcf')).data?.content).toBe(content)
  expect((await books.remove(slug)).error).toBeNull()
})
it('denies unrelated endpoints to send-only and read-only keys', async () => {
  const { app } = await t.appWithKey('scoped')
  for (const name of ['send', 'read'] as const) {
    const token = (
      await (
        await t.admin('POST', '/admin/apps/' + app.id + '/keys', {
          name,
          permissions: presets[name],
        })
      ).json()
    ).api_key.key
    for (const resource of new Set(presets.full.map((s) => s.split('.')[0]))) {
      const path = '/v1/' + resource
      if (name === 'send') expect((await t.request('GET', path, { token })).status).toBe(403)
      if (name === 'read' || resource !== 'emails')
        expect((await t.request('POST', path, { token })).status).toBe(403)
    }
  }
})
it('discovers, creates, queries and renames DAV collections', async () => {
  const { app, key: token } = await t.appWithKey('discovery')
  await t.admin('PATCH', '/admin/apps/' + app.id, { features: { calendars: true, contacts: true } })
  const { account, password } = await (
    await t.request('POST', '/v1/accounts', { token, body: { local_part: 'alice' } })
  ).json()
  const headers = {
    authorization: 'Basic ' + Buffer.from(account.address + ':' + password).toString('base64'),
  }
  const call = (method: string, path: string, raw?: string) =>
    t.request(method, path, { headers, raw })
  const home = '/dav/' + account.id + '/calendars/'
  expect((await call('PROPFIND', '/.well-known/caldav')).headers.get('location')).toBe('/dav/')
  expect(await (await call('PROPFIND', '/dav/')).text()).toContain(home)
  const path = home + 'work/'
  expect((await call('MKCALENDAR', path)).status).toBe(201)
  expect(
    (
      await call(
        'PROPPATCH',
        path,
        '<propertyupdate xmlns="DAV:"><set><prop><displayname>Office</displayname></prop></set></propertyupdate>',
      )
    ).status,
  ).toBe(207)
  expect(await (await call('PROPFIND', home)).text()).toContain('Office')
  const badRule = raw.replace('FREQ=DAILY', 'FREQ=WEEKLY;BYMONTHDAY=1')
  expect((await call('PUT', path + 'demo.ics', badRule)).status).toBe(403)
  expect(
    (
      await call(
        'REPORT',
        path,
        '<calendar-query xmlns="urn:ietf:params:xml:ns:caldav"><filter><comp-filter name="VCALENDAR"><comp-filter name="VEVENT"><prop-filter name="DTSTAMP"><time-range start="20260101T000000Z"/></prop-filter></comp-filter></comp-filter></filter></calendar-query>',
      )
    ).status,
  ).toBe(400)
  expect((await call('PUT', path + 'demo.ics', raw)).status).toBe(201)
  const query = async (version: string, uid: string) => {
    const response = await call(
      'REPORT',
      path,
      `<calendar-query xmlns="urn:ietf:params:xml:ns:caldav">
      <filter><comp-filter name="VCALENDAR">
        <prop-filter name="VERSION"><text-match>${version}</text-match></prop-filter>
        <comp-filter name="VEVENT"><prop-filter name="UID"><text-match>${uid}</text-match></prop-filter></comp-filter>
      </comp-filter></filter></calendar-query>`,
    )
    expect(response.status).toBe(207)
    return response.text()
  }
  expect(await query('2.0', 'demo')).toContain('demo.ics')
  expect(await query('3.0', 'demo')).not.toContain('demo.ics')
  expect(await query('2.0', 'other')).not.toContain('demo.ics')
  const report = async (day: string) =>
    (
      await call(
        'REPORT',
        path,
        '<calendar-query xmlns="urn:ietf:params:xml:ns:caldav"><filter><comp-filter name="VCALENDAR"><comp-filter name="VEVENT"><time-range start="2026010' +
          day +
          'T000000Z" end="2026010' +
          day +
          'T230000Z"/></comp-filter></comp-filter></filter></calendar-query>',
      )
    ).text()
  expect(await report('2')).not.toContain('demo.ics')
  expect(await report('3')).toContain('demo.ics')
  expect(
    await (
      await call(
        'REPORT',
        path,
        '<calendar-multiget xmlns="urn:ietf:params:xml:ns:caldav" xmlns:d="DAV:"><d:prop><calendar-data/></d:prop><d:href>' +
          path +
          'demo.ics</d:href></calendar-multiget>',
      )
    ).text(),
  ).toContain('UID:demo')
  expect((await call('DELETE', path)).status).toBe(204)
})
it('round trips DAV verbs through the Node HTTP adapter', async () => {
  const { app, key: token } = await t.appWithKey('wire')
  await t.admin('PATCH', '/admin/apps/' + app.id, { features: { contacts: true, calendars: true } })
  const { account, password } = await (
    await t.request('POST', '/v1/accounts', { token, body: { local_part: 'wire' } })
  ).json()
  const server = serve({ fetch: t.app.fetch, hostname: '127.0.0.1', port: 0 })
  try {
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('Expected TCP')
    const base = 'http://127.0.0.1:' + address.port
    const headers = {
      authorization: 'Basic ' + Buffer.from(account.address + ':' + password).toString('base64'),
    }
    const call = (method: string, path: string, body?: string) =>
      fetch(base + path, { headers, method, body })
    const home = '/dav/' + account.id + '/'
    expect((await call('PROPFIND', '/.well-known/carddav')).status).toBe(207)
    expect((await call('MKCALENDAR', home + 'calendars/work/')).status).toBe(201)
    const book = home + 'contacts/work/'
    expect((await call('MKCOL', book)).status).toBe(201)
    const card =
      'BEGIN:VCARD\r\nVERSION:4.0\r\nUID:1\r\nFN:Bob\r\nEMAIL:alice@example.test\r\nEND:VCARD\r\n'
    expect((await call('PUT', book + 'demo.vcf', card)).status).toBe(201)
    const head = await call('HEAD', book + 'demo.vcf')
    expect(head.headers.get('etag')).toBeTruthy()
    expect(await head.text()).toBe('')
    const query = async (name: string) =>
      (
        await call(
          'REPORT',
          book,
          '<addressbook-query xmlns="urn:ietf:params:xml:ns:carddav"><filter><prop-filter name="FN"><text-match>' +
            name +
            '</text-match></prop-filter></filter></addressbook-query>',
        )
      ).text()
    expect(await query('alice')).not.toContain('demo.vcf')
    expect(await query('bob')).toContain('demo.vcf')
  } finally {
    server.close()
  }
})
it('accepts native REST media types and keeps password authority independent', async () => {
  const { app, key: token } = await t.appWithKey('native')
  await t.admin('PATCH', '/admin/apps/' + app.id, { features: { calendars: true } })
  const { account } = await (
    await t.request('POST', '/v1/accounts', { token, body: { local_part: 'owner' } })
  ).json()
  const path = '/v1/accounts/' + account.id
  const url = path + '/calendars/default/demo.ics'
  expect((await t.request('PUT', url, { token, raw, contentType: 'text/calendar' })).status).toBe(
    201,
  )
  expect(
    await (await t.request('GET', url, { token, headers: { accept: 'text/calendar' } })).text(),
  ).toBe(raw)
  const restricted = (
    await (
      await t.admin('POST', '/admin/apps/' + app.id + '/keys', {
        name: 'reset',
        permissions: ['accounts.password'],
      })
    ).json()
  ).api_key.key
  const body = { password: 'strong-password-123' }
  expect(
    (await t.request('PATCH', path, { token: restricted, body: { ...body, calendars: false } }))
      .status,
  ).toBe(403)
  expect((await t.request('PATCH', path, { token: restricted, body })).status).toBe(200)
  expect(
    (await t.request('POST', '/v1/accounts', { token: restricted, body: { local_part: 'new' } }))
      .status,
  ).toBe(403)
  await t.admin('PATCH', '/admin/apps/' + app.id, { features: { calendars: false } })
  expect((await t.request('GET', url, { token })).status).toBe(403)
  await t.admin('PATCH', '/admin/apps/' + app.id, { features: { calendars: true } })
  expect((await t.request('GET', url, { token })).status).toBe(200)
})

async function reviewedApp() {
  const { app, key: token } = await t.appWithKey('review')
  await t.admin('PATCH', '/admin/apps/' + app.id, { features: { calendars: true, contacts: true } })
  const create = async (local_part: string) =>
    (await t.request('POST', '/v1/accounts', { token, body: { local_part } })).json()
  const { account, password } = await create('owner')
  const auth = 'Basic ' + Buffer.from(account.address + ':' + password).toString('base64')
  const base = '/dav/' + account.id + '/calendars/default/'
  const call = (method: string, path: string, raw?: string, headers: Record<string, string> = {}) =>
    t.request(method, path, { raw, headers: { authorization: auth, ...headers } })
  const key = async (...permissions: string[]) =>
    (
      await (
        await t.admin('POST', '/admin/apps/' + app.id + '/keys', { name: 'review', permissions })
      ).json()
    ).api_key.key
  return { base, call, key, app, token, create, account, rest: '/v1/accounts/' + account.id }
}
it('separates settings, messages, DAV and password permissions', async () => {
  const { key, rest, account } = await reviewedApp()
  const token = await key('messages.write', 'messages.read', 'contacts.read')
  for (const resource of ['rules', 'vacation', 'contacts', 'calendars']) {
    for (const method of ['GET', 'PUT'])
      expect((await t.request(method, rest + '/' + resource, { token })).status).toBe(403)
  }
  expect((await t.request('GET', rest + '/mailboxes', { token })).status).toBe(200)
  const saved = await t.request('POST', rest + '/drafts', {
    token,
    body: { to: ['ali@example.org'], text: 'draft' },
  })
  expect(saved.status).toBe(201)
  const { draft } = await saved.json()
  expect((await t.request('POST', `${rest}/drafts/${draft.id}/send`, { token })).status).toBe(403)
  const reset = await key('accounts.password')
  const r = await t.request('PATCH', rest, {
    token: reset,
    body: { password: 'temporary-value-123' },
  })
  expect(await r.json()).toEqual({ account: { id: account.id } })
})
it('selects DAV properties by namespace and returns protocol errors', async () => {
  const { base, call } = await reviewedApp()
  const path = base + 'a.ics'
  const create = await call('PUT', path, raw)
  const tag = create.headers.get('etag')
  expect(tag).toBeTruthy()
  const select = await call(
    'PROPFIND',
    path,
    '<propfind xmlns="DAV:"><prop><getetag/><getetag xmlns="urn:unknown"/></prop></propfind>',
  )
  const body = await select.text()
  expect(body).toContain('200 OK')
  expect(body).toContain('404 Not Found')
  expect(body).toContain('urn:unknown')
  expect(body).not.toContain('getcontenttype')
  expect((await call('GET', path, undefined, { 'if-none-match': 'W/' + tag })).status).toBe(304)
  expect((await call('GET', path, undefined, { 'if-match': '"old"' })).status).toBe(412)
  const conflict = await call('PUT', base + 'b.ics', raw)
  expect(conflict.status).toBe(403)
  expect(await conflict.text()).toContain('<x:no-uid-conflict><d:href>' + path)
  expect((await call('PROPFIND', base, undefined, { depth: 'infinity' })).status).toBe(403)
  const invalid = await call(
    'PUT',
    base + 'c.ics',
    raw.replace(
      'DTSTART;VALUE=DATE:20260101',
      'DTSTART;VALUE=DATE:20260101\r\nDTEND;VALUE=DATE:20251231',
    ),
  )
  expect(invalid.status).toBe(403)
  expect(await invalid.text()).toContain('valid-calendar-data')
})
it('pages sync reports including tombstones and rejects tokens from other collections', async () => {
  const { base, call } = await reviewedApp()
  const sync = async (value: string, path = base) =>
    call(
      'REPORT',
      path,
      '<sync-collection xmlns="DAV:"><sync-token>' +
        value +
        '</sync-token><sync-level>1</sync-level><limit><nresults>1</nresults></limit><prop><getetag/></prop></sync-collection>',
    )
  const token = (s: string) => s.match(/<d:sync-token>([^<]+)/)?.[1] ?? ''
  const initial = token(await (await sync('')).text())
  for (const name of ['a', 'b'])
    await call('PUT', base + name + '.ics', raw.replace('UID:demo', 'UID:' + name))
  await call('DELETE', base + 'a.ics')
  const first = await (await sync(initial)).text()
  expect(first).toContain('507 Insufficient Storage')
  expect(first).toContain('b.ics')
  expect(first).not.toContain('a.ics')
  const last = await (await sync(token(first))).text()
  expect(last).toContain('a.ics')
  expect(last).toContain('404 Not Found')
  expect(last).not.toContain('507 Insufficient Storage')
  expect((await sync(token(last), base.replace('calendars', 'contacts'))).status).toBe(403)
})
it('rejects foreign collection writes and multiget references', async () => {
  const { create, base, call, rest } = await reviewedApp()
  const other = await create('second')
  const foreign = '/dav/' + other.account.id + '/calendars/default/'
  expect((await call('PUT', foreign + 'x.ics', raw)).status).toBe(404)
  expect((await call('DELETE', foreign)).status).toBe(404)
  const { key: token, app } = await t.appWithKey('foreign')
  await t.admin('PATCH', '/admin/apps/' + app.id, { features: { calendars: true } })
  expect(
    (await t.request('PUT', rest + '/calendars/default/x.ics', { token, body: { content: raw } }))
      .status,
  ).toBe(404)
  const query = (url: string) =>
    call(
      'REPORT',
      base,
      '<calendar-multiget xmlns="urn:ietf:params:xml:ns:caldav" xmlns:d="DAV:"><d:prop><calendar-data/></d:prop><d:href>' +
        url +
        '</d:href></calendar-multiget>',
    )
  expect((await query(foreign + 'x.ics')).status).toBe(400)
  expect((await query('https://foreign.example' + base + 'x.ics')).status).toBe(400)
})
it('rechecks ownership, switches and revocation inside storage transactions', async () => {
  const { account, app, rest, token, create } = await reviewedApp()
  const other = await create('other')
  const access = { appId: app.id, owner: account.id, kind: 'calendars' as const }
  const [book] = await repository(t.db, access)
  if (!book) throw Error('Missing collection')
  await write(t.db, access, book, 'a.ics', raw, new Headers())
  const foreign = { ...access, owner: other.account.id }
  expect(await list(t.db, foreign, book)).toEqual([])
  await expect(write(t.db, foreign, book, 'a.ics', null, new Headers())).rejects.toMatchObject({
    status: 404,
  })
  await expect(list(t.db, { ...access, loginHash: 'obsolete' }, book)).rejects.toMatchObject({
    status: 403,
  })
  const read = (
    await (
      await t.admin('POST', '/admin/apps/' + app.id + '/keys', {
        name: 'read',
        permissions: ['calendars.read'],
      })
    ).json()
  ).api_key
  await expect(
    write(t.db, { ...access, keyId: read.id }, book, 'a.ics', null, new Headers()),
  ).rejects.toMatchObject({ status: 403 })
  const writer = (
    await (
      await t.admin('POST', '/admin/apps/' + app.id + '/keys', {
        name: 'write',
        permissions: ['calendars.write'],
      })
    ).json()
  ).api_key
  await expect(list(t.db, { ...access, keyId: writer.id }, book)).rejects.toMatchObject({
    status: 403,
  })
  const put = await t.request('PUT', rest + '/calendars/default/b.ics', {
    token: writer.key,
    body: { content: raw.replace('UID:demo', 'UID:writer') },
  })
  expect(put.status).toBe(201)
  const key = (
    await (await t.admin('POST', '/admin/apps/' + app.id + '/keys', { name: 'revoked' })).json()
  ).api_key
  await t.admin('DELETE', '/admin/apps/' + app.id + '/keys/' + key.id)
  await expect(
    write(t.db, { ...access, keyId: key.id }, book, 'a.ics', null, new Headers()),
  ).rejects.toMatchObject({ status: 403 })
  await t.request('PATCH', rest, { token, body: { calendars: false } })
  await expect(write(t.db, access, book, 'a.ics', null, new Headers())).rejects.toMatchObject({
    status: 403,
  })
  await t.request('PATCH', rest, { token, body: { calendars: true } })
  expect((await list(t.db, access, book))[0]?.content).toBe(raw)
})
