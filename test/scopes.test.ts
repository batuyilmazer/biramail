import { expect, it } from 'vitest'
import { required } from '../src/lib/scopes.js'

it.each([
  ['GET', 'threads/thread-id', 'messages.read'],
  ['POST', 'drafts', 'messages.write'],
  ['POST', 'drafts/message-id/send', 'messages.write'],
])('%s %s requires %s', (method, path, permission) => {
  expect(required(`/v1/accounts/account-id/${path}`, method)).toBe(permission)
})
