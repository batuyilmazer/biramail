/** Header fields of a raw message as `[lowercase name, unfolded value]`, in order. */
function headerFields(raw: Buffer): [string, string][] {
  const text = raw.toString('latin1')
  const end = text.search(/\r?\n\r?\n/)
  const fields: [string, string][] = []
  // A lone CR counts as a line break too, because some mail software reads it as one.
  for (const line of (end === -1 ? text : text.slice(0, end)).split(/\r\n|\n|\r/)) {
    const last = fields[fields.length - 1]
    const colon = line.indexOf(':')
    if (/^[ \t]/.test(line) && last) last[1] += line
    else if (colon > 0) {
      fields.push([line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1)])
    }
  }
  return fields
}

/**
 * Why the originator fields of a message may not be sent, or null when they may. RFC 5322
 * allows one From and one Sender; with two of them each program shows a different one, so a
 * checked address could hide another. A Sender must be the account's own address.
 */
export function originatorProblem(raw: Buffer, isOwn: (address: string) => boolean): string | null {
  const fields = headerFields(raw)
  if (fields.filter(([name]) => name === 'from').length > 1) {
    return 'The message has more than one From header'
  }
  const senders = fields.filter(([name]) => name === 'sender')
  if (senders.length > 1) return 'The message has more than one Sender header'
  const sender = senders[0]?.[1].trim()
  if (sender === undefined) return null
  const address = (/<([^<>]*)>$/.exec(sender)?.[1] ?? sender).trim().toLowerCase()
  return isOwn(address) ? null : 'The Sender header must be your own address'
}
