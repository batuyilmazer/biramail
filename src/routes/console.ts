import type { Context } from 'hono'
import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { z } from 'zod'
import {
  escapeHtml,
  loginHtml,
  PANEL_CSS,
  PANEL_JS,
  panelHtml,
  revealHtml,
} from '../admin/assets.js'
import { PREVIEW_CSP, PREVIEW_HTML, PREVIEW_JS } from '../admin/campaign-pages.js'
import {
  ADMIN_COOKIE,
  type AdminSessions,
  GUEST_COOKIE,
  type GuestSessions,
  SESSION_TTL_SECONDS,
} from '../admin/session.js'
import { t, tf } from '../i18n/index.js'
import { baseDomain } from '../lib/base-domain.js'
import { safeEqual } from '../lib/crypto.js'
import { ApiError } from '../lib/errors.js'
import type { Logger } from '../lib/logger.js'
import { type PassService, passUsable } from '../services/passes.js'
import type { RevealOwner, SecretReveals } from '../services/secret-reveals.js'
import { ipKey } from '../smtp/ip-limits.js'

const FAILS_PER_WINDOW = 10
/**
 * Clients behind one private address (a Docker gateway, for example) are counted together: a
 * higher limit there, so one of them does not lock the admin out so easily.
 */
const FAILS_PER_WINDOW_SHARED = 100
const LINKS_PER_WINDOW = 10
const MAX_CLIENTS = 10_000
const WINDOW_MS = 15 * 60_000

/** Same client key as the public signup limiter: the last X-Forwarded-For hop (Traefik). */
export function clientIp(c: Context): string {
  const xff = c.req.header('x-forwarded-for')
  return xff?.split(',').pop()?.trim() || 'local'
}

function isHttps(c: Context): boolean {
  return c.req.header('x-forwarded-proto') === 'https' || new URL(c.req.url).protocol === 'https:'
}

/** Attempts per client (IPv4 address or IPv6 /64) in a fixed window. */
class ClientWindow {
  private readonly clients = new Map<string, { n: number; until: number }>()

  constructor(private readonly max: number) {}

  limited(ip: string): boolean {
    const f = this.clients.get(ipKey(ip))
    const max = isSharedIp(ip) ? FAILS_PER_WINDOW_SHARED : this.max
    return !!f && f.until > Date.now() && f.n >= max
  }

  add(ip: string): void {
    const key = ipKey(ip)
    const now = Date.now()
    const f = this.clients.get(key)
    const cur = f && f.until > now ? f : { n: 0, until: now + WINDOW_MS }
    cur.n++
    this.clients.delete(key)
    this.clients.set(key, cur)
    if (this.clients.size > MAX_CLIENTS) {
      const oldest = this.clients.keys().next().value
      if (oldest !== undefined) this.clients.delete(oldest)
    }
  }

  reset(ip: string): void {
    this.clients.delete(ipKey(ip))
  }
}

const isSharedIp = (ip: string) =>
  /^(::ffff:)?(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|^f[cd]|^::1$/i.test(ip)

export const SECURITY_HEADERS = {
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; form-action 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'",
  'x-content-type-options': 'nosniff',
  // Not no-referrer: browsers then send `Origin: null` with our own forms.
  'referrer-policy': 'same-origin',
  'cache-control': 'no-store',
}

/** Sends and checks the guests' login links (magic links of the base domain app). */
export interface LoginLinks {
  send(email: string): Promise<void>
  /** The email the token was sent to; throws when it is not valid. */
  verify(token: string): Promise<string>
}

const Email = z.email().max(320)

/** Where a login may continue: the OAuth consent page or a key reveal link (no open redirects). */
export function safeNext(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 4000) return undefined
  if (/^\/console\/reveal\/[A-Za-z0-9_-]{16,64}$/.test(value)) return value
  return value.startsWith('/console/oauth?') ? value : undefined
}

/**
 * The console at `/console` (K4): one panel for the admin and for guests, screens by role.
 * Admins log in with ADMIN_TOKEN; guests with their pass code the first time (it is bound to
 * their email), later with a link mailed to that email (K2). Failures are limited per IP.
 */
export function consoleRoutes(deps: {
  adminToken: string
  adminSessions: AdminSessions
  guestSessions: GuestSessions
  passes: PassService
  loginLinks: LoginLinks
  logger: Logger
  reveals?: SecretReveals
}) {
  const { adminToken, adminSessions, guestSessions, passes, loginLinks, logger } = deps
  const failures = new ClientWindow(FAILS_PER_WINDOW)
  const linkRequests = new ClientWindow(LINKS_PER_WINDOW)
  const html = 'text/html; charset=utf-8'

  const page = (c: Context, body: string, type: string, status: 200 | 401 | 429 = 200) =>
    c.body(body, status, { ...SECURITY_HEADERS, 'content-type': type })
  const loginPage = (
    c: Context,
    opts: { error?: string; info?: string },
    status: 200 | 401 | 429 = 200,
    next?: string,
  ) => page(c, loginHtml({ ...opts, next }), html, status)

  /** Returns a response when the IP is locked out; otherwise null. */
  const locked = (c: Context, window = failures) => {
    if (!window.limited(clientIp(c))) return null
    return loginPage(c, { error: t('Too many failed attempts. Try again in 15 minutes.') }, 429)
  }
  const fail = (c: Context) => failures.add(clientIp(c))
  const cookieOpts = (c: Context, path: string) => ({
    path,
    httpOnly: true,
    secure: isHttps(c),
    sameSite: 'Strict' as const,
    maxAge: SESSION_TTL_SECONDS,
  })
  const startGuest = (c: Context, passId: string, next?: string) => {
    setCookie(c, GUEST_COOKIE, guestSessions.issue(passId), cookieOpts(c, '/console'))
    return c.redirect(next ?? '/console')
  }
  const owner = async (c: Context): Promise<RevealOwner | null> => {
    if (await adminSessions.verify(getCookie(c, ADMIN_COOKIE))) return { role: 'admin' }
    const passId = await guestSessions.verify(getCookie(c, GUEST_COOKIE))
    if (!passId) return null
    const pass = await passes.get(passId).catch(() => null)
    return pass && passUsable(pass) ? { role: 'guest', passId } : null
  }
  const role = async (c: Context): Promise<'admin' | 'guest' | null> => {
    if (await adminSessions.verify(getCookie(c, ADMIN_COOKIE))) return 'admin'
    const passId = await guestSessions.verify(getCookie(c, GUEST_COOKIE))
    if (!passId) return null
    const pass = await passes.get(passId).catch(() => null)
    return pass && passUsable(pass) ? 'guest' : null
  }

  return (
    new Hono()
      .get('/', async (c) => {
        if (!(await role(c))) return c.redirect('/console/login')
        return page(c, panelHtml(), html)
      })
      .get('/app.js', (c) => page(c, PANEL_JS, 'text/javascript; charset=utf-8'))
      .get('/app.css', (c) => page(c, PANEL_CSS, 'text/css; charset=utf-8'))
      // Mail previews: a static frame the panel loads sandboxed and posts rendered HTML into.
      .get('/preview', (c) =>
        c.body(PREVIEW_HTML, 200, {
          ...SECURITY_HEADERS,
          'content-security-policy': PREVIEW_CSP,
          'content-type': 'text/html; charset=utf-8',
        }),
      )
      .get('/preview.js', (c) => page(c, PREVIEW_JS, 'text/javascript; charset=utf-8'))
      .get('/whoami', async (c) => {
        const r = await role(c)
        return r ? c.json({ role: r }) : c.json({ error: { code: 'unauthorized' } }, 401)
      })
      .get('/login', (c) => loginPage(c, {}, 200, safeNext(c.req.query('next'))))
      .post('/login/admin', async (c) => {
        const lock = locked(c)
        if (lock) return lock
        const form = await c.req.parseBody()
        const next = safeNext(form.next)
        const token = typeof form.token === 'string' ? form.token.trim() : ''
        if (!token || !safeEqual(token, adminToken)) {
          fail(c)
          logger.warn('admin login failed', { remote_ip: clientIp(c) })
          return loginPage(c, { error: t('Wrong token.') }, 401, next)
        }
        failures.reset(clientIp(c))
        // Path `/`: the page lives under /console, its API under /admin.
        setCookie(c, ADMIN_COOKIE, adminSessions.issue(), cookieOpts(c, '/'))
        logger.info('admin login', { remote_ip: clientIp(c) })
        return c.redirect(next ?? '/console')
      })
      .post('/login/pass', async (c) => {
        const lock = locked(c)
        if (lock) return lock
        const form = await c.req.parseBody()
        const next = safeNext(form.next)
        const code = typeof form.code === 'string' ? form.code : ''
        const email = Email.safeParse(typeof form.email === 'string' ? form.email.trim() : '')
        if (!code || !email.success) {
          return loginPage(c, { error: 'Kod ve e-posta gerekli.' }, 401, next)
        }
        try {
          const pass = await passes.bindCode(code, email.data)
          logger.info('guest pass bound', { pass_id: pass.id, remote_ip: clientIp(c) })
          return startGuest(c, pass.id, next)
        } catch (err) {
          if (!(err instanceof ApiError)) throw err
          if (err.code === 'invalid_pass') fail(c)
          const error =
            err.code === 'invalid_pass'
              ? t('Invalid invite code.')
              : err.code === 'pass_bound'
                ? t('This invite code was already used. Ask for a sign-in link by email.')
                : err.code === 'own_email_required'
                  ? tf(
                      'Enter your own email address. Addresses ending in {domain} are not accepted here. Your code is still unused.',
                      { domain: baseDomain() ?? '' },
                    )
                  : t('Another invite is bound to this email.')
          return loginPage(c, { error }, 401, next)
        }
      })
      .post('/login/email', async (c) => {
        const lock = locked(c, linkRequests)
        if (lock) return lock
        linkRequests.add(clientIp(c))
        const form = await c.req.parseBody()
        const email = Email.safeParse(typeof form.email === 'string' ? form.email.trim() : '')
        if (!email.success) return loginPage(c, { error: t('Enter a valid email address.') }, 401)
        const pass = await passes.findByEmail(email.data)
        if (pass) {
          await loginLinks.send(email.data).catch((err) => {
            logger.warn('guest login link not sent', { pass_id: pass.id, error: String(err) })
          })
        }
        // Same answer either way: the page does not tell which emails have a pass.
        return loginPage(c, {
          info: t('If an invite is bound to this email, a sign-in link was sent.'),
        })
      })
      .get('/login/verify', async (c) => {
        const token = c.req.query('token') ?? ''
        const email = token ? await loginLinks.verify(token).catch(() => null) : null
        const pass = email ? await passes.findByEmail(email) : null
        if (!pass) return loginPage(c, { error: t('The link is invalid or expired.') }, 401)
        await passes.touchLogin(pass.id)
        logger.info('guest login', { pass_id: pass.id, remote_ip: clientIp(c) })
        return startGuest(c, pass.id)
      })
      // One-time API key links from MCP tools. A link from the AI chat is a cross-site
      // navigation without the SameSite=Strict cookies, so bounce once through this site.
      .get('/reveal/:token', async (c) => {
        const token = c.req.param('token')
        const who = await owner(c)
        if (!who) {
          if (c.req.query('b') !== '1') {
            const href = escapeHtml(`/console/reveal/${encodeURIComponent(token)}?b=1`)
            return page(
              c,
              `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${href}"><link rel="stylesheet" href="/console/app.css"></head><body class="login"><div class="login-col"><p><a href="${href}">${t('Continue')}</a></p></div></body></html>`,
              html,
            )
          }
          return loginPage(c, {}, 200, safeNext(`/console/reveal/${token}`))
        }
        const open = deps.reveals?.has(token, who)
        if (!open) {
          return page(
            c,
            revealHtml({ token, error: t('The link is invalid, expired or already used.') }),
            html,
          )
        }
        return page(c, revealHtml({ token, label: open.label }), html)
      })
      .post('/reveal/:token', async (c) => {
        const token = c.req.param('token')
        const who = await owner(c)
        if (!who) return c.redirect('/console/login')
        const got = deps.reveals?.take(token, who)
        if (!got) {
          return page(
            c,
            revealHtml({ token, error: t('The link is invalid, expired or already used.') }),
            html,
          )
        }
        logger.info('api key revealed', { label: got.label, role: who.role })
        return page(c, revealHtml({ token, label: got.label, secret: got.secret }), html)
      })
      .post('/logout', async (c) => {
        await adminSessions.revoke(getCookie(c, ADMIN_COOKIE))
        await guestSessions.revoke(getCookie(c, GUEST_COOKIE))
        deleteCookie(c, ADMIN_COOKIE, { path: '/' })
        deleteCookie(c, GUEST_COOKIE, { path: '/console' })
        return c.redirect('/console/login')
      })
  )
}
