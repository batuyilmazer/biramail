import { Marked, type Tokens } from 'marked'
import { escapeHtml } from './index.js'

/**
 * Markdown for template and broadcast bodies. The output carries inline styles, because mail
 * clients drop `<style>` blocks; it goes inside the ready layout (`wrapLayout` in `index.ts`). Raw HTML in the
 * Markdown is kept: the author is the app itself, and variables are escaped separately.
 */

const TEXT = 'font-size:15px;line-height:22px;color:#1f2328'
const HEADING: Record<number, string> = {
  1: 'margin:0 0 16px;font-size:22px;line-height:30px;color:#1f2328',
  2: 'margin:24px 0 12px;font-size:18px;line-height:26px;color:#1f2328',
  3: 'margin:20px 0 8px;font-size:16px;line-height:24px;color:#1f2328',
}

const safeUrl = (href: string) => (/^\s*(javascript|vbscript|data):/i.test(href) ? '#' : href)

const marked = new Marked({ gfm: true, breaks: true, async: false })
marked.use({
  renderer: {
    heading(this: { parser: { parseInline(t: Tokens.Generic[]): string } }, tok: Tokens.Heading) {
      const style = HEADING[tok.depth] ?? HEADING[3]
      return `<h${tok.depth} style="${style}">${this.parser.parseInline(tok.tokens)}</h${tok.depth}>`
    },
    paragraph(
      this: { parser: { parseInline(t: Tokens.Generic[]): string } },
      tok: Tokens.Paragraph,
    ) {
      return `<p style="margin:0 0 16px;${TEXT}">${this.parser.parseInline(tok.tokens)}</p>`
    },
    link(this: { parser: { parseInline(t: Tokens.Generic[]): string } }, tok: Tokens.Link) {
      const title = tok.title ? ` title="${escapeHtml(tok.title)}"` : ''
      return `<a href="${escapeHtml(safeUrl(tok.href))}"${title} style="color:#0969da">${this.parser.parseInline(tok.tokens)}</a>`
    },
    image(tok: Tokens.Image) {
      return `<img src="${escapeHtml(safeUrl(tok.href))}" alt="${escapeHtml(tok.text)}" style="max-width:100%;height:auto;border:0">`
    },
    blockquote(this: { parser: { parse(t: Tokens.Generic[]): string } }, tok: Tokens.Blockquote) {
      return `<blockquote style="margin:0 0 16px;padding:0 0 0 12px;border-left:3px solid #d0d7de;color:#59636e">${this.parser.parse(tok.tokens)}</blockquote>`
    },
    hr() {
      return '<hr style="border:0;border-top:1px solid #d0d7de;margin:24px 0">'
    },
    codespan(tok: Tokens.Codespan) {
      return `<code style="font-family:SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;background:#f4f5f7;padding:2px 4px;border-radius:4px">${tok.text}</code>`
    },
    code(tok: Tokens.Code) {
      return `<pre style="margin:0 0 16px;padding:12px;background:#f4f5f7;border-radius:6px;overflow:auto;font-size:13px;line-height:20px"><code>${escapeHtml(tok.text)}</code></pre>`
    },
  },
})

/** Markdown to HTML with inline styles. */
export function markdownToHtml(source: string): string {
  return marked.parse(source) as string
}

/**
 * Markdown to readable plain text for the text/plain part: links become `label (url)`,
 * emphasis and heading marks are dropped.
 */
export function markdownToText(source: string): string {
  return source
    .replace(/\r\n/g, '\n')
    .replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, '$1 ($2)')
    .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (_m, label: string, url: string) =>
      label === url ? url : `${label} (${url})`,
    )
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])\*(?!\s)([^*\n]+?)\*(?!\w)/g, '$1$2')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/^\s*[-*+]\s+/gm, '- ')
    .replace(/^\s*>\s?/gm, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
