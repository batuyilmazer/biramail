import { createMiddleware } from 'hono/factory'
import type { AppEnv } from '../types.js'

/**
 * Tells browsers that reached us over HTTPS to never use plain HTTP again (RFC 6797). Without
 * includeSubDomains, because other hosts under the domain are not ours to decide about.
 */
export const strictTransport = createMiddleware<AppEnv>(async (c, next) => {
  await next()
  if (c.req.header('x-forwarded-proto') === 'https') {
    c.res.headers.set('strict-transport-security', 'max-age=31536000')
  }
})
