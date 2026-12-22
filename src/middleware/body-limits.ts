import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { createMiddleware } from 'hono/factory'
import type { AppEnv } from '../types.js'

/** Forms and small JSON documents: login, OAuth, signup, subscription pages. */
export const PUBLIC_BODY_BYTES = 64 * 1024
/** Compressed TLS reports (RFC 8460) other mail servers post to us. */
export const TLS_REPORT_BODY_BYTES = 1024 * 1024

/**
 * Routes that check credentials before they read a body. Everything else is treated as public,
 * so a new route gets the small limit unless it is listed here.
 */
const AUTHENTICATED = /^\/(v1|admin|console\/api|mcp|jmap|dav)(\/|$)/
const PUBLIC_EXCEPTIONS = /^\/v1\/signup(\/|$)/

const tooLarge = (c: Context) =>
  c.json({ error: { code: 'payload_too_large', message: 'Request body is too large' } }, 413)

/**
 * Caps request bodies. Public routes are counted while reading, with or without a
 * Content-Length. Authenticated routes only have the announced length checked here, because
 * reading the body would come before their credential check.
 */
export function bodyLimits(maxMessageBytes: number) {
  const small = bodyLimit({ maxSize: PUBLIC_BODY_BYTES, onError: tooLarge })
  const report = bodyLimit({ maxSize: TLS_REPORT_BODY_BYTES, onError: tooLarge })
  // Room for base64 (4/3) and JSON around the largest message.
  const ceiling = Math.max(2 * maxMessageBytes, 4 * 1024 * 1024)
  return createMiddleware<AppEnv>(async (c, next) => {
    const path = c.req.path
    if (path === '/tlsrpt') return report(c, next)
    if (!AUTHENTICATED.test(path) || PUBLIC_EXCEPTIONS.test(path)) return small(c, next)
    if (Number(c.req.header('content-length') ?? 0) > ceiling) return tooLarge(c)
    return next()
  })
}
