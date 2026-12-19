import { and, count, desc, eq, gte, ilike, isNull, lt, or, type SQL, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import type { Db } from '../../db/client.js'
import {
  apps,
  logEvents,
  mailAccounts,
  messages,
  outboundMessages,
  outboundRecipients,
  suppressions,
} from '../../db/schema.js'
import { ApiError } from '../../lib/errors.js'
import { parseWith } from '../../lib/validation.js'
import type { BlocklistStatus } from '../../outbound/blocklist.js'
import { recordEmailEvents } from '../../webhooks/events.js'

const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`

const AccountQuery = z.object({
  app_id: z.uuid().optional(),
  q: z.string().trim().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
})

const OutboundQuery = z.object({
  app_id: z.uuid().optional(),
  status: z
    .enum(['queued', 'delivered', 'bounced', 'suppressed', 'canceled', 'expired'])
    .optional(),
  q: z.string().trim().min(1).max(200).optional(),
  /** Cursor: `next_before` of the previous page (ISO time of the last row). */
  before: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
})

const RetryAllQuery = z.object({
  app_id: z.uuid().optional(),
  domain: z.string().trim().toLowerCase().min(1).max(253).optional(),
})

const SuppressionQuery = z.object({
  app_id: z.uuid().optional(),
  q: z.string().trim().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
})

/**
 * Read-mostly operator views across all apps, for the admin panel:
 * `GET /admin/overview`, `/admin/accounts`, `/admin/outbound`, `/admin/suppressions`,
 * `DELETE /admin/suppressions/:appId/:address`, queue actions
 * (`POST /admin/outbound/:id/retry|cancel`, `POST /admin/outbound/retry`) and
 * `GET /admin/blocklists`.
 */
export function adminOverviewRoutes(db: Db, blocklists?: { status(): BlocklistStatus | null }) {
  /** A queued recipient that no worker holds right now (404/409 otherwise). */
  const idleQueued = async (id: string) => {
    const [r] = await db.select().from(outboundRecipients).where(eq(outboundRecipients.id, id))
    if (!r) throw new ApiError(404, 'not_found', 'Recipient not found')
    if (r.status !== 'queued') {
      throw new ApiError(409, 'not_queued', `Recipient is ${r.status}, not queued`)
    }
    if (r.lockedUntil && r.lockedUntil > new Date()) {
      throw new ApiError(409, 'in_progress', 'Delivery is in progress; try again shortly')
    }
    return r
  }
  const notLocked = or(
    isNull(outboundRecipients.lockedUntil),
    lt(outboundRecipients.lockedUntil, sql`now()`),
  ) as SQL
  return new Hono()
    .get('/blocklists', (c) =>
      c.json({ enabled: Boolean(blocklists), status: blocklists?.status() ?? null }),
    )
    .post('/outbound/retry', async (c) => {
      // Deferred recipients (tried at least once, so never a scheduled one) of an app or a
      // domain are tried on the worker's next tick.
      const q = parseWith(RetryAllQuery, c.req.query())
      const where: SQL[] = [eq(outboundRecipients.status, 'queued'), notLocked]
      if (q.domain) where.push(eq(outboundRecipients.domain, q.domain))
      if (q.app_id) {
        where.push(
          sql`${outboundRecipients.messageId} in (select ${outboundMessages.id} from ${outboundMessages} where ${outboundMessages.appId} = ${q.app_id})`,
        )
      }
      const rows = await db
        .update(outboundRecipients)
        .set({ nextAttemptAt: new Date(), updatedAt: new Date() })
        .where(and(...where, sql`${outboundRecipients.attempts} > 0`))
        .returning({ id: outboundRecipients.id })
      return c.json({ retried: rows.length })
    })
    .post('/outbound/:id/retry', async (c) => {
      const r = await idleQueued(parseWith(z.uuid(), c.req.param('id')))
      await db
        .update(outboundRecipients)
        .set({ nextAttemptAt: new Date(), updatedAt: new Date() })
        .where(and(eq(outboundRecipients.id, r.id), eq(outboundRecipients.status, 'queued')))
      return c.json({ id: r.id, status: 'queued', next_attempt_at: new Date().toISOString() })
    })
    .post('/outbound/:id/cancel', async (c) => {
      const r = await idleQueued(parseWith(z.uuid(), c.req.param('id')))
      const [message] = await db
        .select({ appId: outboundMessages.appId })
        .from(outboundMessages)
        .where(eq(outboundMessages.id, r.messageId))
      const done = await db.transaction(async (tx) => {
        const rows = await tx
          .update(outboundRecipients)
          .set({
            status: 'canceled',
            updatedAt: new Date(),
            lastResponse: 'Canceled by the operator',
          })
          .where(
            and(
              eq(outboundRecipients.id, r.id),
              eq(outboundRecipients.status, 'queued'),
              notLocked,
            ),
          )
          .returning({ address: outboundRecipients.address })
        if (rows.length && message) {
          await recordEmailEvents(tx, [
            {
              appId: message.appId,
              messageId: r.messageId,
              recipient: r.address,
              type: 'canceled',
            },
          ])
        }
        return rows.length > 0
      })
      if (!done) throw new ApiError(409, 'in_progress', 'Delivery started; try again shortly')
      return c.json({ id: r.id, status: 'canceled' })
    })
    .get('/overview', async (c) => {
      const since = new Date(Date.now() - 86_400_000)
      const [
        appRows,
        [accountRow],
        [messageRow],
        outbound,
        [queuedRow],
        [suppressionRow],
        logRows,
      ] = await Promise.all([
        db
          .select({
            status: apps.status,
            paused: sql<boolean>`${apps.sendingPausedAt} is not null`,
          })
          .from(apps),
        db.select({ n: count() }).from(mailAccounts),
        db
          .select({ n: count(), bytes: sql<string>`coalesce(sum(${messages.size}), 0)::text` })
          .from(messages),
        db
          .select({ status: outboundRecipients.status, n: count() })
          .from(outboundRecipients)
          .where(gte(outboundRecipients.updatedAt, since))
          .groupBy(outboundRecipients.status),
        db
          .select({ n: count() })
          .from(outboundRecipients)
          .where(eq(outboundRecipients.status, 'queued')),
        db.select({ n: count() }).from(suppressions),
        db
          .select({ level: logEvents.level, n: count() })
          .from(logEvents)
          .where(gte(logEvents.time, since))
          .groupBy(logEvents.level),
      ])
      return c.json({
        apps: {
          total: appRows.length,
          suspended: appRows.filter((a) => a.status !== 'active').length,
          sending_paused: appRows.filter((a) => a.paused).length,
        },
        accounts: accountRow?.n ?? 0,
        messages: { count: messageRow?.n ?? 0, bytes: Number(messageRow?.bytes ?? 0) },
        outbound_24h: Object.fromEntries(outbound.map((r) => [r.status, r.n])),
        outbound_queued: queuedRow?.n ?? 0,
        suppressions: suppressionRow?.n ?? 0,
        logs_24h: Object.fromEntries(logRows.map((r) => [r.level, r.n])),
      })
    })
    .get('/accounts', async (c) => {
      const q = parseWith(AccountQuery, c.req.query())
      const where: SQL[] = []
      if (q.app_id) where.push(eq(mailAccounts.appId, q.app_id))
      if (q.q) where.push(ilike(mailAccounts.address, likePattern(q.q)))
      const rows = await db
        .select({
          id: mailAccounts.id,
          app_id: mailAccounts.appId,
          app_slug: apps.slug,
          address: mailAccounts.address,
          display_name: mailAccounts.displayName,
          forward_to: mailAccounts.forwardTo,
          forward_keep_copy: mailAccounts.forwardKeepCopy,
          created_at: mailAccounts.createdAt,
          messages: sql<number>`(select count(*)::int from ${messages} where ${messages.accountId} = ${mailAccounts.id})`,
        })
        .from(mailAccounts)
        .innerJoin(apps, eq(apps.id, mailAccounts.appId))
        .where(and(...where))
        .orderBy(mailAccounts.address)
        .limit(q.limit)
      return c.json({ accounts: rows })
    })
    .get('/outbound', async (c) => {
      const q = parseWith(OutboundQuery, c.req.query())
      const where: SQL[] = []
      if (q.app_id) where.push(eq(outboundMessages.appId, q.app_id))
      if (q.status) where.push(eq(outboundRecipients.status, q.status))
      if (q.before) where.push(lt(outboundMessages.createdAt, new Date(q.before)))
      if (q.q) {
        const p = likePattern(q.q)
        where.push(
          or(
            ilike(outboundRecipients.address, p),
            ilike(outboundMessages.mailFrom, p),
            ilike(outboundMessages.subject, p),
          ) as SQL,
        )
      }
      const rows = await db
        .select({
          id: outboundRecipients.id,
          message_id: outboundMessages.id,
          app_id: outboundMessages.appId,
          app_slug: apps.slug,
          created_at: outboundMessages.createdAt,
          from: outboundMessages.mailFrom,
          subject: outboundMessages.subject,
          to: outboundRecipients.address,
          status: outboundRecipients.status,
          attempts: outboundRecipients.attempts,
          next_attempt_at: outboundRecipients.nextAttemptAt,
          last_response: outboundRecipients.lastResponse,
          mx: outboundRecipients.mxHost,
          updated_at: outboundRecipients.updatedAt,
        })
        .from(outboundRecipients)
        .innerJoin(outboundMessages, eq(outboundMessages.id, outboundRecipients.messageId))
        .innerJoin(apps, eq(apps.id, outboundMessages.appId))
        .where(and(...where))
        .orderBy(desc(outboundMessages.createdAt))
        .limit(q.limit)
      const last = rows[rows.length - 1]
      return c.json({
        outbound: rows,
        next_before: rows.length === q.limit && last ? last.created_at.toISOString() : null,
      })
    })
    .get('/suppressions', async (c) => {
      const q = parseWith(SuppressionQuery, c.req.query())
      const where: SQL[] = []
      if (q.app_id) where.push(eq(suppressions.appId, q.app_id))
      if (q.q) where.push(ilike(suppressions.address, likePattern(q.q)))
      const rows = await db
        .select({
          app_id: suppressions.appId,
          app_slug: apps.slug,
          address: suppressions.address,
          reason: suppressions.reason,
          detail: suppressions.detail,
          created_at: suppressions.createdAt,
        })
        .from(suppressions)
        .innerJoin(apps, eq(apps.id, suppressions.appId))
        .where(and(...where))
        .orderBy(desc(suppressions.createdAt))
        .limit(q.limit)
      return c.json({ suppressions: rows })
    })
    .delete('/suppressions/:appId/:address', async (c) => {
      const appId = parseWith(z.uuid(), c.req.param('appId'))
      const address = c.req.param('address').toLowerCase()
      const gone = await db
        .delete(suppressions)
        .where(and(eq(suppressions.appId, appId), eq(suppressions.address, address)))
        .returning({ address: suppressions.address })
      if (gone.length === 0) throw new ApiError(404, 'not_found', 'Suppression not found')
      return c.body(null, 204)
    })
}
