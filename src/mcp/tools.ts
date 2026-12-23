import type { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { type AppFeature, type AppFeatures, featurePatchSchema } from '../lib/features.js'
import { publicUrlSchema } from '../lib/safe-http.js'
import { presets, scopes } from '../lib/scopes.js'
import { updateSegmentSchema, updateTopicSchema } from '../services/audiences.js'
import { createPassSchema, updatePassSchema } from '../services/passes.js'
import { rulesSchema } from '../services/rule-types.js'
import { setupInputSchema } from '../services/setup.js'
import { createFormSchema, updateFormSchema } from '../services/subscriptions.js'
import { WarmupPatch } from '../services/warmup.js'
import { WEBHOOK_EVENTS } from '../webhooks/events.js'

/** Who is connected: the admin, a guest (pass holder), one app (its API key) or one mailbox. */
export type McpScope = 'admin' | 'guest' | 'app' | 'mailbox'

/** A mailbox grant: the mailbox, and whether (and how much) the AI may send. */
export interface MailboxGrant {
  accountId: string
  canSend: boolean
  /** Counts one send against the daily limit; false when the limit is reached. */
  takeSend: () => Promise<boolean>
  /** Gives a counted send back when it failed. */
  returnSend: () => Promise<void>
}

/** Calls the service's own HTTP API as the connected identity. */
export type ApiCall = (
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
) => Promise<{ ok: boolean; status: number; body: unknown }>

type ToolResult = {
  content: { type: 'text'; text: string }[]
  structuredContent?: Record<string, unknown>
  isError?: boolean
}

const asResult = (r: { ok: boolean; status: number; body: unknown }): ToolResult => {
  const body = r.body ?? { ok: true }
  return {
    content: [{ type: 'text', text: JSON.stringify(body, null, 2) }],
    ...(body && typeof body === 'object' && !Array.isArray(body)
      ? { structuredContent: body as Record<string, unknown> }
      : {}),
    ...(r.ok ? {} : { isError: true }),
  }
}

const qs = (o: Record<string, unknown>) => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null) p.set(k, String(v))
  const s = p.toString()
  return s ? `?${s}` : ''
}

const uuid = z.uuid()
const appId = z.object({ app_id: uuid.describe('The app id (see list_apps)') })

interface ToolDef<S extends z.ZodObject> {
  description: string
  input: S
  /** Changes nothing. */
  readOnly?: boolean
  /** Cannot be undone (delete, revoke): clients ask before calling. */
  destructive?: boolean
  run: (args: z.infer<S>, call: ApiCall, ctx: ToolContext) => ReturnType<ApiCall>
}

/** What a tool may use besides the API. */
export interface ToolContext {
  /** Stores a secret behind a one-time console link for the connected person; the link. */
  reveal?: (secret: string, label: string) => string
}

const deliver = z
  .enum(['link', 'chat'])
  .default('link')
  .describe(
    'link (default): the key is not shown here; the person opens a one-time console link ' +
      '(10 minutes, needs their console sign-in) and copies it. chat: the key comes back in ' +
      'this result, only when you must put it into code or a server yourself.',
  )

/** Swaps the plain API key in a result for a one-time console link (decision: link by default). */
function withReveal(
  r: Awaited<ReturnType<ApiCall>>,
  mode: 'link' | 'chat',
  ctx: ToolContext,
  label: string,
): Awaited<ReturnType<ApiCall>> {
  if (!r.ok || mode === 'chat' || !ctx.reveal) return r
  const body = r.body as { api_key?: { key?: string } } | null
  const key = body?.api_key?.key
  if (!key) return r
  const url = ctx.reveal(key, label)
  const hidden = JSON.parse(JSON.stringify(body).replaceAll(key, 'BIRAMAIL_KEY_FROM_LINK'))
  delete hidden.api_key.key
  return {
    ...r,
    body: {
      ...hidden,
      api_key: { ...hidden.api_key, reveal_url: url },
      note:
        'The API key is not shown here. Give the person reveal_url: it opens once, within 10 ' +
        'minutes, in their console. Where code or .env lines below say BIRAMAIL_KEY_FROM_LINK, ' +
        'they paste the key.',
    },
  }
}

function define<S extends z.ZodObject>(def: ToolDef<S>): ToolDef<z.ZodObject> {
  return def as unknown as ToolDef<z.ZodObject>
}

/** Tools for the admin and guests: manage apps (guests: only their own, within their pass). */
function managerTools(scope: 'admin' | 'guest') {
  // The admin reaches an app's tenant routes under /apps/:id/v1, like a guest.
  const tenant = (id: string, path: string) => `/apps/${id}/v1${path}`
  const tools: Record<string, ToolDef<z.ZodObject>> = {
    setup_app: define({
      description:
        'Set up a new app in one step (the console wizard): name and slug, features and limits, ' +
        '@base-domain send addresses, own domains, an optional webhook and an API key. Returns the ' +
        'API key (shown only once), .env lines, ready code to send a first email and the DNS ' +
        `records of own domains${scope === 'admin' ? ', and the MCP command for the new app' : ''}. ` +
        'Check slugs with check_slug first.',
      input: setupInputSchema.extend({ deliver }),
      run: async ({ deliver: mode, ...args }, call, ctx) => {
        const r = await call('POST', '/setup', args)
        // A guest's connection already works in the new app: no second MCP entry to suggest.
        const guide = (r.body as { guide?: { mcp?: unknown } } | null)?.guide
        if (scope === 'guest' && guide) delete guide.mcp
        return withReveal(r, mode, ctx, `${args.slug} · ${args.key_name ?? 'default'}`)
      },
    }),
    setup_options: define({
      description:
        'What setup_app accepts here: base domain, feature names, webhook events, defaults and ' +
        '(for guests) the ceilings of the pass.',
      input: z.object({}),
      readOnly: true,
      run: (_a, call) => call('GET', '/setup/options'),
    }),
    check_slug: define({
      description:
        'Whether an app slug is valid and free, the mail domain it would get, and (dns) whether ' +
        'that name already has its own DNS records that the wildcard MX/SPF does not cover.',
      input: z.object({ slug: z.string().max(64) }),
      readOnly: true,
      run: (a, call) => call('GET', `/setup/slug${qs(a)}`),
    }),
    check_address: define({
      description: 'Whether <local_part>@<base domain> is free to claim as a send address.',
      input: z.object({ local_part: z.string().max(64) }),
      readOnly: true,
      run: (a, call) => call('GET', `/setup/address${qs(a)}`),
    }),
    list_apps: define({
      description: 'List the apps you can manage.',
      input: z.object({}),
      readOnly: true,
      run: (_a, call) => call('GET', '/apps'),
    }),
    get_app: define({
      description: 'One app: domain, status, features, limits.',
      input: appId,
      readOnly: true,
      run: (a, call) => call('GET', `/apps/${a.app_id}`),
    }),
    update_app: define({
      description:
        scope === 'admin'
          ? 'Change an app: status (active turns a suspended app back on, suspended turns it ' +
            'off), name, features, limits, base domain access, storage, tracking.'
          : 'Change an app: name, features, daily send limit, account limit, base domain access.',
      input: appId.extend({
        name: z.string().min(1).max(100).optional(),
        features: featurePatchSchema.optional(),
        daily_send_limit: z.number().int().min(0).optional(),
        max_accounts: z.number().int().min(0).nullable().optional(),
        base_domain_access: z.boolean().optional(),
        broadcast_share: z
          .number()
          .int()
          .min(0)
          .max(100)
          .optional()
          .describe('Percent of the daily limit newsletters may use'),
        ...(scope === 'admin'
          ? {
              status: z.enum(['active', 'suspended']).optional(),
              default_quota_bytes: z.number().int().min(0).optional(),
              max_storage_bytes: z.number().int().min(0).nullable().optional(),
              tracking: z
                .object({ opens: z.boolean().optional(), clicks: z.boolean().optional() })
                .optional(),
            }
          : {}),
      }),
      run: ({ app_id, ...patch }, call) => call('PATCH', `/apps/${app_id}`, patch),
    }),
    get_app_usage: define({
      description: 'Usage of an app: accounts, storage, keys, mail sent today and recently.',
      input: appId,
      readOnly: true,
      run: (a, call) => call('GET', `/apps/${a.app_id}/usage`),
    }),
    get_dns_records: define({
      description:
        "DNS records of the app's primary mail domain, and (live) what public DNS really " +
        'serves: a <slug>.<base> name with its own A record is not covered by the wildcard; ' +
        'live.warning then says what to add.',
      input: appId,
      readOnly: true,
      run: (a, call) => call('GET', `/apps/${a.app_id}/dns`),
    }),
    list_api_keys: define({
      description: "List an app's API keys (without secrets).",
      input: appId,
      readOnly: true,
      run: (a, call) => call('GET', `/apps/${a.app_id}/keys`),
    }),
    create_api_key: define({
      description:
        'Create an API key for an app. access: send (only POST /v1/emails), read (read-only), ' +
        'full (default); or list exact permissions (see list_api_keys for the presets).',
      input: appId.extend({
        name: z.string().min(1).max(100),
        access: z.enum(['full', 'send', 'read']).optional(),
        deliver,
        permissions: z
          .array(z.enum(scopes as [string, ...string[]]))
          .min(1)
          .optional()
          .describe('Exact permissions, instead of access'),
      }),
      run: async (a, call, ctx) =>
        withReveal(
          await call('POST', `/apps/${a.app_id}/keys`, {
            name: a.name,
            permissions: a.permissions ?? (a.access ? presets[a.access] : undefined),
          }),
          a.deliver,
          ctx,
          a.name,
        ),
    }),
    revoke_api_key: define({
      description: 'Revoke an API key. Code using it stops working at once.',
      input: appId.extend({ key_id: uuid }),
      destructive: true,
      run: (a, call) => call('DELETE', `/apps/${a.app_id}/keys/${a.key_id}`),
    }),
    list_accounts: define({
      description: "List an app's mailbox accounts.",
      input: appId,
      readOnly: true,
      run: (a, call) => call('GET', tenant(a.app_id, '/accounts?limit=200')),
    }),
    create_account: define({
      description:
        'Open a mailbox in an app. Without a password one is generated and returned once.',
      input: appId.extend({
        local_part: z.string().max(64),
        domain: z.string().max(253).optional(),
        display_name: z.string().max(200).optional(),
        password: z.string().min(12).max(128).optional(),
        kind: z
          .enum(['person', 'agent'])
          .optional()
          .describe(
            'agent: a mailbox for an AI agent (e.g. support@), worked with the mail tools; ' +
              'no password, no IMAP login. Subscribe to email.received with a webhook to react.',
          ),
      }),
      run: ({ app_id, ...body }, call) => call('POST', tenant(app_id, '/accounts'), body),
    }),
    list_domains: define({
      description: "List an app's own domains and whether they are verified.",
      input: appId,
      readOnly: true,
      run: (a, call) => call('GET', tenant(a.app_id, '/domains')),
    }),
    add_domain: define({
      description: 'Add an own domain to an app; returns the DNS records to publish.',
      input: appId.extend({ domain: z.string().min(4).max(253) }),
      run: (a, call) => call('POST', tenant(a.app_id, '/domains'), { domain: a.domain }),
    }),
    verify_domain: define({
      description: "Check an own domain's DNS; the TXT record verifies it.",
      input: appId.extend({ domain_id: uuid }),
      run: (a, call) => call('POST', tenant(a.app_id, `/domains/${a.domain_id}/verify`)),
    }),
    list_addresses: define({
      description: '@base-domain send addresses the app holds.',
      input: appId,
      readOnly: true,
      run: (a, call) => call('GET', tenant(a.app_id, '/addresses')),
    }),
    claim_address: define({
      description: 'Claim <local_part>@<base domain> as a send address of the app.',
      input: appId.extend({ local_part: z.string().max(64) }),
      run: (a, call) => call('POST', tenant(a.app_id, '/addresses'), { local_part: a.local_part }),
    }),
    list_webhooks: define({
      description: "List an app's webhooks.",
      input: appId,
      readOnly: true,
      run: (a, call) => call('GET', tenant(a.app_id, '/webhooks')),
    }),
    create_webhook: define({
      description: 'Create a signed webhook for an app; returns its secret once.',
      input: appId.extend({
        url: publicUrlSchema,
        events: z.array(z.enum(WEBHOOK_EVENTS)).min(1),
      }),
      run: ({ app_id, ...body }, call) => call('POST', tenant(app_id, '/webhooks'), body),
    }),
    search_logs: define({
      description:
        'Search the service log, newest first. Filters: level (minimum), category, app_id, q ' +
        '(text), since/until (ISO time).',
      input: z.object({
        level: z.enum(['info', 'warn', 'error']).optional(),
        category: z.string().max(200).optional(),
        app_id: uuid.optional(),
        q: z.string().max(200).optional(),
        since: z.string().max(40).optional(),
        until: z.string().max(40).optional(),
        limit: z.number().int().min(1).max(200).default(50),
      }),
      readOnly: true,
      run: (a, call) => call('GET', `/logs${qs(a)}`),
    }),
  }
  if (scope === 'guest') {
    tools.my_pass = define({
      description: 'Your developer invite: how many apps you may open and your ceilings.',
      input: z.object({}),
      readOnly: true,
      run: (_a, call) => call('GET', '/me'),
    })
  } else {
    Object.assign(tools, {
      overview: define({
        description: 'Service overview: apps, accounts, queue, deliveries and errors in 24 hours.',
        input: z.object({}),
        readOnly: true,
        run: (_a, call) => call('GET', '/overview'),
      }),
      outbound_queue: define({
        description: 'Outgoing mail and each recipient status; filter by app_id, status, q.',
        input: z.object({
          app_id: uuid.optional(),
          status: z
            .enum(['queued', 'delivered', 'bounced', 'suppressed', 'canceled', 'expired'])
            .optional(),
          q: z.string().max(200).optional(),
        }),
        readOnly: true,
        run: (a, call) => call('GET', `/outbound${qs(a)}`),
      }),
      pause_sending: define({
        description: "Stop an app's outbound mail (queued mail waits).",
        input: appId.extend({ reason: z.string().max(500).optional() }),
        run: (a, call) => call('POST', `/apps/${a.app_id}/pause`, { reason: a.reason }),
      }),
      resume_sending: define({
        description: "Resume an app's outbound mail.",
        input: appId,
        run: (a, call) => call('POST', `/apps/${a.app_id}/resume`),
      }),
      get_warmup: define({
        description:
          "IP warm-up: settings, today's budget, real vs seed mail, inbox/spam placement of the " +
          'last days and paused receivers.',
        input: z.object({}),
        readOnly: true,
        run: (_a, call) => call('GET', '/warmup'),
      }),
      update_warmup: define({
        description:
          'Change IP warm-up settings: start_date, schedule ("1:50,2:100,..."), seeding_enabled, ' +
          'volume_mode/volume_value, per_seed_cap, taper_enabled.',
        input: WarmupPatch,
        run: (a, call) => call('PATCH', '/warmup', a),
      }),
      retry_outbound: define({
        description:
          'Try queued outgoing mail again now: one recipient (recipient_id, from outbound_queue), ' +
          'or every deferred recipient of an app and/or a receiving domain.',
        input: z.object({
          recipient_id: uuid.optional(),
          app_id: uuid.optional(),
          domain: z.string().max(253).optional(),
        }),
        run: ({ recipient_id, ...all }, call) =>
          recipient_id
            ? call('POST', `/outbound/${recipient_id}/retry`)
            : call('POST', `/outbound/retry${qs(all)}`),
      }),
      cancel_outbound: define({
        description: 'Cancel a queued recipient of an outgoing mail (it is not sent).',
        input: z.object({ recipient_id: uuid }),
        destructive: true,
        run: (a, call) => call('POST', `/outbound/${a.recipient_id}/cancel`),
      }),
      list_suppressions: define({
        description: 'Suppressed recipients (hard bounces, complaints, unsubscribes) per app.',
        input: z.object({
          app_id: uuid.optional(),
          q: z.string().max(200).optional(),
          limit: z.number().int().min(1).max(500).default(100),
        }),
        readOnly: true,
        run: (a, call) => call('GET', `/suppressions${qs(a)}`),
      }),
      delete_suppression: define({
        description: 'Allow mail to a suppressed address of an app again.',
        input: appId.extend({ address: z.string().max(320) }),
        destructive: true,
        run: (a, call) =>
          call('DELETE', `/suppressions/${a.app_id}/${encodeURIComponent(a.address)}`),
      }),
      check_blocklists: define({
        description: "Whether the server's sending IPs are on DNS blocklists.",
        input: z.object({}),
        readOnly: true,
        run: (_a, call) => call('GET', '/blocklists'),
      }),
      log_stats: define({
        description: 'Log counts by level and category over the last hours (default 24).',
        input: z.object({ hours: z.number().int().min(1).max(2160).optional() }),
        readOnly: true,
        run: (a, call) => call('GET', `/logs/stats${qs(a)}`),
      }),
      list_all_accounts: define({
        description: 'Mailboxes across all apps; filter by app_id or q (address).',
        input: z.object({
          app_id: uuid.optional(),
          q: z.string().max(200).optional(),
          limit: z.number().int().min(1).max(500).default(200),
        }),
        readOnly: true,
        run: (a, call) => call('GET', `/accounts${qs(a)}`),
      }),
      set_account_quota: define({
        description: "Set a mailbox's storage quota in bytes (default 1 GB).",
        input: appId.extend({ account_id: uuid, quota_bytes: z.number().int().min(0) }),
        run: (a, call) =>
          call('PUT', `/apps/${a.app_id}/accounts/${a.account_id}/quota`, {
            quota_bytes: a.quota_bytes,
          }),
      }),
      dmarc_reports: define({
        description:
          'DMARC aggregate reports received for our domains (summary); report_id for one report.',
        input: z.object({
          report_id: uuid.optional(),
          days: z.number().int().min(1).max(366).optional(),
          domain: z.string().max(253).optional(),
        }),
        readOnly: true,
        run: ({ report_id, ...q }, call) =>
          call('GET', report_id ? `/reports/dmarc/${report_id}` : `/reports/dmarc${qs(q)}`),
      }),
      tls_reports: define({
        description: 'SMTP TLS (TLS-RPT) reports received for our domains.',
        input: z.object({ days: z.number().int().min(1).max(366).optional() }),
        readOnly: true,
        run: (a, call) => call('GET', `/reports/tls${qs(a)}`),
      }),
      get_pass: define({
        description: 'One developer invite (pass) with its guest and apps.',
        input: z.object({ pass_id: uuid }),
        readOnly: true,
        run: (a, call) => call('GET', `/passes/${a.pass_id}`),
      }),
      list_passes: define({
        description: 'List developer invites (passes) with their guests and app counts.',
        input: z.object({}),
        readOnly: true,
        run: (_a, call) => call('GET', '/passes'),
      }),
      create_pass: define({
        description:
          'Create a developer invite for a friend. Returns the code once; the guest logs in at ' +
          '/console with it.',
        input: createPassSchema,
        run: (a, call) => call('POST', '/passes', a),
      }),
      update_pass: define({
        description:
          'Change a pass: ceilings, features, expiry, status (suspended/revoked suspends its ' +
          'apps; active resumes them), or email (corrects the sign-in address of a used pass).',
        input: z.object({ pass_id: uuid }).extend(updatePassSchema.shape),
        destructive: true,
        run: ({ pass_id, ...patch }, call) => call('PATCH', `/passes/${pass_id}`, patch),
      }),
    })
  }
  // Everything an app key can manage, per app. Guests also read and send mail in their own apps;
  // the admin connection never does, so guests' mailboxes stay closed to it (decision A2).
  const skip = scope === 'guest' ? NOT_FOR_GUESTS : NOT_FOR_ADMIN
  for (const [name, def] of Object.entries(appTools())) {
    if (name in tools || skip.has(name)) continue
    tools[name] = forApp(def)
  }
  return tools
}

/** An app tool for managers: takes app_id and calls that app's tenant routes. */
function forApp(def: ToolDef<z.ZodObject>): ToolDef<z.ZodObject> {
  return {
    ...def,
    description: `${def.description} (per app)`,
    input: appId.extend(def.input.shape),
    run: ({ app_id, ...rest }, call, ctx) =>
      def.run(rest, (method, path, body) => call(method, `/apps/${app_id}/v1${path}`, body), ctx),
  }
}

const TEXT_TYPES = /^(text\/|application\/(json|xml|csv|x-yaml|yaml)\b)/i
/** Attachments larger than this are not inlined into a tool result. */
const MAX_TOOL_ATTACHMENT = 5 * 1024 * 1024

const attachmentInput = z.object({
  filename: z.string().min(1).max(255),
  content: z.string().describe('Base64 file content'),
  content_type: z.string().max(255).optional(),
})
const addresses = z.array(z.string().max(320)).max(50)
/** A triage label, stored as an IMAP/JMAP keyword (clients show it as a tag). */
const label = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, 'letters, digits, - and _')

/**
 * Mail-client tools on mailboxes: search and read, threads, attachments, flags and folders,
 * reply, forward and drafts. With `accountId` every tool works on that one mailbox (a mailbox
 * grant) and takes no `account_id`.
 */
export function mailTools(opts: { accountId?: string; grant?: MailboxGrant } = {}) {
  const grant = opts.grant
  const fixed = grant?.accountId ?? opts.accountId
  /** Mailbox grants without send permission only save drafts. */
  const draftsOnly = Boolean(grant && !grant.canSend)
  const limited = <A extends object>(
    run: (a: A, call: ApiCall) => ReturnType<ApiCall>,
    sends: (a: object) => boolean = () => true,
  ) =>
    grant?.canSend
      ? async (a: A, call: ApiCall) => {
          if (!sends(a)) return run(a, call)
          if (!(await grant.takeSend())) {
            return {
              ok: false,
              status: 429,
              body: {
                error: {
                  code: 'ai_send_limit',
                  message:
                    'The daily send limit of this connection is reached. Save a draft instead.',
                },
              },
            }
          }
          const r = await run(a, call)
          if (!r.ok) await grant.returnSend()
          return r
        }
      : run
  const base = fixed
    ? z.object({})
    : z.object({ account_id: uuid.describe('The mailbox (account) id, see list_accounts') })
  const acct = (a: object) => `/accounts/${fixed ?? (a as { account_id?: string }).account_id}`
  const strip = (a: object) => {
    const { account_id: _ignored, ...rest } = a as Record<string, unknown>
    return rest
  }
  const mailbox = z
    .string()
    .max(64)
    .describe('Mailbox role (inbox, sent, drafts, junk, trash, archive), name or id')
  const body = {
    text: z.string().optional().describe('Plain text body'),
    html: z.string().optional(),
    attachments: z.array(attachmentInput).max(20).optional(),
  }
  const mode = draftsOnly
    ? z
        .enum(['draft'])
        .default('draft')
        .describe('This connection may not send: the message is saved in Drafts')
    : z
        .enum(['send', 'draft'])
        .default('send')
        .describe('send it now, or only save it in Drafts for a person to review')
  const isSend = (a: object) => (a as { mode?: string }).mode !== 'draft'

  return {
    list_mailboxes: define({
      description: 'Folders of the mailbox with total and unread counts.',
      input: base,
      readOnly: true,
      run: (a, call) => call('GET', `${acct(a)}/mailboxes`),
    }),
    list_messages: define({
      description:
        'Messages, newest first, with sender, subject, preview and keywords ($seen = read, ' +
        '$flagged = starred). Filter by mailbox and search with q (subject, addresses and body; ' +
        'every word must match). Page with next_cursor.',
      input: base.extend({
        mailbox: mailbox.optional(),
        q: z.string().min(1).max(200).optional().describe('Search words'),
        since: z
          .string()
          .max(40)
          .optional()
          .describe(
            'Only mail received after this ISO time, e.g. for a briefing since the last one',
          ),
        unread: z.boolean().optional().describe('true: only unread, false: only read'),
        label: label.optional().describe('Only messages with this label'),
        limit: z.number().int().min(1).max(100).default(20),
        cursor: z.string().max(200).optional(),
      }),
      readOnly: true,
      run: ({ label: keyword, ...a }, call) =>
        call('GET', `${acct(a)}/messages${qs({ ...strip(a), keyword })}`),
    }),
    get_message: define({
      description: 'One message with its text and html body and attachment list.',
      input: base.extend({ message_id: uuid }),
      readOnly: true,
      run: (a, call) => call('GET', `${acct(a)}/messages/${a.message_id}`),
    }),
    get_thread: define({
      description: 'The whole conversation of a message (thread_id), oldest first, with text.',
      input: base.extend({ thread_id: uuid }),
      readOnly: true,
      run: (a, call) => call('GET', `${acct(a)}/threads/${a.thread_id}`),
    }),
    get_attachment: define({
      description:
        "An attachment by its position in get_message's attachments (from 0). Text files come " +
        'back as text, others as base64 (up to 5 MB).',
      input: base.extend({ message_id: uuid, index: z.number().int().min(0).max(999) }),
      readOnly: true,
      run: async (a, call) => {
        const r = await call(
          'GET',
          `${acct(a)}/messages/${a.message_id}/attachments/${a.index}?encoding=base64`,
        )
        if (!r.ok) return r
        const att = r.body as {
          filename: string
          content_type: string
          size: number
          content: string
        }
        if (att.size > MAX_TOOL_ATTACHMENT) {
          const { content: _c, ...meta } = att
          return {
            ok: false,
            status: 413,
            body: { error: { code: 'too_large', message: 'Attachment is over 5 MB' }, ...meta },
          }
        }
        if (TEXT_TYPES.test(att.content_type)) {
          const { content, ...meta } = att
          return { ...r, body: { ...meta, text: Buffer.from(content, 'base64').toString('utf8') } }
        }
        return r
      },
    }),
    update_message: define({
      description:
        'Mark read or unread, star or unstar, add or remove triage labels, or move a message ' +
        'to another mailbox.',
      input: base.extend({
        message_id: uuid,
        seen: z.boolean().optional(),
        flagged: z.boolean().optional(),
        move_to: mailbox.optional(),
        add_labels: z.array(label).max(20).optional().describe('Triage labels, e.g. needs-reply'),
        remove_labels: z.array(label).max(20).optional(),
      }),
      run: async (a, call) => {
        const path = `${acct(a)}/messages/${a.message_id}`
        const cur = await call('GET', path)
        if (!cur.ok) return cur
        const msg = (cur.body as { message: { keywords: string[] } }).message
        const kw = new Set(msg.keywords)
        for (const [flag, on] of [
          ['$seen', a.seen],
          ['$flagged', a.flagged],
        ] as const) {
          if (on === true) kw.add(flag)
          if (on === false) kw.delete(flag)
        }
        for (const l of a.add_labels ?? []) kw.add(l.toLowerCase())
        for (const l of a.remove_labels ?? []) kw.delete(l.toLowerCase())
        const patch: { keywords: string[]; mailbox_ids?: string[] } = { keywords: [...kw] }
        if (a.move_to) {
          const boxes = await call('GET', `${acct(a)}/mailboxes`)
          if (!boxes.ok) return boxes
          const want = a.move_to.toLowerCase()
          const list = (
            boxes.body as { mailboxes: { id: string; name: string; role: string | null }[] }
          ).mailboxes
          const box = list.find(
            (b) => b.id === a.move_to || b.role === want || b.name.toLowerCase() === want,
          )
          if (!box) {
            return {
              ok: false,
              status: 404,
              body: { error: { code: 'not_found', message: `No mailbox ${a.move_to}` } },
            }
          }
          patch.mailbox_ids = [box.id]
        }
        return call('PATCH', path, patch)
      },
    }),
    delete_message: define({
      description: 'Delete a message permanently (move_to trash with update_message is undoable).',
      input: base.extend({ message_id: uuid }),
      destructive: true,
      run: (a, call) => call('DELETE', `${acct(a)}/messages/${a.message_id}`),
    }),
    reply_message: define({
      description:
        'Reply from this mailbox: Re: subject and threading headers are set, the original is ' +
        'quoted below text. reply_all also answers the other To and Cc recipients.',
      input: base.extend({
        message_id: uuid,
        ...body,
        reply_all: z.boolean().default(false),
        quote: z.boolean().default(true),
        mode,
      }),
      run: limited(
        ({ message_id, ...a }, call) =>
          call('POST', `${acct(a)}/messages/${message_id}/reply`, strip(a)),
        isSend,
      ),
    }),
    forward_message: define({
      description: 'Forward a message (the original is attached) with an optional note.',
      input: base.extend({
        message_id: uuid,
        to: addresses.min(1),
        cc: addresses.optional(),
        bcc: addresses.optional(),
        ...body,
        mode,
      }),
      run: limited(
        ({ message_id, ...a }, call) =>
          call('POST', `${acct(a)}/messages/${message_id}/forward`, strip(a)),
        isSend,
      ),
    }),
    create_draft: define({
      description:
        'Save a new message in Drafts (it is not sent). Recipients may be empty; ' +
        'in_reply_to_id makes it a reply in that thread.',
      input: base.extend({
        to: addresses.default([]),
        cc: addresses.optional(),
        bcc: addresses.optional(),
        subject: z.string().max(998).default(''),
        ...body,
        in_reply_to_id: uuid.optional(),
      }),
      run: (a, call) => call('POST', `${acct(a)}/drafts`, strip(a)),
    }),
    ...(draftsOnly
      ? {}
      : {
          send_draft: define({
            description: 'Send a draft from Drafts and remove it there.',
            input: base.extend({ message_id: uuid }),
            destructive: true,
            run: limited((a, call) => call('POST', `${acct(a)}/drafts/${a.message_id}/send`)),
          }),
        }),
    ...(grant?.canSend
      ? {
          send_message: define({
            description: 'Send a new message from this mailbox (counts against the daily limit).',
            input: z.object({
              to: addresses.min(1),
              cc: addresses.optional(),
              bcc: addresses.optional(),
              subject: z.string().max(998),
              ...body,
            }),
            destructive: true,
            run: limited(async (a, call) => {
              const me = await call('GET', acct(a))
              if (!me.ok) return me
              const { address, display_name } = (
                me.body as { account: { address: string; display_name: string | null } }
              ).account
              const from = display_name
                ? `"${display_name.replace(/["\\]/g, '')}" <${address}>`
                : address
              return call('POST', '/emails', { from, ...a })
            }),
          }),
        }
      : {}),
  }
}

/** Tools of a mailbox grant: that mailbox's mail, nothing else of the app. */
function mailboxTools(grant: MailboxGrant) {
  return {
    get_mailbox: define({
      description: 'The connected mailbox: address, name, quota and settings.',
      input: z.object({}),
      readOnly: true,
      run: (_a, call) => call('GET', `/accounts/${grant.accountId}`),
    }),
    ...mailTools({ grant }),
  }
}

/** Tools for one app's code (API key): what the /v1 API does. */
/** The body of POST /v1/emails (Resend compatible). */
const sendEmailInput = z.object({
  from: z.string().max(320),
  to: z.union([z.string(), z.array(z.string()).max(50)]),
  subject: z.string().max(998).optional(),
  html: z.string().optional(),
  text: z.string().optional(),
  cc: z.union([z.string(), z.array(z.string())]).optional(),
  bcc: z.union([z.string(), z.array(z.string())]).optional(),
  reply_to: z.union([z.string(), z.array(z.string())]).optional(),
  template: z
    .object({
      name: z.string(),
      variables: z.record(z.string(), z.unknown()).optional(),
      language: z.enum(['tr', 'en']).optional(),
    })
    .optional(),
  scheduled_at: z.string().optional(),
})

function appTools() {
  return {
    get_app: define({
      description: 'The app this key belongs to: domain, features, limits.',
      input: z.object({}),
      readOnly: true,
      run: (_a, call) => call('GET', '/app'),
    }),
    send_email: define({
      description:
        'Send an email (Resend compatible). Give html and/or text, or a template ' +
        '({ name, variables, language }): built-in or stored by the app; see list_templates. ' +
        "from: any address on the app's domain, a verified own domain or a claimed address.",
      input: sendEmailInput,
      run: (a, call) => call('POST', '/emails', a),
    }),
    get_email: define({
      description: 'Status of a sent email, per recipient.',
      input: z.object({ email_id: uuid }),
      readOnly: true,
      run: (a, call) => call('GET', `/emails/${a.email_id}`),
    }),
    list_emails: define({
      description: 'Recently sent emails, newest first.',
      input: z.object({ limit: z.number().int().min(1).max(100).default(20) }),
      readOnly: true,
      run: (a, call) => call('GET', `/emails${qs(a)}`),
    }),
    list_templates: define({
      description: 'Built-in and stored templates of the app, with their variables.',
      input: z.object({}),
      readOnly: true,
      run: (_a, call) => call('GET', '/templates'),
    }),
    save_template: define({
      description:
        'Create a stored template, or replace the content of one with the same name. Content is ' +
        'Markdown (put into the ready layout) or HTML, with {{variable}} or ' +
        '{{variable|fallback}} placeholders.',
      input: z.object({
        name: z.string().max(64),
        description: z.string().max(500).optional(),
        language: z.enum(['tr', 'en']).optional(),
        subject: z.string().max(500),
        markdown: z.string().optional(),
        html: z.string().optional(),
        text: z.string().optional(),
      }),
      run: async (a, call) => {
        const created = await call('POST', '/templates', a)
        if (created.status !== 409) return created
        const { name, ...rest } = a
        return call('PATCH', `/templates/${encodeURIComponent(name)}`, rest)
      },
    }),
    list_accounts: define({
      description: 'Mailbox accounts of the app.',
      input: z.object({}),
      readOnly: true,
      run: (_a, call) => call('GET', '/accounts?limit=200'),
    }),
    create_account: define({
      description:
        'Open a mailbox (or an AI agent mailbox with kind: agent). Without a password one is ' +
        'generated and returned once.',
      input: z.object({
        local_part: z.string().max(64),
        domain: z.string().max(253).optional(),
        display_name: z.string().max(200).optional(),
        password: z.string().min(12).max(128).optional(),
        kind: z
          .enum(['person', 'agent'])
          .optional()
          .describe(
            'agent: a mailbox for an AI agent (e.g. support@), worked with the mail tools; ' +
              'no password, no IMAP login. Subscribe to email.received with a webhook to react.',
          ),
      }),
      run: (a, call) => call('POST', '/accounts', a),
    }),
    update_account: define({
      description: 'Change display name, password or forwarding ({ to: [...], keep_copy }).',
      input: z.object({
        account_id: uuid,
        display_name: z.string().max(200).nullable().optional(),
        password: z.string().min(12).max(128).optional(),
        forwarding: z
          .object({ to: z.array(z.string()), keep_copy: z.boolean().optional() })
          .nullable()
          .optional(),
      }),
      run: ({ account_id, ...patch }, call) => call('PATCH', `/accounts/${account_id}`, patch),
    }),
    delete_account: define({
      description: 'Delete a mailbox with all its mail.',
      input: z.object({ account_id: uuid }),
      destructive: true,
      run: (a, call) => call('DELETE', `/accounts/${a.account_id}`),
    }),
    ...mailTools(),
    list_domains: define({
      description: "The app's own domains.",
      input: z.object({}),
      readOnly: true,
      run: (_a, call) => call('GET', '/domains'),
    }),
    add_domain: define({
      description: 'Add an own domain; returns the DNS records to publish.',
      input: z.object({ domain: z.string().min(4).max(253) }),
      run: (a, call) => call('POST', '/domains', a),
    }),
    verify_domain: define({
      description: "Check an own domain's DNS.",
      input: z.object({ domain_id: uuid }),
      run: (a, call) => call('POST', `/domains/${a.domain_id}/verify`),
    }),
    list_webhooks: define({
      description: "The app's webhooks.",
      input: z.object({}),
      readOnly: true,
      run: (_a, call) => call('GET', '/webhooks'),
    }),
    create_webhook: define({
      description: 'Create a signed webhook; returns its secret once.',
      input: z.object({ url: publicUrlSchema, events: z.array(z.enum(WEBHOOK_EVENTS)).min(1) }),
      run: (a, call) => call('POST', '/webhooks', a),
    }),
    delete_webhook: define({
      description: 'Delete a webhook.',
      input: z.object({ webhook_id: uuid }),
      destructive: true,
      run: (a, call) => call('DELETE', `/webhooks/${a.webhook_id}`),
    }),
    send_magic_link: define({
      description: 'Mail a one-time sign-in link to one of your users.',
      input: z.object({
        email: z.string().max(320),
        redirect_url: z.url(),
        language: z.enum(['tr', 'en']).optional(),
      }),
      run: (a, call) => call('POST', '/magic-links', a),
    }),
    verify_magic_link: define({
      description: 'Consume a magic link token; returns whose it was.',
      input: z.object({ token: z.string().min(16).max(200) }),
      run: (a, call) => call('POST', '/magic-links/verify', a),
    }),
    create_invite: define({
      description: 'Create an invite code that lets someone open a mailbox (/v1/signup).',
      input: z.object({
        note: z.string().max(200).optional(),
        local_part: z.string().max(64).optional(),
        max_uses: z.number().int().min(1).max(10_000).optional(),
      }),
      run: (a, call) => call('POST', '/invites', a),
    }),
    list_addresses: define({
      description: '@base-domain send addresses the app holds.',
      input: z.object({}),
      readOnly: true,
      run: (_a, call) => call('GET', '/addresses'),
    }),
    claim_address: define({
      description: 'Claim <local_part>@<base domain> as a send address (needs base domain access).',
      input: z.object({ local_part: z.string().max(64) }),
      run: (a, call) => call('POST', '/addresses', a),
    }),
    release_address: define({
      description: 'Give a claimed @base-domain send address back.',
      input: z.object({ address_id: uuid }),
      destructive: true,
      run: (a, call) => call('DELETE', `/addresses/${a.address_id}`),
    }),
    delete_domain: define({
      description: 'Remove an own domain (its mailboxes stop receiving there).',
      input: z.object({ domain_id: uuid }),
      destructive: true,
      run: (a, call) => call('DELETE', `/domains/${a.domain_id}`),
    }),
    list_invites: define({
      description: 'Invite codes for opening mailboxes, with their uses.',
      input: z.object({}),
      readOnly: true,
      run: (_a, call) => call('GET', '/invites'),
    }),
    revoke_invite: define({
      description: 'Revoke an invite code.',
      input: z.object({ invite_id: uuid }),
      destructive: true,
      run: (a, call) => call('DELETE', `/invites/${a.invite_id}`),
    }),
    delete_template: define({
      description: 'Delete a stored template.',
      input: z.object({ name: z.string().min(1).max(100) }),
      destructive: true,
      run: (a, call) => call('DELETE', `/templates/${encodeURIComponent(a.name)}`),
    }),
    get_vacation: define({
      description: "A mailbox's auto-reply (vacation) setting.",
      input: z.object({ account_id: uuid }),
      readOnly: true,
      run: (a, call) => call('GET', `/accounts/${a.account_id}/vacation`),
    }),
    send_batch: define({
      description: 'Send up to 100 emails in one call (each like send_email).',
      input: z.object({ emails: z.array(sendEmailInput).min(1).max(100) }),
      run: (a, call) => call('POST', '/emails/batch', a.emails),
    }),
    reschedule_email: define({
      description: 'Move a scheduled email to another time (ISO 8601 with offset).',
      input: z.object({ email_id: uuid, scheduled_at: z.string().max(40) }),
      run: (a, call) => call('PATCH', `/emails/${a.email_id}`, { scheduled_at: a.scheduled_at }),
    }),
    cancel_email: define({
      description: 'Cancel a scheduled email before it is sent.',
      input: z.object({ email_id: uuid }),
      destructive: true,
      run: (a, call) => call('POST', `/emails/${a.email_id}/cancel`),
    }),
    get_template: define({
      description: 'One stored or built-in template with its content and variables.',
      input: z.object({ name: z.string().min(1).max(100) }),
      readOnly: true,
      run: (a, call) => call('GET', `/templates/${encodeURIComponent(a.name)}`),
    }),
    preview_template: define({
      description: 'Render a template with variables: subject, html and text, nothing is sent.',
      input: z.object({
        name: z.string().min(1).max(100),
        variables: z.record(z.string(), z.unknown()).optional(),
        language: z.enum(['tr', 'en']).optional(),
      }),
      readOnly: true,
      run: ({ name, ...body }, call) =>
        call('POST', `/templates/${encodeURIComponent(name)}/preview`, body),
    }),
    get_account: define({
      description: 'One mailbox: address, kind, quota and usage, forwarding.',
      input: z.object({ account_id: uuid }),
      readOnly: true,
      run: (a, call) => call('GET', `/accounts/${a.account_id}`),
    }),
    set_vacation: define({
      description:
        "Set a mailbox's auto-reply: enabled, from_date/to_date (ISO), subject, text_body, " +
        'html_body.',
      input: z.object({
        account_id: uuid,
        enabled: z.boolean().optional(),
        from_date: z.string().max(40).nullable().optional(),
        to_date: z.string().max(40).nullable().optional(),
        subject: z.string().max(250).nullable().optional(),
        text_body: z.string().max(20_000).nullable().optional(),
        html_body: z.string().max(100_000).nullable().optional(),
      }),
      run: ({ account_id, ...body }, call) => call('PUT', `/accounts/${account_id}/vacation`, body),
    }),
    get_rules: define({
      description: "A mailbox's inbound rules (conditions -> actions), in order.",
      input: z.object({ account_id: uuid }),
      readOnly: true,
      run: (a, call) => call('GET', `/accounts/${a.account_id}/rules`),
    }),
    set_rules: define({
      description:
        "Replace a mailbox's inbound rules. Read get_rules first and send the whole list back.",
      input: z.object({ account_id: uuid, rules: rulesSchema }),
      run: (a, call) => call('PUT', `/accounts/${a.account_id}/rules`, { rules: a.rules }),
    }),
    get_domain: define({
      description: 'One own domain with its DNS records and verification state.',
      input: z.object({ domain_id: uuid }),
      readOnly: true,
      run: (a, call) => call('GET', `/domains/${a.domain_id}`),
    }),
    get_catch_all: define({
      description: 'Catch-all mailboxes per domain (mail to unknown addresses goes there).',
      input: z.object({}),
      readOnly: true,
      run: (_a, call) => call('GET', '/catch-all'),
    }),
    set_catch_all: define({
      description: 'Send mail to unknown addresses of a domain to one mailbox.',
      input: z.object({ domain: z.string().min(3).max(253), account_id: uuid }),
      run: (a, call) => call('PUT', '/catch-all', a),
    }),
    delete_catch_all: define({
      description: "Turn a domain's catch-all off (unknown addresses bounce again).",
      input: z.object({ domain: z.string().min(3).max(253) }),
      destructive: true,
      run: (a, call) => call('DELETE', `/catch-all/${encodeURIComponent(a.domain)}`),
    }),
    get_webhook: define({
      description: 'One webhook: url, events, enabled.',
      input: z.object({ webhook_id: uuid }),
      readOnly: true,
      run: (a, call) => call('GET', `/webhooks/${a.webhook_id}`),
    }),
    update_webhook: define({
      description: 'Change a webhook: url, events, or enabled.',
      input: z.object({
        webhook_id: uuid,
        url: publicUrlSchema.optional(),
        events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).optional(),
        enabled: z.boolean().optional(),
      }),
      run: ({ webhook_id, ...body }, call) => call('PATCH', `/webhooks/${webhook_id}`, body),
    }),
    rotate_webhook_secret: define({
      description: 'Give a webhook a new signing secret (returned once); the old one stops.',
      input: z.object({ webhook_id: uuid }),
      destructive: true,
      run: (a, call) => call('POST', `/webhooks/${a.webhook_id}/rotate-secret`),
    }),
    list_webhook_deliveries: define({
      description: 'Recent deliveries of a webhook with status codes and errors.',
      input: z.object({ webhook_id: uuid, limit: z.number().int().min(1).max(100).default(20) }),
      readOnly: true,
      run: ({ webhook_id, ...q }, call) =>
        call('GET', `/webhooks/${webhook_id}/deliveries${qs(q)}`),
    }),
    retry_webhook_delivery: define({
      description: 'Send a webhook delivery again.',
      input: z.object({ webhook_id: uuid, delivery_id: uuid }),
      run: (a, call) => call('POST', `/webhooks/${a.webhook_id}/deliveries/${a.delivery_id}/retry`),
    }),
    ...audienceTools(),
  }
}

/** Newsletter tools of an app (feature `audiences`): contacts, topics, segments, broadcasts. */
function audienceTools() {
  const lang = z.enum(['tr', 'en'])
  const content = {
    subject: z.string().max(998).optional(),
    preview_text: z.string().max(300).optional(),
    markdown: z.string().optional(),
    html: z.string().optional(),
    template: z.string().max(64).optional(),
    segment_id: uuid.optional(),
    topic_id: uuid.optional(),
  }
  return {
    contact_stats: define({
      description: 'How many contacts the app has, by status, and the last 30 days.',
      input: z.object({}),
      readOnly: true,
      run: (_a, call) => call('GET', '/contacts/stats'),
    }),
    list_contacts: define({
      description: 'Newsletter contacts, newest first; search matches email and names.',
      input: z.object({
        search: z.string().max(200).optional(),
        status: z
          .enum(['subscribed', 'pending', 'unsubscribed', 'bounced', 'complained'])
          .optional(),
        limit: z.number().int().min(1).max(100).default(50),
        cursor: z.string().optional(),
      }),
      readOnly: true,
      run: (a, call) => call('GET', `/contacts${qs(a)}`),
    }),
    add_contact: define({
      description:
        'Add a newsletter contact. With double_opt_in a confirmation email goes out and the ' +
        'contact is pending until it confirms; topics/segments (ids) apply after confirming.',
      input: z.object({
        email: z.string().max(320),
        first_name: z.string().max(200).optional(),
        last_name: z.string().max(200).optional(),
        language: lang.optional(),
        properties: z.record(z.string(), z.unknown()).optional(),
        double_opt_in: z.boolean().optional(),
        topics: z.array(uuid).optional(),
        segments: z.array(uuid).optional(),
      }),
      run: (a, call) => call('POST', '/contacts', a),
    }),
    update_contact: define({
      description:
        'Change a contact (by id or email): names, language, properties (merged; null removes ' +
        'one) or unsubscribed.',
      input: z.object({
        contact: z.string().max(320),
        first_name: z.string().max(200).nullable().optional(),
        last_name: z.string().max(200).nullable().optional(),
        language: lang.nullable().optional(),
        properties: z.record(z.string(), z.unknown()).optional(),
        unsubscribed: z.boolean().optional(),
      }),
      run: ({ contact, ...rest }, call) =>
        call('PATCH', `/contacts/${encodeURIComponent(contact)}`, rest),
    }),
    delete_contact: define({
      description: 'Delete a contact (by id or email).',
      input: z.object({ contact: z.string().max(320) }),
      destructive: true,
      run: (a, call) => call('DELETE', `/contacts/${encodeURIComponent(a.contact)}`),
    }),
    list_topics: define({
      description: 'Topics contacts can choose in the preference center.',
      input: z.object({}),
      readOnly: true,
      run: (_a, call) => call('GET', '/topics'),
    }),
    create_topic: define({
      description:
        'Create a topic. opt_in: everyone gets it until they leave; opt_out: only those who join.',
      input: z.object({
        name: z.string().max(100),
        description: z.string().max(500).optional(),
        default_subscription: z.enum(['opt_in', 'opt_out']).optional(),
        visible: z.boolean().optional(),
      }),
      run: (a, call) => call('POST', '/topics', a),
    }),
    list_segments: define({
      description: 'Segments (who a broadcast goes to), with contact counts.',
      input: z.object({}),
      readOnly: true,
      run: (_a, call) => call('GET', '/segments'),
    }),
    create_segment: define({
      description:
        'Create a segment. filter: { match: all|any, conditions: [{ field, op, value }] }; fields ' +
        'email, first_name, last_name, language, status, source, created_at, properties.<name>; ' +
        'ops eq, neq, contains, starts_with, exists, not_exists, gt, gte, lt, lte.',
      input: z.object({
        name: z.string().max(100),
        description: z.string().max(500).optional(),
        filter: z
          .object({
            match: z.enum(['all', 'any']).optional(),
            conditions: z
              .array(
                z.object({
                  field: z.string().max(100),
                  op: z.string().max(20),
                  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
                }),
              )
              .max(20),
          })
          .optional(),
      }),
      run: (a, call) => call('POST', '/segments', a),
    }),
    list_broadcasts: define({
      description: 'Broadcasts (newsletters) of the app.',
      input: z.object({}),
      readOnly: true,
      run: (_a, call) => call('GET', '/broadcasts'),
    }),
    get_broadcast: define({
      description: 'A broadcast with its recipient and engagement counts.',
      input: z.object({ broadcast_id: uuid }),
      readOnly: true,
      run: (a, call) => call('GET', `/broadcasts/${a.broadcast_id}`),
    }),
    create_broadcast: define({
      description:
        'Draft a broadcast. Content: markdown (ready layout), html or a stored template name. ' +
        'Placeholders: {{first_name|fallback}}, {{properties.x}}, {{email}}. The unsubscribe ' +
        'footer is added. No segment: all subscribed contacts; a topic narrows it to its ' +
        'subscribers. Check it with preview_broadcast and send_test_broadcast before sending.',
      input: z.object({
        name: z.string().max(200),
        from: z.string().max(320),
        reply_to: z.union([z.string(), z.array(z.string())]).optional(),
        ...content,
      }),
      run: (a, call) => call('POST', '/broadcasts', a),
    }),
    update_broadcast: define({
      description: 'Change a draft or scheduled broadcast.',
      input: z.object({
        broadcast_id: uuid,
        name: z.string().max(200).optional(),
        from: z.string().max(320).optional(),
        ...content,
      }),
      run: ({ broadcast_id, ...rest }, call) => call('PATCH', `/broadcasts/${broadcast_id}`, rest),
    }),
    preview_broadcast: define({
      description: 'Render a broadcast for one contact (by email) or a stand-in, without sending.',
      input: z.object({ broadcast_id: uuid, email: z.string().max(320).optional() }),
      readOnly: true,
      run: ({ broadcast_id, ...rest }, call) =>
        call('POST', `/broadcasts/${broadcast_id}/preview`, rest),
    }),
    send_test_broadcast: define({
      description: 'Send a broadcast now to up to 5 test addresses ([Test] in the subject).',
      input: z.object({
        broadcast_id: uuid,
        to: z.union([z.string(), z.array(z.string()).max(5)]),
      }),
      run: ({ broadcast_id, ...rest }, call) =>
        call('POST', `/broadcasts/${broadcast_id}/test`, rest),
    }),
    send_broadcast: define({
      description:
        'Send a broadcast to its whole audience now, or at scheduled_at (ISO time). This mails ' +
        'real people: confirm with the user first.',
      input: z.object({ broadcast_id: uuid, scheduled_at: z.string().optional() }),
      destructive: true,
      run: ({ broadcast_id, ...rest }, call) =>
        call('POST', `/broadcasts/${broadcast_id}/send`, rest),
    }),
    get_contact: define({
      description: 'One contact (by id or email) with its properties.',
      input: z.object({ contact: z.string().max(320) }),
      readOnly: true,
      run: (a, call) => call('GET', `/contacts/${encodeURIComponent(a.contact)}`),
    }),
    import_contacts: define({
      description:
        'Add many contacts at once (objects with email, first_name, last_name, language, ' +
        'unsubscribed and any other property). on_conflict: update (default) or skip.',
      input: z.object({
        contacts: z.array(z.record(z.string(), z.unknown())).min(1).max(10_000),
        on_conflict: z.enum(['update', 'skip']).optional(),
      }),
      run: (a, call) => call('POST', '/contacts/import', a),
    }),
    export_contacts: define({
      description: 'All contacts of the app as JSON.',
      input: z.object({}),
      readOnly: true,
      run: (_a, call) => call('GET', '/contacts/export?format=json'),
    }),
    get_contact_topics: define({
      description: 'Which topics a contact is subscribed to.',
      input: z.object({ contact: z.string().max(320) }),
      readOnly: true,
      run: (a, call) => call('GET', `/contacts/${encodeURIComponent(a.contact)}/topics`),
    }),
    set_contact_topics: define({
      description: 'Subscribe a contact to topics or unsubscribe it ({ id, subscribed }).',
      input: z.object({
        contact: z.string().max(320),
        topics: z
          .array(z.object({ id: uuid, subscribed: z.boolean() }))
          .min(1)
          .max(50),
      }),
      run: (a, call) =>
        call('PATCH', `/contacts/${encodeURIComponent(a.contact)}/topics`, { topics: a.topics }),
    }),
    update_topic: define({
      description: 'Change a topic: name, description, default_subscription, visible.',
      input: z.object({ topic_id: uuid }).extend(updateTopicSchema.shape),
      run: ({ topic_id, ...body }, call) => call('PATCH', `/topics/${topic_id}`, body),
    }),
    delete_topic: define({
      description: 'Delete a topic (subscriptions to it are dropped).',
      input: z.object({ topic_id: uuid }),
      destructive: true,
      run: (a, call) => call('DELETE', `/topics/${a.topic_id}`),
    }),
    update_segment: define({
      description: 'Change a segment: name, description, filter.',
      input: z.object({ segment_id: uuid }).extend(updateSegmentSchema.shape),
      run: ({ segment_id, ...body }, call) => call('PATCH', `/segments/${segment_id}`, body),
    }),
    delete_segment: define({
      description: 'Delete a segment (its contacts stay).',
      input: z.object({ segment_id: uuid }),
      destructive: true,
      run: (a, call) => call('DELETE', `/segments/${a.segment_id}`),
    }),
    list_segment_contacts: define({
      description: 'Contacts in a segment.',
      input: z.object({
        segment_id: uuid,
        limit: z.number().int().min(1).max(100).default(50),
        cursor: z.string().max(200).optional(),
      }),
      readOnly: true,
      run: ({ segment_id, ...q }, call) => call('GET', `/segments/${segment_id}/contacts${qs(q)}`),
    }),
    add_segment_contacts: define({
      description: 'Add contacts (ids or emails) to a segment.',
      input: z.object({
        segment_id: uuid,
        contacts: z.array(z.string().min(1).max(320)).min(1).max(1000),
      }),
      run: (a, call) =>
        call('POST', `/segments/${a.segment_id}/contacts`, { contacts: a.contacts }),
    }),
    remove_segment_contact: define({
      description: 'Take a contact (id or email) out of a segment.',
      input: z.object({ segment_id: uuid, contact: z.string().max(320) }),
      run: (a, call) =>
        call('DELETE', `/segments/${a.segment_id}/contacts/${encodeURIComponent(a.contact)}`),
    }),
    list_forms: define({
      description: 'Hosted signup forms of the app with their public URLs.',
      input: z.object({}),
      readOnly: true,
      run: (_a, call) => call('GET', '/forms'),
    }),
    create_form: define({
      description:
        'Create a hosted signup form (public page /s/<id>): topics and segment to join, ' +
        'double opt-in mail language and sender, redirect after confirming.',
      input: createFormSchema,
      run: (a, call) => call('POST', '/forms', a),
    }),
    update_form: define({
      description: 'Change a signup form (enabled: false takes it offline).',
      input: z.object({ form_id: uuid }).extend(updateFormSchema.shape),
      run: ({ form_id, ...body }, call) => call('PATCH', `/forms/${form_id}`, body),
    }),
    delete_form: define({
      description: 'Delete a signup form.',
      input: z.object({ form_id: uuid }),
      destructive: true,
      run: (a, call) => call('DELETE', `/forms/${a.form_id}`),
    }),
    broadcast_audience: define({
      description: 'How many contacts a broadcast would reach, with a few examples.',
      input: z.object({ broadcast_id: uuid }),
      readOnly: true,
      run: (a, call) => call('GET', `/broadcasts/${a.broadcast_id}/audience`),
    }),
    delete_broadcast: define({
      description: 'Delete a draft broadcast.',
      input: z.object({ broadcast_id: uuid }),
      destructive: true,
      run: (a, call) => call('DELETE', `/broadcasts/${a.broadcast_id}`),
    }),
    cancel_broadcast: define({
      description: 'Stop a scheduled or running broadcast; recipients not reached yet are skipped.',
      input: z.object({ broadcast_id: uuid }),
      destructive: true,
      run: (a, call) => call('POST', `/broadcasts/${a.broadcast_id}/cancel`),
    }),
  }
}

/**
 * What app code does at runtime with its API key. Left out for guests to stay under the 100
 * tools per server some MCP clients accept (Antigravity refuses the whole server above that).
 */
const NOT_FOR_GUESTS = new Set([
  'send_batch',
  'reschedule_email',
  'cancel_email',
  'send_magic_link',
  'verify_magic_link',
])
const NOT_FOR_ADMIN = new Set([
  ...NOT_FOR_GUESTS,
  'send_email',
  'get_email',
  'list_emails',
  ...Object.keys(mailTools()),
])

/** The feature a guest's tool needs; the tool is hidden when the pass does not allow it. */
const TOOL_FEATURES: [AppFeature, RegExp][] = [
  ['webhooks', /_webhooks?(_|$)/],
  ['templates', /_templates?$/],
  ['invites', /_invites?$/],
  ['custom_domains', /_domains?$/],
  ['catch_all', /_catch_all$/],
  ['audiences', /(^|_)(contacts?|topics?|segments?|forms?|broadcasts?)(_|$)/],
  ['mailboxes', /_(accounts?|vacation|rules)$/],
]
const MAIL_TOOL_NAMES = new Set(Object.keys(mailTools()))

function toolFeature(name: string): AppFeature | undefined {
  if (MAIL_TOOL_NAMES.has(name)) return 'mailboxes'
  return TOOL_FEATURES.find(([, re]) => re.test(name))?.[0]
}

/** Registers the scope's tools; each calls the HTTP API as the connected identity. */
export function registerTools(
  server: McpServer,
  scope: McpScope,
  call: ApiCall,
  grant?: MailboxGrant,
  reveal?: ToolContext['reveal'],
  /** Guests: what the pass allows; tools of other features are not offered. */
  allowed?: AppFeatures,
): void {
  const ctx: ToolContext = { reveal }
  const tools: Record<string, ToolDef<z.ZodObject>> = scope === 'mailbox' && grant
    ? mailboxTools(grant)
    : scope === 'app'
      ? appTools()
      : scope === 'mailbox'
        ? {}
        : managerTools(scope)
  for (const [name, t] of Object.entries(tools)) {
    const feature = toolFeature(name)
    if (scope === 'guest' && allowed && feature && !allowed[feature]) continue
    server.registerTool(
      name,
      {
        description: t.description,
        inputSchema: t.input,
        annotations: {
          readOnlyHint: t.readOnly ?? false,
          destructiveHint: t.destructive ?? false,
          openWorldHint: false,
        },
      },
      async (args: unknown) => asResult(await t.run(args as Record<string, unknown>, call, ctx)),
    )
  }
}
