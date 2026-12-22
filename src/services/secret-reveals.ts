import { randomBytes } from 'node:crypto'

/** Who may open a reveal link: the admin, or the guest of one pass. */
export type RevealOwner = { role: 'admin' } | { role: 'guest'; passId: string }

interface Item {
  secret: string
  label: string
  owner: RevealOwner
  expires: number
}

export const REVEAL_TTL_MS = 10 * 60_000
const MAX_ITEMS = 500

const sameOwner = (a: RevealOwner, b: RevealOwner) =>
  a.role === b.role && (a.role === 'admin' || (b.role === 'guest' && a.passId === b.passId))

/**
 * One-time links for secrets made over MCP (API keys), so they reach the person in the console
 * instead of the AI chat. Kept in memory only: a restart drops open links, and the key can be
 * revoked and made again.
 */
export class SecretReveals {
  readonly #items = new Map<string, Item>()

  constructor(private readonly ttlMs = REVEAL_TTL_MS) {}

  stash(secret: string, label: string, owner: RevealOwner, now = Date.now()): string {
    this.#prune(now)
    while (this.#items.size >= MAX_ITEMS) {
      const oldest = this.#items.keys().next().value
      if (oldest === undefined) break
      this.#items.delete(oldest)
    }
    const token = randomBytes(24).toString('base64url')
    this.#items.set(token, { secret, label, owner, expires: now + this.ttlMs })
    return token
  }

  /** Whether the link is still open for this owner (does not use it up). */
  has(token: string, owner: RevealOwner, now = Date.now()): { label: string } | null {
    const item = this.#items.get(token)
    if (!item || item.expires <= now || !sameOwner(item.owner, owner)) return null
    return { label: item.label }
  }

  /** The secret, once: the link is used up. Null when unknown, expired or someone else's. */
  take(
    token: string,
    owner: RevealOwner,
    now = Date.now(),
  ): { secret: string; label: string } | null {
    const item = this.#items.get(token)
    if (!item || item.expires <= now || !sameOwner(item.owner, owner)) return null
    this.#items.delete(token)
    return { secret: item.secret, label: item.label }
  }

  #prune(now: number) {
    for (const [k, v] of this.#items) if (v.expires <= now) this.#items.delete(k)
  }
}
