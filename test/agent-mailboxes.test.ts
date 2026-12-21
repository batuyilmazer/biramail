import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AccountAuthenticator } from '../src/jmap/auth.js'
import { setupTestApp } from './helpers.js'

let t: Awaited<ReturnType<typeof setupTestApp>>
beforeAll(async () => {
  t = await setupTestApp()
})
beforeEach(() => t.reset())
afterAll(() => t.close())

describe('agent mailboxes', () => {
  it('opens a passwordless agent mailbox the API can work in', async () => {
    const { key } = await t.appWithKey('shop')
    const res = await t.request('POST', '/v1/accounts', {
      token: key,
      body: { local_part: 'destek', display_name: 'Destek Botu', kind: 'agent' },
    })
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.account.kind).toBe('agent')
    expect(body.password).toBeUndefined()

    const raw =
      'From: a@example.com\r\nTo: destek@shop.mail.example.test\r\nSubject: Yardim\r\n\r\nx\r\n'
    const put = await t.request('POST', `/v1/accounts/${body.account.id}/messages`, {
      token: key,
      raw,
    })
    const { message } = await put.json()
    const reply = await t.request(
      'POST',
      `/v1/accounts/${body.account.id}/messages/${message.id}/reply`,
      {
        token: key,
        body: { text: 'Merhaba' },
      },
    )
    expect(reply.status).toBe(201)
  })

  it('refuses passwords and logins for agents', async () => {
    const { key } = await t.appWithKey('shop')
    const bad = await t.request('POST', '/v1/accounts', {
      token: key,
      body: { local_part: 'bot', kind: 'agent', password: 'a long password here' },
    })
    expect(bad.status).toBe(422)
    const ok = await t.request('POST', '/v1/accounts', {
      token: key,
      body: { local_part: 'bot', kind: 'agent' },
    })
    const { account } = await ok.json()
    const set = await t.request('PATCH', `/v1/accounts/${account.id}`, {
      token: key,
      body: { password: 'a long password here' },
    })
    expect(set.status).toBe(422)
    const auth = await new AccountAuthenticator(t.db).verify(account.address, 'whatever')
    expect(auth.ok).toBe(false)
  })

  it('people stay the default', async () => {
    const { key } = await t.appWithKey('shop')
    const res = await t.request('POST', '/v1/accounts', { token: key, body: { local_part: 'ali' } })
    const body = await res.json()
    expect(body.account.kind).toBe('person')
    expect(body.password).toBeTruthy()
  })
})
