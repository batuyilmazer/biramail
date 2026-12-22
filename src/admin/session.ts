import { createHmac } from 'node:crypto'
import { eq, lt } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { revokedSessions } from '../db/schema.js'
import { randomBase62, safeEqual, sha256Hex } from '../lib/crypto.js'

/** Cookie of the admin panel. Path-scoped to /admin, HttpOnly, SameSite=Strict. */
export const ADMIN_COOKIE = 'biramail_admin'
/** Header the panel sends on every API call; cookie-authenticated writes need it (CSRF). */
export const ADMIN_UI_HEADER = 'x-biramail-ui'
export const SESSION_TTL_SECONDS = 12 * 3600

/** Sessions that were logged out before they expired. */
export class SessionRevocations {
  constructor(private readonly db: Db) {}

  async revoke(cookie: string, now = Date.now()): Promise<void> {
    await this.db.delete(revokedSessions).where(lt(revokedSessions.expiresAt, new Date(now)))
    await this.db
      .insert(revokedSessions)
      .values({
        hash: sha256Hex(cookie),
        expiresAt: new Date(now + SESSION_TTL_SECONDS * 1000),
      })
      .onConflictDoNothing()
  }

  async has(cookie: string): Promise<boolean> {
    const [row] = await this.db
      .select({ hash: revokedSessions.hash })
      .from(revokedSessions)
      .where(eq(revokedSessions.hash, sha256Hex(cookie)))
    return Boolean(row)
  }
}

/** `<subject>.<expiry>.<nonce>.<hmac>`; the nonce lets one login be logged out on its own. */
abstract class SignedSessions {
  constructor(
    private readonly adminToken: string,
    private readonly revocations: SessionRevocations,
    private readonly purpose: string,
  ) {}

  protected issueFor(subject: string, now: number): string {
    const exp = Math.floor(now / 1000) + SESSION_TTL_SECONDS
    const payload = `${subject}.${exp}.${randomBase62(16)}`
    return `${payload}.${this.sign(payload)}`
  }

  /** The subject of a valid session, else null. */
  protected async subjectOf(value: string | undefined, now: number): Promise<string | null> {
    if (!value) return null
    const [subject, expRaw, nonce, sig, ...rest] = value.split('.')
    if (rest.length > 0 || !subject || !expRaw || !nonce || !sig) return null
    if (!safeEqual(sig, this.sign(`${subject}.${expRaw}.${nonce}`))) return null
    if (Number(expRaw) * 1000 <= now) return null
    return (await this.revocations.has(value)) ? null : subject
  }

  /** Ends a session everywhere; values that are not a live session are ignored. */
  async revoke(value: string | undefined, now = Date.now()): Promise<void> {
    if (value && (await this.subjectOf(value, now))) await this.revocations.revoke(value, now)
  }

  private sign(payload: string) {
    return createHmac('sha256', this.adminToken)
      .update(`${this.purpose}:${payload}`)
      .digest('base64url')
  }
}

/**
 * Panel sessions, keyed by ADMIN_TOKEN, so rotating the token logs every browser out. The
 * token itself never sits in the cookie.
 */
export class AdminSessions extends SignedSessions {
  constructor(adminToken: string, revocations: SessionRevocations) {
    super(adminToken, revocations, 'admin-session')
  }

  issue(now = Date.now()): string {
    return this.issueFor('admin', now)
  }

  async verify(value: string | undefined, now = Date.now()): Promise<boolean> {
    return (await this.subjectOf(value, now)) === 'admin'
  }
}

/** Cookie of a guest (pass holder) console session. Path /console, HttpOnly, SameSite=Strict. */
export const GUEST_COOKIE = 'biramail_guest'

/**
 * Guest sessions; the subject is the pass id. Whether the pass is still usable is checked on
 * every request, so suspending a pass ends its sessions at once.
 */
export class GuestSessions extends SignedSessions {
  constructor(adminToken: string, revocations: SessionRevocations) {
    super(adminToken, revocations, 'guest-session')
  }

  issue(passId: string, now = Date.now()): string {
    return this.issueFor(passId, now)
  }

  /** The pass id of a valid session, else null. */
  async verify(value: string | undefined, now = Date.now()): Promise<string | null> {
    return this.subjectOf(value, now)
  }
}
