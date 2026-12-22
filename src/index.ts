import { createHmac } from 'node:crypto'
import { Server as TlsServer } from 'node:tls'
import { serve } from '@hono/node-server'
import { OpsAlerter } from './alerts/alerter.js'
import { type AppDeps, createApp } from './app.js'
import { loadConfig } from './config.js'
import { createDb } from './db/client.js'
import { encryptStoredSecrets } from './db/encrypt-stored.js'
import { setDataKey } from './db/encrypted.js'
import { runMigrations } from './db/migrate.js'
import { arcSealer } from './forwarding/arc.js'
import { Forwarder } from './forwarding/forwarder.js'
import { Srs } from './forwarding/srs.js'
import { setLanguage } from './i18n/index.js'
import { createImapServer } from './imap/server.js'
import { ImapStore } from './imap/store.js'
import { AccountAuthenticator } from './jmap/auth.js'
import { PushHub } from './jmap/push.js'
import { setBaseDomain } from './lib/base-domain.js'
import { setBrandName } from './lib/brand.js'
import { DMARC_REPORT_LOCAL_PART, TLS_REPORT_LOCAL_PART } from './lib/local-part.js'
import { createLogger } from './lib/logger.js'
import { LoginGuard } from './lib/login-guard.js'
import { serverErrorHandler } from './lib/net-errors.js'
import { setAllowPrivateTargets } from './lib/safe-http.js'
import { TlsFiles, waitForFiles } from './lib/tls-files.js'
import { LogSink, teeLogger } from './logs/sink.js'
import { BlocklistMonitor } from './outbound/blocklist.js'
import { handleComplaint, looksLikeArf, parseComplaint } from './outbound/feedback.js'
import { ReputationGuard } from './outbound/guard.js'
import { MtaStsResolver } from './outbound/mta-sts.js'
import { dnsMxResolver } from './outbound/mx.js'
import { OutboundQueue } from './outbound/queue.js'
import { DEFAULT_WARMUP_SCHEDULE, parseWarmupSchedule, Throttle } from './outbound/throttle.js'
import { DeliveryWorker } from './outbound/worker.js'
import { createPop3Server } from './pop3/server.js'
import { AccountService } from './services/accounts.js'
import { AppService } from './services/apps.js'
import { MaintenanceService } from './services/maintenance.js'
import { MessageStore } from './services/messages.js'
import { OAuthService } from './services/oauth.js'
import { PassService } from './services/passes.js'
import { QuotaService } from './services/quota.js'
import { ReportService } from './services/reports.js'
import { SearchBackfill } from './services/search.js'
import { VacationService } from './services/vacation.js'
import { WarmupService } from './services/warmup.js'
import { createInboundSmtp } from './smtp/inbound.js'
import { RspamdClient } from './smtp/spam.js'
import { createSubmissionSmtp } from './smtp/submission.js'
import { FsBlobStore } from './store/blobs.js'
import { WebhookDispatcher } from './webhooks/dispatcher.js'
import { recordReceived } from './webhooks/events.js'

const config = loadConfig()
setAllowPrivateTargets(config.WEBHOOK_ALLOW_PRIVATE)
const stdoutLogger = createLogger(config.LOG_LEVEL)
const { db, listen, close } = createDb(config.DATABASE_URL)
const blobs = new FsBlobStore(config.BLOB_DIR)

await runMigrations(db)
setDataKey(config.DATA_ENCRYPTION_KEY)
const encrypted = await encryptStoredSecrets(db, Boolean(config.DATA_ENCRYPTION_KEY))
setBaseDomain(config.MAIL_BASE_DOMAIN)
setBrandName(config.BRAND_NAME)
setLanguage(config.DEFAULT_LANGUAGE)

const logSink = config.LOG_STORE
  ? new LogSink(db, { retentionDays: config.LOG_RETENTION_DAYS, fallback: stdoutLogger })
  : undefined
logSink?.start()
const logger = logSink ? teeLogger(stdoutLogger, logSink) : stdoutLogger
if (encrypted > 0) logger.info('stored secrets encrypted', { rows: encrypted })

// Follow MAIL_BASE_DOMAIN / BASE_DOMAIN_APP changes: move apps and their accounts.
await new AppService(db, config.MAIL_BASE_DOMAIN, config.BASE_DOMAIN_APP).reconcileDomains(logger)

const alerter = new OpsAlerter(
  logger,
  config.NTFY_URL && config.NTFY_TOPIC
    ? { url: config.NTFY_URL, topic: config.NTFY_TOPIC, token: config.NTFY_TOKEN }
    : undefined,
  Date.now,
  config.TELEGRAM_BOT_TOKEN && config.TELEGRAM_CHAT_ID
    ? { token: config.TELEGRAM_BOT_TOKEN, chatId: config.TELEGRAM_CHAT_ID }
    : undefined,
)
const rspamd = config.RSPAMD_URL
  ? new RspamdClient(config.RSPAMD_URL, config.RSPAMD_TIMEOUT_MS)
  : undefined
const outboundScan =
  rspamd && config.OUTBOUND_SPAM_SCAN
    ? {
        spam: rspamd,
        rejectScore: config.OUTBOUND_SPAM_REJECT_SCORE,
        mta: config.SMTP_HOSTNAME ?? config.MAIL_BASE_DOMAIN,
        logger,
        alerter,
      }
    : undefined

/** Background jobs createApp builds (the broadcast engine). */
const jobs: AppDeps['jobs'] = {}
// Warm-up schedule: the env values seed the settings row once, then the admin panel edits it.
const warmup = new WarmupService(db, {
  start: config.WARMUP_START ?? null,
  schedule: config.WARMUP_SCHEDULE
    ? parseWarmupSchedule(config.WARMUP_SCHEDULE)
    : DEFAULT_WARMUP_SCHEDULE,
})
await warmup.get()
const throttle = config.OUTBOUND_ENABLED
  ? new Throttle(db, {
      settings: (now) => warmup.throttleSettings(now),
      providerHourlyFraction: config.OUTBOUND_PROVIDER_HOURLY_FRACTION,
      maxConnectionsPerProvider: config.OUTBOUND_PROVIDER_CONNECTIONS,
    })
  : undefined
const blocklists =
  config.OUTBOUND_IPS.length > 0
    ? new BlocklistMonitor(
        {
          ips: config.OUTBOUND_IPS,
          domains: config.BLOCKLIST_DOMAINS.length
            ? config.BLOCKLIST_DOMAINS
            : [config.MAIL_BASE_DOMAIN],
          dqsKey: config.SPAMHAUS_DQS_KEY,
          intervalMs: config.BLOCKLIST_CHECK_MINUTES * 60_000,
        },
        alerter,
        logger,
      )
    : null
// One authenticator for every protocol, so wrong passwords count together.
const mailboxAuth = new AccountAuthenticator(
  db,
  Date.now,
  config.LOGIN_MAX_FAILURES_PER_IP > 0
    ? new LoginGuard({
        maxFailures: config.LOGIN_MAX_FAILURES_PER_IP,
        windowMs: config.LOGIN_FAILURE_WINDOW_HOURS * 3600_000,
        onBlock: (ip) =>
          logger.warn('login blocked for client', {
            remote_ip: ip,
            failures: config.LOGIN_MAX_FAILURES_PER_IP,
            window_hours: config.LOGIN_FAILURE_WINDOW_HOURS,
          }),
      })
    : undefined,
)
const server = serve(
  {
    fetch: createApp({
      db,
      config,
      logger,
      blobs,
      listen,
      mailboxAuth,
      outboundScan,
      jobs,
      warmup,
      throttle,
      blocklists: blocklists ?? undefined,
      alerter,
    }).fetch,
    port: config.PORT,
  },
  (info) => logger.info('listening', { port: info.port }),
)

const store = new MessageStore(db, blobs)
const srs = new Srs(
  config.SRS_SECRET ??
    createHmac('sha256', config.LINK_SECRET ?? config.ADMIN_TOKEN)
      .update('srs')
      .digest('hex'),
)
const inboundQueue = new OutboundQueue(db, blobs, outboundScan)
const forwarder = new Forwarder(
  inboundQueue,
  srs,
  logger,
  config.ARC_SEAL ? arcSealer(db) : undefined,
)
// One key/certificate pair for every mail listener, re-read hourly so a renewed
// certificate is served without a restart.
if (config.SMTP_TLS_KEY_FILE && config.SMTP_TLS_CERT_FILE) {
  await waitForFiles([config.SMTP_TLS_KEY_FILE, config.SMTP_TLS_CERT_FILE], logger)
}
const tlsFiles =
  config.SMTP_TLS_KEY_FILE && config.SMTP_TLS_CERT_FILE
    ? new TlsFiles(config.SMTP_TLS_KEY_FILE, config.SMTP_TLS_CERT_FILE, logger)
    : null
tlsFiles?.start()
const smtp =
  config.SMTP_INBOUND_PORT > 0
    ? createInboundSmtp({
        hostname: config.SMTP_HOSTNAME ?? config.MAIL_BASE_DOMAIN,
        maxMessageBytes: config.MAX_MESSAGE_BYTES,
        tls: tlsFiles?.material,
        accounts: new AccountService(db, store, { operatorMailbox: config.OPERATOR_MAILBOX }),
        store,
        logger,
        authChecks: config.SMTP_INBOUND_AUTH ? {} : undefined,
        spam: rspamd,
        forwarding: { forwarder, srs },
        tlsReportAddress: `${TLS_REPORT_LOCAL_PART}@${config.MAIL_BASE_DOMAIN}`,
        dmarcReportAddress: `${DMARC_REPORT_LOCAL_PART}@${config.MAIL_BASE_DOMAIN}`,
        reports: new ReportService(db),
        quota: new QuotaService(db, logger),
        vacation: new VacationService(db, inboundQueue, logger),
        ipLimits: {
          maxConnections: config.SMTP_INBOUND_MAX_CONN_PER_IP,
          connectionsPerMinute: config.SMTP_INBOUND_CONN_PER_MINUTE,
        },
        onDelivered: ({ accountId, messageId, raw }) => {
          recordReceived(db, accountId, messageId).catch((err) =>
            logger.error('could not queue email.received', { error: String(err) }),
          )
          // Complaint reports (ARF) addressed to any of our mailboxes update suppressions.
          if (looksLikeArf(raw)) {
            parseComplaint(raw)
              .then((c) => (c ? handleComplaint(db, c) : null))
              .then((r) => r && logger.info('complaint report', { ...r }))
              .catch((err) => logger.error('complaint handling failed', { error: String(err) }))
          }
        },
      })
    : null
if (smtp) tlsFiles?.onChange((m) => smtp.updateSecureContext({ key: m.key, cert: m.cert }))
smtp?.on('error', serverErrorHandler('smtp', logger))
smtp?.listen(config.SMTP_INBOUND_PORT, () =>
  logger.info('smtp listening', { port: config.SMTP_INBOUND_PORT }),
)

// Message submission for mail clients (587 STARTTLS, 465 implicit TLS).
const submissionTls = tlsFiles?.material
const submissionQueue = new OutboundQueue(db, blobs, outboundScan)
const submissionServers = (
  [
    [config.SUBMISSION_PORT, false],
    [config.SUBMISSIONS_PORT, true],
  ] as const
)
  .filter(([port]) => port > 0)
  .map(([port, secure]) => {
    const server = createSubmissionSmtp({
      hostname: config.SMTP_HOSTNAME ?? config.MAIL_BASE_DOMAIN,
      maxMessageBytes: config.MAX_MESSAGE_BYTES,
      tls: submissionTls,
      secure,
      authenticator: mailboxAuth,
      queue: submissionQueue,
      logger,
      ipLimits: {
        maxConnections: config.SMTP_INBOUND_MAX_CONN_PER_IP,
        connectionsPerMinute: config.SMTP_INBOUND_CONN_PER_MINUTE,
      },
    })
    tlsFiles?.onChange((m) => server.updateSecureContext({ key: m.key, cert: m.cert }))
    server.on('error', serverErrorHandler('submission', logger))
    server.listen(port, () => logger.info('submission listening', { port, secure }))
    return server
  })

// IMAP for mail clients (143 STARTTLS, 993 implicit TLS).
const imapStore = new ImapStore(db, store)
const imapPush = new PushHub(listen, logger)
const imapServers = (
  [
    [config.IMAP_PORT, false],
    [config.IMAPS_PORT, true],
  ] as const
)
  .filter(([port]) => port > 0)
  .map(([port, secure]) => {
    const server = createImapServer({
      hostname: config.SMTP_HOSTNAME ?? config.MAIL_BASE_DOMAIN,
      store: imapStore,
      authenticator: mailboxAuth,
      push: imapPush,
      logger,
      tls: submissionTls,
      secure,
      maxMessageBytes: config.MAX_MESSAGE_BYTES,
      ipLimits: {
        maxConnections: config.SMTP_INBOUND_MAX_CONN_PER_IP,
        connectionsPerMinute: config.SMTP_INBOUND_CONN_PER_MINUTE,
      },
    })
    // STARTTLS reads the shared pair at handshake time; implicit TLS needs a new context.
    if (server instanceof TlsServer) {
      tlsFiles?.onChange((m) => server.setSecureContext({ key: m.key, cert: m.cert }))
    }
    server.on('error', serverErrorHandler('imap', logger))
    server.listen(port, () => logger.info('imap listening', { port, secure }))
    return server
  })

// POP3 for old clients and devices (110 STLS, 995 implicit TLS). Reads the inbox only.
const pop3Servers = (
  [
    [config.POP3_PORT, false],
    [config.POP3S_PORT, true],
  ] as const
)
  .filter(([port]) => port > 0)
  .map(([port, secure]) => {
    const server = createPop3Server({
      hostname: config.SMTP_HOSTNAME ?? config.MAIL_BASE_DOMAIN,
      store: imapStore,
      authenticator: mailboxAuth,
      logger,
      tls: submissionTls,
      secure,
      ipLimits: {
        maxConnections: config.SMTP_INBOUND_MAX_CONN_PER_IP,
        connectionsPerMinute: config.SMTP_INBOUND_CONN_PER_MINUTE,
      },
    })
    if (server instanceof TlsServer) {
      tlsFiles?.onChange((m) => server.setSecureContext({ key: m.key, cert: m.cert }))
    }
    server.on('error', serverErrorHandler('pop3', logger))
    server.listen(port, () => logger.info('pop3 listening', { port, secure }))
    return server
  })

const worker = config.OUTBOUND_ENABLED
  ? new DeliveryWorker({
      db,
      blobs,
      store,
      logger,
      resolveMx: dnsMxResolver,
      helo: config.SMTP_HOSTNAME ?? config.MAIL_BASE_DOMAIN,
      port: config.OUTBOUND_PORT,
      concurrency: config.OUTBOUND_CONCURRENCY,
      ipv4Only: config.OUTBOUND_IPV4_ONLY,
      publicOnly: !config.OUTBOUND_ALLOW_PRIVATE,
      alerter,
      mtaSts: { resolver: new MtaStsResolver(), enforce: config.OUTBOUND_MTA_STS },
      throttle,
    })
  : null
worker?.start()

const guard = new ReputationGuard(db, alerter, logger, {
  maxBounceRate: config.GUARD_MAX_BOUNCE_RATE,
  maxComplaintRate: config.GUARD_MAX_COMPLAINT_RATE,
  minSample: config.GUARD_MIN_SAMPLE,
  spikeFactor: config.GUARD_SPIKE_FACTOR,
  spikeMin: config.GUARD_SPIKE_MIN,
})
guard.start()

blocklists?.start()

const webhooks = new WebhookDispatcher({ db, logger })
webhooks.start()
const stopBroadcasts = jobs.broadcasts?.startLoop()

// Expired developer passes suspend their apps (K3).
const passes = new PassService(db)
const oauthSweep = new OAuthService(db)
const sweepPasses = () =>
  passes
    .sweepExpired()
    .then((n) => n > 0 && logger.info('expired passes suspended their apps', { passes: n }))
    .catch((err) => logger.error('pass expiry sweep failed', { error: String(err) }))
    .then(() => oauthSweep.sweep())
    .catch((err) => logger.error('oauth sweep failed', { error: String(err) }))
void sweepPasses()

const maintenance = config.MAINTENANCE
  ? new MaintenanceService(db, blobs, {
      changeRetentionDays: config.CHANGE_LOG_RETENTION_DAYS,
      uploadRetentionHours: config.JMAP_UPLOAD_RETENTION_HOURS,
      blobGraceHours: config.BLOB_GC_GRACE_HOURS,
      logger,
    })
  : null
maintenance?.start()
// Messages stored before full-text search existed get their search text in the background.
const searchBackfill = new SearchBackfill(db, blobs, logger)
searchBackfill.start()
const passTimer = setInterval(sweepPasses, 10 * 60_000)
passTimer.unref()

const shutdown = (signal: string) => {
  logger.info('shutting down', { signal })
  clearInterval(passTimer)
  maintenance?.stop()
  searchBackfill.stop()
  tlsFiles?.stop()
  smtp?.close(() => {})
  for (const s of submissionServers) s.close(() => {})
  for (const s of imapServers) s.close(() => {})
  for (const s of pop3Servers) s.close(() => {})
  void worker?.stop()
  guard.stop()
  blocklists?.stop()
  void webhooks.stop()
  void stopBroadcasts?.()
  server.close(() => {
    void (logSink?.stop() ?? Promise.resolve()).then(() => close()).finally(() => process.exit(0))
  })
}
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
