import { sealMessage } from 'mailauth'
import type { Db } from '../db/client.js'
import type { App } from '../db/schema.js'
import { signingKey } from '../outbound/dkim.js'

/** What our inbound authentication saw, for the ARC set we add when forwarding. */
export interface ArcInput {
  /** Authentication-Results payload (after `i=N;`) from our checks. */
  authResults: string
  /** Validation result of the chain the message arrived with: none, pass or fail. */
  cv: string
}

export type ArcSealer = (app: App, domain: string, raw: Buffer, arc: ArcInput) => Promise<Buffer>

/**
 * Adds an ARC set (RFC 8617) to a message we forward, signed with the same key as our DKIM
 * signatures for `domain`. The next hop can then trust our SPF/DKIM/DMARC results even though
 * forwarding breaks SPF alignment. Returns the message unchanged when no set could be made.
 */
export function arcSealer(db: Db): ArcSealer {
  return async (app, domain, raw, arc) => {
    const key = await signingKey(db, app, domain)
    const headers = await sealMessage(raw, {
      signingDomain: key.domain,
      selector: key.selector,
      privateKey: key.privateKey,
      authResults: arc.authResults,
      cv: arc.cv,
    })
    return headers.length > 0 ? Buffer.concat([headers, raw]) : raw
  }
}
