import { createHmac, timingSafeEqual } from 'node:crypto'

/** A pending double opt-in: who confirms, and what they asked for. */
export interface ConfirmPayload {
  appId: string
  contactId: string
  topicIds: string[]
  segmentId: string | null
  redirectUrl: string | null
}

/** Opens a contact's preference center (in every broadcast footer, no expiry). */
export interface PreferencePayload {
  appId: string
  contactId: string
}

/** Double opt-in links stay valid for a week. */
export const CONFIRM_TTL_SECONDS = 7 * 86_400

/**
 * Stateless signed tokens for the public subscription pages: `<base64url(json)>.<hmac>`. The
 * purpose is part of the MAC, so a preference token never works as a confirmation token.
 */
export class AudienceTokens {
  constructor(
    private readonly secret: string,
    private readonly now: () => number = Date.now,
  ) {}

  private mac(purpose: string, payload: string): string {
    return createHmac('sha256', this.secret)
      .update(`${purpose}.${payload}`)
      .digest('base64url')
      .slice(0, 32)
  }

  private sign(purpose: string, data: unknown): string {
    const payload = Buffer.from(JSON.stringify(data)).toString('base64url')
    return `${payload}.${this.mac(purpose, payload)}`
  }

  private open(purpose: string, token: string): unknown {
    const [payload, mac] = token.split('.')
    if (!payload || !mac) return null
    const expected = Buffer.from(this.mac(purpose, payload))
    const given = Buffer.from(mac)
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
    try {
      return JSON.parse(Buffer.from(payload, 'base64url').toString())
    } catch {
      return null
    }
  }

  confirm(p: ConfirmPayload): string {
    return this.sign('confirm', {
      a: p.appId,
      c: p.contactId,
      t: p.topicIds,
      s: p.segmentId,
      r: p.redirectUrl,
      e: Math.floor(this.now() / 1000) + CONFIRM_TTL_SECONDS,
    })
  }

  verifyConfirm(token: string): ConfirmPayload | null {
    const d = this.open('confirm', token) as {
      a?: string
      c?: string
      t?: string[]
      s?: string | null
      r?: string | null
      e?: number
    } | null
    if (!d?.a || !d.c || !Array.isArray(d.t) || typeof d.e !== 'number') return null
    if (d.e * 1000 < this.now()) return null
    return {
      appId: d.a,
      contactId: d.c,
      topicIds: d.t.filter((x) => typeof x === 'string'),
      segmentId: d.s ?? null,
      redirectUrl: d.r ?? null,
    }
  }

  preferences(p: PreferencePayload): string {
    return this.sign('prefs', { a: p.appId, c: p.contactId })
  }

  verifyPreferences(token: string): PreferencePayload | null {
    const d = this.open('prefs', token) as { a?: string; c?: string } | null
    return d?.a && d.c ? { appId: d.a, contactId: d.c } : null
  }
}
