import { createHash } from 'node:crypto'
import { and, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import {
  apps,
  mailAccounts,
  type OAuthClient,
  type OAuthGrant,
  oauthClients,
  oauthGrants,
  passes,
} from '../db/schema.js'
import { randomBase62, sha256Hex } from '../lib/crypto.js'
import { safeRequest } from '../lib/safe-http.js'
import { passUsable } from './passes.js'

export const CODE_TTL_MS = 5 * 60_000
export const ACCESS_TTL_SECONDS = 3600
export const REFRESH_TTL_MS = 30 * 24 * 3600_000
/** A Client ID Metadata Document is fetched again after this. */
const CIMD_TTL_MS = 24 * 3600_000
const CIMD_MAX_BYTES = 32 * 1024

// Older releases resolve plain hashes as app grants. Namespace all mailbox
// credentials in storage so even code exchange and refresh fail closed on rollback.
const mailboxHash = (hash: string) => `mailbox:${hash}`
const credentialHash = (value: string, mailbox: boolean) =>
  mailbox ? mailboxHash(sha256Hex(value)) : sha256Hex(value)
const lookupHashes = (value: string) => {
  const hash = sha256Hex(value)
  return [hash, mailboxHash(hash)]
}

const ACCESS_PATTERN = /^bmo_[A-Za-z0-9]{43}$/
export const isOAuthAccessToken = (token: string) => ACCESS_PATTERN.test(token)

/** OAuth error answered as `{ error, error_description }` (RFC 6749 section 5.2). */
export class OAuthError extends Error {
  constructor(
    readonly error: string,
    readonly description: string,
    readonly status: 400 | 401 = 400,
  ) {
    super(description)
    this.name = 'OAuthError'
  }
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** A redirect URI a client may register: https, or http on a loopback host (RFC 8252). */
export function validRedirectUri(uri: string): boolean {
  let u: URL
  try {
    u = new URL(uri)
  } catch {
    return false
  }
  if (u.hash || u.username || u.password) return false
  if (u.protocol === 'https:') return true
  return u.protocol === 'http:' && LOOPBACK_HOSTS.has(u.hostname)
}

/**
 * Exact match, except loopback redirects, which match on any port (RFC 8252 section 7.3;
 * Claude Code uses an ephemeral port on `localhost` and `127.0.0.1`).
 */
export function redirectMatches(registered: string[], uri: string): boolean {
  if (registered.includes(uri)) return true
  let u: URL
  try {
    u = new URL(uri)
  } catch {
    return false
  }
  if (u.protocol !== 'http:' || !LOOPBACK_HOSTS.has(u.hostname)) return false
  return registered.some((r) => {
    try {
      const v = new URL(r)
      return (
        v.protocol === 'http:' &&
        v.hostname === u.hostname &&
        v.pathname === u.pathname &&
        v.search === u.search
      )
    } catch {
      return false
    }
  })
}

/** A Client ID Metadata Document URL: https with a path (MCP spec). */
export function isCimdClientId(clientId: string): boolean {
  try {
    const u = new URL(clientId)
    return u.protocol === 'https:' && u.pathname !== '/' && !LOOPBACK_HOSTS.has(u.hostname)
  } catch {
    return false
  }
}

export const verifyPkce = (verifier: string, challenge: string) =>
  /^[A-Za-z0-9._~-]{43,128}$/.test(verifier) &&
  createHash('sha256').update(verifier).digest('base64url') === challenge

export type FetchMetadata = (url: string) => Promise<unknown>

/** Fetches a Client ID Metadata Document: no redirects, 5 s, at most 32 KiB of JSON. */
export const fetchClientMetadata: FetchMetadata = async (url) => {
  // Anyone can name a CIMD URL, so it must never reach the server's own network.
  const res = await safeRequest(url, {
    signal: AbortSignal.timeout(5000),
    headers: { accept: 'application/json' },
    maxBodyBytes: CIMD_MAX_BYTES,
    allowPrivate: false,
  })
  if (res.status >= 300 && res.status < 400) throw new Error('redirects are not followed')
  if (!res.ok) throw new Error(`status ${res.status}`)
  return JSON.parse(res.text)
}

export interface GrantOwner {
  /** `mailbox`: the mailbox's owner, who signed in with its address and password. */
  role: 'admin' | 'guest' | 'mailbox'
  passId?: string
}

/** A grant on one mailbox: which one, and whether the AI may send (decision A3). */
export interface MailboxScope {
  accountId: string
  canSend: boolean
  sendLimit?: number
}

export const DEFAULT_AI_SEND_LIMIT = 50

export interface TokenSet {
  access_token: string
  token_type: 'Bearer'
  expires_in: number
  refresh_token: string
  scope: string
}

/** Who a valid access token acts as. */
export interface OAuthSubject {
  grant: OAuthGrant
  role: 'admin' | 'guest' | 'mailbox'
  passId: string | null
  appId: string | null
  accountId: string | null
}

/**
 * OAuth 2.1 authorization server state for the MCP endpoint: clients (DCR or CIMD), one grant
 * per consent, single-use codes with S256 PKCE, short access tokens and rotating refresh tokens.
 * Only hashes are stored.
 */
export class OAuthService {
  constructor(
    private readonly db: Db,
    private readonly fetchMetadata: FetchMetadata = fetchClientMetadata,
  ) {}

  /** Dynamic Client Registration (RFC 7591), public clients only. */
  async register(input: { redirectUris: string[]; name?: string }): Promise<OAuthClient> {
    if (input.redirectUris.length === 0 || input.redirectUris.length > 10) {
      throw new OAuthError('invalid_redirect_uri', 'redirect_uris must have 1 to 10 entries')
    }
    for (const uri of input.redirectUris) {
      if (!validRedirectUri(uri)) {
        throw new OAuthError('invalid_redirect_uri', `Not allowed: ${uri}`)
      }
    }
    const [client] = await this.db
      .insert(oauthClients)
      .values({
        id: `bmc_${randomBase62(24)}`,
        kind: 'dcr',
        name: input.name?.slice(0, 100) || null,
        redirectUris: input.redirectUris,
      })
      .returning()
    if (!client) throw new Error('insert returned no row')
    return client
  }

  /** A registered client, or a CIMD client (fetched and cached); null when unknown. */
  async client(clientId: string): Promise<OAuthClient | null> {
    const [row] = await this.db.select().from(oauthClients).where(eq(oauthClients.id, clientId))
    if (!isCimdClientId(clientId)) return row ?? null
    if (row?.fetchedAt && Date.now() - row.fetchedAt.getTime() < CIMD_TTL_MS) return row
    let doc: unknown
    try {
      doc = await this.fetchMetadata(clientId)
    } catch {
      return row ?? null
    }
    const d = doc as { client_id?: unknown; redirect_uris?: unknown; client_name?: unknown }
    if (d?.client_id !== clientId || !Array.isArray(d.redirect_uris)) return null
    const redirectUris = d.redirect_uris.filter(
      (u): u is string => typeof u === 'string' && validRedirectUri(u),
    )
    if (redirectUris.length === 0) return null
    const name = typeof d.client_name === 'string' ? d.client_name.slice(0, 100) : null
    const values = { kind: 'cimd', name, redirectUris, fetchedAt: new Date() }
    const [saved] = await this.db
      .insert(oauthClients)
      .values({ id: clientId, ...values })
      .onConflictDoUpdate({ target: oauthClients.id, set: values })
      .returning()
    return saved ?? null
  }

  /** Records a consent and returns its single-use authorization code. */
  async createCode(input: {
    client: OAuthClient
    redirectUri: string
    codeChallenge: string
    owner: GrantOwner
    appId?: string | null
    mailbox?: MailboxScope | null
  }): Promise<string> {
    const code = randomBase62(43)
    let appId = input.appId ?? null
    if (input.mailbox) {
      const [account] = await this.db
        .select({ appId: mailAccounts.appId })
        .from(mailAccounts)
        .where(eq(mailAccounts.id, input.mailbox.accountId))
      if (!account) throw new Error('mailbox not found')
      appId = account.appId
    } else if (input.owner.role === 'mailbox') {
      throw new Error('mailbox grants need a mailbox')
    }
    await this.db.insert(oauthGrants).values({
      clientId: input.client.id,
      clientName: input.client.name,
      redirectUri: input.redirectUri,
      role: input.owner.role,
      passId: input.owner.role === 'guest' ? (input.owner.passId ?? null) : null,
      appId,
      accountId: input.mailbox?.accountId ?? null,
      canSend: input.mailbox?.canSend ?? false,
      sendLimit: input.mailbox?.sendLimit ?? DEFAULT_AI_SEND_LIMIT,
      codeHash: credentialHash(code, !!input.mailbox),
      codeChallenge: input.codeChallenge,
      codeExpiresAt: new Date(Date.now() + CODE_TTL_MS),
    })
    return code
  }

  async exchangeCode(input: {
    code: string
    verifier: string
    clientId: string
    redirectUri: string
  }): Promise<TokenSet> {
    const [grant] = await this.db
      .select()
      .from(oauthGrants)
      .where(inArray(oauthGrants.codeHash, lookupHashes(input.code)))
    if (!grant || grant.revokedAt) throw new OAuthError('invalid_grant', 'Unknown code')
    if (grant.accessHash) {
      // A code used twice: end the grant (RFC 6749 section 4.1.2).
      await this.revokeGrant(grant.id)
      throw new OAuthError('invalid_grant', 'Code already used')
    }
    if (!grant.codeExpiresAt || grant.codeExpiresAt.getTime() < Date.now()) {
      throw new OAuthError('invalid_grant', 'Code expired')
    }
    if (grant.clientId !== input.clientId || grant.redirectUri !== input.redirectUri) {
      throw new OAuthError('invalid_grant', 'Code was issued to another client or redirect_uri')
    }
    if (!grant.codeChallenge || !verifyPkce(input.verifier, grant.codeChallenge)) {
      throw new OAuthError('invalid_grant', 'PKCE verification failed')
    }
    return this.issue(grant, { codeExpiresAt: null })
  }

  async refresh(input: { refreshToken: string; clientId: string }): Promise<TokenSet> {
    const [grant] = await this.db
      .select()
      .from(oauthGrants)
      .where(inArray(oauthGrants.refreshHash, lookupHashes(input.refreshToken)))
    if (
      !grant ||
      grant.revokedAt ||
      grant.clientId !== input.clientId ||
      !grant.refreshExpiresAt ||
      grant.refreshExpiresAt.getTime() < Date.now() ||
      !(await this.ownerValid(grant))
    ) {
      throw new OAuthError('invalid_grant', 'Refresh token is not valid')
    }
    return this.issue(grant, {})
  }

  private async issue(
    grant: OAuthGrant,
    extra: Partial<typeof oauthGrants.$inferInsert>,
  ): Promise<TokenSet> {
    const access = `bmo_${randomBase62(43)}`
    const refresh = `bmr_${randomBase62(48)}`
    const now = Date.now()
    await this.db
      .update(oauthGrants)
      .set({
        ...extra,
        accessHash: credentialHash(access, !!grant.accountId),
        accessExpiresAt: new Date(now + ACCESS_TTL_SECONDS * 1000),
        refreshHash: credentialHash(refresh, !!grant.accountId),
        refreshExpiresAt: new Date(now + REFRESH_TTL_MS),
        lastUsedAt: new Date(now),
      })
      .where(eq(oauthGrants.id, grant.id))
    return {
      access_token: access,
      token_type: 'Bearer',
      expires_in: ACCESS_TTL_SECONDS,
      refresh_token: refresh,
      scope: 'mcp',
    }
  }

  /** The admin still exists by definition; a guest's pass must be usable and own the app. */
  private async ownerValid(grant: OAuthGrant): Promise<boolean> {
    if (grant.accountId) {
      // The mailbox (and with it the app) must still exist and belong together.
      const [account] = await this.db
        .select({ appId: mailAccounts.appId })
        .from(mailAccounts)
        .where(eq(mailAccounts.id, grant.accountId))
      if (!account || account.appId !== grant.appId) return false
      if (grant.role === 'mailbox') return true
    } else if (grant.role === 'mailbox') {
      return false
    }
    if (grant.role === 'admin') {
      if (!grant.appId) return true
      const [app] = await this.db.select({ id: apps.id }).from(apps).where(eq(apps.id, grant.appId))
      return Boolean(app)
    }
    if (!grant.passId) return false
    const [pass] = await this.db.select().from(passes).where(eq(passes.id, grant.passId))
    if (!pass || !passUsable(pass)) return false
    if (!grant.appId) return true
    const [app] = await this.db
      .select({ owner: apps.ownerPassId })
      .from(apps)
      .where(eq(apps.id, grant.appId))
    return app?.owner === grant.passId
  }

  /** Whom an access token acts as, or null. */
  async verifyAccess(token: string): Promise<OAuthSubject | null> {
    if (!isOAuthAccessToken(token)) return null
    const [grant] = await this.db
      .select()
      .from(oauthGrants)
      .where(inArray(oauthGrants.accessHash, lookupHashes(token)))
    if (!grant || grant.revokedAt) return null
    if (!grant.accessExpiresAt || grant.accessExpiresAt.getTime() < Date.now()) return null
    if (!(await this.ownerValid(grant))) return null
    if (Date.now() - (grant.lastUsedAt?.getTime() ?? 0) > 60_000) {
      await this.db
        .update(oauthGrants)
        .set({ lastUsedAt: new Date() })
        .where(eq(oauthGrants.id, grant.id))
    }
    return {
      grant,
      role: grant.role as OAuthSubject['role'],
      passId: grant.passId,
      appId: grant.appId,
      accountId: grant.accountId,
    }
  }

  /**
   * Counts one AI send against a mailbox grant's daily limit (UTC days). False when the grant may
   * not send or the limit is reached.
   */
  async takeSend(grantId: string): Promise<boolean> {
    const rows = await this.db.execute(sql`
      update ${oauthGrants}
      set sends_count = case when sends_day = (now() at time zone 'UTC')::date then sends_count + 1 else 1 end,
          sends_day = (now() at time zone 'UTC')::date
      where id = ${grantId} and can_send
        and (sends_day is distinct from (now() at time zone 'UTC')::date or sends_count < send_limit)
      returning id`)
    return rows.length > 0
  }

  /** Gives back a send that failed before it was queued. */
  async returnSend(grantId: string): Promise<void> {
    await this.db.execute(sql`
      update ${oauthGrants} set sends_count = greatest(sends_count - 1, 0)
      where id = ${grantId} and sends_day = (now() at time zone 'UTC')::date`)
  }

  /** RFC 7009: revokes the grant behind an access or refresh token; unknown tokens are ignored. */
  async revokeToken(token: string, clientId?: string): Promise<void> {
    const hashes = lookupHashes(token)
    const [grant] = await this.db
      .select()
      .from(oauthGrants)
      .where(or(inArray(oauthGrants.accessHash, hashes), inArray(oauthGrants.refreshHash, hashes)))
    if (grant && (!clientId || grant.clientId === clientId)) await this.revokeGrant(grant.id)
  }

  private async revokeGrant(id: string) {
    await this.db
      .update(oauthGrants)
      .set({ revokedAt: new Date(), accessHash: null, refreshHash: null, codeHash: null })
      .where(eq(oauthGrants.id, id))
  }

  /** Active connections: all of them for the admin, a guest's own otherwise. */
  listGrants(owner: GrantOwner): Promise<OAuthGrant[]> {
    const active = and(isNull(oauthGrants.revokedAt), isNotNull(oauthGrants.refreshHash))
    return this.db
      .select()
      .from(oauthGrants)
      .where(
        owner.role === 'admin'
          ? active
          : and(
              active,
              eq(oauthGrants.passId, owner.passId ?? '00000000-0000-0000-0000-000000000000'),
            ),
      )
      .orderBy(desc(oauthGrants.createdAt))
  }

  /** Revokes a connection the owner can see; false when there is none. */
  async revoke(owner: GrantOwner, id: string): Promise<boolean> {
    const visible = await this.listGrants(owner)
    if (!visible.some((g) => g.id === id)) return false
    await this.revokeGrant(id)
    return true
  }

  /** Drops unused codes and dead grants. */
  async sweep(now = new Date()): Promise<void> {
    const hourAgo = new Date(now.getTime() - 3600_000)
    await this.db
      .delete(oauthGrants)
      .where(
        or(
          and(isNull(oauthGrants.accessHash), lt(oauthGrants.createdAt, hourAgo)),
          lt(oauthGrants.refreshExpiresAt, now),
        ),
      )
  }
}

export function serializeGrant(g: OAuthGrant) {
  return {
    id: g.id,
    client_id: g.clientId,
    client_name: g.clientName,
    redirect_host: (() => {
      try {
        return new URL(g.redirectUri).host
      } catch {
        return null
      }
    })(),
    role: g.role,
    pass_id: g.passId,
    app_id: g.appId,
    account_id: g.accountId,
    can_send: g.canSend,
    send_limit: g.sendLimit,
    last_used_at: g.lastUsedAt?.toISOString() ?? null,
    created_at: g.createdAt.toISOString(),
  }
}
