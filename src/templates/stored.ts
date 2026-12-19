import { z } from 'zod'
import type { AppTemplate, TemplateVariant } from '../db/schema.js'
import { language as installLanguage } from '../i18n/index.js'
import {
  escapeHtml,
  LANGUAGES,
  type Language,
  type Rendered,
  TEMPLATE_NAMES,
  TemplateError,
  wrapLayout,
} from './index.js'
import { markdownToHtml, markdownToText } from './markdown.js'

/**
 * Templates an app stores for itself. Content is Markdown (rendered into the ready layout) or
 * raw HTML, with `{{variable}}` placeholders; `{{variable|fallback}}` prints the fallback when
 * the variable is missing or empty. Values are HTML-escaped in the HTML part.
 */

export const TEMPLATE_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/
const PLACEHOLDER =
  /\{\{\s*([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?)\s*(?:\|([^}]*))?\}\}/g

export const variantSchema = z
  .object({
    subject: z.string().trim().min(1).max(500),
    markdown: z.string().min(1).max(200_000).optional(),
    html: z.string().min(1).max(500_000).optional(),
    text: z.string().min(1).max(200_000).optional(),
  })
  .strict()
  .refine((v) => (v.markdown === undefined) !== (v.html === undefined), {
    message: 'Give either markdown or html',
    path: ['markdown'],
  })

export const templateNameSchema = z
  .string()
  .regex(TEMPLATE_NAME, 'lowercase letters, digits, - and _, at most 64')
  .refine((n) => !(TEMPLATE_NAMES as string[]).includes(n), 'is the name of a built-in template')

/** Variables the template's content uses, in order of first use. */
export function templateVariables(variants: Record<string, TemplateVariant>) {
  const found = new Map<string, { name: string; required: boolean }>()
  for (const v of Object.values(variants)) {
    for (const part of [v.subject, v.markdown, v.html, v.text]) {
      if (!part) continue
      for (const m of part.matchAll(PLACEHOLDER)) {
        const name = m[1] as string
        const required = m[2] === undefined
        const prev = found.get(name)
        found.set(name, { name, required: (prev?.required ?? false) || required })
      }
    }
  }
  return [...found.values()]
}

type Values = Record<string, string>

function toValues(variables: unknown): Values {
  const out: Values = {}
  if (variables === undefined || variables === null) return out
  if (typeof variables !== 'object' || Array.isArray(variables)) {
    throw new TemplateError('Template variables must be an object', [
      { path: 'template.variables', message: 'must be an object' },
    ])
  }
  const issues: { path: string; message: string }[] = []
  for (const [k, v] of Object.entries(variables)) {
    if (v === null || v === undefined) continue
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out[k] = String(v)
    } else {
      issues.push({ path: `template.variables.${k}`, message: 'must be a string or number' })
    }
  }
  if (issues.length) throw new TemplateError('Invalid template variables', issues)
  return out
}

/** Fills placeholders; `escape` runs on the values (HTML part) but not on fallbacks' markup. */
function fill(source: string, values: Values, esc: (s: string) => string, missing: Set<string>) {
  return source.replace(PLACEHOLDER, (_m, name: string, fallback: string | undefined) => {
    const value = values[name]
    if (value !== undefined && value !== '') return esc(value)
    if (fallback !== undefined) return esc(fallback.trim())
    missing.add(name)
    return ''
  })
}

/**
 * Markdown with placeholders: they are swapped for opaque tokens before Markdown runs (so a
 * value can never become Markdown or break a link) and filled in, escaped, afterwards.
 */
function markdownHtml(source: string, values: Values, missing: Set<string>): string {
  const slots: string[] = []
  const protectedSource = source.replace(PLACEHOLDER, (m) => {
    slots.push(m)
    return `BIRAVAR${slots.length - 1}X`
  })
  const html = markdownToHtml(protectedSource)
  return html.replace(/BIRAVAR(\d+)X/g, (_m, i: string) =>
    fill(slots[Number(i)] ?? '', values, escapeHtml, missing),
  )
}

/** Picks the variant: the asked language, else the template's default, else any. */
export function pickVariant(
  variants: Record<string, TemplateVariant>,
  defaultLanguage: string,
  lang?: string,
): [string, TemplateVariant] {
  for (const l of [lang, defaultLanguage, ...Object.keys(variants)]) {
    if (l && variants[l]) return [l, variants[l]]
  }
  throw new TemplateError('Template has no content', [])
}

export interface StoredRenderOptions {
  language?: Language
  appName: string
  /** Values every template can use (`app_name`, and contact fields in broadcasts). */
  builtins?: Record<string, string>
  /** Small print under the layout (broadcast unsubscribe links), trusted HTML and text. */
  footer?: { html: string; text: string }
  /** Missing variables print empty instead of failing (broadcasts: a contact without a name). */
  lenient?: boolean
}

/** Renders stored content (a saved template or an unsaved draft). */
export function renderContent(
  variants: Record<string, TemplateVariant>,
  defaultLanguage: string,
  variables: unknown,
  opts: StoredRenderOptions,
  label = 'template',
): Rendered {
  const values = { app_name: opts.appName, ...opts.builtins, ...toValues(variables) }
  const [, v] = pickVariant(variants, defaultLanguage, opts.language)
  const missing = new Set<string>()
  const same = (s: string) => s
  const subject = fill(v.subject, values, same, missing).replace(/[\r\n]+/g, ' ')
  let html: string | undefined
  let text: string | undefined
  if (v.markdown !== undefined) {
    html = wrapLayout(markdownHtml(v.markdown, values, missing), opts.appName, opts.footer?.html)
    text = fill(v.text ?? markdownToText(v.markdown), values, same, missing)
  } else {
    html = fill(v.html ?? '', values, escapeHtml, missing)
    if (opts.footer) {
      const block = `<div style="font-size:12px;line-height:18px;color:#59636e;text-align:center;padding:16px 8px">${opts.footer.html}</div>`
      html = html.includes('</body>') ? html.replace('</body>', `${block}</body>`) : html + block
    }
    text = v.text !== undefined ? fill(v.text, values, same, missing) : undefined
  }
  if (text !== undefined && opts.footer) text = `${text.trimEnd()}\n\n--\n${opts.footer.text}\n`
  if (missing.size && !opts.lenient) {
    throw new TemplateError(
      `Missing variables for ${label}: ${[...missing].join(', ')}`,
      [...missing].map((name) => ({
        path: `template.variables.${name}`,
        message: 'is required',
      })),
    )
  }
  return { subject, html, text: text ?? htmlToText(html) }
}

export function renderStored(
  t: Pick<AppTemplate, 'name' | 'variants' | 'defaultLanguage'>,
  variables: unknown,
  opts: StoredRenderOptions,
): Rendered {
  return renderContent(t.variants, t.defaultLanguage, variables, opts, `template ${t.name}`)
}

/** Rough text version of an HTML body, for templates saved without a text part. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(head|style|script)[\s\S]*?<\/\1>/gi, '')
    .replace(
      /<a\s[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
      (_m, href: string, label: string) => {
        const l = label.replace(/<[^>]+>/g, '').trim()
        return l && l !== href ? `${l} (${href})` : href
      },
    )
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr|table|blockquote)>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Default language for new templates: the install's. */
export const defaultTemplateLanguage = (): Language => installLanguage()
export { LANGUAGES }
