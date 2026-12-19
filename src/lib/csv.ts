/**
 * Minimal RFC 4180 CSV: quoted fields, doubled quotes, CRLF or LF, optional BOM. The separator
 * is `,` or `;` (spreadsheets in many locales write `;`), whichever the first line has more of.
 */
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input
  const first = text.slice(0, text.search(/\r|\n|$/))
  const sep = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ','
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          quoted = false
        }
      } else {
        field += ch
      }
    } else if (ch === '"' && field === '') {
      quoted = true
    } else if (ch === sep) {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ''))
}

const needsQuotes = /[",;\r\n]|^\s|\s$/

export function csvField(value: unknown): string {
  if (value === null || value === undefined) return ''
  const s = typeof value === 'string' ? value : String(value)
  // A leading =, +, - or @ would run as a formula in spreadsheets.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return needsQuotes.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export const toCsv = (rows: unknown[][]) =>
  `${rows.map((r) => r.map(csvField).join(',')).join('\r\n')}\r\n`
