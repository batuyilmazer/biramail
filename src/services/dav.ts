import { Temporal } from '@js-temporal/polyfill'
import { and, asc, eq, gt, isNotNull, lte, sql } from 'drizzle-orm'
import ICAL from 'ical.js'
import type { Db } from '../db/client.js'
import { apiKeys, apps, collections as books, items, mailAccounts } from '../db/schema.js'
import { sha256Hex } from '../lib/crypto.js'
import { ApiError, conflict, forbidden, notFound } from '../lib/errors.js'
import { hasFeature } from '../lib/features.js'

export type Kind = 'calendars' | 'contacts'
export type Book = typeof books.$inferSelect
export type Item = typeof items.$inferSelect
export const invalid = () => new ApiError(400, 'invalid_data', 'Invalid DAV data')
export function parseContent(kind: Kind, raw: string, validateRecurrence = false) {
  try {
    const root = new ICAL.Component(ICAL.parse(raw))
    const cal = kind === 'calendars'
    if (
      root.name !== (cal ? 'vcalendar' : 'vcard') ||
      Array.from(raw).some((c) => c.charCodeAt(0) < 32 && !['\t', '\r', '\n'].includes(c))
    )
      throw invalid()
    const version = root.getFirstPropertyValue('version')
    if (
      cal
        ? version !== '2.0' ||
          root.hasProperty('method') ||
          root.getAllSubcomponents().some((x) => !['vevent', 'vtimezone'].includes(x.name))
        : !['3.0', '4.0'].includes(String(version)) || !root.hasProperty('fn')
    )
      throw invalid()
    const components = cal ? root.getAllSubcomponents('vevent') : [root]
    const uid = components[0]?.getFirstPropertyValue('uid')
    if (
      typeof uid !== 'string' ||
      !uid.trim() ||
      uid.length > 500 ||
      components.some(
        (x) => x.getAllProperties('uid').length !== 1 || x.getFirstPropertyValue('uid') !== uid,
      )
    )
      throw invalid()
    if (cal) {
      const masters = components.filter((x) => !x.hasProperty('recurrence-id'))
      if (masters.length !== 1) throw invalid()
      const exceptions = new Set<string>()
      for (const x of components) {
        if (
          x.getAllProperties('dtstart').length !== 1 ||
          x.getAllProperties('dtend').length > 1 ||
          x.getAllProperties('duration').length > 1 ||
          (x.hasProperty('dtend') && x.hasProperty('duration'))
        )
          throw invalid()
        const rid = x.getFirstPropertyValue('recurrence-id')
        if (rid) {
          if (exceptions.has(String(rid))) throw invalid()
          exceptions.add(String(rid))
        }
        const e = new ICAL.Event(x, { exceptions: [] })
        if (!e.startDate || (x.hasProperty('duration') && !(e.duration.toSeconds() > 0)))
          throw invalid()
        const end = endUnix(e)
        if (!Number.isFinite(end)) throw invalid()
        // Some invalid BY* combinations only fail when expansion starts.
        if (validateRecurrence && x.hasProperty('rrule')) e.iterator().next()
        if (
          x.hasProperty('dtend') &&
          (e.startDate.isDate !== e.endDate.isDate || end <= unix(e.startDate, e))
        )
          throw invalid()
      }
    }
    return { root, uid }
  } catch {
    throw invalid()
  }
}
function endUnix(event: ICAL.Event) {
  return unix(event.endDate, event, event.component.hasProperty('dtend') ? 'dtend' : 'dtstart')
}
// An explicit timed DTEND fixes the elapsed duration across recurrences.
// ical.js treats unresolved IANA zones as floating when deriving it.
function elapsedSeconds(event: ICAL.Event) {
  if (!event.component.hasProperty('dtend') || event.startDate.isDate) return null
  return endUnix(event) - unix(event.startDate, event)
}
// ical.js resolves embedded VTIMEZONEs. Resolve floating IANA references per occurrence
// so that a recurring wall time survives daylight-saving transitions.
function unix(date: ICAL.Time, event: ICAL.Event, property: 'dtstart' | 'dtend' = 'dtstart') {
  const tz = event.component.getFirstProperty(property)?.getParameter('tzid')
  if (!date.isDate && date.zone.tzid === 'floating' && typeof tz === 'string') {
    try {
      return (
        Temporal.PlainDateTime.from(date.toString()).toZonedDateTime(tz).epochMilliseconds / 1000
      )
    } catch {
      throw invalid()
    }
  }
  return date.toUnixTime()
}
export function overlaps(raw: string, start: number, end: number) {
  const parts = parseContent('calendars', raw).root.getAllSubcomponents('vevent')
  const master = parts.find((x) => !x.hasProperty('recurrence-id'))
  if (!master) throw invalid()
  const event = new ICAL.Event(master)
  const matches = (a: number, b: number, e: ICAL.Event) =>
    a < end &&
    (b > start || (a === b && a >= start)) &&
    e.component.getFirstPropertyValue('status') !== 'CANCELLED'
  for (const part of parts) {
    if (part === master) continue
    const exception = new ICAL.Event(part)
    if (matches(unix(exception.startDate, exception), endUnix(exception), exception)) return true
  }
  const elapsed = elapsedSeconds(event)
  const iter = event.iterator()
  for (let i = 0; i < 20000; i++) {
    const date = iter.next()
    if (!date || unix(date, event) >= end) return false
    const occ = event.getOccurrenceDetails(date)
    const from = unix(occ.startDate, occ.item)
    const duration = occ.item === event ? elapsed : elapsedSeconds(occ.item)
    const to = duration === null ? unix(occ.endDate, occ.item) : from + duration
    if (matches(from, to, occ.item)) return true
  }
  throw new ApiError(507, 'limit', 'Recurrence limit exceeded')
}
type Scope = { appId: string; owner: string; kind: Kind; loginHash?: string; keyId?: string }
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

// Recheck inside the transaction, after the request body has arrived. A revocation
// or password reset during a slow upload must take effect before the write.
async function authorize(
  tx: Tx,
  { appId, owner, kind, loginHash, keyId }: Scope,
  action: 'read' | 'write',
) {
  const [row] = await tx
    .select({
      status: apps.status,
      features: apps.features,
      enabled: mailAccounts[kind],
      hash: mailAccounts.passwordHash,
    })
    .from(apps)
    .innerJoin(mailAccounts, eq(mailAccounts.appId, apps.id))
    .where(and(eq(apps.id, appId), eq(mailAccounts.id, owner)))
    .for('share')
  if (!row) throw notFound('Account')
  if (keyId) {
    const [key] = await tx
      .select({ revokedAt: apiKeys.revokedAt, permissions: apiKeys.permissions })
      .from(apiKeys)
      .where(and(eq(apiKeys.appId, appId), eq(apiKeys.id, keyId)))
      .for('share')
    if (!key || key.revokedAt) throw forbidden('Key revoked')
    const resource = kind === 'contacts' ? 'addressbooks' : 'calendars'
    if (!key.permissions?.includes(resource + '.' + action))
      throw forbidden('Missing key permission')
  }
  if (
    row.status !== 'active' ||
    !row.enabled ||
    !hasFeature(row, 'mailboxes') ||
    !hasFeature(row, kind) ||
    (loginHash !== undefined && (loginHash !== row.hash || !hasFeature(row, 'mail_access')))
  )
    throw forbidden('DAV access disabled')
}
export function repository(db: Db, access: Scope, action: 'read' | 'write' = 'read') {
  const { owner, kind } = access
  const scope = and(eq(books.owner, owner), eq(books.kind, kind))
  return db.transaction(async (tx) => {
    await authorize(tx, access, action)
    await tx
      .insert(books)
      .values({ owner, kind, slug: 'default', name: kind === 'contacts' ? 'Contacts' : 'Calendar' })
      .onConflictDoNothing()
    return tx.select().from(books).where(scope)
  })
}
export async function change(
  db: Db,
  access: Scope,
  slug: string,
  name: string | null,
  target: Book | 'create',
) {
  const { owner, kind } = access
  if (
    name !== null &&
    (!name.trim() || name.length > 200 || Array.from(name).some((c) => c.charCodeAt(0) < 32))
  )
    throw invalid()
  return db.transaction(async (tx) => {
    await authorize(tx, access, 'write')
    if (target === 'create') {
      if (name === null) throw invalid()
      const [book] = await tx
        .insert(books)
        .values({ owner, kind, slug, name })
        .onConflictDoNothing()
        .returning()
      if (!book) throw conflict('Collection exists')
      return book
    }
    if (name === null && slug === 'default') throw conflict('Default collection')
    const where = and(
      eq(books.id, target.id),
      eq(books.owner, owner),
      eq(books.kind, kind),
      eq(books.slug, slug),
    )
    const [book] = await (name === null ? tx.delete(books) : tx.update(books).set({ name }))
      .where(where)
      .returning()
    if (!book) throw notFound('Collection')
    return book
  })
}
export async function list(
  db: Db,
  access: Scope,
  book: Book,
  path?: string,
  since = -1,
  pageSize?: number,
) {
  return db.transaction(async (tx) => {
    await authorize(tx, access, 'read')
    const rows = await tx
      .select({ item: items })
      .from(items)
      .innerJoin(
        books,
        and(
          eq(books.id, items.collection),
          eq(books.owner, access.owner),
          eq(books.kind, access.kind),
        ),
      )
      .where(
        and(
          eq(items.collection, book.id),
          path ? eq(items.path, path) : undefined,
          gt(items.revision, since),
          pageSize ? lte(items.revision, book.revision) : undefined,
          since < 0 ? isNotNull(items.uid) : undefined,
        ),
      )
      .orderBy(asc(items.revision))
      .limit((pageSize ?? 1000) + 1)
    if (!pageSize && rows.length > 1000) throw new ApiError(507, 'limit', 'Too many results')
    return rows.map((row) => row.item)
  })
}
export function etagMatches(value: string, etag: string | null | undefined, weak: boolean) {
  if (!etag) return false
  return value.split(',').some((part) => {
    const tag = part.trim()
    return tag === '*' || (weak ? tag.replace(/^W\//, '') : tag) === etag
  })
}
export async function write(
  db: Db,
  access: Scope,
  book: Book,
  path: string,
  content: string | null,
  headers: Headers,
) {
  const uid = content === null ? null : parseContent(book.kind as Kind, content, true).uid
  return db.transaction(async (tx) => {
    await authorize(tx, access, 'write')
    const [locked] = await tx
      .select()
      .from(books)
      .where(and(eq(books.id, book.id), eq(books.owner, access.owner), eq(books.kind, access.kind)))
      .for('update')
    if (!locked) throw notFound('Collection')
    const collection = book.id
    const [old] = await tx
      .select()
      .from(items)
      .where(and(eq(items.collection, collection), eq(items.path, path)))

    const match = headers.get('if-match'),
      none = headers.get('if-none-match')
    if (
      (match !== null && !etagMatches(match, old?.etag, false)) ||
      (none !== null && etagMatches(none, old?.etag, true))
    )
      throw new ApiError(412, 'precondition_failed', 'ETag mismatch')
    if (!content && !old?.content) throw notFound('Object')
    if (content && uid) {
      const [size] = await tx
        .select({
          count: sql<number>`count(*)::int`,
          bytes: sql<number>`coalesce(sum(octet_length(${items.content})),0)::int`,
        })
        .from(items)
        .where(and(eq(items.collection, collection), isNotNull(items.uid)))
      if (
        size &&
        ((!old?.uid && size.count >= 1000) ||
          size.bytes + Buffer.byteLength(content) - Buffer.byteLength(old?.content ?? '') >
            32 * 1024 * 1024)
      )
        throw new ApiError(507, 'limit', 'Collection limit exceeded')
      if (old?.uid && uid !== old.uid)
        throw new ApiError(409, 'uid_conflict', 'UID changed', { path })
      const [dup] = await tx
        .select()
        .from(items)
        .where(and(eq(items.collection, collection), eq(items.uid, uid)))
      if (dup && dup.path !== path)
        throw new ApiError(409, 'uid_conflict', 'Duplicate UID', { path: dup.path })
    }
    const revision = locked.revision + 1
    const row = {
      collection,
      path,
      content,
      uid,
      revision,
      etag: content ? '"' + sha256Hex(content) + '"' : null,
    }
    await tx.update(books).set({ revision }).where(eq(books.id, collection))
    await tx
      .insert(items)
      .values(row)
      .onConflictDoUpdate({ target: [items.collection, items.path], set: row })
    return { row, created: !old?.content }
  })
}
