import { type Context, Hono } from 'hono'
import { z } from 'zod'
import type { App, SignupForm } from '../db/schema.js'
import { language as installLanguage, type Language, t, tf } from '../i18n/index.js'
import { ApiError } from '../lib/errors.js'
import type { Logger } from '../lib/logger.js'
import type { PreferenceView, SubscriptionService } from '../services/subscriptions.js'
import { clientIp } from './console.js'

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

const HEADERS = {
  'content-security-policy':
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action *; frame-ancestors *; base-uri 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
}

const BUTTON =
  'font:inherit;padding:.6rem 1.1rem;border:0;border-radius:6px;background:#1f2328;color:#fff;cursor:pointer'
const INPUT =
  'font:inherit;width:100%;box-sizing:border-box;padding:.55rem .7rem;border:1px solid #d0d7de;border-radius:6px;margin:.25rem 0 .9rem'

function page(c: Context, lang: Language, title: string, body: string, status = 200) {
  for (const [k, v] of Object.entries(HEADERS)) c.header(k, v)
  return c.html(
    `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>` +
      `<body style="margin:0;background:#f4f5f7;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1f2328;line-height:1.5">` +
      `<main style="max-width:30rem;margin:3rem auto;background:#fff;border-radius:8px;padding:2rem">${body}</main></body></html>`,
    status as 200,
  )
}

const message = (c: Context, lang: Language, title: string, text: string, status = 200) =>
  page(
    c,
    lang,
    title,
    `<h1 style="font-size:1.3rem;margin:0 0 1rem">${esc(title)}</h1><p>${text}</p>`,
    status,
  )

/** Fields of a form post, from urlencoded/multipart or JSON. */
async function readFields(
  c: Context,
): Promise<{ json: boolean; fields: Record<string, string | string[]> }> {
  const type = c.req.header('content-type') ?? ''
  if (type.includes('application/json')) {
    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
    const fields: Record<string, string | string[]> = {}
    for (const [k, v] of Object.entries(raw ?? {})) {
      if (typeof v === 'string') fields[k] = v
      else if (Array.isArray(v)) fields[k] = v.filter((x): x is string => typeof x === 'string')
    }
    return { json: true, fields }
  }
  const body = await c.req.parseBody({ all: true })
  const fields: Record<string, string | string[]> = {}
  for (const [k, v] of Object.entries(body)) {
    if (typeof v === 'string') fields[k] = v
    else if (Array.isArray(v)) fields[k] = v.filter((x): x is string => typeof x === 'string')
  }
  return { json: false, fields }
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? ''
const many = (v: string | string[] | undefined) =>
  v === undefined ? [] : Array.isArray(v) ? v : [v]

const withStatus = (url: string, status: string) => {
  const u = new URL(url)
  u.searchParams.set('status', status)
  return u.toString()
}

/** Signups per client before it has to wait. */
const MAX_SUBMITS = 20
const SUBMIT_WINDOW_MS = 10 * 60_000

const SignupFields = z.object({
  email: z
    .email()
    .max(320)
    .transform((e) => e.toLowerCase()),
  first_name: z.string().trim().max(200).optional(),
})

/**
 * Public subscription pages: the hosted signup form (`/s/:id`), double opt-in confirmation
 * (`/s/confirm/:token`) and the preference center (`/p/:token`, with one-click leave for
 * broadcast List-Unsubscribe). Confirmation and leaving take a POST, since link scanners
 * follow GETs.
 */
export function subscribeRoutes(
  service: SubscriptionService,
  logger: Logger,
  now = () => Date.now(),
) {
  const submits = new Map<string, number[]>()
  const limited = (ip: string) => {
    const cutoff = now() - SUBMIT_WINDOW_MS
    const list = (submits.get(ip) ?? []).filter((x) => x > cutoff)
    list.push(now())
    submits.set(ip, list)
    return list.length > MAX_SUBMITS
  }

  const formPage = async (c: Context, form: SignupForm, app: App, error?: string) => {
    const lang = (form.language as Language | null) ?? installLanguage()
    const topics = await service.formTopics(form)
    const title = form.title ?? tf('Subscribe to {app}', { app: app.name }, lang)
    const topicBoxes =
      topics.length > 1
        ? `<fieldset style="border:0;padding:0;margin:0 0 1rem">${topics
            .map(
              (tp) =>
                `<label style="display:block;margin:.3rem 0"><input type="checkbox" name="topic_ids" value="${tp.id}" checked> ${esc(tp.name)}</label>`,
            )
            .join('')}</fieldset>`
        : ''
    return page(
      c,
      lang,
      title,
      `<h1 style="font-size:1.3rem;margin:0 0 .5rem">${esc(title)}</h1>` +
        (form.description
          ? `<p style="margin:0 0 1.2rem;color:#59636e">${esc(form.description)}</p>`
          : '') +
        (error ? `<p style="color:#cf222e">${esc(error)}</p>` : '') +
        `<form method="post">` +
        (form.askName
          ? `<label>${esc(t('Name', lang))}<input name="first_name" autocomplete="given-name" maxlength="200" style="${INPUT}"></label>`
          : '') +
        `<label>${esc(t('Email address', lang))}<input type="email" name="email" required autocomplete="email" maxlength="320" style="${INPUT}"></label>` +
        `<input type="text" name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true">` +
        topicBoxes +
        `<button type="submit" style="${BUTTON}">${esc(t('Subscribe', lang))}</button></form>`,
      error ? 400 : 200,
    )
  }

  const prefsPage = (c: Context, token: string, view: PreferenceView, notice?: string) => {
    const lang = (view.contact.language as Language | null) ?? installLanguage()
    const title = t('Email preferences', lang)
    const out = view.contact.status !== 'subscribed'
    const action = `/p/${token}`
    const boxes = view.topics.length
      ? `<form method="post" action="${action}"><input type="hidden" name="action" value="save">` +
        view.topics
          .map(
            (tp) =>
              `<label style="display:block;margin:.5rem 0"><input type="checkbox" name="topic_ids" value="${tp.id}"${tp.subscribed ? ' checked' : ''}> <b>${esc(tp.name)}</b>` +
              (tp.description
                ? `<br><span style="color:#59636e;font-size:.9rem">${esc(tp.description)}</span>`
                : '') +
              '</label>',
          )
          .join('') +
        `<p><button type="submit" style="${BUTTON}">${esc(t('Save', lang))}</button></p></form>`
      : ''
    const all = out
      ? `<form method="post" action="${action}"><input type="hidden" name="action" value="resubscribe"><p>${esc(tf('You are unsubscribed from all newsletters of {app}.', { app: view.app.name }, lang))}</p><button type="submit" style="${BUTTON}">${esc(t('Subscribe again', lang))}</button></form>`
      : `<form method="post" action="${action}" style="margin-top:1.5rem;border-top:1px solid #d0d7de;padding-top:1rem"><input type="hidden" name="action" value="unsubscribe_all"><button type="submit" style="${BUTTON};background:#fff;color:#cf222e;border:1px solid #d0d7de">${esc(t('Unsubscribe from all', lang))}</button></form>`
    return page(
      c,
      lang,
      title,
      `<h1 style="font-size:1.3rem;margin:0 0 .5rem">${esc(title)}</h1>` +
        `<p style="color:#59636e;margin:0 0 1rem">${esc(view.contact.email)} · ${esc(tf('Choose the emails you want to get from {app}.', { app: view.app.name }, lang))}</p>` +
        (notice
          ? `<p style="background:#dafbe1;padding:.5rem .75rem;border-radius:6px">${esc(notice)}</p>`
          : '') +
        (out ? '' : boxes) +
        all,
    )
  }

  const invalid = (c: Context) =>
    message(
      c,
      installLanguage(),
      t('Link not valid'),
      esc(t('This link is invalid or has expired.')),
      404,
    )

  return (
    new Hono()
      // ----- signup form -----
      .options('/s/:id', (c) => {
        c.header('access-control-allow-origin', '*')
        c.header('access-control-allow-methods', 'POST')
        c.header('access-control-allow-headers', 'content-type')
        return c.body(null, 204)
      })
      .get('/s/confirm/:token', async (c) => {
        const token = c.req.param('token')
        const lang = installLanguage()
        return page(
          c,
          lang,
          t('Confirm your subscription', lang),
          `<h1 style="font-size:1.3rem;margin:0 0 1rem">${esc(t('Confirm your subscription', lang))}</h1>` +
            `<form method="post" action="/s/confirm/${esc(token)}"><button type="submit" style="${BUTTON}">${esc(t('Confirm', lang))}</button></form>`,
        )
      })
      .post('/s/confirm/:token', async (c) => {
        const done = await service.confirm(c.req.param('token'))
        if (!done) return invalid(c)
        logger.info('subscription confirmed', { app_id: done.app.id })
        if (done.payload.redirectUrl)
          return c.redirect(withStatus(done.payload.redirectUrl, 'confirmed'), 303)
        const lang = (done.contact.language as Language | null) ?? installLanguage()
        return message(
          c,
          lang,
          t('Subscription confirmed', lang),
          esc(tf('Thanks! You are subscribed to {app}.', { app: done.app.name }, lang)) +
            ` <a href="${esc(service.preferenceUrl(done.app, done.contact))}">${esc(t('Manage preferences', lang))}</a>`,
        )
      })
      .get('/s/:id', async (c) => {
        const found = await service.publicForm(c.req.param('id'))
        if (!found)
          return message(
            c,
            installLanguage(),
            t('Not available'),
            esc(t('This form is not available.')),
            404,
          )
        return formPage(c, found.form, found.app)
      })
      .post('/s/:id', async (c) => {
        c.header('access-control-allow-origin', '*')
        const found = await service.publicForm(c.req.param('id'))
        const { json, fields } = await readFields(c)
        if (!found) {
          if (json) throw new ApiError(404, 'not_found', 'Form not found')
          return message(
            c,
            installLanguage(),
            t('Not available'),
            esc(t('This form is not available.')),
            404,
          )
        }
        const { form, app } = found
        const lang = (form.language as Language | null) ?? installLanguage()
        if (limited(clientIp(c))) {
          if (json)
            throw new ApiError(429, 'too_many_attempts', 'Too many attempts, try again later')
          return message(
            c,
            lang,
            t('Try again later', lang),
            esc(t('Too many attempts, try again later.', lang)),
            429,
          )
        }
        const parsed = SignupFields.safeParse({
          email: one(fields.email).trim(),
          first_name: one(fields.first_name) || undefined,
        })
        if (!parsed.success) {
          if (json) throw new ApiError(400, 'validation_error', 'A valid email address is required')
          return formPage(c, form, app, t('Please enter a valid email address.', lang))
        }
        // A filled honeypot is a bot: answer as if it worked.
        if (!one(fields.website)) {
          await service.submit(form, app, { ...parsed.data, topic_ids: many(fields.topic_ids) })
          logger.info('signup form submitted', { app_id: app.id, form_id: form.id })
        }
        if (json) return c.json({ status: 'pending' })
        if (form.redirectUrl) return c.redirect(withStatus(form.redirectUrl, 'pending'), 303)
        return message(
          c,
          lang,
          t('Check your inbox', lang),
          esc(t('We sent you a link to confirm your subscription.', lang)),
        )
      })

      // ----- preference center -----
      .get('/p/:token', async (c) => {
        const view = await service.preferences(c.req.param('token'))
        return view ? prefsPage(c, c.req.param('token'), view) : invalid(c)
      })
      .post('/p/:token', async (c) => {
        const token = c.req.param('token')
        const view = await service.preferences(token)
        if (!view) return invalid(c)
        const { fields } = await readFields(c)
        const lang = (view.contact.language as Language | null) ?? installLanguage()
        const action = one(fields.action)
        if (action === 'unsubscribe_all') await service.unsubscribeAll(view)
        else if (action === 'resubscribe') await service.resubscribe(view)
        else await service.savePreferences(view, new Set(many(fields.topic_ids)))
        logger.info('preferences changed', { app_id: view.app.id, action: action || 'save' })
        const fresh = await service.preferences(token)
        return prefsPage(c, token, fresh ?? view, t('Your preferences are saved.', lang))
      })
      // One-click leave (RFC 8058): mail clients POST `List-Unsubscribe=One-Click`.
      .get('/p/:token/unsubscribe', async (c) => {
        const view = await service.preferences(c.req.param('token'))
        if (!view) return invalid(c)
        const lang = (view.contact.language as Language | null) ?? installLanguage()
        const topicId = c.req.query('topic')
        const name = await service.topicName(view, topicId)
        const params = new URLSearchParams()
        if (name && topicId) params.set('topic', topicId)
        const broadcastId = c.req.query('b')
        if (broadcastId) params.set('b', broadcastId)
        const q = params.size ? `?${params}` : ''
        const question = name
          ? tf('Stop getting "{topic}"?', { topic: name }, lang)
          : tf('Stop all newsletters of {app}?', { app: view.app.name }, lang)
        return page(
          c,
          lang,
          t('Unsubscribe', lang),
          `<h1 style="font-size:1.3rem;margin:0 0 1rem">${esc(question)}</h1>` +
            `<form method="post" action="/p/${esc(c.req.param('token'))}/unsubscribe${esc(q)}"><button type="submit" style="${BUTTON}">${esc(t('Unsubscribe', lang))}</button></form>` +
            `<p><a href="/p/${esc(c.req.param('token'))}">${esc(t('Manage preferences', lang))}</a></p>`,
        )
      })
      .post('/p/:token/unsubscribe', async (c) => {
        const token = c.req.param('token')
        const view = await service.preferences(token)
        if (!view) return invalid(c)
        const lang = (view.contact.language as Language | null) ?? installLanguage()
        const what = await service.oneClick(view, c.req.query('topic'), c.req.query('b'))
        logger.info('unsubscribed', { app_id: view.app.id, scope: what.scope })
        const text = what.topic
          ? tf('You left "{topic}".', { topic: what.topic }, lang)
          : tf('You are unsubscribed from all newsletters of {app}.', { app: view.app.name }, lang)
        return message(
          c,
          lang,
          t('Unsubscribed', lang),
          `${esc(text)} <a href="/p/${esc(token)}">${esc(t('Manage preferences', lang))}</a>`,
        )
      })
  )
}
