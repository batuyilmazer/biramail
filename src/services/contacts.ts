import { and, desc, eq, ilike, inArray, lt, or, type SQL, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db/client.js'
import { type App, type Contact, contacts, suppressions } from '../db/schema.js'
import { ApiError, conflict, notFound } from '../lib/errors.js'
import { LANGUAGES } from '../templates/index.js'
import { recordAudienceEvents } from '../webhooks/events.js'

export const MAX_CONTACTS_PER_APP = 100_000
export const MAX_IMPORT_ROWS = 10_000
/** `pending`: waits for its double opt-in confirmation and gets no broadcasts. */
export const CONTACT_STATUSES = [
  'subscribed',
  'pending',
  'unsubscribed',
  'bounced',
  'complained',
] as const
export type ContactStatus = (typeof CONTACT_STATUSES)[number]

/** Property names double as template variables (`{{plan}}`), so they follow the same rule. */
const PROPERTY_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
const propertyValue = z.union([z.string().max(2000), z.number(), z.boolean(), z.null()])
export const propertiesSchema = z
  .record(z.string().regex(PROPERTY_KEY, 'letters, digits and _, at most 64'), propertyValue)
  .refine((p) => Object.keys(p).length <= 50, 'at most 50 properties')

const name = z.string().trim().max(200)
export const contactFields = {
  first_name: name.nullable().optional(),
  last_name: name.nullable().optional(),
  language: z.enum(LANGUAGES).nullable().optional(),
  properties: propertiesSchema.optional(),
}
export const emailSchema = z
  .email()
  .max(320)
  .transform((e) => e.toLowerCase())

export const createContactSchema = z
  .object({ email: emailSchema, ...contactFields, unsubscribed: z.boolean().optional() })
  .strict()

export const updateContactSchema = z
  .object({ email: emailSchema.optional(), ...contactFields, unsubscribed: z.boolean().optional() })
  .strict()

export type CreateContactInput = z.infer<typeof createContactSchema>
export type UpdateContactInput = z.infer<typeof updateContactSchema>

export function serializeContact(c: Contact) {
  return {
    object: 'contact' as const,
    id: c.id,
    email: c.email,
    first_name: c.firstName,
    last_name: c.lastName,
    language: c.language,
    properties: c.properties,
    status: c.status as ContactStatus,
    unsubscribed: c.status !== 'subscribed',
    source: c.source,
    unsubscribed_at: c.unsubscribedAt?.toISOString() ?? null,
    created_at: c.createdAt.toISOString(),
    updated_at: c.updatedAt.toISOString(),
  }
}

interface Cursor {
  createdAt: Date
  id: string
}
const encodeCursor = (c: Pick<Contact, 'createdAt' | 'id'>) =>
  Buffer.from(`${c.createdAt.toISOString()}|${c.id}`).toString('base64url')
function decodeCursor(raw: string): Cursor {
  const [at, id] = Buffer.from(raw, 'base64url').toString().split('|')
  const createdAt = new Date(at ?? '')
  if (!id || !z.uuid().safeParse(id).success || Number.isNaN(createdAt.getTime())) {
    throw new ApiError(400, 'validation_error', 'Invalid cursor')
  }
  return { createdAt, id }
}

const isUniqueViolation = (err: unknown) =>
  typeof err === 'object' &&
  err !== null &&
  ((err as { code?: string }).code === '23505' ||
    (err as { cause?: { code?: string } }).cause?.code === '23505')

/** Why a subscription changed, carried in `contact.subscribed` / `contact.unsubscribed`. */
export interface ContactEventContext {
  /** The broadcast whose unsubscribe link was used. */
  broadcastId?: string
}

export interface ImportRow {
  email: string
  first_name?: string | null
  last_name?: string | null
  language?: string | null
  properties?: Record<string, unknown>
  unsubscribed?: boolean
}

export interface ImportResult {
  created: number
  updated: number
  skipped: number
  errors: { row: number; message: string }[]
}

/** Contacts of an app; every query is scoped to the calling app. */
export class ContactService {
  constructor(private readonly db: Db) {}

  async list(
    app: App,
    opts: { limit: number; cursor?: string; status?: ContactStatus; search?: string },
  ) {
    const after = opts.cursor ? decodeCursor(opts.cursor) : null
    const term = opts.search?.trim()
    const like = term ? `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : undefined
    const rows = await this.db
      .select()
      .from(contacts)
      .where(
        and(
          eq(contacts.appId, app.id),
          opts.status ? eq(contacts.status, opts.status) : undefined,
          like
            ? or(
                ilike(contacts.email, like),
                ilike(contacts.firstName, like),
                ilike(contacts.lastName, like),
              )
            : undefined,
          after
            ? or(
                lt(contacts.createdAt, after.createdAt),
                and(eq(contacts.createdAt, after.createdAt), lt(contacts.id, after.id)),
              )
            : undefined,
        ),
      )
      .orderBy(desc(contacts.createdAt), desc(contacts.id))
      .limit(opts.limit + 1)
    const page = rows.slice(0, opts.limit)
    const last = page.at(-1)
    return {
      data: page.map(serializeContact),
      next_cursor: rows.length > opts.limit && last ? encodeCursor(last) : null,
    }
  }

  /** By id or email address. */
  async find(app: App, ref: string): Promise<Contact | undefined> {
    const where: SQL = ref.includes('@')
      ? eq(contacts.email, ref.toLowerCase())
      : z.uuid().safeParse(ref).success
        ? eq(contacts.id, ref)
        : sql`false`
    const [row] = await this.db
      .select()
      .from(contacts)
      .where(and(eq(contacts.appId, app.id), where))
    return row
  }

  async get(app: App, ref: string): Promise<Contact> {
    const c = await this.find(app, ref)
    if (!c) throw notFound('Contact')
    return c
  }

  private async assertRoom(app: App, adding: number) {
    const count = await this.db.$count(contacts, eq(contacts.appId, app.id))
    if (count + adding > MAX_CONTACTS_PER_APP) {
      throw new ApiError(
        422,
        'too_many_contacts',
        `At most ${MAX_CONTACTS_PER_APP} contacts per app (now ${count})`,
      )
    }
  }

  /** Marks contacts whose address is already on the app's suppression list. */
  private async applySuppressions(app: App, emails: string[]) {
    if (!emails.length) return
    await this.db.execute(sql`
      update ${contacts} c
         set status = case
               when s.reason in ('hard_bounce', 'soft_bounce') then 'bounced'
               when s.reason = 'complaint' then 'complained'
               else 'unsubscribed'
             end,
             unsubscribed_at = coalesce(c.unsubscribed_at, now())
        from ${suppressions} s
       where c.app_id = ${app.id} and s.app_id = c.app_id and s.address = c.email
         and c.status in ('subscribed', 'pending')
         and ${inArray(sql`c.email`, emails)}
    `)
  }

  /** `pending`: the contact waits for its double opt-in confirmation. */
  async create(
    app: App,
    input: CreateContactInput,
    source = 'api',
    opts: { pending?: boolean } = {},
  ): Promise<Contact> {
    await this.assertRoom(app, 1)
    try {
      const [row] = await this.db
        .insert(contacts)
        .values({
          appId: app.id,
          email: input.email,
          firstName: input.first_name ?? null,
          lastName: input.last_name ?? null,
          language: input.language ?? null,
          properties: input.properties ?? {},
          status: input.unsubscribed ? 'unsubscribed' : opts.pending ? 'pending' : 'subscribed',
          unsubscribedAt: input.unsubscribed ? new Date() : null,
          source,
        })
        .returning()
      if (!row) throw new Error('insert returned no row')
      await this.applySuppressions(app, [row.email])
      const created = await this.get(app, row.id)
      await recordAudienceEvents(this.db, app.id, 'contact.created', [serializeContact(created)])
      return created
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(`A contact with ${input.email} already exists`)
      throw err
    }
  }

  async update(
    app: App,
    ref: string,
    input: UpdateContactInput,
    ctx: ContactEventContext = {},
  ): Promise<Contact> {
    const current = await this.get(app, ref)
    const set: Partial<typeof contacts.$inferInsert> = {}
    if (input.email !== undefined) set.email = input.email
    if (input.first_name !== undefined) set.firstName = input.first_name
    if (input.last_name !== undefined) set.lastName = input.last_name
    if (input.language !== undefined) set.language = input.language
    if (input.properties !== undefined) {
      // Merged; a null value removes the property.
      const merged: Record<string, unknown> = { ...current.properties, ...input.properties }
      for (const [k, v] of Object.entries(input.properties)) if (v === null) delete merged[k]
      set.properties = merged
    }
    if (input.unsubscribed === true && ['subscribed', 'pending'].includes(current.status)) {
      set.status = 'unsubscribed'
      set.unsubscribedAt = new Date()
    } else if (input.unsubscribed === false && current.status !== 'subscribed') {
      if (current.status !== 'unsubscribed' && current.status !== 'pending') {
        throw new ApiError(
          422,
          'contact_suppressed',
          `The address ${current.status}; it cannot be subscribed again`,
        )
      }
      set.status = 'subscribed'
      set.unsubscribedAt = null
    }
    if (!Object.keys(set).length) return current
    try {
      const [row] = await this.db
        .update(contacts)
        .set(set)
        .where(and(eq(contacts.appId, app.id), eq(contacts.id, current.id)))
        .returning()
      if (!row) throw notFound('Contact')
      if (set.email || set.status === 'subscribed') await this.applySuppressions(app, [row.email])
      const updated = await this.get(app, row.id)
      await this.emitChange(app, current, updated, ctx)
      return updated
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(`A contact with ${input.email} already exists`)
      throw err
    }
  }

  async delete(app: App, ref: string): Promise<void> {
    const current = await this.get(app, ref)
    await this.db
      .delete(contacts)
      .where(and(eq(contacts.appId, app.id), eq(contacts.id, current.id)))
    await recordAudienceEvents(this.db, app.id, 'contact.deleted', [serializeContact(current)])
  }

  /** `contact.updated`, plus `contact.subscribed` / `contact.unsubscribed` on a status change. */
  async emitChange(app: App, before: Contact, after: Contact, ctx: ContactEventContext = {}) {
    const data = serializeContact(after)
    await recordAudienceEvents(this.db, app.id, 'contact.updated', [data])
    if (before.status === after.status) return
    const extra = {
      scope: 'all',
      topics: [],
      ...(ctx.broadcastId ? { broadcast_id: ctx.broadcastId } : {}),
    }
    if (after.status === 'subscribed') {
      await recordAudienceEvents(this.db, app.id, 'contact.subscribed', [{ ...data, ...extra }])
    } else if (after.status === 'unsubscribed' && before.status === 'subscribed') {
      await recordAudienceEvents(this.db, app.id, 'contact.unsubscribed', [{ ...data, ...extra }])
    }
  }

  /**
   * Adds many contacts. Rows with an address that already exists are updated (`update`,
   * properties merged, names and language replaced when given) or left alone (`skip`). An
   * import can unsubscribe a contact but never subscribes one again.
   */
  async import(
    app: App,
    rows: unknown[],
    opts: { onConflict: 'update' | 'skip'; source?: string },
  ): Promise<ImportResult> {
    if (rows.length > MAX_IMPORT_ROWS) {
      throw new ApiError(422, 'too_many_rows', `At most ${MAX_IMPORT_ROWS} rows per import`)
    }
    const result: ImportResult = { created: 0, updated: 0, skipped: 0, errors: [] }
    const valid = new Map<string, CreateContactInput & { row: number }>()
    rows.forEach((raw, i) => {
      const parsed = createContactSchema.safeParse(raw)
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        result.errors.push({
          row: i + 1,
          message: `${issue?.path.join('.') || 'row'}: ${issue?.message ?? 'invalid'}`,
        })
        return
      }
      if (valid.has(parsed.data.email)) result.skipped++
      valid.set(parsed.data.email, { ...parsed.data, row: i + 1 })
    })
    const items = [...valid.values()]
    if (!items.length) return result
    const existing = new Set<string>()
    for (let i = 0; i < items.length; i += 1000) {
      const emails = items.slice(i, i + 1000).map((r) => r.email)
      const found = await this.db
        .select({ email: contacts.email })
        .from(contacts)
        .where(and(eq(contacts.appId, app.id), inArray(contacts.email, emails)))
      for (const f of found) existing.add(f.email)
    }
    await this.assertRoom(app, items.length - existing.size)

    const source = opts.source ?? 'import'
    for (let i = 0; i < items.length; i += 1000) {
      const chunk = items.slice(i, i + 1000)
      const values = chunk.map((r) => ({
        appId: app.id,
        email: r.email,
        firstName: r.first_name ?? null,
        lastName: r.last_name ?? null,
        language: r.language ?? null,
        properties: r.properties ?? {},
        status: r.unsubscribed ? 'unsubscribed' : 'subscribed',
        unsubscribedAt: r.unsubscribed ? new Date() : null,
        source,
      }))
      const insert = this.db.insert(contacts).values(values)
      const done =
        opts.onConflict === 'skip'
          ? await insert
              .onConflictDoNothing({ target: [contacts.appId, contacts.email] })
              .returning()
          : await insert
              .onConflictDoUpdate({
                target: [contacts.appId, contacts.email],
                set: {
                  firstName: sql`coalesce(excluded.first_name, ${contacts.firstName})`,
                  lastName: sql`coalesce(excluded.last_name, ${contacts.lastName})`,
                  language: sql`coalesce(excluded.language, ${contacts.language})`,
                  properties: sql`${contacts.properties} || excluded.properties`,
                  status: sql`case when excluded.status = 'unsubscribed' and ${contacts.status} = 'subscribed' then 'unsubscribed' else ${contacts.status} end`,
                  unsubscribedAt: sql`case when excluded.status = 'unsubscribed' and ${contacts.status} = 'subscribed' then now() else ${contacts.unsubscribedAt} end`,
                  updatedAt: sql`now()`,
                },
              })
              .returning()
      const fresh: Contact[] = []
      for (const d of done) {
        if (existing.has(d.email)) result.updated++
        else {
          result.created++
          fresh.push(d)
        }
      }
      result.skipped += chunk.length - done.length
      await this.applySuppressions(
        app,
        done.map((d) => d.email),
      )
      // Imports only announce new contacts; updates of existing ones stay quiet.
      await recordAudienceEvents(this.db, app.id, 'contact.created', fresh.map(serializeContact))
    }
    return result
  }

  /** Contact counts by status, plus new contacts and unsubscribes in the last 30 days. */
  async stats(app: App) {
    const [rows, [recent]] = await Promise.all([
      this.db
        .select({ status: contacts.status, n: sql<number>`count(*)::int` })
        .from(contacts)
        .where(eq(contacts.appId, app.id))
        .groupBy(contacts.status),
      this.db
        .select({
          created: sql<number>`count(*) filter (where ${contacts.createdAt} > now() - interval '30 days')::int`,
          unsubscribed: sql<number>`count(*) filter (where ${contacts.unsubscribedAt} > now() - interval '30 days')::int`,
        })
        .from(contacts)
        .where(eq(contacts.appId, app.id)),
    ])
    const by = Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]))
    const statuses = Object.fromEntries(CONTACT_STATUSES.map((s) => [s, by[s] ?? 0])) as Record<
      ContactStatus,
      number
    >
    return {
      object: 'contact_stats' as const,
      total: Object.values(statuses).reduce((a, b) => a + b, 0),
      ...statuses,
      last_30_days: { created: recent?.created ?? 0, unsubscribed: recent?.unsubscribed ?? 0 },
    }
  }

  /** Every contact of the app, oldest first (exports). */
  all(app: App) {
    return this.db
      .select()
      .from(contacts)
      .where(eq(contacts.appId, app.id))
      .orderBy(contacts.createdAt, contacts.id)
  }
}
