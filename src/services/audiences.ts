import { and, asc, count, desc, eq, inArray, lt, or, type SQL, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db/client.js'
import {
  type App,
  type Contact,
  contacts,
  contactTopics,
  type Segment,
  type SegmentFilter,
  segmentContacts,
  segments,
  type Topic,
  topics,
} from '../db/schema.js'
import { ApiError, conflict, notFound } from '../lib/errors.js'
import { recordAudienceEvents } from '../webhooks/events.js'
import { type CONTACT_STATUSES, type ContactEventContext, serializeContact } from './contacts.js'

export const MAX_TOPICS_PER_APP = 50
export const MAX_SEGMENTS_PER_APP = 100

// ---------- topics ----------

const topicName = z.string().trim().min(1).max(100)
export const createTopicSchema = z
  .object({
    name: topicName,
    description: z.string().trim().max(500).nullable().optional(),
    default_subscription: z.enum(['opt_in', 'opt_out']).default('opt_in'),
    visible: z.boolean().default(true),
  })
  .strict()
export const updateTopicSchema = z
  .object({
    name: topicName.optional(),
    description: z.string().trim().max(500).nullable().optional(),
    default_subscription: z.enum(['opt_in', 'opt_out']).optional(),
    visible: z.boolean().optional(),
  })
  .strict()

export function serializeTopic(t: Topic) {
  return {
    object: 'topic' as const,
    id: t.id,
    name: t.name,
    description: t.description,
    default_subscription: t.defaultSubscription as 'opt_in' | 'opt_out',
    visible: t.visible,
    created_at: t.createdAt.toISOString(),
    updated_at: t.updatedAt.toISOString(),
  }
}

/** SQL: whether contact `c` (a `contacts` row in the outer query) gets mail of the topic. */
export function topicSubscribed(topic: Pick<Topic, 'id' | 'defaultSubscription'>): SQL {
  return sql`coalesce((select ${contactTopics.subscribed} from ${contactTopics}
    where ${contactTopics.contactId} = ${contacts.id} and ${contactTopics.topicId} = ${topic.id}),
    ${topic.defaultSubscription === 'opt_in'})`
}

// ---------- segment filters ----------

const TEXT_FIELDS = {
  email: contacts.email,
  first_name: contacts.firstName,
  last_name: contacts.lastName,
  language: contacts.language,
  status: contacts.status,
  source: contacts.source,
} as const
const OPS = [
  'eq',
  'neq',
  'contains',
  'starts_with',
  'exists',
  'not_exists',
  'gt',
  'gte',
  'lt',
  'lte',
] as const

const FIELD =
  /^(email|first_name|last_name|language|status|source|created_at|properties\.[A-Za-z_][A-Za-z0-9_]{0,63})$/
export const segmentFilterSchema = z
  .object({
    match: z.enum(['all', 'any']).default('all'),
    conditions: z
      .array(
        z
          .object({
            field: z.string().regex(FIELD, 'a contact field or properties.<name>'),
            op: z.enum(OPS),
            value: z.union([z.string().max(500), z.number(), z.boolean()]).optional(),
          })
          .refine(
            (c) => c.op === 'exists' || c.op === 'not_exists' || c.value !== undefined,
            'value is required for this op',
          )
          .refine(
            (c) =>
              c.field !== 'created_at' ||
              (['gt', 'gte', 'lt', 'lte'].includes(c.op) &&
                !Number.isNaN(new Date(String(c.value)).getTime())),
            'created_at takes gt/gte/lt/lte with a date',
          ),
      )
      .min(1)
      .max(20),
  })
  .strict()

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)
const NUMERIC = '^-?[0-9]+(\\.[0-9]+)?$'
const CMP = { gt: sql`>`, gte: sql`>=`, lt: sql`<`, lte: sql`<=` } as const

/** One condition as SQL on `contacts`. Values always travel as parameters. */
function conditionSql(c: SegmentFilter['conditions'][number]): SQL {
  if (c.field === 'created_at') {
    return sql`${contacts.createdAt} ${CMP[c.op as keyof typeof CMP]} ${new Date(String(c.value)).toISOString()}::timestamptz`
  }
  const isProp = c.field.startsWith('properties.')
  const col: SQL = isProp
    ? sql`(${contacts.properties} ->> ${c.field.slice('properties.'.length)})`
    : sql`${TEXT_FIELDS[c.field as keyof typeof TEXT_FIELDS]}`
  const value = c.value === undefined ? '' : String(c.value)
  switch (c.op) {
    case 'exists':
      return sql`(${col} is not null and ${col} <> '')`
    case 'not_exists':
      return sql`(${col} is null or ${col} = '')`
    case 'eq':
      return c.field === 'email' ? sql`${col} = ${value.toLowerCase()}` : sql`${col} = ${value}`
    case 'neq':
      return sql`${col} is distinct from ${c.field === 'email' ? value.toLowerCase() : value}`
    case 'contains':
      return sql`${col} ilike ${`%${escapeLike(value)}%`}`
    case 'starts_with':
      return sql`${col} ilike ${`${escapeLike(value)}%`}`
    default: {
      const cmp = CMP[c.op as keyof typeof CMP]
      if (typeof c.value === 'number' || /^-?\d+(\.\d+)?$/.test(value)) {
        return sql`(case when ${col} ~ ${NUMERIC} then (${col})::numeric end) ${cmp} ${Number(value)}`
      }
      return sql`${col} ${cmp} ${value}`
    }
  }
}

export function filterSql(filter: SegmentFilter): SQL {
  const parts = filter.conditions.map(conditionSql)
  return (filter.match === 'any' ? or(...parts) : and(...parts)) ?? sql`true`
}

/** SQL: whether contact `c` is in the segment (added by hand, or matching its filter). */
export function inSegment(segment: Pick<Segment, 'id' | 'filter'>): SQL {
  const manual = sql`exists (select 1 from ${segmentContacts}
    where ${segmentContacts.segmentId} = ${segment.id} and ${segmentContacts.contactId} = ${contacts.id})`
  return segment.filter ? (or(manual, filterSql(segment.filter)) as SQL) : manual
}

// ---------- segments ----------

const segmentName = z.string().trim().min(1).max(100)
export const createSegmentSchema = z
  .object({
    name: segmentName,
    description: z.string().trim().max(500).nullable().optional(),
    filter: segmentFilterSchema.nullable().optional(),
  })
  .strict()
export const updateSegmentSchema = createSegmentSchema.partial().strict()

export function serializeSegment(s: Segment, contactCount?: number) {
  return {
    object: 'segment' as const,
    id: s.id,
    name: s.name,
    description: s.description,
    filter: s.filter,
    ...(contactCount !== undefined ? { contact_count: contactCount } : {}),
    created_at: s.createdAt.toISOString(),
    updated_at: s.updatedAt.toISOString(),
  }
}

const isUniqueViolation = (err: unknown) =>
  typeof err === 'object' &&
  err !== null &&
  ((err as { code?: string }).code === '23505' ||
    (err as { cause?: { code?: string } }).cause?.code === '23505')

const idOnly = (ref: string, what: string) => {
  if (!z.uuid().safeParse(ref).success) throw notFound(what)
  return ref
}

/** Topics and segments of an app; every query is scoped to the calling app. */
export class AudienceService {
  constructor(private readonly db: Db) {}

  // topics

  listTopics(app: App) {
    return this.db
      .select()
      .from(topics)
      .where(eq(topics.appId, app.id))
      .orderBy(asc(topics.createdAt))
  }

  async getTopic(app: App, id: string): Promise<Topic> {
    const [t] = await this.db
      .select()
      .from(topics)
      .where(and(eq(topics.appId, app.id), eq(topics.id, idOnly(id, 'Topic'))))
    if (!t) throw notFound('Topic')
    return t
  }

  async createTopic(app: App, input: z.infer<typeof createTopicSchema>) {
    const n = await this.db.$count(topics, eq(topics.appId, app.id))
    if (n >= MAX_TOPICS_PER_APP) {
      throw new ApiError(422, 'too_many_topics', `At most ${MAX_TOPICS_PER_APP} topics per app`)
    }
    try {
      const [t] = await this.db
        .insert(topics)
        .values({
          appId: app.id,
          name: input.name,
          description: input.description ?? null,
          defaultSubscription: input.default_subscription,
          visible: input.visible,
        })
        .returning()
      if (!t) throw new Error('insert returned no row')
      return t
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(`A topic named ${input.name} already exists`)
      throw err
    }
  }

  async updateTopic(app: App, id: string, input: z.infer<typeof updateTopicSchema>) {
    const current = await this.getTopic(app, id)
    const set: Partial<typeof topics.$inferInsert> = {}
    if (input.name !== undefined) set.name = input.name
    if (input.description !== undefined) set.description = input.description
    if (input.default_subscription !== undefined) {
      set.defaultSubscription = input.default_subscription
    }
    if (input.visible !== undefined) set.visible = input.visible
    if (!Object.keys(set).length) return current
    try {
      const [t] = await this.db
        .update(topics)
        .set(set)
        .where(and(eq(topics.appId, app.id), eq(topics.id, current.id)))
        .returning()
      if (!t) throw notFound('Topic')
      return t
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(`A topic named ${input.name} already exists`)
      throw err
    }
  }

  async deleteTopic(app: App, id: string) {
    const current = await this.getTopic(app, id)
    await this.db.delete(topics).where(and(eq(topics.appId, app.id), eq(topics.id, current.id)))
  }

  /** Every topic of the app with whether the contact gets it. */
  async contactTopics(app: App, contact: Contact) {
    const rows = await this.db
      .select({ topic: topics, choice: contactTopics.subscribed })
      .from(topics)
      .leftJoin(
        contactTopics,
        and(eq(contactTopics.topicId, topics.id), eq(contactTopics.contactId, contact.id)),
      )
      .where(eq(topics.appId, app.id))
      .orderBy(asc(topics.createdAt))
    return rows.map((r) => ({
      ...serializeTopic(r.topic),
      subscribed: r.choice ?? r.topic.defaultSubscription === 'opt_in',
    }))
  }

  /**
   * Sets topic choices. Topics whose effective state changes are announced with one
   * `contact.subscribed` / `contact.unsubscribed` event each (scope `topic`).
   */
  async setContactTopics(
    app: App,
    contact: Contact,
    choices: { id: string; subscribed: boolean }[],
    ctx: ContactEventContext = {},
  ) {
    if (!choices.length) return
    const before = new Map((await this.contactTopics(app, contact)).map((t) => [t.id, t]))
    const ids = [...new Set(choices.map((c) => c.id))]
    const own = await this.db
      .select({ id: topics.id })
      .from(topics)
      .where(and(eq(topics.appId, app.id), inArray(topics.id, ids)))
    const known = new Set(own.map((t) => t.id))
    const unknown = ids.filter((id) => !known.has(id))
    if (unknown.length) {
      throw new ApiError(422, 'validation_error', `Unknown topic: ${unknown.join(', ')}`)
    }
    const last = new Map(choices.map((c) => [c.id, c.subscribed]))
    await this.db
      .insert(contactTopics)
      .values(
        [...last].map(([topicId, subscribed]) => ({ contactId: contact.id, topicId, subscribed })),
      )
      .onConflictDoUpdate({
        target: [contactTopics.contactId, contactTopics.topicId],
        set: { subscribed: sql`excluded.subscribed`, updatedAt: sql`now()` },
      })
    const joined: { id: string; name: string }[] = []
    const left: { id: string; name: string }[] = []
    for (const [id, subscribed] of last) {
      const was = before.get(id)
      if (!was || was.subscribed === subscribed) continue
      ;(subscribed ? joined : left).push({ id, name: was.name })
    }
    if (!joined.length && !left.length) return
    const data = serializeContact(contact)
    const extra = ctx.broadcastId ? { broadcast_id: ctx.broadcastId } : {}
    if (joined.length) {
      await recordAudienceEvents(this.db, app.id, 'contact.subscribed', [
        { ...data, scope: 'topic', topics: joined, ...extra },
      ])
    }
    if (left.length) {
      await recordAudienceEvents(this.db, app.id, 'contact.unsubscribed', [
        { ...data, scope: 'topic', topics: left, ...extra },
      ])
    }
  }

  async findContactByEmail(app: App, email: string): Promise<Contact | undefined> {
    const [c] = await this.db
      .select()
      .from(contacts)
      .where(and(eq(contacts.appId, app.id), eq(contacts.email, email.trim().toLowerCase())))
    return c
  }

  // segments

  async listSegments(app: App) {
    const rows = await this.db
      .select()
      .from(segments)
      .where(eq(segments.appId, app.id))
      .orderBy(asc(segments.createdAt))
    return Promise.all(rows.map(async (s) => serializeSegment(s, await this.countSegment(app, s))))
  }

  async getSegment(app: App, id: string): Promise<Segment> {
    const [s] = await this.db
      .select()
      .from(segments)
      .where(and(eq(segments.appId, app.id), eq(segments.id, idOnly(id, 'Segment'))))
    if (!s) throw notFound('Segment')
    return s
  }

  async countSegment(app: App, segment: Segment): Promise<number> {
    const [row] = await this.db
      .select({ n: count() })
      .from(contacts)
      .where(and(eq(contacts.appId, app.id), inSegment(segment)))
    return Number(row?.n ?? 0)
  }

  async createSegment(app: App, input: z.infer<typeof createSegmentSchema>) {
    const n = await this.db.$count(segments, eq(segments.appId, app.id))
    if (n >= MAX_SEGMENTS_PER_APP) {
      throw new ApiError(
        422,
        'too_many_segments',
        `At most ${MAX_SEGMENTS_PER_APP} segments per app`,
      )
    }
    try {
      const [s] = await this.db
        .insert(segments)
        .values({
          appId: app.id,
          name: input.name,
          description: input.description ?? null,
          filter: (input.filter as SegmentFilter | null | undefined) ?? null,
        })
        .returning()
      if (!s) throw new Error('insert returned no row')
      return s
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(`A segment named ${input.name} already exists`)
      throw err
    }
  }

  async updateSegment(app: App, id: string, input: z.infer<typeof updateSegmentSchema>) {
    const current = await this.getSegment(app, id)
    const set: Partial<typeof segments.$inferInsert> = {}
    if (input.name !== undefined) set.name = input.name
    if (input.description !== undefined) set.description = input.description
    if (input.filter !== undefined) set.filter = input.filter as SegmentFilter | null
    if (!Object.keys(set).length) return current
    try {
      const [s] = await this.db
        .update(segments)
        .set(set)
        .where(and(eq(segments.appId, app.id), eq(segments.id, current.id)))
        .returning()
      if (!s) throw notFound('Segment')
      return s
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(`A segment named ${input.name} already exists`)
      throw err
    }
  }

  async deleteSegment(app: App, id: string) {
    const current = await this.getSegment(app, id)
    await this.db
      .delete(segments)
      .where(and(eq(segments.appId, app.id), eq(segments.id, current.id)))
  }

  /** Adds contacts (ids or emails) by hand; unknown ones are returned. */
  async addToSegment(app: App, segment: Segment, refs: string[]) {
    const ids = refs.filter((r) => z.uuid().safeParse(r).success)
    const emails = refs.filter((r) => r.includes('@')).map((e) => e.toLowerCase())
    const found =
      ids.length || emails.length
        ? await this.db
            .select({ id: contacts.id, email: contacts.email })
            .from(contacts)
            .where(
              and(
                eq(contacts.appId, app.id),
                or(
                  ids.length ? inArray(contacts.id, ids) : undefined,
                  emails.length ? inArray(contacts.email, emails) : undefined,
                ),
              ),
            )
        : []
    if (found.length) {
      await this.db
        .insert(segmentContacts)
        .values(found.map((c) => ({ segmentId: segment.id, contactId: c.id })))
        .onConflictDoNothing()
    }
    const hit = new Set(found.flatMap((c) => [c.id, c.email]))
    return {
      added: found.length,
      not_found: refs.filter((r) => !hit.has(r.includes('@') ? r.toLowerCase() : r)),
    }
  }

  async removeFromSegment(app: App, segment: Segment, contact: Contact) {
    if (contact.appId !== app.id) throw notFound('Contact')
    await this.db
      .delete(segmentContacts)
      .where(
        and(eq(segmentContacts.segmentId, segment.id), eq(segmentContacts.contactId, contact.id)),
      )
  }

  /**
   * Contacts of the app that are in the segment (all contacts without one), and, when given,
   * subscribed to the topic. `onlySubscribed` leaves out unsubscribed, bounced and complained.
   */
  audienceWhere(
    app: App,
    opts: { segment?: Segment; topic?: Topic; onlySubscribed?: boolean },
  ): SQL {
    return and(
      eq(contacts.appId, app.id),
      opts.segment ? inSegment(opts.segment) : undefined,
      opts.topic ? topicSubscribed(opts.topic) : undefined,
      opts.onlySubscribed ? eq(contacts.status, 'subscribed') : undefined,
    ) as SQL
  }

  async listMembers(
    app: App,
    segment: Segment,
    opts: { limit: number; cursor?: string; status?: (typeof CONTACT_STATUSES)[number] },
  ) {
    const after = opts.cursor ? decodeCursor(opts.cursor) : null
    const rows = await this.db
      .select()
      .from(contacts)
      .where(
        and(
          this.audienceWhere(app, { segment }),
          opts.status ? eq(contacts.status, opts.status) : undefined,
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
      next_cursor:
        rows.length > opts.limit && last
          ? Buffer.from(`${last.createdAt.toISOString()}|${last.id}`).toString('base64url')
          : null,
    }
  }
}

function decodeCursor(raw: string) {
  const [at, id] = Buffer.from(raw, 'base64url').toString().split('|')
  const createdAt = new Date(at ?? '')
  if (!id || !z.uuid().safeParse(id).success || Number.isNaN(createdAt.getTime())) {
    throw new ApiError(400, 'validation_error', 'Invalid cursor')
  }
  return { createdAt, id }
}
