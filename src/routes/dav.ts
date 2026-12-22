import { randomUUID } from 'node:crypto'
import { DOMParser } from '@xmldom/xmldom'
import type { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import ICAL from 'ical.js'
import type { Db } from '../db/client.js'
import type { AccountAuthenticator } from '../jmap/auth.js'
import { ApiError, forbidden, notFound } from '../lib/errors.js'
import { hasFeature } from '../lib/features.js'
import type { AccountService } from '../services/accounts.js'
import {
  type Book,
  change,
  etagMatches,
  type Item,
  invalid,
  type Kind,
  list,
  overlaps,
  parseContent,
  repository,
  write,
} from '../services/dav.js'
import type { AppEnv } from '../types.js'
import { clientIp } from './console.js'

const D = 'DAV:',
  C = 'urn:ietf:params:xml:ns:caldav',
  A = 'urn:ietf:params:xml:ns:carddav'
const xml = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('\r', '&#13;')
const href = (s: string) => '<d:href>' + xml(s) + '</d:href>'
const token = (b: Book) => 'urn:uuid:' + b.id + ':' + b.revision
const namespaces: Record<string, string> = { d: D, c: C, a: A, cs: 'http://calendarserver.org/ns/' }
type Props = Record<string, string>
function properties(root: ReturnType<typeof parse>) {
  const children = Array.from(root?.childNodes ?? []).filter((n) => n.nodeType === 1)
  const named = children.some((n) => n.namespaceURI === D && n.localName === 'propname')
  const prop = children.find((n) => n.namespaceURI === D && n.localName === 'prop')
  const requested = prop ? Array.from(prop.childNodes).filter((n) => n.nodeType === 1) : null
  if (
    requested &&
    (requested.length > 64 ||
      requested.some(
        (n) => (n.namespaceURI?.length ?? 0) > 512 || (n.localName?.length ?? 0) > 128,
      ))
  )
    throw invalid()
  return (path: string, values: Props) => {
    const tags = new Set<string>()
    let missing = ''
    if (requested) {
      for (const n of requested) {
        const prefix = Object.keys(namespaces).find((k) => namespaces[k] === n.namespaceURI)
        const key = prefix + ':' + n.localName
        if (prefix && Object.hasOwn(values, key)) tags.add(key)
        else {
          const ns = xml(n.namespaceURI ?? '').replaceAll('"', '&quot;')
          if (!n.localName || !/^[a-zA-Z_][a-zA-Z0-9_.-]*$/.test(n.localName)) throw invalid()
          missing += '<' + n.localName + ' xmlns="' + ns + '"/>'
        }
      }
    } else for (const key of Object.keys(values)) tags.add(key)
    const found = Array.from(tags, (key) =>
      named || !values[key] ? '<' + key + '/>' : '<' + key + '>' + values[key] + '</' + key + '>',
    ).join('')
    const stat = (content: string, status: string) =>
      '<d:propstat><d:prop>' +
      content +
      '</d:prop><d:status>HTTP/1.1 ' +
      status +
      '</d:status></d:propstat>'
    return (
      '<d:response>' +
      href(path) +
      (found || !missing ? stat(found, '200 OK') : '') +
      (missing ? stat(missing, '404 Not Found') : '') +
      '</d:response>'
    )
  }
}
const missing = (path: string) =>
  '<d:response>' + href(path) + '<d:status>HTTP/1.1 404 Not Found</d:status></d:response>'
const multi = (s: string) =>
  new Response(
    '<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:" xmlns:c="' +
      C +
      '" xmlns:a="' +
      A +
      '" xmlns:cs="http://calendarserver.org/ns/">' +
      s +
      '</d:multistatus>',
    { status: 207, headers: { 'content-type': 'application/xml; charset=utf-8' } },
  )
function parse(raw: string) {
  if (!raw) return null
  if (
    raw.length > 256000 ||
    /<!DOCTYPE|<!ENTITY/i.test(raw) ||
    (raw.match(/</g)?.length ?? 0) > 3000
  )
    throw invalid()
  try {
    return new DOMParser({
      onError() {
        throw invalid()
      },
    }).parseFromString(raw, 'application/xml').documentElement
  } catch {
    throw invalid()
  }
}
function queryFilter(root: ReturnType<typeof parse>, kind: Kind) {
  const cal = kind === 'calendars',
    ns = cal ? C : A
  const filter = root?.getElementsByTagNameNS(ns, 'filter').item(0)
  if (!filter) return () => true
  const components = Array.from(filter.getElementsByTagNameNS(C, 'comp-filter'))
  if (components.some((x) => !['VCALENDAR', 'VEVENT'].includes(x.getAttribute('name') ?? '')))
    return () => false
  const all = cal || filter.getAttribute('test') === 'allof'
  const props = Array.from(filter.getElementsByTagNameNS(ns, 'prop-filter'))
  if (props.length > 32 || filter.getElementsByTagNameNS(ns, 'param-filter').length) throw invalid()
  const tests = props.map((p) => {
    const name = p.getAttribute('name')?.toLowerCase()
    if (!name) throw invalid()
    const parent = p.parentNode
    if (cal && (parent?.namespaceURI !== C || parent.localName !== 'comp-filter')) throw invalid()
    const calendarProperty = cal && (parent as typeof p).getAttribute('name') === 'VCALENDAR'
    const absent = p.getElementsByTagNameNS(ns, 'is-not-defined').length > 0
    const text = Array.from(p.getElementsByTagNameNS(ns, 'text-match')).map((m) => {
      const value = m.textContent?.toLowerCase() ?? ''
      const mode = m.getAttribute('match-type') ?? 'contains'
      const negate = m.getAttribute('negate-condition') === 'yes'
      return (s: string) =>
        negate !==
        (mode === 'equals'
          ? s === value
          : mode === 'starts-with'
            ? s.startsWith(value)
            : mode === 'ends-with'
              ? s.endsWith(value)
              : s.includes(value))
    })
    return (component: ICAL.Component, root: ICAL.Component) => {
      const values = (calendarProperty ? root : component).getAllProperties(name)
      if (absent) return !values.length
      return values.some((v) => {
        const value = v.getValues().flat(Infinity).join(' ').toLowerCase()
        return (
          !text.length ||
          (p.getAttribute('test') === 'allof'
            ? text.every((f) => f(value))
            : text.some((f) => f(value)))
        )
      })
    }
  })
  return (raw: string) => {
    if (!tests.length) return true
    const item = parseContent(kind, raw).root
    return (cal ? item.getAllSubcomponents('vevent') : [item]).some((component) =>
      all ? tests.every((t) => t(component, item)) : tests.some((t) => t(component, item)),
    )
  }
}

function time(s: string | null | undefined, fallback: number) {
  if (!s) return fallback
  if (!/^\d{8}T\d{6}Z$/.test(s)) throw invalid()
  const value = ICAL.design.icalendar.value['date-time']
  if (!value) throw invalid()
  return ICAL.Time.fromString(value.fromICAL(s), null).toUnixTime()
}
const valid = (s: string) => /^[\w@+-][\w.@+-]{0,239}$/.test(s)
const kinds: Kind[] = ['calendars', 'contacts']
export function mountDav(
  app: Hono<AppEnv>,
  db: Db,
  auth: AccountAuthenticator,
  accounts: AccountService,
) {
  const limit = bodyLimit({ maxSize: 2 * 1024 * 1024 })
  for (const kind of kinds) {
    const base = '/v1/accounts/:owner/' + kind
    app.on(
      ['GET', 'POST', 'PATCH', 'DELETE', 'PUT'],
      [base, base + '/:slug', base + '/:slug/:path'],
      limit,
      async (c) => {
        const mime = kind === 'calendars' ? 'text/calendar' : 'text/vcard'
        const tenant = c.get('app')
        const owner = c.req.param('owner') ?? ''
        if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(owner)) throw invalid()
        const account = await accounts.get(tenant, owner)
        if (!hasFeature(tenant, 'mailboxes') || !hasFeature(tenant, kind) || !account[kind])
          throw forbidden('Feature disabled')
        const access = { appId: tenant.id, owner, kind, keyId: c.get('apiKeyId') }
        const books = await repository(
          db,
          access,
          ['GET', 'HEAD'].includes(c.req.method) ? 'read' : 'write',
        )
        const { method } = c.req
        const slug = c.req.param('slug'),
          path = c.req.param('path')
        if ((slug && !valid(slug)) || (path && !valid(path))) throw invalid()
        if (!slug && method === 'GET') return c.json({ collections: books })
        const book = books.find((b) => b.slug === slug)
        if (slug && !book) throw notFound('Collection')
        if ((!slug && method === 'POST') || (slug && !path && method === 'PATCH')) {
          const input = await c.req.json<{ name?: string; content?: string }>().catch(() => null)
          if (typeof input?.name !== 'string') throw invalid()
          return c.json(
            await change(db, access, slug ?? randomUUID(), input.name, book ?? 'create'),
            slug ? 200 : 201,
          )
        }
        if (!book) throw notFound('Collection')
        if (!path) {
          if (method === 'GET')
            return c.json({
              collection: book,
              items: (await list(db, access, book))
                .filter((i) => i.content)
                .map((i) => ({ path: i.path, etag: i.etag, uid: i.uid })),
            })
          if (method === 'DELETE') {
            await change(db, access, book.slug, null, book)
            return c.body(null, 204)
          }
        } else {
          if (method === 'GET') {
            const [row] = await list(db, access, book, path)
            if (!row?.content || !row.etag) throw notFound('Object')
            c.header('ETag', row.etag)
            const match = c.req.header('if-match')
            if (match !== undefined && !etagMatches(match, row.etag, false))
              throw new ApiError(412, 'precondition_failed', 'ETag mismatch')
            if (etagMatches(c.req.header('if-none-match') ?? '', row.etag, true))
              return c.body(null, 304)
            if (
              c.req
                .header('accept')
                ?.split(',')
                .some((t) => t.trim().split(';')[0] === mime)
            ) {
              c.header('Content-Type', mime + '; charset=utf-8')
              return c.body(row.content)
            }
            return c.json(row)
          }
          if (method === 'PUT' || method === 'DELETE') {
            const data =
              method === 'PUT'
                ? c.req.header('content-type')?.split(';')[0]?.trim() === mime
                  ? { content: await c.req.text() }
                  : await c.req.json<{ content?: string }>().catch(() => null)
                : null
            if (method === 'PUT' && typeof data?.content !== 'string') throw invalid()
            const { row, created } = await write(
              db,
              access,
              book,
              path,
              data?.content ?? null,
              c.req.raw.headers,
            )
            if (!row.etag) return c.body(null, 204)
            c.header('ETag', row.etag)
            return c.json(row, created ? 201 : 200)
          }
        }
        return c.body(null, 405)
      },
    )
  }
  for (const service of ['caldav', 'carddav'])
    app.all('/.well-known/' + service, (c) => c.redirect('/dav/', 307))
  app.all('/dav/*', limit, async (c) => {
    const result = await auth.authenticate(c.req.header('authorization'), clientIp(c))
    if (!result.ok)
      return c.body(null, result.reason === 'locked' || result.reason === 'blocked' ? 429 : 401, {
        'WWW-Authenticate': 'Basic realm="DAV", charset="UTF-8"',
      })
    const { account, app: tenant } = result
    const enabled = kinds.filter((k) => account[k] && hasFeature(tenant, k))
    if (!enabled.length) return c.body(null, 403)
    const { method, path } = c.req
    const principal = '/dav/' + account.id + '/'
    const parts = path.replace(/\/$/, '').split('/').slice(2)
    const [owner, key, slug, file] = parts
    if (parts.length > 4 || parts.some((p) => !valid(p)) || (owner && owner !== account.id))
      return c.body(null, 404)
    const kind = key as Kind
    if (kind && !enabled.includes(kind)) return c.body(null, 403)
    const cal = kind === 'calendars'
    const home = principal + kind + '/',
      base = home + slug + '/'
    const mime = cal ? 'text/calendar' : 'text/vcard'
    const headers = c.req.raw.headers
    c.header(
      'DAV',
      ['1', ...enabled.map((k) => (k === 'calendars' ? 'calendar-access' : 'addressbook'))].join(
        ', ',
      ),
    )
    if (method === 'OPTIONS')
      return c.body(null, 204, {
        Allow: [
          'OPTIONS',
          'PROPFIND',
          ...(file
            ? ['GET', 'HEAD', 'PUT', 'DELETE']
            : slug
              ? ['REPORT', 'PROPPATCH', 'DELETE']
              : kind
                ? cal
                  ? ['MKCOL', 'MKCALENDAR']
                  : ['MKCOL']
                : []),
        ].join(', '),
      })
    const access = { appId: tenant.id, owner: account.id, kind, loginHash: account.passwordHash }
    const books = kind ? await repository(db, access) : []
    const book = books.find((b) => b.slug === slug)
    if (
      method === 'PROPFIND' &&
      headers.has('depth') &&
      !['0', '1'].includes(headers.get('depth') ?? '')
    )
      return c.body('<d:error xmlns:d="DAV:"><d:propfind-finite-depth/></d:error>', 403, {
        'Content-Type': 'application/xml',
      })
    const raw = await c.req.text()
    const root = method === 'PUT' ? null : parse(raw)
    const response = properties(root)
    const first = (ns: string, n: string) => root?.getElementsByTagNameNS(ns, n).item(0)
    if (method === 'PROPFIND' && root && (root.namespaceURI !== D || root.localName !== 'propfind'))
      throw invalid()
    if (method === 'PROPPATCH' && (root?.namespaceURI !== D || root.localName !== 'propertyupdate'))
      throw invalid()
    const display = first(D, 'displayname')?.textContent
    if (method === 'PROPPATCH') {
      const prop = first(D, 'prop')
      const set = prop?.parentNode
      if (
        set?.namespaceURI !== D ||
        set.localName !== 'set' ||
        root?.getElementsByTagNameNS(D, 'prop').length !== 1 ||
        !prop ||
        Array.from(prop.childNodes).filter((n) => n.nodeType === 1).length !== 1 ||
        first(D, 'displayname')?.parentNode !== prop
      )
        return c.body(null, 403)
    }
    if (
      method === 'MKCALENDAR' &&
      root &&
      (root.namespaceURI !== C || root.localName !== 'mkcalendar')
    )
      throw invalid()
    if (method === 'MKCOL' && root && (root.namespaceURI !== D || root.localName !== 'mkcol'))
      throw invalid()
    if (slug && !file && (method === 'MKCOL' || method === 'MKCALENDAR')) {
      if (book) return c.body(null, 405)
      if (!cal && method === 'MKCALENDAR') return c.body(null, 405)
      await change(db, access, slug, display ?? slug, 'create')
      return c.body(null, 201)
    }
    if (slug && !book) return c.body(null, 404)
    if (book && !file && method === 'DELETE') {
      await change(db, access, book.slug, null, book)
      return c.body(null, 204)
    }
    if (book && !file && method === 'PROPPATCH') {
      if (!display) throw invalid()
      await change(db, access, book.slug, display, book)
      return multi(response(base, { 'd:displayname': '' }))
    }
    if (book && file) {
      if (method === 'PUT' || method === 'DELETE') {
        let result: Awaited<ReturnType<typeof write>>
        try {
          result = await write(db, access, book, file, method === 'PUT' ? raw : null, headers)
        } catch (error) {
          if (!(error instanceof ApiError)) throw error
          const ns = cal ? C : A
          let condition = ''
          if (error.code === 'uid_conflict') {
            const path = (error.details as { path: string }).path
            condition = '<x:no-uid-conflict>' + href(base + path) + '</x:no-uid-conflict>'
          } else if (error.code === 'invalid_data') {
            condition = cal ? '<x:valid-calendar-data/>' : '<x:valid-address-data/>'
          }
          return c.body(
            '<d:error xmlns:d="DAV:" xmlns:x="' + ns + '">' + condition + '</d:error>',
            condition ? 403 : error.status,
            { 'Content-Type': 'application/xml; charset=utf-8' },
          )
        }
        const { row, created } = result
        if (row.etag) c.header('ETag', row.etag)
        return c.body(null, created ? 201 : 204)
      }
      if (method === 'GET' || method === 'HEAD') {
        const [row] = await list(db, access, book, file)
        if (!row?.content || !row.etag) return c.body(null, 404)
        c.header('ETag', row.etag)
        const match = headers.get('if-match')
        if (match !== null && !etagMatches(match, row.etag, false)) return c.body(null, 412)
        if (etagMatches(headers.get('if-none-match') ?? '', row.etag, true))
          return c.body(null, 304)
        c.header('Content-Type', mime + '; charset=utf-8')
        return c.body(row.content)
      }
    }
    if (method !== 'PROPFIND' && method !== 'REPORT') return c.body(null, 405)
    const depth = headers.get('depth') !== '0'
    const common: Props = {
      'd:current-user-principal': href(principal),
      'd:owner': href(principal),
      'd:current-user-privilege-set':
        '<d:privilege><d:read/></d:privilege><d:privilege><d:write/></d:privilege>',
    }
    const col = (path: string, name: string, type = '', extra: Props = {}) =>
      response(path, {
        ...common,
        'd:displayname': xml(name),
        'd:resourcetype': '<d:collection/>' + type,
        ...extra,
      })
    const bookProps = (b: Book) =>
      col(home + b.slug + '/', b.name, cal ? '<c:calendar/>' : '<a:addressbook/>', {
        'd:sync-token': token(b),
        'cs:getctag': String(b.revision),
        ...(cal
          ? { 'c:supported-calendar-component-set': '<c:comp name="VEVENT"/>' }
          : {
              'a:supported-address-data':
                '<a:address-data-type content-type="text/vcard" version="3.0"/><a:address-data-type content-type="text/vcard" version="4.0"/>',
            }),
        'd:supported-report-set': [
          'd:sync-collection',
          ...(cal
            ? ['c:calendar-query', 'c:calendar-multiget']
            : ['a:addressbook-query', 'a:addressbook-multiget']),
        ]
          .map((n) => '<d:supported-report><d:report><' + n + '/></d:report></d:supported-report>')
          .join(''),
      })
    if (!book) {
      if (method === 'REPORT') throw invalid()
      if (kind) return multi(col(home, kind) + (depth ? books.map(bookProps).join('') : ''))
      const homes: Props = { 'd:principal-URL': href(principal) }
      for (const k of enabled)
        homes[k === 'calendars' ? 'c:calendar-home-set' : 'a:addressbook-home-set'] = href(
          principal + k + '/',
        )
      return multi(
        col(owner ? principal : '/dav/', account.address, owner ? '<d:principal/>' : '', homes) +
          (depth && owner ? enabled.map((k) => col(principal + k + '/', k)).join('') : ''),
      )
    }
    const sync =
      method === 'REPORT' && root?.namespaceURI === D && root.localName === 'sync-collection'
    const prefix = cal ? 'calendar' : 'addressbook'
    const query = method === 'REPORT' && root?.localName === prefix + '-query'
    if (
      method === 'REPORT' &&
      (file ||
        (!sync &&
          (root?.namespaceURI !== (cal ? C : A) ||
            (!query && root.localName !== prefix + '-multiget'))))
    )
      throw invalid()
    let since = -1
    let pageSize = 1000
    if (sync) {
      const level = first(D, 'sync-level')?.textContent?.trim()
      if (level && level !== '1')
        return c.body('<d:error xmlns:d="DAV:"><d:sync-traversal-supported/></d:error>', 403, {
          'Content-Type': 'application/xml',
        })
      const limit = first(D, 'nresults')?.textContent?.trim()
      if (limit !== undefined) {
        if (!/^[1-9]\d*$/.test(limit)) throw invalid()
        pageSize = Math.min(pageSize, Number(limit))
      }
      const value = first(D, 'sync-token')?.textContent?.trim()
      if (value) {
        since = Number(value.split(':').at(-1))
        if (
          !Number.isInteger(since) ||
          since < 0 ||
          since > book.revision ||
          value !== token({ ...book, revision: since })
        )
          return c.body('<d:error xmlns:d="DAV:"><d:valid-sync-token/></d:error>', 403, {
            'Content-Type': 'application/xml',
          })
      }
    }
    if (method === 'PROPFIND' && !depth && !file) return multi(bookProps(book))
    const rows = await list(db, access, book, file, since, sync ? pageSize : undefined)
    const truncated = sync && rows.length > pageSize
    if (truncated) rows.pop()
    const nextToken = token({
      ...book,
      revision: truncated ? (rows.at(-1)?.revision ?? book.revision) : book.revision,
    })
    const continuation = truncated
      ? '<d:response>' +
        href(base) +
        '<d:status>HTTP/1.1 507 Insufficient Storage</d:status><d:error><d:number-of-matches-within-limits/></d:error></d:response>'
      : ''
    if (file && !rows[0]?.content) return c.body(null, 404)
    const tag = cal ? 'c:calendar-data' : 'a:address-data'
    const data = method === 'REPORT' && first(cal ? C : A, cal ? 'calendar-data' : 'address-data')
    const render = (i: Item) =>
      i.content && i.etag
        ? response(base + i.path, {
            'd:resourcetype': '',
            'd:getetag': xml(i.etag),
            'd:getcontenttype': mime,
            'd:getcontentlength': String(Buffer.byteLength(i.content)),
            ...(data ? { [tag]: xml(i.content) } : {}),
          })
        : since >= 0
          ? missing(base + i.path)
          : ''
    if (method === 'REPORT' && !sync && !query) {
      if (!root) throw invalid()
      const urls = Array.from(root.getElementsByTagNameNS(D, 'href'), (x) => {
        try {
          const url = new URL(x.textContent ?? '', c.req.url)
          if (
            url.origin !== new URL(c.req.url).origin ||
            !url.pathname.startsWith(base) ||
            !valid(url.pathname.slice(base.length)) ||
            url.search ||
            url.hash
          )
            throw invalid()
          return url.pathname
        } catch {
          throw invalid()
        }
      })
      if (urls.length > 500 || new Set(urls).size !== urls.length) throw invalid()
      return multi(
        urls
          .map((u) => {
            const i = rows.find((r) => base + r.path === u)
            return i?.content ? render(i) : missing(u)
          })
          .join(''),
      )
    }
    const ranges = query && cal ? root?.getElementsByTagNameNS(C, 'time-range') : null
    const range = ranges?.item(0)
    if (range) {
      const event = range.parentNode
      const calendar = event?.parentNode
      const filter = calendar?.parentNode
      if (
        ranges?.length !== 1 ||
        event?.namespaceURI !== C ||
        event.localName !== 'comp-filter' ||
        (event as NonNullable<typeof root>).getAttribute('name') !== 'VEVENT' ||
        calendar?.namespaceURI !== C ||
        calendar.localName !== 'comp-filter' ||
        (calendar as NonNullable<typeof root>).getAttribute('name') !== 'VCALENDAR' ||
        filter?.namespaceURI !== C ||
        filter.localName !== 'filter' ||
        filter.parentNode !== root
      )
        throw invalid()
    }
    const start = time(range?.getAttribute('start'), -Infinity),
      end = time(range?.getAttribute('end'), Infinity)
    if (end <= start) throw invalid()
    const match = query ? queryFilter(root, kind) : null
    return multi(
      (method === 'PROPFIND' && !file ? bookProps(book) : '') +
        rows
          .filter(
            (i) =>
              !i.content ||
              ((!range || overlaps(i.content, start, end)) && (!match || match(i.content))),
          )
          .map(render)
          .join('') +
        (sync ? continuation + '<d:sync-token>' + nextToken + '</d:sync-token>' : ''),
    )
  })
}
