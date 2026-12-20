import type { App, MailAccount } from '../db/schema.js'
import type { Logger } from '../lib/logger.js'
import type { OutboundQueue } from '../outbound/queue.js'
import { domainOf } from '../services/domains.js'
import type { ArcInput, ArcSealer } from './arc.js'
import type { Srs } from './srs.js'

/** Mail that already went through this many hops is not forwarded again (RFC 5321 6.3). */
const MAX_RECEIVED = 25

export type ForwardOutcome =
  { forwarded: true; outboundId: string } | { forwarded: false; reason: string }

/** Lowercased header block of a raw message (up to the first empty line). */
function headerBlock(raw: Buffer): string {
  const text = raw.subarray(0, Math.min(raw.length, 256 * 1024)).toString('latin1')
  const end = text.search(/\r?\n\r?\n/)
  return (end < 0 ? text : text.slice(0, end)).toLowerCase()
}

/**
 * Sends a copy of an incoming message to an account's forwarding addresses through the outbound
 * queue. The message is not changed except for our trace headers, so the author's DKIM signature
 * still verifies; the envelope sender is rewritten with SRS so SPF passes at the next hop.
 */
export class Forwarder {
  constructor(
    private readonly queue: OutboundQueue,
    private readonly srs: Srs,
    private readonly logger: Logger,
    /** Adds our ARC set; without it forwarded mail is not sealed. */
    private readonly seal?: ArcSealer,
  ) {}

  /**
   * `raw` must already carry our `Delivered-To: <account>` header (added on receipt) and
   * `previous` is the message as received, before our trace headers.
   */
  async forward(opts: {
    app: App
    account: MailAccount
    sender: string
    raw: Buffer
    previous: Buffer
    junk: boolean
    /** Instead of the account's forwarding addresses, e.g. a filter rule's. */
    targets?: string[]
    /** Our authentication results, sealed into an ARC set when a sealer is configured. */
    arc?: ArcInput
  }): Promise<ForwardOutcome> {
    const { app, account } = opts
    const targets = (opts.targets ?? account.forwardTo).filter(
      (a) => a.toLowerCase() !== account.address,
    )
    if (targets.length === 0) return { forwarded: false, reason: 'no_targets' }
    if (opts.junk) return { forwarded: false, reason: 'junk' }
    // Bounces and other null-sender mail are never forwarded: they would loop between systems.
    if (!opts.sender) return { forwarded: false, reason: 'null_sender' }
    const lines = headerBlock(opts.previous).split(/\r?\n/)
    // We add Delivered-To on receipt; seeing our own one again means the copy came back around.
    const looped = lines.some(
      (l) =>
        l.startsWith('delivered-to:') &&
        l.slice(13).trim().replace(/^<|>$/g, '') === account.address,
    )
    if (looped) return { forwarded: false, reason: 'loop' }
    const hops = lines.filter((l) => l.startsWith('received:')).length
    if (hops >= MAX_RECEIVED) return { forwarded: false, reason: 'too_many_hops' }

    const domain = domainOf(account.address)
    let raw = opts.raw
    if (this.seal && opts.arc?.authResults) {
      try {
        raw = await this.seal(app, domain, raw, opts.arc)
      } catch (err) {
        // A missing seal only costs the next hop's trust; the copy still goes out.
        this.logger.warn('arc seal failed', { account_id: account.id, error: String(err) })
      }
    }
    try {
      const res = await this.queue.enqueue({
        app,
        accountId: account.id,
        // The account's own domain: its SPF names our servers (custom domains too).
        mailFrom: this.srs.forward(opts.sender, domain),
        recipients: targets,
        raw,
      })
      this.logger.info('forwarded', {
        account_id: account.id,
        outbound_id: res.message.id,
        recipients: res.queued.length,
        suppressed: res.suppressed.length,
      })
      return { forwarded: true, outboundId: res.message.id }
    } catch (err) {
      // Typically the app's daily limit. The caller keeps the message so nothing is lost.
      this.logger.warn('forwarding failed', { account_id: account.id, error: String(err) })
      return { forwarded: false, reason: 'enqueue_failed' }
    }
  }
}
