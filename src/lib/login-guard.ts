import { ipKey } from '../smtp/ip-limits.js'
import { isPrivateAddress } from './safe-http.js'

export interface LoginGuardOptions {
  /** Different wrong logins one client may try within the window before it is blocked. */
  maxFailures: number
  windowMs: number
  now?: () => number
  /** Called once when a client becomes blocked. */
  onBlock?: (ip: string) => void
  /**
   * Addresses that are never blocked. Default: private ones, because behind a proxy or a Docker
   * gateway they stand for many clients at once.
   */
  exempt?: (ip: string) => boolean
}

interface Attempt {
  address: string
  at: number
  failed: boolean
}

const MAX_CLIENTS = 10_000

/**
 * Blocks clients (IPv4 address or IPv6 /64) that guess mailbox passwords, whichever addresses
 * they try. A client is blocked while it has `maxFailures` failures in the sliding window. The
 * same wrong login repeated counts once, so a mail client with an outdated password does not
 * block its whole network.
 */
export class LoginGuard {
  /** Client -> digest of address and password -> attempt. */
  private readonly clients = new Map<string, Map<string, Attempt>>()
  private readonly now: () => number
  private readonly exempt: (ip: string) => boolean

  constructor(private readonly o: LoginGuardOptions) {
    this.now = o.now ?? Date.now
    this.exempt = o.exempt ?? isPrivateAddress
  }

  blocked(ip: string | undefined): boolean {
    if (!ip || this.exempt(ip)) return false
    return this.recent(ipKey(ip)).size >= this.o.maxFailures
  }

  /** Counts an attempt before its password is checked; settle it with fail, succeed or cancel. */
  begin(ip: string | undefined, address: string, attempt: string): void {
    if (!ip || this.exempt(ip)) return
    const key = ipKey(ip)
    const tried = this.recent(key)
    if (tried.has(attempt)) return
    tried.set(attempt, { address, at: this.now(), failed: false })
    // Reinserted, so the map stays ordered by last attempt and the oldest is dropped first.
    this.clients.delete(key)
    this.clients.set(key, tried)
    if (this.clients.size > MAX_CLIENTS) {
      const oldest = this.clients.keys().next().value
      if (oldest !== undefined) this.clients.delete(oldest)
    }
  }

  fail(ip: string | undefined, attempt: string): void {
    if (!ip) return
    const tried = this.clients.get(ipKey(ip))
    const entry = tried?.get(attempt)
    if (!tried || !entry || entry.failed) return
    entry.failed = true
    const failed = [...tried.values()].filter((v) => v.failed).length
    if (failed === this.o.maxFailures) this.o.onBlock?.(ip)
  }

  /** A correct login forgives earlier typos for that address only, not guesses at others. */
  succeed(ip: string | undefined, address: string): void {
    if (!ip) return
    const tried = this.clients.get(ipKey(ip))
    if (!tried) return
    for (const [attempt, v] of tried) if (v.address === address) tried.delete(attempt)
  }

  /** The password could not be checked (e.g. the database was down). */
  cancel(ip: string | undefined, attempt: string): void {
    if (!ip) return
    const tried = this.clients.get(ipKey(ip))
    if (tried?.get(attempt)?.failed === false) tried.delete(attempt)
  }

  private recent(key: string): Map<string, Attempt> {
    const tried = this.clients.get(key)
    if (!tried) return new Map()
    const t = this.now()
    for (const [attempt, v] of tried) if (t - v.at >= this.o.windowMs) tried.delete(attempt)
    if (tried.size === 0) this.clients.delete(key)
    return tried
  }
}
