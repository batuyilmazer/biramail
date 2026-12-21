import { z } from 'zod'

const mailResources =
  'app accounts messages emails invites templates contacts topics segments forms broadcasts domains magic-links webhooks addresses catch-all warmup'.split(
    ' ',
  )
export const legacy = [
  ...mailResources.flatMap((r) => [r + '.read', r + '.write']),
  'emails.send',
  'accounts.password',
]
// Keep the pre-migration grant fixed when new resources are added.
export const scopes = [
  ...legacy,
  'calendars.read',
  'calendars.write',
  'addressbooks.read',
  'addressbooks.write',
]
export const presets = {
  full: scopes,
  send: ['emails.send'],
  read: scopes.filter((s) => s.endsWith('.read')),
}
export const permissions = z
  .array(z.string().refine((s) => scopes.includes(s)))
  .max(scopes.length)
  .optional()
export function required(path: string, method: string) {
  const [, , root, , child] = path.split('/')
  let resource = root
  if (root === 'accounts' && child) {
    switch (child) {
      case 'contacts':
        resource = 'addressbooks'
        break
      case 'calendars':
        resource = 'calendars'
        break
      case 'messages':
      case 'mailboxes':
      case 'threads':
      case 'drafts':
        resource = 'messages'
        break
      case 'rules':
      case 'vacation':
        resource = 'accounts'
        break
      default:
        return ''
    }
  }
  if (method === 'POST' && /^\/v1\/emails(\/batch)?\/?$/.test(path)) return 'emails.send'
  return resource + (['GET', 'HEAD'].includes(method) ? '.read' : '.write')
}
