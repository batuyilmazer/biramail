import { z } from 'zod'
import type { App, AppTemplate } from '../db/schema.js'
import { assertFeature } from '../lib/features.js'
import { LANGUAGES, type Language, type Rendered, render, TemplateError } from './index.js'
import { renderStored } from './stored.js'

const TemplateRef = z.object({
  /** A built-in name, or the name or id of one of the app's stored templates. */
  name: z.string().min(1).max(64),
  variables: z.record(z.string(), z.unknown()).optional(),
  language: z.enum(LANGUAGES).optional(),
})

/** Delivery TTL defaults (seconds) for templates whose content goes stale. */
const TEMPLATE_TTL: Record<string, number> = {
  verification_code: 10 * 60,
  password_reset: 30 * 60,
  magic_link: 15 * 60,
}

/** Templates carrying a code or sign-in link: never tracked (decision Y5). */
export const AUTH_TEMPLATES = new Set([
  'verify_email',
  'verification_code',
  'password_reset',
  'magic_link',
  'invite',
  'subscribe_confirm',
])

/**
 * Default delivery TTL of a template: its `expires_in_minutes` when given (the link or code is
 * dead after that anyway), else the template's default. At least a minute.
 */
export function templateTtl(
  name: string,
  variables: Record<string, unknown> | undefined,
): number | undefined {
  const minutes = variables?.expires_in_minutes
  if (typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0) {
    // The send API takes at most 5 days.
    return Math.min(5 * 86_400, Math.max(60, Math.round(minutes * 60)))
  }
  return TEMPLATE_TTL[name]
}

/**
 * Turns `{ template: { name, variables, language } }` in a send request into `subject`, `html` and
 * `text` before the normal validation runs. A `subject` given in the request wins.
 */
export function expandTemplate(
  raw: unknown,
  appName: string,
  ctx: z.RefinementCtx,
  stored: ReadonlyMap<string, AppTemplate> = new Map(),
): unknown {
  if (typeof raw !== 'object' || raw === null || !('template' in raw)) return raw
  const { template, ...rest } = raw as Record<string, unknown>
  const ref = TemplateRef.safeParse(template)
  if (!ref.success) {
    for (const i of ref.error.issues) {
      ctx.addIssue({ code: 'custom', message: i.message, path: ['template', ...i.path] })
    }
    return z.NEVER
  }
  if (rest.html !== undefined || rest.text !== undefined) {
    ctx.addIssue({
      code: 'custom',
      message: 'Use either template or html/text',
      path: ['template'],
    })
    return z.NEVER
  }
  try {
    const own = stored.get(ref.data.name)
    const opts = { language: ref.data.language as Language | undefined, appName }
    const out: Rendered = own
      ? renderStored(own, ref.data.variables, opts)
      : render(ref.data.name, ref.data.variables, opts)
    if (own)
      return { ...rest, subject: rest.subject ?? out.subject, html: out.html, text: out.text }
    const ttl = rest.ttl ?? templateTtl(ref.data.name, ref.data.variables)
    return {
      ...rest,
      subject: rest.subject ?? out.subject,
      html: out.html,
      text: out.text,
      ...(ttl !== undefined ? { ttl } : {}),
      ...(AUTH_TEMPLATES.has(ref.data.name) ? { tracking: { opens: false, clicks: false } } : {}),
    }
  } catch (err) {
    if (!(err instanceof TemplateError)) throw err
    for (const i of err.issues) {
      ctx.addIssue({ code: 'custom', message: i.message, path: i.path.split('.') })
    }
    return z.NEVER
  }
}

/** Template names a send request refers to (to load the app's stored templates first). */
export function templateNames(raw: unknown): string[] {
  const items = Array.isArray(raw) ? raw : [raw]
  return items.flatMap((i) => {
    const name = (i as { template?: { name?: unknown } } | null)?.template?.name
    return typeof name === 'string' ? [name] : []
  })
}

/**
 * `schema` with templates expanded first; for arrays, each entry. A template in the request of
 * an app without the `templates` feature throws 403 `feature_disabled`.
 */
export function withTemplates<T extends z.ZodType>(
  schema: T,
  app: Pick<App, 'name' | 'features'>,
  array = false,
  stored?: ReadonlyMap<string, AppTemplate>,
) {
  const expand = (item: unknown, ctx: z.RefinementCtx) => {
    if (typeof item === 'object' && item !== null && 'template' in item) {
      assertFeature(app, 'templates')
    }
    return expandTemplate(item, app.name, ctx, stored)
  }
  return z
    .unknown()
    .transform((raw, ctx) =>
      array && Array.isArray(raw) ? raw.map((item) => expand(item, ctx)) : expand(raw, ctx),
    )
    .pipe(schema)
}
