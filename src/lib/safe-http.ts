import { lookup as dnsLookup, type LookupAddress } from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'
import { z } from 'zod'

/**
 * Outbound HTTP to URLs that tenants (or unauthenticated OAuth clients) choose: webhook
 * endpoints and Client ID Metadata Documents. Such requests must not reach the server's own
 * network (loopback, Docker services, cloud metadata, the LAN), or a tenant could use the
 * service to probe or POST to internal services (SSRF).
 *
 * Two layers: URLs are checked when they are saved (clear error for the caller), and every
 * request resolves the host itself and connects only to the addresses it checked, so a DNS
 * name that later points inside (DNS rebinding) is still refused.
 */

const blocked = new BlockList()
for (const [net, prefix] of [
  ['0.0.0.0', 8], // "this network", 0.0.0.0 reaches localhost on Linux
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT, also Tailscale
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, cloud metadata (169.254.169.254)
  ['172.16.0.0', 12], // includes Docker's default networks
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, broadcast
] as const) {
  blocked.addSubnet(net, prefix, 'ipv4')
}
// IPv4-mapped IPv6 (::ffff:127.0.0.1) is matched against the IPv4 rules by BlockList itself.
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b:1::', 48], // local-use NAT64
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['fec0::', 10], // old site-local
  ['ff00::', 8], // multicast
] as const) {
  blocked.addSubnet(net, prefix, 'ipv6')
}

/** True for loopback, private, link-local, CGNAT, multicast and other non-public addresses. */
export function isPrivateAddress(ip: string): boolean {
  const family = isIP(ip)
  if (family === 4) return blocked.check(ip, 'ipv4')
  if (family === 6) return blocked.check(ip, 'ipv6')
  return true
}

const INTERNAL_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa', '.lan', '.intranet']

let allowPrivateTargets = false

/**
 * Lets webhooks reach private addresses (operator setting `WEBHOOK_ALLOW_PRIVATE`), for
 * self-hosters whose receivers run on the same machine or LAN and who trust every app.
 */
export function setAllowPrivateTargets(allow: boolean) {
  allowPrivateTargets = allow
}

export interface TargetOptions {
  /** Defaults to the operator setting. */
  allowPrivate?: boolean
}

/** Why a URL may not be called, or null when it may. Does not resolve DNS. */
export function urlTargetProblem(raw: string | URL, opts: TargetOptions = {}): string | null {
  let url: URL
  try {
    url = typeof raw === 'string' ? new URL(raw) : raw
  } catch {
    return 'Not a valid URL'
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    return 'Only http and https are allowed'
  if (opts.allowPrivate ?? allowPrivateTargets) return null
  // WHATWG URL already normalizes IPv4 forms (2130706433, 0x7f.1, ...) to dotted quads.
  const host = url.hostname
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .toLowerCase()
  if (isIP(host))
    return isPrivateAddress(host) ? 'Private and reserved addresses are not allowed' : null
  if (host === 'localhost' || INTERNAL_SUFFIXES.some((s) => host.endsWith(s))) {
    return 'Internal host names are not allowed'
  }
  // A name without a dot is a local name (Docker service, search domain): never public.
  if (!host.includes('.')) return 'The host must be a public domain name'
  return null
}

/** `z.url()` for a tenant-chosen callback URL: http(s), public host, at most 2000 chars. */
export const publicUrlSchema = z
  .url({ protocol: /^https?$/ })
  .max(2000)
  .superRefine((value, ctx) => {
    const problem = urlTargetProblem(value)
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
  })

/** The request was refused because its target is not a public address. */
export class BlockedTargetError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BlockedTargetError'
  }
}

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void

/** `dns.lookup` that fails when any address of the name is private. */
export function guardedLookup(
  hostname: string,
  options: { family?: number | string; all?: boolean },
  callback: LookupCallback,
) {
  const family = options.family === 'IPv4' ? 4 : options.family === 'IPv6' ? 6 : options.family
  dnsLookup(hostname, { all: true, family: (family as 0 | 4 | 6) || 0 }, (err, addresses) => {
    if (err) return callback(err, '')
    const bad = addresses.find((a) => isPrivateAddress(a.address))
    if (bad || addresses.length === 0) {
      return callback(
        new BlockedTargetError(`${hostname} resolves to a private or reserved address`),
        '',
      )
    }
    if (options.all) return callback(null, addresses)
    const first = addresses[0] as LookupAddress
    callback(null, first.address, first.family)
  })
}

export interface SafeRequestInit {
  method?: string
  headers?: Record<string, string>
  body?: string
  signal?: AbortSignal
  /** Response bytes to keep; 0 (default) discards the body. Over the limit the request fails. */
  maxBodyBytes?: number
  allowPrivate?: boolean
}

export interface SafeResponse {
  status: number
  ok: boolean
  /** The response body (empty when maxBodyBytes is 0). */
  text: string
  /** The Content-Type header, empty when missing. */
  contentType: string
}

/**
 * One HTTP request to a public address: no redirects, no proxy, no connection reuse. The host
 * is resolved once and the connection goes to the checked address (no DNS rebinding window).
 */
export function safeRequest(rawUrl: string, init: SafeRequestInit = {}): Promise<SafeResponse> {
  const allowPrivate = init.allowPrivate ?? allowPrivateTargets
  const url = new URL(rawUrl)
  const problem = urlTargetProblem(url, { allowPrivate })
  if (problem) return Promise.reject(new BlockedTargetError(problem))
  const maxBytes = init.maxBodyBytes ?? 0
  const client = url.protocol === 'https:' ? https : http
  return new Promise((resolve, reject) => {
    const req = client.request(
      url,
      {
        method: init.method ?? 'GET',
        headers: {
          ...init.headers,
          ...(init.body === undefined ? {} : { 'content-length': Buffer.byteLength(init.body) }),
        },
        agent: false,
        lookup: allowPrivate ? undefined : guardedLookup,
        signal: init.signal,
      },
      (res) => {
        const status = res.statusCode ?? 0
        const contentType = res.headers['content-type'] ?? ''
        const done = (text: string) =>
          resolve({ status, ok: status >= 200 && status < 300, text, contentType })
        if (maxBytes === 0) {
          res.destroy()
          return done('')
        }
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > maxBytes) {
            res.destroy()
            reject(new Error('response too large'))
            return
          }
          chunks.push(chunk)
        })
        res.on('end', () => done(Buffer.concat(chunks).toString('utf8')))
        res.on('error', reject)
      },
    )
    req.on('error', reject)
    req.end(init.body)
  })
}
