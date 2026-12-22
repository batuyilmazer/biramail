import { z } from 'zod'

const ConfigSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().url(),
  ADMIN_TOKEN: z.string().min(32, 'ADMIN_TOKEN must be at least 32 characters'),
  MAIL_BASE_DOMAIN: z
    .string()
    .regex(
      /^[a-z0-9.-]+\.[a-z]{2,}$/,
      'MAIL_BASE_DOMAIN must be a lowercase domain, e.g. example.com',
    ),
  /** Language of the panel, pages and built-in email templates (when a request names none). */
  DEFAULT_LANGUAGE: z.enum(['en', 'tr']).default('en'),
  /** Product name shown in protocol greetings, pages and snippets. Default: biramail. */
  BRAND_NAME: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).max(40).optional()),
  /**
   * Slug of the app whose primary domain is MAIL_BASE_DOMAIN itself (e.g. `main` -> `@example.com`).
   * Other apps get `<slug>.<MAIL_BASE_DOMAIN>`.
   */
  BASE_DOMAIN_APP: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  /** Directory for raw messages and other blobs. */
  BLOB_DIR: z.string().min(1).default('./data/blobs'),
  /** Largest message accepted, in bytes (default 25 MiB). */
  MAX_MESSAGE_BYTES: z.coerce
    .number()
    .int()
    .min(1024)
    .default(25 * 1024 * 1024),
  /** Inbound MX listener port (25 in production). 0 disables it. */
  SMTP_INBOUND_PORT: z.coerce.number().int().min(0).max(65535).default(2525),
  /** Host name in the SMTP banner and Received headers. Defaults to MAIL_BASE_DOMAIN. */
  SMTP_HOSTNAME: z.string().min(1).optional(),
  /** PEM files for STARTTLS on the inbound listener (both or neither). */
  SMTP_TLS_KEY_FILE: z.string().min(1).optional(),
  SMTP_TLS_CERT_FILE: z.string().min(1).optional(),
  /** Verify SPF, DKIM and DMARC on inbound mail; DMARC p=reject is refused, quarantine goes to Junk. */
  SMTP_INBOUND_AUTH: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  /** Open inbound connections per client IPv4 address or IPv6 /64. */
  SMTP_INBOUND_MAX_CONN_PER_IP: z.coerce.number().int().min(1).max(1000).default(10),
  /** New inbound connections per client per minute. */
  SMTP_INBOUND_CONN_PER_MINUTE: z.coerce.number().int().min(1).max(10000).default(60),
  /**
   * Different wrong mailbox passwords one client (IPv4 address or IPv6 /64) may try within the
   * window, over SMTP, IMAP, POP3, JMAP and DAV together, before it is blocked. 0 disables.
   */
  LOGIN_MAX_FAILURES_PER_IP: z.coerce.number().int().min(0).max(1000).default(10),
  LOGIN_FAILURE_WINDOW_HOURS: z.coerce.number().int().min(1).max(720).default(24),
  /** Rspamd scanner worker, e.g. http://rspamd:11333. Unset: no spam scanning. */
  RSPAMD_URL: z.preprocess((v) => (v === '' ? undefined : v), z.url().optional()),
  RSPAMD_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(15_000),
  /** Run the outbound delivery worker in this process. */
  OUTBOUND_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  /** Remote SMTP port for outbound delivery (25; other values only for testing). */
  OUTBOUND_PORT: z.coerce.number().int().min(1).max(65535).default(25),
  OUTBOUND_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
  /**
   * Warm-up day 1 (YYYY-MM-DD). Unset: no daily cap and no hourly provider caps. Only seeds the
   * warm-up settings on first start; after that the admin panel's "IP warm-up" tab edits them.
   */
  WARMUP_START: z.iso.date().optional(),
  /** Warm-up steps `day:cap,...` (first start only, like WARMUP_START); default 50 → 25k over 35 days. */
  WARMUP_SCHEDULE: z.string().optional(),
  OUTBOUND_PROVIDER_HOURLY_FRACTION: z.coerce.number().gt(0).max(1).default(0.1),
  OUTBOUND_PROVIDER_CONNECTIONS: z.coerce.number().int().min(1).max(50).default(2),
  OUTBOUND_IPV4_ONLY: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  /** Let outbound mail connect to private addresses (an MX on your own network). */
  OUTBOUND_ALLOW_PRIVATE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /**
   * Signs unsubscribe, tracking and subscription links. Unset: ADMIN_TOKEN, and then changing
   * the token breaks the links in mail already sent.
   */
  LINK_SECRET: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(32).optional()),
  /**
   * Encrypts DKIM private keys and webhook secrets in the database. Existing ones are encrypted
   * at the next start. Losing the key makes them unreadable.
   */
  DATA_ENCRYPTION_KEY: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().min(32).optional(),
  ),
  /** Key for SRS bounce addresses of forwarded mail. Unset: derived from LINK_SECRET. */
  SRS_SECRET: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(16).optional()),
  /** Most forwarding addresses per account. */
  /**
   * Existing local account that receives postmaster@, abuse@, hostmaster@ and mailer-daemon@
   * of every served domain (RFC 2142). Unset: those addresses are refused.
   */
  OPERATOR_MAILBOX: z.preprocess((v) => (v === '' ? undefined : v), z.email().optional()),
  FORWARD_MAX_TARGETS: z.coerce.number().int().min(0).max(50).default(5),
  /** Public base URL of this API (unsubscribe links). Default: https://api.<MAIL_BASE_DOMAIN> */
  PUBLIC_API_URL: z.preprocess((v) => (v === '' ? undefined : v), z.url().optional()),
  /** Scan outgoing mail with Rspamd (needs RSPAMD_URL); high scores are refused with 422. */
  OUTBOUND_SPAM_SCAN: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  /** Outgoing mail scoring at least this much is refused (Rspamd's own "reject" always is). */
  OUTBOUND_SPAM_REJECT_SCORE: z.coerce.number().min(1).max(100).default(10),
  /** Auto-pause an app above this 24h bounce rate / complaint rate, once it sent GUARD_MIN_SAMPLE. */
  GUARD_MAX_BOUNCE_RATE: z.coerce.number().gt(0).max(1).default(0.05),
  GUARD_MAX_COMPLAINT_RATE: z.coerce.number().gt(0).max(1).default(0.001),
  GUARD_MIN_SAMPLE: z.coerce.number().int().min(1).default(20),
  /** Alert when an app/account sends this many times its usual hourly volume (and >= GUARD_SPIKE_MIN). */
  GUARD_SPIKE_FACTOR: z.coerce.number().min(2).default(10),
  GUARD_SPIKE_MIN: z.coerce.number().int().min(1).default(100),
  /** Our outbound IPs, comma separated, for blocklist monitoring. Empty: no monitoring. */
  OUTBOUND_IPS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  /** Domains to check on the Spamhaus DBL (comma separated). Default: MAIL_BASE_DOMAIN. */
  BLOCKLIST_DOMAINS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  /** Spamhaus Data Query Service key (free account). Unset: Spamhaus is not checked. */
  SPAMHAUS_DQS_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(8).optional()),
  BLOCKLIST_CHECK_MINUTES: z.coerce.number().int().min(5).max(1440).default(60),
  /**
   * Let webhooks call private, loopback and internal addresses. Off by default: with it on, any
   * app can make the server send requests into its own network. Only for trusted single-owner
   * setups whose receivers run on the same host or LAN.
   */
  WEBHOOK_ALLOW_PRIVATE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /** ntfy server and topic for operator alerts. Unset: alerts are only logged. */
  /** Telegram bot token (@BotFather) for operator alerts; goes with TELEGRAM_CHAT_ID. */
  TELEGRAM_BOT_TOKEN: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().min(20).optional(),
  ),
  /** Chat id the alert bot posts to (your user id, or a group/channel id). */
  TELEGRAM_CHAT_ID: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  NTFY_URL: z.preprocess((v) => (v === '' ? undefined : v), z.url().optional()),
  NTFY_TOPIC: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  NTFY_TOKEN: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  /** Store info+ log events in the database for the admin log screen. */
  LOG_STORE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  /** Delete stored log events after this many days (0 keeps them). */
  LOG_RETENTION_DAYS: z.coerce.number().int().min(0).max(3650).default(30),
  /** Add an ARC set (RFC 8617) to forwarded mail, signed with the domain's DKIM key. */
  ARC_SEAL: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  /** Daily housekeeping: change-log pruning, old JMAP uploads, unreferenced blobs. */
  MAINTENANCE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  /** Prune JMAP/IMAP change-log rows older than this (clients offline longer resync). 0 keeps them. */
  CHANGE_LOG_RETENTION_DAYS: z.coerce.number().int().min(0).max(3650).default(90),
  /** Forget JMAP uploads after this many hours (at least 1, per RFC 8620). */
  JMAP_UPLOAD_RETENTION_HOURS: z.coerce.number().int().min(1).max(8760).default(24),
  /** Unreferenced blobs younger than this are never deleted. */
  BLOB_GC_GRACE_HOURS: z.coerce.number().int().min(1).max(8760).default(24),
  /** Message submission with STARTTLS (587 in production). 0 disables it. Needs SMTP_TLS_*. */
  SUBMISSION_PORT: z.coerce.number().int().min(0).max(65535).default(0),
  /** Message submission with implicit TLS (465 in production). 0 disables it. Needs SMTP_TLS_*. */
  SUBMISSIONS_PORT: z.coerce.number().int().min(0).max(65535).default(0),
  /** IMAP with STARTTLS (143 in production). 0 disables it. Needs SMTP_TLS_*. */
  IMAP_PORT: z.coerce.number().int().min(0).max(65535).default(0),
  /** IMAP with implicit TLS (993 in production). 0 disables it. Needs SMTP_TLS_*. */
  IMAPS_PORT: z.coerce.number().int().min(0).max(65535).default(0),
  /** POP3 with STLS (110 in production). 0 disables it. Needs SMTP_TLS_*. */
  POP3_PORT: z.coerce.number().int().min(0).max(65535).default(0),
  /** POP3 with implicit TLS (995 in production). 0 disables it. Needs SMTP_TLS_*. */
  POP3S_PORT: z.coerce.number().int().min(0).max(65535).default(0),
  /**
   * Host name mail clients connect to (IMAP, POP3, submission), announced by autoconfig,
   * autodiscover and .mobileconfig. Default: SMTP_HOSTNAME, else MAIL_BASE_DOMAIN.
   */
  MAIL_CLIENT_HOST: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  /** MTA-STS policy mode served at https://mta-sts.<domain>/.well-known/mta-sts.txt. */
  MTA_STS_MODE: z.enum(['none', 'testing', 'enforce']).default('testing'),
  /** MTA-STS max_age in seconds (RFC 8461: up to a year). */
  MTA_STS_MAX_AGE: z.coerce.number().int().min(86_400).max(31_557_600).default(604_800),
  /**
   * Honour other domains' MTA-STS policies on outbound delivery: `enforce` policies require a
   * verified TLS connection to a listed MX. `false` only logs what would have happened.
   */
  OUTBOUND_MTA_STS: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
})

export type Config = z.infer<typeof ConfigSchema>

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = ConfigSchema.safeParse(env)
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n')
    throw new Error(`Invalid configuration:\n${issues}`)
  }
  const cfg = parsed.data
  if (Boolean(cfg.SMTP_TLS_KEY_FILE) !== Boolean(cfg.SMTP_TLS_CERT_FILE)) {
    throw new Error(
      'Invalid configuration:\n  SMTP_TLS_KEY_FILE and SMTP_TLS_CERT_FILE go together',
    )
  }
  if ((cfg.SUBMISSION_PORT > 0 || cfg.SUBMISSIONS_PORT > 0) && !cfg.SMTP_TLS_KEY_FILE) {
    throw new Error(
      'Invalid configuration:\n  SUBMISSION_PORT/SUBMISSIONS_PORT need SMTP_TLS_KEY_FILE and SMTP_TLS_CERT_FILE (passwords only over TLS)',
    )
  }
  if ((cfg.IMAP_PORT > 0 || cfg.IMAPS_PORT > 0) && !cfg.SMTP_TLS_KEY_FILE) {
    throw new Error(
      'Invalid configuration:\n  IMAP_PORT/IMAPS_PORT need SMTP_TLS_KEY_FILE and SMTP_TLS_CERT_FILE (passwords only over TLS)',
    )
  }
  if ((cfg.POP3_PORT > 0 || cfg.POP3S_PORT > 0) && !cfg.SMTP_TLS_KEY_FILE) {
    throw new Error(
      'Invalid configuration:\n  POP3_PORT/POP3S_PORT need SMTP_TLS_KEY_FILE and SMTP_TLS_CERT_FILE (passwords only over TLS)',
    )
  }
  if (Boolean(cfg.TELEGRAM_BOT_TOKEN) !== Boolean(cfg.TELEGRAM_CHAT_ID)) {
    throw new Error('Invalid configuration:\n  TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID go together')
  }
  if (Boolean(cfg.NTFY_URL) !== Boolean(cfg.NTFY_TOPIC)) {
    throw new Error('Invalid configuration:\n  NTFY_URL and NTFY_TOPIC go together')
  }
  return cfg
}
