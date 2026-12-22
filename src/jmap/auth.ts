import { and, eq } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { type App, apps, type MailAccount, mailAccounts } from '../db/schema.js'
import { sha256Hex } from '../lib/crypto.js'
import { hasFeature } from '../lib/features.js'
import type { LoginGuard } from '../lib/login-guard.js'
import { verifyPassword } from '../lib/password.js'
import { ipKey } from '../smtp/ip-limits.js'

/** Successful logins are remembered briefly: scrypt costs ~50 ms and clients send credentials on every call. */
const CACHE_MS = 5 * 60_000
const CACHE_MAX = 10_000
/** After this many wrong passwords for an address, the client that sent them is locked out of it. */
const MAX_FAILURES = 10
/** Looser limit for all clients together, so one of them cannot lock the owner out. */
const MAX_FAILURES_ALL_CLIENTS = 50
const FAILURE_WINDOW_MS = 15 * 60_000

const DUMMY_HASH =
  'scrypt$15$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='

export type AuthResult =
  | { ok: true; account: MailAccount; app: App }
  | { ok: false; reason: 'invalid' | 'locked' | 'suspended' | 'blocked' }

/** HTTP Basic authentication of a mail account by its address and password. */
export class AccountAuthenticator {
  private readonly cache = new Map<string, { accountId: string; hash: string; expires: number }>()
  /** Attempts by address, and by address and client; removed again when the password is right. */
  private readonly failures = new Map<string, { at: number }[]>()
  /** Checks in progress: a client opening many connections with one login costs one attempt. */
  private readonly pending = new Map<string, Promise<AuthResult>>()

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
    /** Blocks clients that guess passwords; checked when callers pass the client's IP. */
    readonly guard?: LoginGuard,
  ) {}

  async authenticate(header: string | undefined, ip?: string): Promise<AuthResult> {
    const creds = parseBasic(header)
    if (!creds) return { ok: false, reason: 'invalid' }
    return this.verify(creds.username, creds.password, ip)
  }

  /** Checks an address and password (also used by SMTP submission and IMAP). */
  async verify(username: string, password: string, ip?: string): Promise<AuthResult> {
    const address = username.trim().toLowerCase()
    const key = sha256Hex(`${address}\0${password}`)
    const client = `${address}\0${ip ? ipKey(ip) : ''}`
    if (this.guard?.blocked(ip)) return { ok: false, reason: 'blocked' }
    const checkId = `${key}\0${client}`
    const running = this.pending.get(checkId)
    if (running) return running
    if (
      this.recentFailures(client).length >= MAX_FAILURES ||
      this.recentFailures(address).length >= MAX_FAILURES_ALL_CLIENTS
    ) {
      return { ok: false, reason: 'locked' }
    }

    // Counted before the check, taken back unless the password turns out wrong.
    const attempt = { at: this.now() }
    this.record(client, attempt)
    this.record(address, attempt)
    this.guard?.begin(ip, address, key)
    const check = this.check(address, password, key)
      .then((res) => {
        if (!res.ok && res.reason === 'invalid') {
          this.guard?.fail(ip, key)
        } else {
          this.failures.delete(client)
          this.forget(address, attempt)
          this.guard?.succeed(ip, address)
        }
        return res
      })
      .catch((err) => {
        this.forget(client, attempt)
        this.forget(address, attempt)
        this.guard?.cancel(ip, key)
        throw err
      })
      .finally(() => this.pending.delete(checkId))
    this.pending.set(checkId, check)
    return check
  }

  private async check(address: string, password: string, key: string): Promise<AuthResult> {
    const t = this.now()
    const [row] = await this.db
      .select({ account: mailAccounts, app: apps })
      .from(mailAccounts)
      .innerJoin(apps, eq(apps.id, mailAccounts.appId))
      .where(and(eq(mailAccounts.address, address)))
    const cached = this.cache.get(key)
    let valid = false
    if (row && cached && cached.expires > t && cached.accountId === row.account.id) {
      // A password change invalidates the cached login.
      valid = cached.hash === row.account.passwordHash
    } else if (!row) {
      // Same cost as a real check, so response times do not reveal which addresses exist.
      await verifyPassword(password, DUMMY_HASH)
    } else {
      valid = await verifyPassword(password, row.account.passwordHash)
      if (valid) {
        if (this.cache.size >= CACHE_MAX) this.cache.clear()
        this.cache.set(key, {
          accountId: row.account.id,
          hash: row.account.passwordHash,
          expires: t + CACHE_MS,
        })
      }
    }
    if (!row || !valid || row.account.kind === 'agent') {
      return { ok: false, reason: 'invalid' }
    }
    // Logins of an app without mailbox access are refused like a suspended app.
    if (
      row.app.status !== 'active' ||
      !hasFeature(row.app, 'mailboxes') ||
      !hasFeature(row.app, 'mail_access')
    ) {
      return { ok: false, reason: 'suspended' }
    }
    return { ok: true, account: row.account, app: row.app }
  }

  private recentFailures(id: string): { at: number }[] {
    const t = this.now()
    return (this.failures.get(id) ?? []).filter((x) => t - x.at < FAILURE_WINDOW_MS)
  }

  private record(id: string, attempt: { at: number }) {
    const list = [...this.recentFailures(id), attempt]
    this.failures.delete(id)
    this.failures.set(id, list)
    if (this.failures.size > CACHE_MAX) {
      const oldest = this.failures.keys().next().value
      if (oldest !== undefined) this.failures.delete(oldest)
    }
  }

  private forget(id: string, attempt: { at: number }) {
    const left = (this.failures.get(id) ?? []).filter((x) => x !== attempt)
    if (left.length > 0) this.failures.set(id, left)
    else this.failures.delete(id)
  }
}

export function parseBasic(
  header: string | undefined,
): { username: string; password: string } | null {
  const m = /^Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(header ?? '')
  if (!m) return null
  const decoded = Buffer.from(m[1] as string, 'base64').toString('utf8')
  const colon = decoded.indexOf(':')
  if (colon <= 0) return null
  return { username: decoded.slice(0, colon), password: decoded.slice(colon + 1) }
}
