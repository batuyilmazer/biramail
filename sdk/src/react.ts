// React email rendering, done locally with react-dom/server: no render service and no extra
// rendering package. `react` and `react-dom` are optional peer dependencies; they are loaded
// only when one of these functions runs.

/** A React element, kept loose so the SDK's types don't need @types/react. */
export type EmailElement = { type: unknown; props: unknown }

export interface RenderedEmail {
  html: string
  text: string
}

let server: Promise<{ renderToStaticMarkup(el: unknown): string }> | null = null
function reactServer() {
  server ??= import('react-dom/server').catch(() => {
    server = null
    throw new Error('biramail: rendering React emails needs `react` and `react-dom` installed')
  }) as Promise<{ renderToStaticMarkup(el: unknown): string }>
  return server
}

/** Renders a React email component to an HTML document and a plain-text version. */
export async function renderEmail(element: EmailElement): Promise<RenderedEmail> {
  const { renderToStaticMarkup } = await reactServer()
  const markup = renderToStaticMarkup(element)
  const html = /^\s*<html[\s>]/i.test(markup) ? `<!DOCTYPE html>${markup}` : markup
  return { html, text: htmlToText(markup) }
}

/**
 * A template placeholder for stored templates and broadcasts: `{v('first_name', 'there')}` in
 * JSX renders `{{first_name|there}}`, which the server fills in at send time.
 */
export function v(name: string, fallback?: string): string {
  return fallback === undefined ? `{{${name}}}` : `{{${name}|${fallback}}}`
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
  '#x27': "'",
  nbsp: ' ',
}

/** A readable plain-text part: block tags become line breaks, links keep their URL. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(head|style|script|title)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(
      /<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
      (_m, href: string, label: string) => {
        const text = label.replace(/<[^>]+>/g, '').trim()
        return text && text !== href ? `${text} (${href})` : href
      },
    )
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(p|div|h[1-6]|tr|table|ul|ol|li|section|header|footer)>/gi, '\n\n')
    .replace(/<hr[^>]*>/gi, '\n---\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      const key = e.toLowerCase()
      if (ENTITIES[key]) return ENTITIES[key]
      if (key.startsWith('#x')) return String.fromCodePoint(Number.parseInt(key.slice(2), 16))
      if (key.startsWith('#')) return String.fromCodePoint(Number(key.slice(1)))
      return m
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
