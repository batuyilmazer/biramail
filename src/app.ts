import { createHmac } from 'node:crypto'
import { asc, inArray, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { AdminSessions, GuestSessions, SessionRevocations } from './admin/session.js'
import type { Alerter } from './alerts/alerter.js'
import { AudienceTokens } from './audiences/tokens.js'
import type { Config } from './config.js'
import type { Db, Listen } from './db/client.js'
import { mailAccounts } from './db/schema.js'
import { t, tf } from './i18n/index.js'
import { AccountAuthenticator } from './jmap/auth.js'
import { setBaseDomain } from './lib/base-domain.js'
import { brandName } from './lib/brand.js'
import { ApiError } from './lib/errors.js'
import { TLS_REPORT_LOCAL_PART } from './lib/local-part.js'
import type { Logger } from './lib/logger.js'
import { parseWith } from './lib/validation.js'
import { mcpRoutes } from './mcp/server.js'
import { adminAuth, appAuth } from './middleware/auth.js'
import { bodyLimits } from './middleware/body-limits.js'
import { sameOriginPosts } from './middleware/same-origin.js'
import { strictTransport } from './middleware/strict-transport.js'
import type { BlocklistStatus } from './outbound/blocklist.js'
import { OutboundQueue, type OutboundScanOptions } from './outbound/queue.js'
import type { Throttle } from './outbound/throttle.js'
import { adminAppRoutes } from './routes/admin/apps.js'
import { adminFeedbackRoutes } from './routes/admin/feedback.js'
import { adminLogRoutes } from './routes/admin/logs.js'
import { adminOverviewRoutes } from './routes/admin/overview.js'
import { adminPassRoutes } from './routes/admin/passes.js'
import { adminReportRoutes } from './routes/admin/reports.js'
import { adminSetupRoutes } from './routes/admin/setup.js'
import { adminUiRoutes } from './routes/admin/ui.js'
import { adminWarmupRoutes } from './routes/admin/warmup.js'
import { clientConfigRoutes } from './routes/client-config.js'
import { consoleRoutes, type LoginLinks } from './routes/console.js'
import { consoleApiRoutes } from './routes/console-api.js'
import { mountDav } from './routes/dav.js'
import { jmapRoutes } from './routes/jmap.js'
import { consoleOAuthRoutes, oauthRoutes } from './routes/oauth.js'
import { subscribeRoutes } from './routes/subscribe.js'
import { trackingRoutes } from './routes/tracking.js'
import { unsubscribeRoutes } from './routes/unsubscribe.js'
import { v1AccountSettingsRoutes } from './routes/v1/account-settings.js'
import { v1AccountRoutes } from './routes/v1/accounts.js'
import { v1AddressRoutes } from './routes/v1/addresses.js'
import { v1AppRoutes } from './routes/v1/app.js'
import { v1SegmentRoutes, v1TopicRoutes } from './routes/v1/audiences.js'
import { v1BroadcastRoutes } from './routes/v1/broadcasts.js'
import { v1CatchAllRoutes } from './routes/v1/catch-all.js'
import { v1ContactRoutes } from './routes/v1/contacts.js'
import { v1DomainRoutes } from './routes/v1/domains.js'
import { v1EmailRoutes } from './routes/v1/emails.js'
import { v1FormRoutes } from './routes/v1/forms.js'
import { v1InviteRoutes, v1SignupRoutes } from './routes/v1/invites.js'
import { v1MagicLinkRoutes } from './routes/v1/magic-links.js'
import { v1MessageRoutes } from './routes/v1/messages.js'
import { v1TemplateRoutes } from './routes/v1/templates.js'
import { v1WarmupRoutes } from './routes/v1/warmup.js'
import { v1WebhookRoutes } from './routes/v1/webhooks.js'
import { AccountService } from './services/accounts.js'
import { AppService } from './services/apps.js'
import { AudienceService } from './services/audiences.js'
import { BaseAddressService } from './services/base-addresses.js'
import { BroadcastService } from './services/broadcasts.js'
import { CatchAllService } from './services/catch-all.js'
import { ContactService } from './services/contacts.js'
import { type DomainResolver, DomainService, systemResolver } from './services/domains.js'
import { EmailService } from './services/emails.js'
import { InviteService } from './services/invites.js'
import { MagicLinkService } from './services/magic-links.js'
import { MailActions } from './services/mail-actions.js'
import { MessageStore } from './services/messages.js'
import { OAuthService, serializeGrant } from './services/oauth.js'
import { PassTokenService } from './services/pass-tokens.js'
import { PassService, passFeatures } from './services/passes.js'
import { ReportService } from './services/reports.js'
import { SecretReveals } from './services/secret-reveals.js'
import { SetupService } from './services/setup.js'
import { SubscriptionService } from './services/subscriptions.js'
import { TemplateService } from './services/templates.js'
import { WarmupService } from './services/warmup.js'
import { WebhookService } from './services/webhooks.js'
import type { BlobStore } from './store/blobs.js'
import { TrackingTokens } from './tracking/tracking.js'
import type { AppEnv } from './types.js'
import { UnsubscribeTokens } from './unsubscribe/token.js'

export interface AppDeps {
  db: Db
  config: Pick<Config, 'ADMIN_TOKEN' | 'MAIL_BASE_DOMAIN' | 'MAX_MESSAGE_BYTES' | 'SMTP_HOSTNAME'> &
    Partial<
      Pick<
        Config,
        | 'FORWARD_MAX_TARGETS'
        | 'LINK_SECRET'
        | 'PUBLIC_API_URL'
        | 'BASE_DOMAIN_APP'
        | 'MAIL_CLIENT_HOST'
        | 'MTA_STS_MODE'
        | 'MTA_STS_MAX_AGE'
        | 'POP3_PORT'
        | 'POP3S_PORT'
      >
    >
  logger: Logger
  blobs: BlobStore
  /** Postgres LISTEN, for JMAP push. */
  listen?: Listen
  /** DNS lookups for custom domain verification (tests replace it). */
  resolver?: DomainResolver
  /** Mailbox logins; index.ts shares one with SMTP, IMAP and POP3 so failures add up. */
  mailboxAuth?: AccountAuthenticator
  /** Rspamd scan of outgoing mail. */
  outboundScan?: OutboundScanOptions
  /** MCP OAuth state (tests replace the CIMD fetcher through it). */
  oauthService?: OAuthService
  /** IP warm-up settings (index.ts builds it, seeded from env, and shares it with the throttle). */
  warmup?: WarmupService
  /** The delivery worker's throttle, for the panel's list of paused receivers. */
  throttle?: Throttle
  /** Operator alerts, for the panel's test button (absent in tests that do not need it). */
  alerter?: Alerter & { channels(): string[] }
  /** Blocklist monitor, for the panel's blocklist card (absent without OUTBOUND_IPS). */
  blocklists?: { status(): BlocklistStatus | null }
  /** Background jobs created by the app; filled in by createApp (index.ts starts them, tests tick them). */
  jobs?: { broadcasts?: BroadcastService }
}

/** Where TLS reports for our domains go: our report sink address and the HTTPS endpoint. */
export const tlsRptRua = (baseDomain: string, publicApiUrl: string) =>
  `mailto:${TLS_REPORT_LOCAL_PART}@${baseDomain},${publicApiUrl}/tlsrpt`

export function createApp({
  db,
  config,
  logger,
  blobs,
  listen,
  resolver,
  mailboxAuth = new AccountAuthenticator(db),
  outboundScan,
  oauthService,
  jobs,
  warmup: warmupDep,
  throttle,
  blocklists,
  alerter,
}: AppDeps) {
  setBaseDomain(config.MAIL_BASE_DOMAIN)
  const apps = new AppService(db, config.MAIL_BASE_DOMAIN, config.BASE_DOMAIN_APP)
  const store = new MessageStore(db, blobs)
  const accounts = new AccountService(db, store)
  const queue = new OutboundQueue(db, blobs, outboundScan)
  const linkSecret = config.LINK_SECRET ?? config.ADMIN_TOKEN
  const unsubscribeTokens = new UnsubscribeTokens(
    createHmac('sha256', linkSecret).update('unsubscribe').digest('hex'),
  )
  const publicApiUrl = config.PUBLIC_API_URL ?? `https://api.${config.MAIL_BASE_DOMAIN}`
  const reveals = new SecretReveals()
  const trackingTokens = new TrackingTokens(
    createHmac('sha256', linkSecret).update('tracking').digest('hex'),
  )
  const emails = new EmailService(
    db,
    queue,
    store,
    logger,
    undefined,
    { tokens: unsubscribeTokens, baseUrl: publicApiUrl },
    { tokens: trackingTokens, baseUrl: publicApiUrl },
  )
  const invites = new InviteService(db, accounts, { emails, queue })
  const inviteRoutes = v1InviteRoutes(invites)
  const warmup = warmupDep ?? new WarmupService(db)
  const app = new Hono<AppEnv>()

  app.use('*', async (c, next) => {
    const start = performance.now()
    await next()
    logger.info('request', {
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      duration_ms: Math.round(performance.now() - start),
      app_id: c.var.app?.id,
    })
  })

  app.use('*', strictTransport)
  app.use('*', bodyLimits(config.MAX_MESSAGE_BYTES))
  // Before every console route, the OAuth consent page included.
  app.use('/console/*', sameOriginPosts)

  app.get('/health', (c) => c.json({ status: 'ok' }))
  app.get('/health/ready', async (c) => {
    await db.execute(sql`select 1`)
    return c.json({ status: 'ok' })
  })

  // Tenant routers, shared by the API (/v1, as the API key's app) and the admin panel
  // (/admin/apps/:appId/v1, as any app).
  const accountRoutes = v1AccountRoutes(accounts, {
    maxForwardTargets: config.FORWARD_MAX_TARGETS,
  })
  const messageRoutes = v1MessageRoutes(
    accounts,
    store,
    config.MAX_MESSAGE_BYTES,
    new MailActions(store, emails),
  )
  const accountSettingsRoutes = v1AccountSettingsRoutes(accounts, db)
  const domains = new DomainService(db, {
    mailBaseDomain: config.MAIL_BASE_DOMAIN,
    mxHost: config.SMTP_HOSTNAME ?? config.MAIL_BASE_DOMAIN,
    resolver,
    clientHost: config.MAIL_CLIENT_HOST,
    apiHost: new URL(publicApiUrl).hostname,
    tlsRptRua: tlsRptRua(config.MAIL_BASE_DOMAIN, publicApiUrl),
    pop3: (config.POP3_PORT ?? 0) > 0 || (config.POP3S_PORT ?? 0) > 0,
  })
  const webhookService = new WebhookService(db)
  const baseAddresses = new BaseAddressService(db)
  const domainRoutes = v1DomainRoutes(domains)
  const webhookRoutes = v1WebhookRoutes(webhookService)
  const addressRoutes = v1AddressRoutes(baseAddresses)
  const catchAllRoutes = v1CatchAllRoutes(new CatchAllService(db))
  const templates = new TemplateService(db)
  const emailRoutes = v1EmailRoutes(emails, db, config.MAX_MESSAGE_BYTES, templates)
  const templateRoutes = v1TemplateRoutes(templates)
  const contactService = new ContactService(db)
  const audiences = new AudienceService(db)
  const subscriptions = new SubscriptionService(db, {
    contacts: contactService,
    audiences,
    emails,
    queue,
    tokens: new AudienceTokens(createHmac('sha256', linkSecret).update('audiences').digest('hex')),
    baseUrl: publicApiUrl.replace(/\/+$/, ''),
  })
  const contactRoutes = v1ContactRoutes(contactService, audiences, subscriptions)
  const formRoutes = v1FormRoutes(subscriptions, publicApiUrl.replace(/\/+$/, ''))
  const broadcastService = new BroadcastService(db, {
    audiences,
    templates,
    subscriptions,
    emails,
    queue,
    logger,
  })
  if (jobs) jobs.broadcasts = broadcastService
  const broadcastRoutes = v1BroadcastRoutes(broadcastService)
  const topicRoutes = v1TopicRoutes(audiences)
  const segmentRoutes = v1SegmentRoutes(audiences, contactService)
  const setup = new SetupService({
    apps,
    domains,
    addresses: baseAddresses,
    webhooks: webhookService,
    apiUrl: publicApiUrl,
  })

  // The panel's pages and login are public; everything else under /admin needs the token
  // or a panel session.
  const revocations = new SessionRevocations(db)
  const adminSessions = new AdminSessions(config.ADMIN_TOKEN, revocations)
  const guestSessions = new GuestSessions(config.ADMIN_TOKEN, revocations)
  const passes = new PassService(db)
  const passTokens = new PassTokenService(db)
  const oauth = oauthService ?? new OAuthService(db)
  const magicLinks = new MagicLinkService(db, emails, queue)
  // Guests' login links are magic links of the base domain app (`bira`).
  const loginApp = async () => {
    const slug = config.BASE_DOMAIN_APP
    const found = slug ? (await apps.list()).find((a) => a.slug === slug) : undefined
    if (!found) throw new Error('BASE_DOMAIN_APP is not set or has no app: cannot mail login links')
    return found
  }
  const loginLinks: LoginLinks = {
    async send(email) {
      await magicLinks.create(await loginApp(), {
        email,
        redirectUrl: `${publicApiUrl}/console/login/verify`,
      })
    },
    async verify(token) {
      return (await magicLinks.verify(await loginApp(), token)).email
    },
  }
  // The bare host (mail.<domain>, the API host) opens the panel.
  app.get('/', (c) => c.redirect('/console', 302))
  app.route('/admin/ui', adminUiRoutes())
  // OAuth for MCP clients (claude.ai custom connectors): discovery, register, token, consent.
  const oauthUrls = { issuer: publicApiUrl, resource: `${publicApiUrl}/mcp` }
  app.route('/', oauthRoutes({ oauth, urls: oauthUrls, logger }))
  app.route(
    '/console/oauth',
    consoleOAuthRoutes({
      oauth,
      urls: oauthUrls,
      adminSessions,
      guestSessions,
      passes,
      apps,
      logger,
      mailboxAuth,
      mailboxesOf: async (appIds) =>
        appIds.length
          ? db
              .select({
                id: mailAccounts.id,
                appId: mailAccounts.appId,
                address: mailAccounts.address,
              })
              .from(mailAccounts)
              .where(inArray(mailAccounts.appId, appIds))
              .orderBy(asc(mailAccounts.address))
              .limit(500)
          : [],
    }),
  )
  app.route(
    '/mcp',
    mcpRoutes({
      reveals,
      adminToken: config.ADMIN_TOKEN,
      apps,
      passTokens,
      guestSessions,
      fetchApi: (req, env) => Promise.resolve(app.fetch(req, env)),
      apiUrl: publicApiUrl,
      logger,
      resourceMetadataUrl: `${publicApiUrl}/.well-known/oauth-protected-resource/mcp`,
      extraTokens: async (token) => {
        const sub = await oauth.verifyAccess(token)
        if (!sub) return null
        if (sub.accountId && sub.appId) {
          const grantId = sub.grant.id
          return {
            scope: 'mailbox',
            subject: sub.appId,
            mailbox: {
              accountId: sub.accountId,
              canSend: sub.grant.canSend,
              takeSend: () => oauth.takeSend(grantId),
              returnSend: () => oauth.returnSend(grantId),
            },
          }
        }
        if (sub.appId) return { scope: 'app', subject: sub.appId }
        return sub.role === 'admin'
          ? { scope: 'admin' }
          : {
              scope: 'guest',
              subject: sub.passId as string,
              features: passFeatures(await passes.get(sub.passId as string)),
            }
      },
    }),
  )
  app.route(
    '/console/api',
    consoleApiRoutes({
      db,
      guestSessions,
      passes,
      apps,
      setup,
      addresses: baseAddresses,
      passTokens,
      oauth,
      mxHost: config.SMTP_HOSTNAME ?? config.MAIL_BASE_DOMAIN,
      resolver,
      tenant: [
        ['/accounts', accountRoutes],
        ['/accounts', messageRoutes],
        ['/accounts', accountSettingsRoutes],
        ['/domains', domainRoutes],
        ['/webhooks', webhookRoutes],
        ['/addresses', addressRoutes],
        ['/catch-all', catchAllRoutes],
        ['/templates', templateRoutes],
        ['/contacts', contactRoutes],
        ['/topics', topicRoutes],
        ['/segments', segmentRoutes],
        ['/forms', formRoutes],
        ['/broadcasts', broadcastRoutes],
        ['/invites', inviteRoutes],
        ['/emails', emailRoutes],
      ],
    }),
  )
  app.route(
    '/console',
    consoleRoutes({
      reveals,
      adminToken: config.ADMIN_TOKEN,
      adminSessions,
      guestSessions,
      passes,
      loginLinks,
      logger,
    }),
  )
  app.use('/admin/*', adminAuth(config.ADMIN_TOKEN, adminSessions))
  app.route(
    '/admin/apps',
    adminAppRoutes(
      apps,
      db,
      config.SMTP_HOSTNAME ?? config.MAIL_BASE_DOMAIN,
      resolver ?? systemResolver,
    ),
  )

  // The admin acts as one app on its accounts, mail, domains and webhooks, through the same
  // tenant-scoped routes as the API.
  app.use('/admin/apps/:appId/v1/*', async (c, next) => {
    c.set('app', await apps.get(parseWith(z.uuid(), c.req.param('appId'))))
    await next()
  })
  app.route('/admin/apps/:appId/v1/accounts', accountRoutes)
  app.route('/admin/apps/:appId/v1/accounts', messageRoutes)
  app.route('/admin/apps/:appId/v1/accounts', accountSettingsRoutes)
  app.route('/admin/apps/:appId/v1/domains', domainRoutes)
  app.route('/admin/apps/:appId/v1/webhooks', webhookRoutes)
  app.route('/admin/apps/:appId/v1/addresses', addressRoutes)
  app.route('/admin/apps/:appId/v1/catch-all', catchAllRoutes)
  app.route('/admin/apps/:appId/v1/templates', templateRoutes)
  app.route('/admin/apps/:appId/v1/contacts', contactRoutes)
  app.route('/admin/apps/:appId/v1/topics', topicRoutes)
  app.route('/admin/apps/:appId/v1/segments', segmentRoutes)
  app.route('/admin/apps/:appId/v1/forms', formRoutes)
  app.route('/admin/apps/:appId/v1/broadcasts', broadcastRoutes)
  app.route('/admin/apps/:appId/v1/invites', inviteRoutes)

  app.route(
    '/admin/setup',
    adminSetupRoutes(setup, apps, baseAddresses, {
      mxHost: config.SMTP_HOSTNAME ?? config.MAIL_BASE_DOMAIN,
      resolver: resolver ?? systemResolver,
    }),
  )
  app.route('/admin/passes', adminPassRoutes(passes))
  app.get('/admin/oauth/grants', async (c) =>
    c.json({ grants: (await oauth.listGrants({ role: 'admin' })).map(serializeGrant) }),
  )
  app.delete('/admin/oauth/grants/:id', async (c) => {
    if (!(await oauth.revoke({ role: 'admin' }, parseWith(z.uuid(), c.req.param('id'))))) {
      throw new ApiError(404, 'not_found', 'Connection not found')
    }
    return c.json({ revoked: true })
  })
  app.route('/admin/feedback', adminFeedbackRoutes(db))
  app.route('/admin/logs', adminLogRoutes(db))
  app.route('/admin/warmup', adminWarmupRoutes(warmup, throttle))
  app.get('/admin/alerts', (c) => c.json({ channels: alerter?.channels() ?? [] }))
  app.post('/admin/alerts/test', async (c) => {
    if (!alerter || alerter.channels().length === 0) {
      throw new ApiError(409, 'no_alert_channel', 'No alert channel is configured')
    }
    await alerter.send({
      title: tf('Test alert from {brand}', { brand: brandName() }),
      message: t('Alerts reach this chat. Nothing is wrong.'),
      priority: 'low',
    })
    return c.json({ sent: true, channels: alerter.channels() })
  })
  app.route('/admin/reports', adminReportRoutes(new ReportService(db)))
  app.route('/admin', adminOverviewRoutes(db, blocklists))

  // Public: mail client autoconfiguration, MTA-STS policy and TLS reports.
  const mailHost = config.SMTP_HOSTNAME ?? config.MAIL_BASE_DOMAIN
  app.route(
    '/',
    clientConfigRoutes({
      db,
      logger,
      servers: {
        host: config.MAIL_CLIENT_HOST ?? mailHost,
        pop3: (config.POP3_PORT ?? 0) > 0 || (config.POP3S_PORT ?? 0) > 0,
      },
      sts: {
        mode: config.MTA_STS_MODE ?? 'testing',
        mx: [mailHost],
        maxAge: config.MTA_STS_MAX_AGE ?? 604_800,
      },
    }),
  )

  // Public: one-click unsubscribe links in mail (RFC 8058).
  app.route('/unsubscribe', unsubscribeRoutes(db, unsubscribeTokens, logger))
  app.route('/t', trackingRoutes(db, trackingTokens, logger))
  // Public: signup forms, double opt-in and the preference center.
  app.route('/', subscribeRoutes(subscriptions, logger))

  // Public: invite holders have no API key. Must stay above the API key middleware.
  app.route('/v1/signup', v1SignupRoutes(invites))
  app.use('/v1/*', appAuth(apps))
  app.route('/v1/app', v1AppRoutes())
  app.route('/v1/accounts', accountRoutes)
  app.route('/v1/accounts', messageRoutes)
  app.route('/v1/accounts', accountSettingsRoutes)
  app.route('/v1/emails', emailRoutes)
  app.route('/v1/invites', inviteRoutes)
  app.route('/v1/templates', templateRoutes)
  app.route('/v1/contacts', contactRoutes)
  app.route('/v1/topics', topicRoutes)
  app.route('/v1/segments', segmentRoutes)
  app.route('/v1/forms', formRoutes)
  app.route('/v1/broadcasts', broadcastRoutes)
  app.route('/v1/domains', domainRoutes)
  app.route('/v1/magic-links', v1MagicLinkRoutes(magicLinks))
  app.route('/v1/webhooks', webhookRoutes)
  app.route('/v1/addresses', addressRoutes)
  app.route('/v1/catch-all', catchAllRoutes)
  app.route('/v1/warmup', v1WarmupRoutes(warmup, config.BASE_DOMAIN_APP))

  mountDav(app, db, mailboxAuth, accounts)
  const jmap = jmapRoutes(
    {
      db,
      store,
      blobs,
      logger,
      queue,
      listen,
      maxMessageBytes: config.MAX_MESSAGE_BYTES,
    },
    mailboxAuth,
  )
  // JMAP service discovery (RFC 8620 section 2.2). Answered directly instead of with a
  // redirect: browsers refuse to follow a redirect on a CORS preflight, and web clients
  // (Bulwark) send Authorization from another origin.
  app.on(['GET', 'OPTIONS'], '/.well-known/jmap', (c) =>
    jmap.fetch(new Request(new URL('/session', c.req.url), c.req.raw)),
  )
  app.route('/jmap', jmap)

  app.notFound((c) => c.json({ error: { code: 'not_found', message: 'Route not found' } }, 404))
  app.onError((err, c) => {
    if (err instanceof ApiError) {
      if (err.status >= 500) {
        const cause = err.cause as { message?: string; detail?: unknown } | undefined
        logger.error(err.message, {
          path: c.req.path,
          cause: cause?.message,
          detail: cause?.detail,
        })
      }
      const body: Record<string, unknown> = { code: err.code, message: err.message }
      if (err.details !== undefined) body.details = err.details
      return c.json({ error: body }, err.status)
    }
    logger.error('unhandled error', { path: c.req.path, error: String(err), stack: err.stack })
    return c.json({ error: { code: 'internal_error', message: 'Internal server error' } }, 500)
  })

  return app
}
