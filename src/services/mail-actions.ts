import { simpleParser } from 'mailparser'
import { z } from 'zod'
import type { Addr, App, MailAccount, Message, OutboundMessage } from '../db/schema.js'
import { ApiError, notFound } from '../lib/errors.js'
import type { EmailService, SendEmailInput } from './emails.js'
import { MAX_RECIPIENTS } from './emails.js'
import type { MessageStore } from './messages.js'

const addressList = z.array(z.string().min(3).max(320)).max(MAX_RECIPIENTS)
const attachment = z.object({
  filename: z.string().min(1).max(255),
  content: z.base64(),
  content_type: z.string().max(255).optional(),
})
const body = {
  text: z.string().max(1_000_000).optional(),
  html: z.string().max(2_000_000).optional(),
  attachments: z.array(attachment).max(20).optional(),
  /** `draft` files the message in Drafts instead of sending it. */
  mode: z.enum(['send', 'draft']).default('send'),
}
const hasBody = (b: { text?: string; html?: string }) =>
  b.text !== undefined || b.html !== undefined
const bodyIssue = { message: 'Provide html, text or both', path: ['text'] }

export const replySchema = z
  .object({
    ...body,
    /** Also reply to the other To and Cc recipients. */
    reply_all: z.boolean().default(false),
    /** Quote the original text below the reply (text body only). */
    quote: z.boolean().default(true),
  })
  .refine(hasBody, bodyIssue)

export const forwardSchema = z.object({
  ...body,
  to: addressList.min(1),
  cc: addressList.optional(),
  bcc: addressList.optional(),
})

export const draftSchema = z.object({
  ...body,
  to: addressList.default([]),
  cc: addressList.optional(),
  bcc: addressList.optional(),
  subject: z.string().max(998).default(''),
  /** Message (id) this draft replies to: sets In-Reply-To and References. */
  in_reply_to_id: z.uuid().optional(),
})

export type ReplyInput = z.infer<typeof replySchema>
export type ForwardInput = z.infer<typeof forwardSchema>
export type DraftInput = z.infer<typeof draftSchema>

/** What a reply, forward or draft produced: a queued email or a stored draft. */
export type ActionResult =
  { sent: OutboundMessage; draft?: undefined } | { draft: Message; sent?: undefined }

const fmt = (a: Addr) => (a.name ? `"${a.name.replace(/["\\]/g, '')}" <${a.email}>` : a.email)

/** `Re: ` / `Fwd: ` once, ignoring existing prefixes in common languages. */
export function prefixSubject(prefix: 'Re' | 'Fwd', subject: string | null): string {
  const s = (subject ?? '').trim()
  const re = prefix === 'Re' ? /^(re|aw|ynt|cvp)\s*:/i : /^(fwd?|wg|ilt)\s*:/i
  return re.test(s) ? s : `${prefix}: ${s}`.trimEnd()
}

function quoteText(m: Message, text: string | null): string {
  const when = (m.sentAt ?? m.receivedAt).toUTCString()
  const who = m.from[0] ? fmt(m.from[0]) : 'unknown'
  const quoted = (text ?? '')
    .trimEnd()
    .split(/\r?\n/)
    .map((l) => `> ${l}`)
    .join('\n')
  return `On ${when}, ${who} wrote:\n${quoted}`
}

/** Threading headers for a reply to `m` (RFC 5322 3.6.4). */
function threadHeaders(m: Message): Record<string, string> {
  if (!m.messageIdHeader) return {}
  const refs = [...m.references, m.messageIdHeader].slice(-20)
  return {
    'In-Reply-To': `<${m.messageIdHeader}>`,
    References: refs.map((r) => `<${r}>`).join(' '),
  }
}

/**
 * Mail-client actions on one account's mailbox: threads, attachments, reply, forward and drafts.
 * Sending goes through {@link EmailService}, so the usual checks, the Sent copy and the outbound
 * guards apply.
 */
export class MailActions {
  constructor(
    private readonly store: MessageStore,
    private readonly emails: EmailService,
  ) {}

  /** All messages of a thread, oldest first, with their text bodies. */
  async thread(account: MailAccount, threadId: string) {
    const list = await this.store.listThread(account.id, threadId)
    if (list.length === 0) throw notFound('Thread')
    const contents = await Promise.all(list.map((m) => this.store.content(m)))
    return list.map((m, i) => ({ message: m, text: contents[i]?.text ?? null }))
  }

  /** One attachment's bytes, by its position in the message's attachment list. */
  async attachment(message: Message, index: number) {
    const mail = await simpleParser(await this.store.raw(message))
    const a = mail.attachments[index]
    if (!a) throw notFound('Attachment')
    return {
      filename: a.filename ?? `attachment-${index + 1}`,
      contentType: a.contentType || 'application/octet-stream',
      content: a.content,
    }
  }

  async reply(app: App, account: MailAccount, original: Message, input: ReplyInput) {
    const self = account.address.toLowerCase()
    const target = original.replyTo.length ? original.replyTo : original.from
    // Replying to our own sent mail goes to its recipients instead.
    const fromSelf = original.from.some((a) => a.email === self)
    let to = fromSelf ? original.to : target
    let cc: Addr[] = []
    if (input.reply_all) {
      const seen = new Set([self, ...to.map((a) => a.email)])
      cc = [...original.to, ...original.cc].filter((a) => {
        if (seen.has(a.email)) return false
        seen.add(a.email)
        return true
      })
    }
    to = to.filter((a) => a.email !== self || fromSelf)
    if (to.length === 0) throw new ApiError(422, 'validation_error', 'Nobody to reply to')
    let text = input.text
    if (input.quote && text !== undefined) {
      const { text: originalText } = await this.store.content(original)
      text = `${text.trimEnd()}\n\n${quoteText(original, originalText)}\n`
    }
    return this.dispatch(app, account, input.mode, {
      to: to.map(fmt),
      cc: cc.map(fmt),
      subject: prefixSubject('Re', original.subject),
      text,
      html: input.html,
      attachments: input.attachments,
      headers: threadHeaders(original),
    })
  }

  async forward(app: App, account: MailAccount, original: Message, input: ForwardInput) {
    const raw = await this.store.raw(original)
    return this.dispatch(app, account, input.mode, {
      to: input.to,
      cc: input.cc,
      bcc: input.bcc,
      subject: prefixSubject('Fwd', original.subject),
      text: input.text ?? (input.html === undefined ? '' : undefined),
      html: input.html,
      attachments: [
        ...(input.attachments ?? []),
        {
          filename: 'forwarded.eml',
          content: raw.toString('base64'),
          content_type: 'message/rfc822',
        },
      ],
      headers: {},
    })
  }

  async createDraft(app: App, account: MailAccount, input: DraftInput) {
    const parent = input.in_reply_to_id
      ? await this.store.get(account.id, input.in_reply_to_id)
      : null
    return this.dispatch(app, account, 'draft', {
      to: input.to,
      cc: input.cc,
      bcc: input.bcc,
      subject: input.subject,
      text: input.text ?? (input.html === undefined ? '' : undefined),
      html: input.html,
      attachments: input.attachments,
      headers: parent ? threadHeaders(parent) : {},
    })
  }

  /** Sends a stored draft as a fresh message, then deletes the draft. */
  async sendDraft(app: App, account: MailAccount, draft: Message): Promise<OutboundMessage> {
    if (!draft.keywords.includes('$draft')) {
      throw new ApiError(422, 'not_a_draft', 'Only drafts ($draft keyword) can be sent')
    }
    const mail = await simpleParser(await this.store.raw(draft))
    const header = (name: string) => {
      const v = mail.headers.get(name)
      return typeof v === 'string' ? v : undefined
    }
    const headers: Record<string, string> = {}
    const inReplyTo = header('in-reply-to')
    if (inReplyTo) headers['In-Reply-To'] = inReplyTo
    const refs = mail.references
    if (refs) {
      headers.References = (Array.isArray(refs) ? refs : [refs])
        .map((r) => (r.startsWith('<') ? r : `<${r}>`))
        .join(' ')
    }
    const sent = await this.emails.send(
      app,
      this.input(account, {
        to: draft.to.map(fmt),
        cc: draft.cc.map(fmt),
        bcc: draft.bcc.map(fmt),
        subject: draft.subject ?? '',
        text: mail.text ?? (mail.html ? undefined : ''),
        html: mail.html || undefined,
        attachments: mail.attachments.map((a) => ({
          filename: a.filename ?? 'attachment',
          content: a.content.toString('base64'),
          content_type: a.contentType,
        })),
        headers,
      }),
    )
    await this.store.delete(account.id, draft.id)
    return sent
  }

  private input(account: MailAccount, e: Compose): SendEmailInput {
    const from = account.displayName
      ? fmt({ name: account.displayName, email: account.address })
      : account.address
    return {
      from,
      to: e.to,
      ...(e.cc?.length ? { cc: e.cc } : {}),
      ...(e.bcc?.length ? { bcc: e.bcc } : {}),
      subject: e.subject,
      ...(e.text !== undefined ? { text: e.text } : {}),
      ...(e.html !== undefined ? { html: e.html } : {}),
      ...(e.attachments?.length ? { attachments: e.attachments } : {}),
      ...(Object.keys(e.headers).length ? { headers: e.headers } : {}),
    } as SendEmailInput
  }

  private async dispatch(
    app: App,
    account: MailAccount,
    mode: 'send' | 'draft',
    e: Compose,
  ): Promise<ActionResult> {
    const input = this.input(account, e)
    if (mode === 'send') return { sent: await this.emails.send(app, input) }
    // A draft may have no recipients yet; the composer still needs one to build the message.
    const built = await this.emails.build(
      app,
      { ...input, to: e.to.length ? input.to : account.address },
      false,
    )
    let raw = built.raw
    if (e.to.length === 0) raw = dropHeader(raw, 'to')
    if (e.bcc?.length) raw = Buffer.concat([Buffer.from(`Bcc: ${e.bcc.join(', ')}\r\n`), raw])
    const drafts = await this.store.resolveMailbox(account.id, 'drafts')
    const draft = await this.store.deliver(account.id, raw, {
      mailboxIds: [drafts.id],
      keywords: ['$draft', '$seen'],
      enforceQuota: true,
    })
    return { draft }
  }
}

interface Compose {
  to: string[]
  cc?: string[]
  bcc?: string[]
  subject: string
  text?: string
  html?: string
  attachments?: { filename: string; content: string; content_type?: string }[]
  headers: Record<string, string>
}

/** Removes one header field (with its folded lines) from the header block of a raw message. */
function dropHeader(raw: Buffer, name: string): Buffer {
  const s = raw.toString('latin1')
  const end = s.indexOf('\r\n\r\n')
  const head = end < 0 ? s : s.slice(0, end)
  const lines = head.split('\r\n')
  const out: string[] = []
  let skipping = false
  for (const line of lines) {
    if (/^[ \t]/.test(line)) {
      if (!skipping) out.push(line)
      continue
    }
    skipping = line.toLowerCase().startsWith(`${name.toLowerCase()}:`)
    if (!skipping) out.push(line)
  }
  return Buffer.from(out.join('\r\n') + (end < 0 ? '' : s.slice(end)), 'latin1')
}
