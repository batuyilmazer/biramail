import { createMiddleware } from 'hono/factory'
import { forbidden } from '../lib/errors.js'

/**
 * Refuses browser form posts that come from another origin. SameSite=Strict cookies do not
 * cover this: sibling subdomains are the same site. Browsers send Sec-Fetch-Site; older ones
 * only Origin. Clients that send neither are not browsers and carry no ambient cookies.
 */
export const sameOriginPosts = createMiddleware(async (c, next) => {
  if (c.req.method === 'GET' || c.req.method === 'HEAD') return next()
  const site = c.req.header('sec-fetch-site')
  const origin = c.req.header('origin')
  const ok = site
    ? site === 'same-origin' || site === 'none'
    : !origin || hostOf(origin) === (c.req.header('host') ?? new URL(c.req.url).host).toLowerCase()
  if (!ok) throw forbidden('Cross-origin request refused')
  return next()
})

/** Host of an Origin header; undefined for the opaque origin `null`. */
function hostOf(origin: string): string | undefined {
  return URL.canParse(origin) ? new URL(origin).host : undefined
}
