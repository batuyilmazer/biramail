import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { parseCsv, toCsv } from '../../lib/csv.js'
import { ApiError } from '../../lib/errors.js'
import { requireFeature } from '../../lib/features.js'
import { publicUrlSchema } from '../../lib/safe-http.js'
import { parseBody, parseWith } from '../../lib/validation.js'
import type { AudienceService } from '../../services/audiences.js'
import {
  CONTACT_STATUSES,
  type ContactService,
  createContactSchema,
  MAX_IMPORT_ROWS,
  serializeContact,
  updateContactSchema,
} from '../../services/contacts.js'
import type { SubscriptionService } from '../../services/subscriptions.js'
import type { AppEnv } from '../../types.js'

const ListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(200).optional(),
  status: z.enum(CONTACT_STATUSES).optional(),
  search: z.string().max(200).optional(),
})
const ImportQuery = z.object({ on_conflict: z.enum(['update', 'skip']).default('update') })
const ImportBody = z.object({
  contacts: z.array(z.unknown()).min(1).max(MAX_IMPORT_ROWS),
  on_conflict: z.enum(['update', 'skip']).optional(),
})
const TopicsBody = z.object({
  topics: z
    .array(z.object({ id: z.uuid(), subscribed: z.boolean() }))
    .min(1)
    .max(50),
})
/**
 * `double_opt_in`: the contact starts `pending` and gets a confirmation mail (decision B2:
 * optional through the API); its `topics` are joined on confirmation. `segments` are joined
 * right away.
 */
const CreateBody = createContactSchema.extend({
  double_opt_in: z.boolean().optional(),
  topics: z.array(z.uuid()).max(50).optional(),
  segments: z.array(z.uuid()).max(50).optional(),
  redirect_url: publicUrlSchema.optional(),
})
const ExportQuery = z.object({ format: z.enum(['csv', 'json']).default('csv') })

const MAX_IMPORT_BYTES = 10 * 1024 * 1024
const FIXED = ['email', 'first_name', 'last_name', 'language', 'unsubscribed'] as const
const TRUE = new Set(['1', 'true', 'yes', 'y', 'evet', 'x'])

/** CSV with a header row: the fixed columns, every other column becomes a property. */
function csvRows(text: string): unknown[] {
  const [header, ...rows] = parseCsv(text)
  if (!header) throw new ApiError(422, 'validation_error', 'The CSV file is empty')
  const cols = header.map((h) =>
    h
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_'),
  )
  if (!cols.includes('email')) {
    throw new ApiError(422, 'validation_error', 'The CSV file needs an "email" column')
  }
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new ApiError(422, 'too_many_rows', `At most ${MAX_IMPORT_ROWS} rows per import`)
  }
  return rows.map((r) => {
    const out: Record<string, unknown> = {}
    const properties: Record<string, string> = {}
    cols.forEach((col, i) => {
      const value = (r[i] ?? '').trim()
      if (value === '') return
      if (col === 'unsubscribed') out.unsubscribed = TRUE.has(value.toLowerCase())
      else if ((FIXED as readonly string[]).includes(col)) out[col] = value
      else if (col) properties[col] = value
    })
    if (Object.keys(properties).length) out.properties = properties
    return out
  })
}

/** `/v1/contacts`: the people an app sends broadcasts to. */
export function v1ContactRoutes(
  service: ContactService,
  audiences: AudienceService,
  subscriptions: SubscriptionService,
) {
  const importLimit = bodyLimit({
    maxSize: MAX_IMPORT_BYTES,
    onError: () => {
      throw new ApiError(
        413,
        'payload_too_large',
        `Imports are limited to ${MAX_IMPORT_BYTES} bytes`,
      )
    },
  })
  return (
    new Hono<AppEnv>()
      .use(requireFeature('audiences'))
      .get('/', async (c) => {
        const q = parseWith(ListQuery, c.req.query())
        return c.json({ object: 'list', ...(await service.list(c.get('app'), q)) })
      })
      .post('/', async (c) => {
        const { double_opt_in, topics, segments, redirect_url, ...fields } = await parseBody(
          c,
          CreateBody,
        )
        const app = c.get('app')
        const pending = double_opt_in === true && !fields.unsubscribed
        for (const id of segments ?? []) await audiences.getSegment(app, id)
        if (topics?.length) {
          const own = new Set((await audiences.listTopics(app)).map((t) => t.id))
          const unknown = topics.filter((id) => !own.has(id))
          if (unknown.length) {
            throw new ApiError(422, 'validation_error', `Unknown topic: ${unknown.join(', ')}`)
          }
        }
        const contact = await service.create(app, fields, 'api', { pending })
        // Segment membership alone sends nothing (pending contacts get no broadcasts).
        for (const id of segments ?? []) {
          await audiences.addToSegment(app, await audiences.getSegment(app, id), [contact.id])
        }
        let confirmationEmailId: string | null = null
        if (pending && contact.status === 'pending') {
          confirmationEmailId = await subscriptions.sendConfirmation(app, contact, {
            topicIds: topics,
            redirectUrl: redirect_url ?? null,
          })
        } else if (!pending && topics?.length) {
          await audiences.setContactTopics(
            app,
            contact,
            topics.map((id) => ({ id, subscribed: true })),
          )
        }
        return c.json(
          {
            contact: serializeContact(await service.get(app, contact.id)),
            ...(pending ? { confirmation_email_id: confirmationEmailId } : {}),
          },
          201,
        )
      })
      // JSON `{ contacts: [...] }` or a CSV file (`Content-Type: text/csv`).
      .post('/import', importLimit, async (c) => {
        const type = c.req.header('content-type') ?? ''
        let rows: unknown[]
        let onConflict: 'update' | 'skip'
        if (/^text\/(csv|plain)/i.test(type)) {
          rows = csvRows(await c.req.text())
          onConflict = parseWith(ImportQuery, c.req.query()).on_conflict
        } else {
          const body = await parseBody(c, ImportBody)
          rows = body.contacts
          onConflict = body.on_conflict ?? parseWith(ImportQuery, c.req.query()).on_conflict
        }
        return c.json(await service.import(c.get('app'), rows, { onConflict }))
      })
      .get('/export', async (c) => {
        const { format } = parseWith(ExportQuery, c.req.query())
        const all = (await service.all(c.get('app'))).map(serializeContact)
        const stamp = new Date().toISOString().slice(0, 10)
        c.header('content-disposition', `attachment; filename="contacts-${stamp}.${format}"`)
        if (format === 'json') return c.json({ object: 'list', data: all })
        const keys = [...new Set(all.flatMap((x) => Object.keys(x.properties)))].sort()
        const csv = toCsv([
          [
            'email',
            'first_name',
            'last_name',
            'language',
            'status',
            'source',
            'created_at',
            ...keys,
          ],
          ...all.map((x) => [
            x.email,
            x.first_name,
            x.last_name,
            x.language,
            x.status,
            x.source,
            x.created_at,
            ...keys.map((k) => x.properties[k]),
          ]),
        ])
        c.header('content-type', 'text/csv; charset=utf-8')
        return c.body(csv)
      })
      .get('/stats', async (c) => c.json(await service.stats(c.get('app'))))
      .get('/:ref', async (c) =>
        c.json({ contact: serializeContact(await service.get(c.get('app'), c.req.param('ref'))) }),
      )
      .patch('/:ref', async (c) => {
        const body = await parseBody(c, updateContactSchema)
        const contact = await service.update(c.get('app'), c.req.param('ref'), body)
        return c.json({ contact: serializeContact(contact) })
      })
      .get('/:ref/topics', async (c) => {
        const contact = await service.get(c.get('app'), c.req.param('ref'))
        return c.json({
          object: 'list',
          data: await audiences.contactTopics(c.get('app'), contact),
        })
      })
      .patch('/:ref/topics', async (c) => {
        const body = await parseBody(c, TopicsBody)
        const contact = await service.get(c.get('app'), c.req.param('ref'))
        await audiences.setContactTopics(c.get('app'), contact, body.topics)
        return c.json({
          object: 'list',
          data: await audiences.contactTopics(c.get('app'), contact),
        })
      })
      .delete('/:ref', async (c) => {
        await service.delete(c.get('app'), c.req.param('ref'))
        return c.body(null, 204)
      })
  )
}
