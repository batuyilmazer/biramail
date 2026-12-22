import { createHmac, timingSafeEqual } from 'node:crypto'
import type { EmailElement } from './react.js'

export type { EmailElement, RenderedEmail } from './react.js'
export { renderEmail, v } from './react.js'

/** API error, as returned in `{ error }`. */
export interface BiramailError {
  /** HTTP status, or 0 when the request never got a response. */
  statusCode: number
  /** Stable machine-readable code, e.g. `validation_error`, `daily_limit_reached`. */
  name: string
  message: string
  details?: unknown
}

/** Every call resolves to `{ data, error }` (the Resend SDK convention); it never throws for API errors. */
export type Result<T> = { data: T; error: null } | { data: null; error: BiramailError }

export interface Tag {
  name: string
  value: string
}

export interface Attachment {
  filename: string
  /** File content: a Buffer/Uint8Array, or a base64 string. */
  content: Uint8Array | string
  contentType?: string
}

export type BuiltinTemplateName =
  | 'verify_email'
  | 'verification_code'
  | 'password_reset'
  | 'magic_link'
  | 'invite'
  | 'notice'
  | 'welcome'
  | 'subscribe_confirm'
  | 'newsletter'
  | 'login_alert'
  | 'receipt'

/** A built-in template name, or the name or id of one of the app's stored templates. */
export type TemplateName = BuiltinTemplateName | (string & {})

/** One language version of a stored template: `markdown` (in the ready layout) or `html`. */
export interface TemplateContent {
  subject: string
  markdown?: string
  html?: string
  text?: string
  /** A React component, rendered to `html` locally (needs `react` and `react-dom`). */
  react?: EmailElement
}

export interface StoredTemplate {
  id: string
  name: string
  type: 'custom'
  description: string | null
  default_language: 'tr' | 'en'
  languages: ('tr' | 'en')[]
  variables: { name: string; required: boolean }[]
  content: Partial<Record<'tr' | 'en', TemplateContent>>
  created_at: string
  updated_at: string
}

export interface TemplateInput {
  name: string
  description?: string
  /** Default language; the flat `subject`/`markdown`/`html`/`text` fields are stored under it. */
  language?: 'tr' | 'en'
  subject?: string
  markdown?: string
  html?: string
  text?: string
  /** A React component, rendered to `html` locally; use `v('name')` for placeholders. */
  react?: EmailElement
  languages?: Partial<Record<'tr' | 'en', TemplateContent>>
}

/** A template instead of `html`/`text`; see `templates.list()` for the variables. */
export interface TemplateRef {
  name: TemplateName
  variables?: Record<string, unknown>
  language?: 'tr' | 'en'
}

export interface SendEmailOptions {
  from: string
  to: string | string[]
  /** Required unless `template` is given (the template supplies one). */
  subject?: string
  cc?: string | string[]
  bcc?: string | string[]
  replyTo?: string | string[]
  html?: string
  text?: string
  /**
   * A React component, rendered to `html` (and `text` when not given) in this process with
   * react-dom/server; needs `react` and `react-dom` installed. No outside service is used.
   */
  react?: EmailElement
  template?: TemplateRef
  headers?: Record<string, string>
  attachments?: Attachment[]
  tags?: Tag[]
  /** Delivery TTL: seconds or `15m`, `2h`, `1d`. Undelivered recipients expire after it. */
  ttl?: number | string
  /** Open / click tracking of the HTML body; missing keys follow the app's defaults (off). */
  tracking?: { opens?: boolean; clicks?: boolean }
  /** ISO 8601 date or a Date, at most 30 days ahead. */
  scheduledAt?: string | Date
  /**
   * Add one-click unsubscribe headers (for newsletters; needs exactly one recipient). A click
   * puts the recipient on the app's suppression list.
   */
  unsubscribe?: boolean
}

export type BatchEmailOptions = Omit<SendEmailOptions, 'attachments' | 'scheduledAt'>

export interface RequestOptions {
  /** Makes the call safe to retry: the same key returns the first response for 24 hours. */
  idempotencyKey?: string
}

export interface Email {
  object: 'email'
  id: string
  from: string
  to: string[]
  cc: string[]
  bcc: string[]
  reply_to: string[]
  subject: string | null
  tags: Tag[]
  message_id: string | null
  created_at: string
  scheduled_at: string | null
  expires_at?: string | null
  last_event: string | null
  recipients?: {
    address: string
    status: 'queued' | 'delivered' | 'bounced' | 'suppressed' | 'canceled'
    attempts: number
    last_response: string | null
    updated_at: string
  }[]
}

export interface DavCollection {
  id: string
  owner: string
  kind: 'calendars' | 'contacts'
  slug: string
  name: string
  revision: number
}
export interface DavItem {
  path: string
  uid: string
  etag: string
  content: string
  revision: number
}
export interface Account {
  calendars: boolean
  contacts: boolean
  id: string
  address: string
  local_part: string
  display_name: string | null
  /** Copies of incoming mail go to `to`; with keep_copy false they are not kept here. */
  forwarding: { to: string[]; keep_copy: boolean }
  /** `local+tag@` reaches this account and it may send as it. */
  plus_addressing: boolean
  /** Undo send: JMAP submissions wait this many seconds and can be canceled meanwhile. */
  send_delay_seconds: number
  /** Storage use; the limit is set by the service admin (default 1 GiB). */
  quota: {
    limit_bytes: number
    /** The account's own limit; null follows the app default. */
    quota_bytes: number | null
    used_bytes: number
    message_count: number
  }
  created_at: string
  updated_at: string
}

export type WebhookEventType =
  | 'email.sent'
  | 'email.scheduled'
  | 'email.delivered'
  | 'email.delivery_delayed'
  | 'email.bounced'
  | 'email.suppressed'
  | 'email.canceled'
  | 'email.complained'
  | 'email.opened'
  | 'email.clicked'
  | 'email.expired'
  | 'email.received'
  | 'account.quota_warning'
  | 'contact.created'
  | 'contact.updated'
  | 'contact.deleted'
  | 'contact.subscribed'
  | 'contact.unsubscribed'
  | 'broadcast.sent'

export type ContactStatus = 'subscribed' | 'pending' | 'unsubscribed' | 'bounced' | 'complained'

export interface Contact {
  object: 'contact'
  id: string
  email: string
  first_name: string | null
  last_name: string | null
  language: 'tr' | 'en' | null
  properties: Record<string, unknown>
  status: ContactStatus
  /** True unless `status` is `subscribed`. */
  unsubscribed: boolean
  source: string
  unsubscribed_at: string | null
  created_at: string
  updated_at: string
}

export interface ContactInput {
  email: string
  firstName?: string
  lastName?: string
  language?: 'tr' | 'en'
  /** Free-form values for `{{properties.x}}` and segment filters; null removes one on update. */
  properties?: Record<string, unknown>
  unsubscribed?: boolean
}

export interface ContactStats {
  object: 'contact_stats'
  total: number
  subscribed: number
  pending: number
  unsubscribed: number
  bounced: number
  complained: number
  last_30_days: { created: number; unsubscribed: number }
}

export interface Topic {
  object: 'topic'
  id: string
  name: string
  description: string | null
  /** `opt_in`: contacts get it until they leave; `opt_out`: only those who join. */
  default_subscription: 'opt_in' | 'opt_out'
  visible: boolean
  created_at: string
  updated_at: string
}

export interface SegmentCondition {
  field: string
  op:
    | 'eq'
    | 'neq'
    | 'contains'
    | 'starts_with'
    | 'exists'
    | 'not_exists'
    | 'gt'
    | 'gte'
    | 'lt'
    | 'lte'
  value?: string | number | boolean
}

export interface SegmentFilter {
  match?: 'all' | 'any'
  conditions: SegmentCondition[]
}

export interface Segment {
  object: 'segment'
  id: string
  name: string
  description: string | null
  filter: SegmentFilter | null
  contact_count?: number
  created_at: string
  updated_at: string
}

export interface SignupForm {
  object: 'form'
  id: string
  name: string
  title: string | null
  description: string | null
  topic_ids: string[]
  segment_id: string | null
  ask_name: boolean
  language: 'tr' | 'en' | null
  redirect_url: string | null
  from: string | null
  enabled: boolean
  /** The hosted signup page. */
  url: string
  /** Plain HTML form to paste into any site. */
  embed_html: string
  created_at: string
  updated_at: string
}

export interface SignupFormInput {
  name: string
  title?: string
  description?: string
  topic_ids?: string[]
  segment_id?: string | null
  ask_name?: boolean
  language?: 'tr' | 'en' | null
  redirect_url?: string | null
  from?: string | null
  enabled?: boolean
}

export interface BroadcastInput {
  name: string
  from: string
  replyTo?: string | string[]
  /** Optional with a stored template (its subject is used). `{{first_name}}` etc. work here. */
  subject?: string | null
  previewText?: string | null
  /** One of markdown (wrapped in the ready layout), html, react or a stored template's name. */
  markdown?: string
  html?: string
  /** A React component, rendered to `html` locally; use `v('first_name')` for placeholders. */
  react?: EmailElement
  template?: string
  text?: string | null
  /** Who gets it; all contacts when left out. */
  segmentId?: string | null
  /** Only subscribers of this topic get it, and its unsubscribe link leaves only this topic. */
  topicId?: string | null
  tracking?: { opens?: boolean; clicks?: boolean }
}

export interface Broadcast {
  object: 'broadcast'
  id: string
  name: string
  from: string
  reply_to: string[]
  subject: string | null
  preview_text: string | null
  markdown?: string
  html?: string
  template?: string
  text?: string
  segment_id: string | null
  topic_id: string | null
  tracking: { opens: boolean | null; clicks: boolean | null }
  status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'canceled'
  scheduled_at: string | null
  started_at: string | null
  completed_at: string | null
  canceled_at: string | null
  recipient_count: number
  /** Single-broadcast answers only. */
  recipients?: { pending: number; sent: number; skipped: number; failed: number }
  engagement?: {
    delivered: number
    bounced: number
    complained: number
    opened: number
    clicked: number
    unsubscribed: number
  }
  created_at: string
  updated_at: string
}

export interface Page<T> {
  object: 'list'
  data: T[]
  next_cursor?: string | null
}

export interface Invite {
  id: string
  /** First four characters of the code. */
  hint: string
  note: string | null
  local_part: string | null
  max_uses: number
  uses: number
  expires_at: string | null
  revoked_at: string | null
  created_at: string
}

export interface MagicLink {
  id: string
  email: string
  /** Outbound email that carried the link; see `emails.get`. */
  email_id: string | null
  metadata: Record<string, unknown> | null
  expires_at: string
  used_at: string | null
  created_at: string
}

export interface Domain {
  id: string
  domain: string
  status: 'pending' | 'verified'
  verified_at: string | null
  created_at: string
}

export interface DnsRecord {
  type: 'TXT' | 'MX'
  name: string
  value: string
  priority?: number
}

export interface Webhook {
  id: string
  url: string
  events: WebhookEventType[]
  enabled: boolean
  created_at: string
  updated_at: string
}

export interface WebhookEvent<T = Record<string, unknown>> {
  type: WebhookEventType
  created_at: string
  data: T
}

/** An address with an optional display name, as stored on received mail. */
export interface MailAddress {
  name?: string | null
  email: string
}

export interface MailboxFolder {
  id: string
  name: string
  /** inbox, sent, drafts, trash, junk, archive or null for user folders. */
  role: string | null
  parent_id: string | null
  sort_order: number
  total: number
  unread: number
}

/** A stored message of a mail account (`mail.mailbox(accountId)`). */
export interface StoredMessage {
  id: string
  thread_id: string
  mailbox_ids: string[]
  keywords: string[]
  size: number
  received_at: string
  sent_at: string | null
  message_id: string | null
  in_reply_to: string[] | null
  references: string[] | null
  subject: string | null
  from: MailAddress[] | null
  to: MailAddress[] | null
  cc: MailAddress[] | null
  bcc: MailAddress[] | null
  reply_to: MailAddress[] | null
  preview: string | null
  has_attachment: boolean
}

export interface StoredMessageDetail extends StoredMessage {
  text: string | null
  html: string | null
  attachments: {
    filename: string
    content_type: string
    size: number
    content_id: string | null
  }[]
}

/** Body of a reply, forward or draft. `mode: 'draft'` files it in Drafts instead of sending. */
export interface MailBody {
  text?: string
  html?: string
  attachments?: Attachment[]
  mode?: 'send' | 'draft'
}

/** What a reply, forward or draft produced: a queued email or a stored draft. */
export type MailActionResult =
  { sent: { id: string }; draft?: undefined } | { draft: StoredMessage; sent?: undefined }

export interface Vacation {
  enabled: boolean
  from_date: string | null
  to_date: string | null
  subject: string | null
  text_body: string | null
  html_body: string | null
  updated_at: string | null
}

export type RuleCondition = {
  field: 'from' | 'to' | 'cc' | 'subject' | 'list_id' | 'header' | 'size'
  /** Header name, for field `header`. */
  header?: string
  op:
    | 'contains'
    | 'not_contains'
    | 'equals'
    | 'not_equals'
    | 'starts_with'
    | 'ends_with'
    | 'exists'
    | 'gt'
    | 'lt'
  /** Text (case-insensitive) or, for `size`, bytes. Not used by `exists`. */
  value?: string | number
}

export type RuleAction =
  | { type: 'move'; mailbox: string }
  | { type: 'mark_read' }
  | { type: 'flag' }
  | { type: 'add_keyword'; keyword: string }
  | { type: 'junk' }
  | { type: 'discard' }
  | { type: 'forward'; to: string[] }

/** Inbound filter rule of an account, evaluated in order on every received message. */
export interface Rule {
  id?: string
  name?: string
  enabled?: boolean
  match?: 'all' | 'any'
  conditions?: RuleCondition[]
  actions: RuleAction[]
  /** Skip later rules once this one matched. */
  stop?: boolean
}

/** An address the app holds on the shared base domain. */
export interface BaseAddress {
  id: string
  local_part: string
  address: string
  created_at: string
}

export interface CatchAll {
  domain: string
  account_id: string
  created_at: string
}

export interface WebhookDelivery {
  id: string
  event_type: string
  status: string
  attempts: number
  last_status_code: number | null
  last_error: string | null
  next_attempt_at: string | null
  created_at: string
  payload: unknown
}

/** The app the API key belongs to (`mail.app.get()`). */
export interface AppInfo {
  id: string
  slug: string
  name: string
  mail_domain: string
  status: string
  daily_send_limit: number
  features: Record<string, boolean>
  base_domain_access: boolean
  base_domain: string | null
  sending_paused: boolean
  [key: string]: unknown
}

export interface ClientOptions {
  /** Your server's API URL, e.g. https://api.example.com. Defaults to `BIRAMAIL_BASE_URL`. */
  baseUrl?: string
  /** Custom fetch (tests, proxies). */
  fetch?: typeof fetch
}

const toBase64 = (c: Uint8Array | string) =>
  typeof c === 'string' ? c : Buffer.from(c).toString('base64')

/** Replaces a `react` field with the rendered `html` (and `text` unless one is given). */
async function rendered<T extends { react?: EmailElement; html?: string; text?: string | null }>(
  o: T,
): Promise<Omit<T, 'react'>> {
  if (o.react === undefined) return o
  const { react, ...rest } = o
  const { renderEmail } = await import('./react.js')
  const out = await renderEmail(react)
  return { ...rest, html: out.html, text: rest.text ?? out.text }
}

async function renderedTemplate<T extends Partial<TemplateInput>>(t: T) {
  const base = await rendered(t)
  if (!t.languages) return base
  const languages: Partial<Record<'tr' | 'en', TemplateContent>> = {}
  for (const [lang, content] of Object.entries(t.languages)) {
    if (content) languages[lang as 'tr' | 'en'] = await rendered(content)
  }
  return { ...base, languages }
}

function emailBody(o: SendEmailOptions | BatchEmailOptions) {
  const full = o as SendEmailOptions
  return {
    from: o.from,
    to: o.to,
    subject: o.subject,
    cc: o.cc,
    bcc: o.bcc,
    reply_to: o.replyTo,
    html: o.html,
    text: o.text,
    template: o.template,
    headers: o.headers,
    tags: o.tags,
    unsubscribe: o.unsubscribe,
    ttl: o.ttl,
    tracking: o.tracking,
    attachments: full.attachments?.map((a) => ({
      filename: a.filename,
      content: toBase64(a.content),
      content_type: a.contentType,
    })),
    scheduled_at:
      full.scheduledAt instanceof Date ? full.scheduledAt.toISOString() : full.scheduledAt,
  }
}

/**
 * Client for a biramail server.
 * `new Biramail(process.env.BIRAMAIL_API_KEY, { baseUrl: process.env.BIRAMAIL_BASE_URL })`.
 */
export class Biramail {
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch

  constructor(
    private readonly apiKey: string,
    opts: ClientOptions = {},
  ) {
    if (!apiKey) throw new Error('biramail: missing API key')
    const baseUrl = opts.baseUrl ?? process.env.BIRAMAIL_BASE_URL
    if (!baseUrl) {
      throw new Error(
        'biramail: missing baseUrl (or BIRAMAIL_BASE_URL), e.g. https://api.example.com',
      )
    }
    this.baseUrl = baseUrl.replace(/\/+$/, '')
    this.fetchImpl = opts.fetch ?? fetch
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    opts: RequestOptions & { ifMatch?: string; ifNoneMatch?: string } = {},
  ): Promise<Result<T>> {
    const headers: Record<string, string> = { authorization: `Bearer ${this.apiKey}` }
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (opts.ifMatch) headers['if-match'] = opts.ifMatch
    if (opts.ifNoneMatch) headers['if-none-match'] = opts.ifNoneMatch
    if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey
    let res: Response
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    } catch (err) {
      return { data: null, error: { statusCode: 0, name: 'network_error', message: String(err) } }
    }
    if (res.status === 204) return { data: null as T, error: null }
    const json = (await res.json().catch(() => null)) as {
      error?: { code: string; message: string; details?: unknown }
    } | null
    if (!res.ok) {
      return {
        data: null,
        error: {
          statusCode: res.status,
          name: json?.error?.code ?? 'http_error',
          message: json?.error?.message ?? `HTTP ${res.status}`,
          details: json?.error?.details,
        },
      }
    }
    return { data: json as T, error: null }
  }

  /** Like `request`, for endpoints that send or return something other than JSON. */
  private async requestRaw(
    method: string,
    path: string,
    body?: { data: Uint8Array | string; contentType: string },
  ): Promise<Result<Response>> {
    const headers: Record<string, string> = { authorization: `Bearer ${this.apiKey}` }
    if (body) headers['content-type'] = body.contentType
    let res: Response
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body?.data as RequestInit['body'],
      })
    } catch (err) {
      return { data: null, error: { statusCode: 0, name: 'network_error', message: String(err) } }
    }
    if (!res.ok) {
      const json = (await res.json().catch(() => null)) as {
        error?: { code: string; message: string; details?: unknown }
      } | null
      return {
        data: null,
        error: {
          statusCode: res.status,
          name: json?.error?.code ?? 'http_error',
          message: json?.error?.message ?? `HTTP ${res.status}`,
          details: json?.error?.details,
        },
      }
    }
    return { data: res, error: null }
  }

  private async bytes(method: string, path: string): Promise<Result<Uint8Array>> {
    const r = await this.requestRaw(method, path)
    if (r.error) return r
    return { data: new Uint8Array(await r.data.arrayBuffer()), error: null }
  }

  readonly emails = {
    send: async (email: SendEmailOptions, opts?: RequestOptions) =>
      this.request<{ id: string }>('POST', '/v1/emails', emailBody(await rendered(email)), opts),
    get: (id: string) => this.request<Email>('GET', `/v1/emails/${encodeURIComponent(id)}`),
    list: (q: { limit?: number; cursor?: string } = {}) => {
      const params = new URLSearchParams()
      if (q.limit) params.set('limit', String(q.limit))
      if (q.cursor) params.set('cursor', q.cursor)
      const qs = params.size ? `?${params}` : ''
      return this.request<{ object: 'list'; data: Email[]; next_cursor: string | null }>(
        'GET',
        `/v1/emails${qs}`,
      )
    },
    update: (id: string, patch: { scheduledAt: string | Date }) =>
      this.request<Email>('PATCH', `/v1/emails/${encodeURIComponent(id)}`, {
        scheduled_at:
          patch.scheduledAt instanceof Date ? patch.scheduledAt.toISOString() : patch.scheduledAt,
      }),
    cancel: (id: string) =>
      this.request<Email>('POST', `/v1/emails/${encodeURIComponent(id)}/cancel`),
  }

  readonly batch = {
    send: async (emails: BatchEmailOptions[], opts?: RequestOptions) =>
      this.request<{ data: { id: string }[] }>(
        'POST',
        '/v1/emails/batch',
        (await Promise.all(emails.map(rendered))).map(emailBody),
        opts,
      ),
  }

  calendars = (accountId: string) => this.dav(accountId, 'calendars')
  addressBooks = (accountId: string) => this.dav(accountId, 'contacts')
  private dav(accountId: string, kind: DavCollection['kind']) {
    const part = (s: string) => {
      if (!s || s === '.' || s === '..') throw new Error('Invalid DAV path')
      return encodeURIComponent(s)
    }
    const url = '/v1/accounts/' + part(accountId) + '/' + kind
    const book = (slug: string) => url + '/' + part(slug)
    const item = (slug: string, path: string) => book(slug) + '/' + part(path)
    return {
      list: () => this.request<{ collections: DavCollection[] }>('GET', url),
      create: (name: string) => this.request<DavCollection>('POST', url, { name }),
      rename: (slug: string, name: string) =>
        this.request<DavCollection>('PATCH', book(slug), { name }),
      remove: (slug: string) => this.request<null>('DELETE', book(slug)),
      items: (slug: string) =>
        this.request<{
          collection: DavCollection
          items: Pick<DavItem, 'uid' | 'etag' | 'path'>[]
        }>('GET', book(slug)),
      get: (slug: string, path: string) => this.request<DavItem>('GET', item(slug, path)),
      put: (
        slug: string,
        path: string,
        content: string,
        opts?: { ifMatch?: string; ifNoneMatch?: string },
      ) => this.request<DavItem>('PUT', item(slug, path), { content }, opts),
      delete: (slug: string, path: string, ifMatch?: string) =>
        this.request<null>('DELETE', item(slug, path), undefined, { ifMatch }),
    }
  }
  readonly accounts = {
    create: (a: { localPart: string; domain?: string; displayName?: string; password?: string }) =>
      this.request<{ account: Account; password?: string }>('POST', '/v1/accounts', {
        local_part: a.localPart,
        domain: a.domain,
        display_name: a.displayName,
        password: a.password,
      }),
    list: (q: { limit?: number; cursor?: string } = {}) => {
      const params = new URLSearchParams()
      if (q.limit) params.set('limit', String(q.limit))
      if (q.cursor) params.set('cursor', q.cursor)
      const qs = params.size ? `?${params}` : ''
      return this.request<{ accounts: Account[]; next_cursor: string | null }>(
        'GET',
        `/v1/accounts${qs}`,
      )
    },
    get: (id: string) =>
      this.request<{ account: Account }>('GET', `/v1/accounts/${encodeURIComponent(id)}`),
    update: (
      id: string,
      patch: {
        calendars?: boolean
        contacts?: boolean
        displayName?: string | null
        password?: string
        /** null turns forwarding off. */
        forwarding?: { to: string[]; keepCopy?: boolean } | null
        plusAddressing?: boolean
        sendDelaySeconds?: number
      },
    ) =>
      this.request<{ account: Partial<Account> & Pick<Account, 'id'> }>(
        'PATCH',
        `/v1/accounts/${encodeURIComponent(id)}`,
        {
          calendars: patch.calendars,
          contacts: patch.contacts,
          display_name: patch.displayName,
          password: patch.password,
          forwarding:
            patch.forwarding === undefined
              ? undefined
              : patch.forwarding && {
                  to: patch.forwarding.to,
                  keep_copy: patch.forwarding.keepCopy,
                },
          plus_addressing: patch.plusAddressing,
          send_delay_seconds: patch.sendDelaySeconds,
        },
      ),
    remove: (id: string) => this.request<null>('DELETE', `/v1/accounts/${encodeURIComponent(id)}`),
  }

  /** Auto-reply of an account (feature `mailboxes`). */
  readonly vacation = {
    get: (accountId: string) =>
      this.request<{ vacation: Vacation }>('GET', `/v1/accounts/${enc(accountId)}/vacation`),
    set: (
      accountId: string,
      v: {
        enabled?: boolean
        fromDate?: string | Date | null
        toDate?: string | Date | null
        subject?: string | null
        textBody?: string | null
        htmlBody?: string | null
      },
    ) =>
      this.request<{ vacation: Vacation }>('PUT', `/v1/accounts/${enc(accountId)}/vacation`, {
        enabled: v.enabled,
        from_date: v.fromDate instanceof Date ? v.fromDate.toISOString() : v.fromDate,
        to_date: v.toDate instanceof Date ? v.toDate.toISOString() : v.toDate,
        subject: v.subject,
        text_body: v.textBody,
        html_body: v.htmlBody,
      }),
  }

  /** Inbound filter rules of an account (feature `mailboxes`). */
  readonly rules = {
    get: (accountId: string) =>
      this.request<{ rules: Rule[] }>('GET', `/v1/accounts/${enc(accountId)}/rules`),
    /** Replaces the whole ordered list; rules without an id get one. */
    set: (accountId: string, rules: Rule[]) =>
      this.request<{ rules: (Rule & { id: string })[] }>(
        'PUT',
        `/v1/accounts/${enc(accountId)}/rules`,
        { rules },
      ),
  }

  /**
   * Stored mail of one account: folders, search, read, flags, threads, attachments, replies,
   * forwards and drafts (feature `mailboxes`). `const box = mail.mailbox(accountId)`.
   */
  mailbox = (accountId: string) => {
    const base = `/v1/accounts/${enc(accountId)}`
    const msg = (id: string) => `${base}/messages/${enc(id)}`
    const mailBody = (b: MailBody) => ({
      text: b.text,
      html: b.html,
      mode: b.mode,
      attachments: b.attachments?.map((a) => ({
        filename: a.filename,
        content: toBase64(a.content),
        content_type: a.contentType,
      })),
    })
    return {
      folders: () => this.request<{ mailboxes: MailboxFolder[] }>('GET', `${base}/mailboxes`),
      /**
       * Newest first. `mailbox` is a folder id, role (`inbox`) or name; `q` searches subject,
       * addresses and body; `since` limits to newer mail; `keyword` filters by label.
       */
      list: (
        q: {
          mailbox?: string
          q?: string
          limit?: number
          cursor?: string
          since?: string | Date
          unread?: boolean
          keyword?: string
        } = {},
      ) =>
        this.request<{ messages: StoredMessage[]; next_cursor: string | null }>(
          'GET',
          `${base}/messages${query({
            mailbox: q.mailbox,
            q: q.q,
            limit: q.limit,
            cursor: q.cursor,
            since: q.since instanceof Date ? q.since.toISOString() : q.since,
            unread: q.unread === undefined ? undefined : String(q.unread),
            keyword: q.keyword,
          })}`,
        ),
      get: (id: string) => this.request<{ message: StoredMessageDetail }>('GET', msg(id)),
      /** The original message (RFC 5322 bytes). */
      raw: (id: string) => this.bytes('GET', `${msg(id)}/raw`),
      /** Replaces keywords (`$seen`, `$flagged`, labels) and/or moves it to other folders. */
      update: (id: string, patch: { keywords?: string[]; mailboxIds?: string[] }) =>
        this.request<{ message: StoredMessage }>('PATCH', msg(id), {
          keywords: patch.keywords,
          mailbox_ids: patch.mailboxIds,
        }),
      remove: (id: string) => this.request<null>('DELETE', msg(id)),
      /** Stores a raw RFC 5322 message in a folder (default inbox). */
      import: async (
        raw: Uint8Array | string,
        opts: { mailbox?: string; keywords?: string[] } = {},
      ) => {
        const r = await this.requestRaw(
          'POST',
          `${base}/messages${query({ mailbox: opts.mailbox, keywords: opts.keywords?.join(',') })}`,
          { data: raw, contentType: 'message/rfc822' },
        )
        if (r.error) return r
        return { data: (await r.data.json()) as { message: StoredMessage }, error: null }
      },
      /** All messages of a thread, oldest first, with their text. */
      thread: (threadId: string) =>
        this.request<{ thread_id: string; messages: (StoredMessage & { text: string | null })[] }>(
          'GET',
          `${base}/threads/${enc(threadId)}`,
        ),
      /** Attachment `index` (from `get().attachments`) as bytes. */
      attachment: (id: string, index: number) =>
        this.bytes('GET', `${msg(id)}/attachments/${index}`),
      reply: (id: string, b: MailBody & { replyAll?: boolean; quote?: boolean }) =>
        this.request<MailActionResult>('POST', `${msg(id)}/reply`, {
          ...mailBody(b),
          reply_all: b.replyAll,
          quote: b.quote,
        }),
      forward: (id: string, b: MailBody & { to: string[]; cc?: string[]; bcc?: string[] }) =>
        this.request<MailActionResult>('POST', `${msg(id)}/forward`, {
          ...mailBody(b),
          to: b.to,
          cc: b.cc,
          bcc: b.bcc,
        }),
      /** Saves a draft in Drafts; `inReplyToId` threads it under that message. */
      createDraft: (
        b: Omit<MailBody, 'mode'> & {
          to?: string[]
          cc?: string[]
          bcc?: string[]
          subject?: string
          inReplyToId?: string
        },
      ) =>
        this.request<MailActionResult>('POST', `${base}/drafts`, {
          ...mailBody({ ...b, mode: 'draft' }),
          to: b.to,
          cc: b.cc,
          bcc: b.bcc,
          subject: b.subject,
          in_reply_to_id: b.inReplyToId,
        }),
      sendDraft: (draftId: string) =>
        this.request<{ sent: { id: string } }>('POST', `${base}/drafts/${enc(draftId)}/send`),
    }
  }

  /** The app this API key belongs to; handy to check an integration. */
  readonly app = {
    get: () => this.request<{ app: AppInfo }>('GET', '/v1/app'),
  }

  /** Send addresses on the shared base domain (e.g. `hello@example.com` for every app). */
  readonly addresses = {
    list: () => this.request<{ addresses: BaseAddress[] }>('GET', '/v1/addresses'),
    availability: (localPart: string) =>
      this.request<{ address: string; available: boolean; held_by_you: boolean }>(
        'GET',
        `/v1/addresses/availability${query({ local_part: localPart })}`,
      ),
    claim: (localPart: string) =>
      this.request<{ address: BaseAddress }>('POST', '/v1/addresses', { local_part: localPart }),
    release: (id: string) => this.request<null>('DELETE', `/v1/addresses/${enc(id)}`),
  }

  /** Which account receives mail for unknown addresses of a domain (feature `catch_all`). */
  readonly catchAll = {
    list: () => this.request<{ catch_all: CatchAll[] }>('GET', '/v1/catch-all'),
    set: (domain: string, accountId: string) =>
      this.request<{ catch_all: CatchAll }>('PUT', '/v1/catch-all', {
        domain,
        account_id: accountId,
      }),
    remove: (domain: string) => this.request<null>('DELETE', `/v1/catch-all/${enc(domain)}`),
  }

  readonly invites = {
    /** The code is returned only here; store or send it right away. */
    create: (
      i: {
        note?: string
        localPart?: string
        maxUses?: number
        expiresAt?: Date | string
        /** Mail the code with the `invite` template. */
        send?: {
          email: string
          signupUrl?: string
          inviter?: string
          language?: 'tr' | 'en'
          from?: string
        }
      } = {},
    ) =>
      this.request<{ invite: Invite; code: string; email_id: string | null }>(
        'POST',
        '/v1/invites',
        {
          note: i.note,
          local_part: i.localPart,
          max_uses: i.maxUses,
          expires_at: i.expiresAt instanceof Date ? i.expiresAt.toISOString() : i.expiresAt,
          send: i.send && {
            email: i.send.email,
            signup_url: i.send.signupUrl,
            inviter: i.send.inviter,
            language: i.send.language,
            from: i.send.from,
          },
        },
      ),
    list: () => this.request<{ invites: Invite[] }>('GET', '/v1/invites'),
    get: (id: string) =>
      this.request<{ invite: Invite }>('GET', `/v1/invites/${encodeURIComponent(id)}`),
    revoke: (id: string) =>
      this.request<{ invite: Invite }>('DELETE', `/v1/invites/${encodeURIComponent(id)}`),
  }

  /** Opens an account with an invite code (the endpoint itself needs no API key). */
  signup(s: { code: string; localPart?: string; password: string; displayName?: string }) {
    return this.request<{ account: Account }>('POST', '/v1/signup', {
      code: s.code,
      local_part: s.localPart,
      password: s.password,
      display_name: s.displayName,
    })
  }

  readonly magicLinks = {
    /** Mails a sign-in link to `email`; the link is `redirectUrl` with `token=...` appended. */
    send: (m: {
      email: string
      redirectUrl: string
      from?: string
      language?: 'tr' | 'en'
      expiresInMinutes?: number
      metadata?: Record<string, unknown>
      /** Own template; text and html must contain `{{link}}`. */
      subject?: string
      text?: string
      html?: string
    }) =>
      this.request<{ magic_link: MagicLink }>('POST', '/v1/magic-links', {
        email: m.email,
        redirect_url: m.redirectUrl,
        from: m.from,
        language: m.language,
        expires_in_minutes: m.expiresInMinutes,
        metadata: m.metadata,
        subject: m.subject,
        text: m.text,
        html: m.html,
      }),
    /** Consumes the token from the link; fails with 401 if unknown, used or expired. */
    verify: (token: string) =>
      this.request<{ magic_link: MagicLink }>('POST', '/v1/magic-links/verify', { token }),
  }

  readonly domains = {
    /** Returns the DNS records to publish; then call `verify`. */
    create: (domain: string) =>
      this.request<{ domain: Domain; records: DnsRecord[] }>('POST', '/v1/domains', { domain }),
    list: () => this.request<{ domains: Domain[] }>('GET', '/v1/domains'),
    get: (id: string) =>
      this.request<{ domain: Domain; records: DnsRecord[] }>(
        'GET',
        `/v1/domains/${encodeURIComponent(id)}`,
      ),
    verify: (id: string) =>
      this.request<{
        domain: Domain
        checks: { verification: boolean; mx: boolean; spf: boolean; dkim: boolean; dmarc: boolean }
      }>('POST', `/v1/domains/${encodeURIComponent(id)}/verify`),
    remove: (id: string) => this.request<null>('DELETE', `/v1/domains/${encodeURIComponent(id)}`),
  }

  readonly templates = {
    list: () =>
      this.request<{
        templates: (
          | {
              name: BuiltinTemplateName
              type: 'builtin'
              description: string
              languages: ('tr' | 'en')[]
              variables: { name: string; required: boolean }[]
            }
          | StoredTemplate
        )[]
      }>('GET', '/v1/templates'),
    get: (name: string) =>
      this.request<{ template: StoredTemplate }>(
        'GET',
        `/v1/templates/${encodeURIComponent(name)}`,
      ),
    /** Stores a template; `{{variable}}` and `{{variable|fallback}}` are filled in at send time. */
    create: async (t: TemplateInput) =>
      this.request<{ template: StoredTemplate }>(
        'POST',
        '/v1/templates',
        await renderedTemplate(t),
      ),
    update: async (name: string, t: Partial<TemplateInput>) =>
      this.request<{ template: StoredTemplate }>(
        'PATCH',
        `/v1/templates/${encodeURIComponent(name)}`,
        await renderedTemplate(t),
      ),
    /** Creates the template, or replaces its content when one with the name exists. */
    push: async (t: TemplateInput) => {
      const body = await renderedTemplate(t)
      const created = await this.request<{ template: StoredTemplate }>(
        'POST',
        '/v1/templates',
        body,
      )
      if (created.error?.statusCode !== 409) return created
      const { name, ...rest } = body
      return this.request<{ template: StoredTemplate }>(
        'PATCH',
        `/v1/templates/${encodeURIComponent(name)}`,
        rest,
      )
    },
    remove: (name: string) =>
      this.request<null>('DELETE', `/v1/templates/${encodeURIComponent(name)}`),
    /** Renders unsaved content. */
    previewDraft: (
      t: Omit<TemplateInput, 'name' | 'description'> & {
        variables?: Record<string, unknown>
        preview_language?: 'tr' | 'en'
      },
    ) =>
      this.request<{ subject: string; html: string; text: string }>(
        'POST',
        '/v1/templates/preview',
        t,
      ),
    preview: (name: TemplateName, variables: Record<string, unknown>, language?: 'tr' | 'en') =>
      this.request<{ subject: string; html: string; text: string }>(
        'POST',
        `/v1/templates/${encodeURIComponent(name)}/preview`,
        { variables, language },
      ),
  }

  readonly webhooks = {
    create: (w: { url: string; events: WebhookEventType[] }) =>
      this.request<{ webhook: Webhook; secret: string }>('POST', '/v1/webhooks', w),
    list: () => this.request<{ webhooks: Webhook[] }>('GET', '/v1/webhooks'),
    get: (id: string) =>
      this.request<{ webhook: Webhook }>('GET', `/v1/webhooks/${encodeURIComponent(id)}`),
    update: (id: string, patch: { url?: string; events?: WebhookEventType[]; enabled?: boolean }) =>
      this.request<{ webhook: Webhook }>('PATCH', `/v1/webhooks/${encodeURIComponent(id)}`, patch),
    rotateSecret: (id: string) =>
      this.request<{ secret: string }>(
        'POST',
        `/v1/webhooks/${encodeURIComponent(id)}/rotate-secret`,
      ),
    remove: (id: string) => this.request<null>('DELETE', `/v1/webhooks/${encodeURIComponent(id)}`),
    /** Recent deliveries of an endpoint, newest first (default 20, at most 100). */
    deliveries: (id: string, q: { limit?: number } = {}) =>
      this.request<{ deliveries: WebhookDelivery[] }>(
        'GET',
        `/v1/webhooks/${enc(id)}/deliveries${query(q)}`,
      ),
    /** Sends a delivery again. */
    retryDelivery: (id: string, deliveryId: string) =>
      this.request<{ delivery: WebhookDelivery }>(
        'POST',
        `/v1/webhooks/${enc(id)}/deliveries/${enc(deliveryId)}/retry`,
      ),
  }

  /** Newsletter audience: the app's contacts (feature `audiences`). */
  readonly contacts = {
    /**
     * Adds a contact. With `doubleOptIn` the contact stays `pending` until it confirms the
     * emailed link; `topics` and `segments` are applied then (or right away without it).
     */
    create: (
      c: ContactInput & {
        doubleOptIn?: boolean
        topics?: string[]
        segments?: string[]
        redirectUrl?: string
      },
    ) =>
      this.request<{ contact: Contact; confirmation_email_id?: string }>('POST', '/v1/contacts', {
        ...contactBody(c),
        ...(c.doubleOptIn !== undefined ? { double_opt_in: c.doubleOptIn } : {}),
        ...(c.topics ? { topics: c.topics } : {}),
        ...(c.segments ? { segments: c.segments } : {}),
        ...(c.redirectUrl ? { redirect_url: c.redirectUrl } : {}),
      }),
    list: (q: { limit?: number; cursor?: string; status?: ContactStatus; search?: string } = {}) =>
      this.request<Page<Contact>>('GET', `/v1/contacts${query(q)}`),
    /** By id or email address. */
    get: (ref: string) => this.request<{ contact: Contact }>('GET', `/v1/contacts/${enc(ref)}`),
    /** Every contact: parsed objects (`json`, default) or the CSV text (`csv`). */
    export: async <F extends 'json' | 'csv' = 'json'>(
      format?: F,
    ): Promise<Result<F extends 'csv' ? string : Contact[]>> => {
      const r = await this.requestRaw(
        'GET',
        `/v1/contacts/export${query({ format: format ?? 'json' })}`,
      )
      if (r.error) return r
      const data =
        format === 'csv' ? await r.data.text() : ((await r.data.json()) as { data: Contact[] }).data
      return { data: data as F extends 'csv' ? string : Contact[], error: null }
    },
    update: (ref: string, patch: Partial<ContactInput>) =>
      this.request<{ contact: Contact }>('PATCH', `/v1/contacts/${enc(ref)}`, contactBody(patch)),
    remove: (ref: string) => this.request<null>('DELETE', `/v1/contacts/${enc(ref)}`),
    /** Up to 10,000 contacts; existing addresses are updated (`update`) or left alone (`skip`). */
    import: (contacts: ContactInput[], onConflict: 'update' | 'skip' = 'update') =>
      this.request<{
        created: number
        updated: number
        skipped: number
        errors: { row: number; message: string }[]
      }>('POST', '/v1/contacts/import', {
        contacts: contacts.map(contactBody),
        on_conflict: onConflict,
      }),
    stats: () => this.request<ContactStats>('GET', '/v1/contacts/stats'),
    topics: (ref: string) =>
      this.request<{ data: (Topic & { subscribed: boolean })[] }>(
        'GET',
        `/v1/contacts/${enc(ref)}/topics`,
      ),
    setTopics: (ref: string, topics: { id: string; subscribed: boolean }[]) =>
      this.request<{ data: (Topic & { subscribed: boolean })[] }>(
        'PATCH',
        `/v1/contacts/${enc(ref)}/topics`,
        { topics },
      ),
  }

  /** Subscription preferences contacts choose in the preference center. */
  readonly topics = {
    create: (t: {
      name: string
      description?: string
      default_subscription?: 'opt_in' | 'opt_out'
      visible?: boolean
    }) => this.request<{ topic: Topic }>('POST', '/v1/topics', t),
    list: () => this.request<Page<Topic>>('GET', '/v1/topics'),
    get: (id: string) => this.request<{ topic: Topic }>('GET', `/v1/topics/${enc(id)}`),
    update: (
      id: string,
      patch: Partial<{
        name: string
        description: string | null
        default_subscription: 'opt_in' | 'opt_out'
        visible: boolean
      }>,
    ) => this.request<{ topic: Topic }>('PATCH', `/v1/topics/${enc(id)}`, patch),
    remove: (id: string) => this.request<null>('DELETE', `/v1/topics/${enc(id)}`),
  }

  /** Who a broadcast goes to: contacts added by hand plus everyone matching the filter. */
  readonly segments = {
    create: (s: { name: string; description?: string; filter?: SegmentFilter }) =>
      this.request<{ segment: Segment }>('POST', '/v1/segments', s),
    list: () => this.request<Page<Segment>>('GET', '/v1/segments'),
    get: (id: string) => this.request<{ segment: Segment }>('GET', `/v1/segments/${enc(id)}`),
    update: (
      id: string,
      patch: Partial<{ name: string; description: string | null; filter: SegmentFilter | null }>,
    ) => this.request<{ segment: Segment }>('PATCH', `/v1/segments/${enc(id)}`, patch),
    remove: (id: string) => this.request<null>('DELETE', `/v1/segments/${enc(id)}`),
    /** Contact ids or email addresses. */
    addContacts: (id: string, contacts: string[]) =>
      this.request<{ added: number; not_found: string[] }>(
        'POST',
        `/v1/segments/${enc(id)}/contacts`,
        { contacts },
      ),
    removeContact: (id: string, ref: string) =>
      this.request<null>('DELETE', `/v1/segments/${enc(id)}/contacts/${enc(ref)}`),
    contacts: (id: string, q: { limit?: number; cursor?: string; status?: ContactStatus } = {}) =>
      this.request<Page<Contact>>('GET', `/v1/segments/${enc(id)}/contacts${query(q)}`),
  }

  /** Hosted signup forms with double opt-in. */
  readonly forms = {
    create: (f: SignupFormInput) => this.request<{ form: SignupForm }>('POST', '/v1/forms', f),
    list: () => this.request<Page<SignupForm>>('GET', '/v1/forms'),
    get: (id: string) => this.request<{ form: SignupForm }>('GET', `/v1/forms/${enc(id)}`),
    update: (id: string, patch: Partial<SignupFormInput>) =>
      this.request<{ form: SignupForm }>('PATCH', `/v1/forms/${enc(id)}`, patch),
    remove: (id: string) => this.request<null>('DELETE', `/v1/forms/${enc(id)}`),
  }

  /** Newsletters sent to a segment or topic, within the app's broadcast share of its limit. */
  readonly broadcasts = {
    create: async (b: BroadcastInput) =>
      this.request<{ broadcast: Broadcast }>(
        'POST',
        '/v1/broadcasts',
        broadcastBody(await rendered(b)),
      ),
    list: () => this.request<Page<Broadcast>>('GET', '/v1/broadcasts'),
    get: (id: string) => this.request<{ broadcast: Broadcast }>('GET', `/v1/broadcasts/${enc(id)}`),
    update: async (id: string, patch: Partial<BroadcastInput>) =>
      this.request<{ broadcast: Broadcast }>(
        'PATCH',
        `/v1/broadcasts/${enc(id)}`,
        broadcastBody(await rendered(patch)),
      ),
    remove: (id: string) => this.request<null>('DELETE', `/v1/broadcasts/${enc(id)}`),
    /** How many contacts it would reach now, and the app's daily broadcast share. */
    audience: (id: string) =>
      this.request<{ count: number; daily_share: number }>(
        'GET',
        `/v1/broadcasts/${enc(id)}/audience`,
      ),
    /** Renders it for one contact (or a stand-in). */
    preview: (id: string, email?: string) =>
      this.request<{ subject: string; html: string; text: string }>(
        'POST',
        `/v1/broadcasts/${enc(id)}/preview`,
        email ? { email } : {},
      ),
    /** Sends it now to up to 5 addresses, subject prefixed with [Test]. */
    test: (id: string, to: string | string[]) =>
      this.request<{ data: { id: string }[] }>('POST', `/v1/broadcasts/${enc(id)}/test`, { to }),
    /** Starts now, or at `scheduledAt`. */
    send: (id: string, opts: { scheduledAt?: string | Date } = {}) =>
      this.request<{ broadcast: Broadcast }>(
        'POST',
        `/v1/broadcasts/${enc(id)}/send`,
        opts.scheduledAt
          ? {
              scheduled_at:
                opts.scheduledAt instanceof Date
                  ? opts.scheduledAt.toISOString()
                  : opts.scheduledAt,
            }
          : {},
      ),
    cancel: (id: string) =>
      this.request<{ broadcast: Broadcast }>('POST', `/v1/broadcasts/${enc(id)}/cancel`),
  }
}

function contactBody(c: Partial<ContactInput>) {
  const out: Record<string, unknown> = {}
  if (c.email !== undefined) out.email = c.email
  if (c.firstName !== undefined) out.first_name = c.firstName
  if (c.lastName !== undefined) out.last_name = c.lastName
  if (c.language !== undefined) out.language = c.language
  if (c.properties !== undefined) out.properties = c.properties
  if (c.unsubscribed !== undefined) out.unsubscribed = c.unsubscribed
  return out
}

function broadcastBody(b: Partial<BroadcastInput>) {
  const out: Record<string, unknown> = {}
  const map: [keyof BroadcastInput, string][] = [
    ['name', 'name'],
    ['from', 'from'],
    ['subject', 'subject'],
    ['previewText', 'preview_text'],
    ['markdown', 'markdown'],
    ['html', 'html'],
    ['template', 'template'],
    ['text', 'text'],
    ['segmentId', 'segment_id'],
    ['topicId', 'topic_id'],
    ['tracking', 'tracking'],
  ]
  for (const [from, to] of map) if (b[from] !== undefined) out[to] = b[from]
  if (b.replyTo !== undefined) out.reply_to = [b.replyTo].flat()
  return out
}

const enc = encodeURIComponent
const query = (q: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') p.set(k, String(v))
  return p.size ? `?${p}` : ''
}

type HeaderSource = Headers | Record<string, string | string[] | undefined>

function header(h: HeaderSource, name: string): string | undefined {
  if (typeof (h as Headers).get === 'function') return (h as Headers).get(name) ?? undefined
  const v = (h as Record<string, string | string[] | undefined>)[name]
  return Array.isArray(v) ? v[0] : v
}

/**
 * Verifies a webhook request and returns the parsed event. Pass the raw body exactly as received
 * and the request headers (`webhook-*` or `svix-*`). Throws if the signature is invalid or older
 * than `toleranceSeconds` (default 5 minutes).
 */
export function verifyWebhook<T = Record<string, unknown>>(
  payload: string,
  headers: HeaderSource,
  secret: string,
  opts: { toleranceSeconds?: number; now?: number } = {},
): WebhookEvent<T> {
  const id = header(headers, 'webhook-id') ?? header(headers, 'svix-id')
  const ts = header(headers, 'webhook-timestamp') ?? header(headers, 'svix-timestamp')
  const sigs = header(headers, 'webhook-signature') ?? header(headers, 'svix-signature')
  if (!id || !ts || !sigs) throw new Error('biramail webhook: missing signature headers')
  const timestamp = Number(ts)
  const now = opts.now ?? Math.floor(Date.now() / 1000)
  if (!Number.isInteger(timestamp) || Math.abs(now - timestamp) > (opts.toleranceSeconds ?? 300)) {
    throw new Error('biramail webhook: timestamp outside tolerance')
  }
  const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64')
  const expected = Buffer.from(
    createHmac('sha256', key).update(`${id}.${timestamp}.${payload}`).digest('base64'),
  )
  const ok = sigs.split(' ').some((part) => {
    const [version, sig] = part.split(',')
    if (version !== 'v1' || !sig) return false
    const given = Buffer.from(sig)
    return given.length === expected.length && timingSafeEqual(given, expected)
  })
  if (!ok) throw new Error('biramail webhook: invalid signature')
  return JSON.parse(payload) as WebhookEvent<T>
}

/** @deprecated Old name, kept for existing code: use `Biramail`. */
export const BiraMail = Biramail
/** @deprecated Old name, kept for existing code: use `Biramail`. */
export type BiraMail = Biramail
/** @deprecated Old name, kept for existing code: use `BiramailError`. */
export type BiraMailError = BiramailError

export default Biramail
