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
 * Content-Length. On authenticated routes the announced length is checked, and a body without
 * one is counted while the route reads it, so nothing is read before the credential check.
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
    const announced = c.req.header('content-length')
    if (announced !== undefined) return Number(announced) > ceiling ? tooLarge(c) : next()
    if (c.req.method === 'GET' || c.req.method === 'HEAD' || !c.req.raw.body) return next()
    let size = 0
    let exceeded = false
    const counted = c.req.raw.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          size += chunk.byteLength
          if (size > ceiling) {
            exceeded = true
            controller.error(new Error('Request body is too large'))
          } else controller.enqueue(chunk)
        },
      }),
    )
    c.req.raw = new Request(c.req.raw, { body: counted, duplex: 'half' } as RequestInit)
    await next()
    if (exceeded) c.res = tooLarge(c)
  })
}
