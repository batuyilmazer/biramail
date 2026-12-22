import { and, count, eq, gte, isNull, sum } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import type { Db } from '../../db/client.js'
import { type App, apiKeys, emailEvents, mailAccounts } from '../../db/schema.js'
import { baseDomain } from '../../lib/base-domain.js'
import { probeSubdomain } from '../../lib/dns-check.js'
import { notFound } from '../../lib/errors.js'
import { featurePatchSchema } from '../../lib/features.js'
import { permissions, presets } from '../../lib/scopes.js'
import { appSlugSchema } from '../../lib/slug.js'
import { parseBody, parseWith } from '../../lib/validation.js'
import { dkimTxt, signingKey } from '../../outbound/dkim.js'
import { countRecipientsLast24h } from '../../outbound/queue.js'
import { serializeAccount } from '../../services/accounts.js'
import { type AppService, serializeApp, serializeKey } from '../../services/apps.js'
import { type DomainResolver, systemResolver } from '../../services/domains.js'
import type { AppEnv } from '../../types.js'

const nameSchema = z.string().trim().min(1).max(100)
const maxAccountsSchema = z.number().int().min(0).max(1_000_000).nullable()
const dailyLimitSchema = z.number().int().min(0).max(1_000_000)
/** Bytes; 1 MiB to 10 TiB. null falls back to the default. */
const bytesSchema = z
  .number()
  .int()
  .min(1024 ** 2)
  .max(10 * 1024 ** 4)
  .nullable()
const QuotaBody = z.object({ quota_bytes: bytesSchema })
/** Default open / click tracking of the app's send API calls (decision Y5: off). */
const trackingSchema = z.object({ opens: z.boolean().optional(), clicks: z.boolean().optional() })
const CreateAppBody = z.object({
  slug: appSlugSchema,
  name: nameSchema,
  features: featurePatchSchema.optional(),
  max_accounts: maxAccountsSchema.optional(),
  daily_send_limit: dailyLimitSchema.optional(),
  default_quota_bytes: bytesSchema.optional(),
  max_storage_bytes: bytesSchema.optional(),
  tracking: trackingSchema.optional(),
})
const UpdateAppBody = z
  .object({
    name: nameSchema.optional(),
    status: z.enum(['active', 'suspended']).optional(),
    daily_send_limit: dailyLimitSchema.optional(),
    broadcast_share: z.number().int().min(0).max(100).optional(),
    base_domain_access: z.boolean().optional(),
    features: featurePatchSchema.optional(),
    max_accounts: maxAccountsSchema.optional(),
    default_quota_bytes: bytesSchema.optional(),
    max_storage_bytes: bytesSchema.optional(),
    tracking: trackingSchema.optional(),
  })
  .refine(
    (b) =>
      Object.entries(b).some(([k, v]) =>
        k === 'tracking'
          ? b.tracking?.opens !== undefined || b.tracking?.clicks !== undefined
          : v !== undefined,
      ),
    'nothing to update',
  )

const CreateKeyBody = z.object({ name: nameSchema, permissions }).strict()
const PauseBody = z.object({ reason: z.string().trim().min(1).max(500).optional() })
const IdParam = z.uuid()

export async function appUsage(db: Db, app: App) {
  const [[accounts], [keys], [deliveries], sent] = await Promise.all([
    db
      .select({ n: count(), bytes: sum(mailAccounts.usedBytes) })
      .from(mailAccounts)
      .where(eq(mailAccounts.appId, app.id)),
    db
      .select({ n: count() })
      .from(apiKeys)
      .where(and(eq(apiKeys.appId, app.id), isNull(apiKeys.revokedAt))),
    db
      .select({ n: count() })
      .from(emailEvents)
      .where(
        and(
          eq(emailEvents.appId, app.id),
          eq(emailEvents.type, 'delivered'),
          gte(emailEvents.createdAt, new Date(Date.now() - 86400000)),
        ),
      ),
    countRecipientsLast24h(db, app.id),
  ])
  return {
    accounts: accounts?.n ?? 0,
    used_bytes: Number(accounts?.bytes ?? 0),
    active_keys: keys?.n ?? 0,
    delivered: deliveries?.n ?? 0,
    sent,
  }
}

/**
 * DNS records the app's mail domain needs; creates its DKIM key on first use.
 * `<slug>.<base>` apps are signed with the base key (d=<base>) and inherit the base domain's
 * DMARC; a wildcard MX + SPF on `*.<base>` covers every such app at once.
 */
export async function appDnsRecords(
  db: Db,
  app: App,
  mxHost: string,
  resolver: DomainResolver = systemResolver,
) {
  const d = app.mailDomain
  const key = await signingKey(db, app, d)
  const base = baseDomain()
  const records = [
    { type: 'MX', name: d, value: mxHost, priority: 10 },
    { type: 'TXT', name: d, value: 'v=spf1 mx ~all' },
    { type: 'TXT', name: `${key.selector}._domainkey.${key.domain}`, value: dkimTxt(key) },
  ]
  if (key.domain === d) {
    records.push({
      type: 'TXT',
      name: `_dmarc.${d}`,
      value: 'v=DMARC1; p=none; adkim=s; aspf=r',
    })
  }
  const onBase = Boolean(base && d !== base && d.endsWith(`.${base}`))
  return {
    records,
    /** Live DNS of a <slug>.<base> domain: whether the wildcard really covers it. */
    live: onBase ? await probeSubdomain(d, mxHost, resolver) : null,
    wildcard:
      base && d !== base && d.endsWith(`.${base}`)
        ? [
            { type: 'MX', name: `*.${base}`, value: mxHost, priority: 10 },
            { type: 'TXT', name: `*.${base}`, value: 'v=spf1 mx ~all' },
          ]
        : [],
  }
}

export function adminAppRoutes(
  apps: AppService,
  db: Db,
  mxHost: string,
  resolver: DomainResolver = systemResolver,
) {
  const id = (raw: string | undefined) => parseWith(IdParam, raw)

  return (
    new Hono<AppEnv>()
      .post('/', async (c) => {
        const body = await parseBody(c, CreateAppBody)
        const app = await apps.create({
          slug: body.slug,
          name: body.name,
          features: body.features,
          maxAccounts: body.max_accounts,
          dailySendLimit: body.daily_send_limit,
          defaultQuotaBytes: body.default_quota_bytes,
          maxStorageBytes: body.max_storage_bytes,
          trackOpens: body.tracking?.opens,
          trackClicks: body.tracking?.clicks,
        })
        return c.json({ app: serializeApp(app) }, 201)
      })
      .get('/', async (c) => c.json({ apps: (await apps.list()).map(serializeApp) }))
      .get('/:id', async (c) =>
        c.json({ app: serializeApp(await apps.get(id(c.req.param('id')))) }),
      )
      .patch('/:id', async (c) => {
        const body = await parseBody(c, UpdateAppBody)
        const app = await apps.update(id(c.req.param('id')), {
          name: body.name,
          status: body.status,
          dailySendLimit: body.daily_send_limit,
          broadcastShare: body.broadcast_share,
          baseDomainAccess: body.base_domain_access,
          features: body.features,
          maxAccounts: body.max_accounts,
          defaultQuotaBytes: body.default_quota_bytes,
          maxStorageBytes: body.max_storage_bytes,
          trackOpens: body.tracking?.opens,
          trackClicks: body.tracking?.clicks,
        })
        return c.json({ app: serializeApp(app) })
      })
      // Only the admin sets an account's quota; apps see it on GET /v1/accounts/:id.
      .put('/:id/accounts/:accountId/quota', async (c) => {
        const body = await parseBody(c, QuotaBody)
        const app = await apps.get(id(c.req.param('id')))
        const [row] = await db
          .update(mailAccounts)
          .set({ quotaBytes: body.quota_bytes, updatedAt: new Date() })
          .where(
            and(eq(mailAccounts.id, id(c.req.param('accountId'))), eq(mailAccounts.appId, app.id)),
          )
          .returning()
        if (!row) throw notFound('Account')
        return c.json({ account: serializeAccount(row, app) })
      })
      .post('/:id/pause', async (c) => {
        const body = await parseBody(c, PauseBody)
        const app = await apps.pauseSending(
          id(c.req.param('id')),
          `admin: ${body.reason ?? 'paused by admin'}`,
        )
        return c.json({ app: serializeApp(app) })
      })
      .post('/:id/resume', async (c) => {
        const app = await apps.resumeSending(id(c.req.param('id')))
        return c.json({ app: serializeApp(app) })
      })
      .get('/:id/usage', async (c) =>
        c.json(await appUsage(db, await apps.get(id(c.req.param('id'))))),
      )
      .get('/:id/dns', async (c) =>
        c.json(await appDnsRecords(db, await apps.get(id(c.req.param('id'))), mxHost, resolver)),
      )
      .post('/:id/keys', async (c) => {
        const body = await parseBody(c, CreateKeyBody)
        const { key, record } = await apps.createKey(
          id(c.req.param('id')),
          body.name,
          body.permissions,
        )
        // The plain key is returned exactly once.
        return c.json({ api_key: { ...serializeKey(record), key } }, 201)
      })
      .get('/:id/keys', async (c) =>
        c.json({
          presets,
          api_keys: (await apps.listKeys(id(c.req.param('id')))).map(serializeKey),
        }),
      )
      .delete('/:id/keys/:keyId', async (c) => {
        const record = await apps.revokeKey(id(c.req.param('id')), id(c.req.param('keyId')))
        return c.json({ api_key: serializeKey(record) })
      })
  )
}
