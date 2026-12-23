import { createHash, randomBytes } from 'node:crypto'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { setupTestApp } from './helpers.js'

const CALLBACK = 'http://localhost:4141/callback'
const ALL_FEATURES = {
  mailboxes: true,
  mail_access: true,
  forwarding: true,
  invites: true,
  magic_links: true,
  templates: true,
  webhooks: true,
  custom_domains: true,
  catch_all: true,
  audiences: true,
}

let t: Awaited<ReturnType<typeof setupTestApp>>
beforeAll(async () => {
  t = await setupTestApp()
})
beforeEach(() => t.reset())
afterAll(() => t.close())

const form = (path: string, fields: Record<string, string>, cookie = '') =>
  t.app.request(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      ...(cookie ? { cookie } : {}),
    },
    body: new URLSearchParams(fields).toString(),
  })

/** An invite code and one browser sign-in, as an MCP client does it; "all my apps". */
async function connectGuest(email: string, features: Record<string, boolean> = ALL_FEATURES) {
  const made = await t.admin('POST', '/admin/passes', { max_apps: 2, features })
  const { pass, code: invite } = await made.json()
  const reg = await t.request('POST', '/oauth/register', {
    body: { redirect_uris: [CALLBACK], client_name: 'Antigravity' },
  })
  const { client_id } = await reg.json()
  const verifier = randomBytes(32).toString('base64url')
  const params = {
    response_type: 'code',
    client_id,
    redirect_uri: CALLBACK,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    state: 'st',
  }
  const consent = `/console/oauth?${new URLSearchParams(params)}`
  const start = await (await t.app.request(consent)).text()
  // The invite code goes straight into the first page.
  expect(start).toContain('action="/console/login/pass"')
  expect(start).toContain('are not accepted')
  const login = await form('/console/login/pass', { code: invite, email, next: consent })
  expect(login.headers.get('location')).toBe(consent)
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
  const page = await (await t.app.request(consent, { headers: { cookie } })).text()
  expect(page).toContain('include reading and sending mail')
  const allow = await form('/console/oauth', { ...params, app: '', decision: 'allow' }, cookie)
  const code = new URL(allow.headers.get('location') ?? '').searchParams.get('code') ?? ''
  const tok = await form('/oauth/token', {
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    client_id,
    redirect_uri: CALLBACK,
  })
  const { access_token } = (await tok.json()) as { access_token: string }
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
      requestInit: { headers: { authorization: `Bearer ${access_token}` } },
      fetch: (url, init) => Promise.resolve(t.app.request(String(url), init as RequestInit)),
    }),
  )
  return { client, pass: pass as { id: string }, cookie }
}

// biome-ignore lint/suspicious/noExplicitAny: test-only convenience
type CallResult = { structuredContent?: any; isError?: boolean }
const call = async (client: Client, name: string, args: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: args })) as CallResult

describe('a guest with one MCP connection', () => {
  it('sets up an app, gets an SDK key, opens a mailbox, receives, replies and sends', async () => {
    const { client } = await connectGuest('ali@example.org')
    const setup = await call(client, 'setup_app', { slug: 'alibot', name: 'Bot', deliver: 'chat' })
    expect(setup.isError).toBeFalsy()
    const { app, api_key, guide } = setup.structuredContent
    expect(guide.env).toContain(api_key.key)
    // Nothing points the assistant to a second connection.
    expect(guide.mcp).toBeUndefined()

    const made = await call(client, 'create_account', {
      app_id: app.id,
      local_part: 'ai',
      kind: 'agent',
    })
    const { account } = made.structuredContent

    // The key works for the SDK's send call.
    const sdk = await t.request('POST', '/v1/emails', {
      token: api_key.key,
      body: { from: account.address, to: 'x@example.com', subject: 'SDK', text: 'hi' },
    })
    expect(sdk.status).toBe(200)

    const raw = `From: Ayse <ayse@example.com>\r\nTo: ${account.address}\r\nSubject: Hello\r\nMessage-ID: <h1@example.com>\r\n\r\nHi\r\n`
    await t.request('POST', `/v1/accounts/${account.id}/messages`, { token: api_key.key, raw })
    const box = { app_id: app.id, account_id: account.id }
    const list = await call(client, 'list_messages', { ...box, mailbox: 'inbox' })
    expect(list.structuredContent.messages).toHaveLength(1)
    const reply = await call(client, 'reply_message', {
      ...box,
      message_id: list.structuredContent.messages[0].id,
      text: 'Got it',
    })
    expect(reply.structuredContent.sent.id).toBeTruthy()

    const sent = await call(client, 'send_email', {
      app_id: app.id,
      from: account.address,
      to: 'mert@example.com',
      subject: 'New',
      text: 'Hello',
    })
    expect(sent.isError).toBeFalsy()
    const status = await call(client, 'get_email', {
      app_id: app.id,
      email_id: sent.structuredContent.id,
    })
    expect(status.isError).toBeFalsy()
    const copies = await call(client, 'list_messages', { ...box, mailbox: 'sent' })
    expect(copies.structuredContent.messages.length).toBeGreaterThanOrEqual(2)
  })

  it("cannot read or send in someone else's app", async () => {
    const other = await t.appWithKey('shop')
    const res = await t.request('POST', '/v1/accounts', {
      token: other.key,
      body: { local_part: 'veli' },
    })
    const { account } = await res.json()
    const { client } = await connectGuest('ali@example.org')
    const mine = await call(client, 'setup_app', { slug: 'alibot', name: 'Bot' })
    const own = mine.structuredContent.app.id

    for (const app_id of [other.app.id, own]) {
      const read = await call(client, 'list_messages', { app_id, account_id: account.id })
      expect(read.isError).toBe(true)
      expect(read.structuredContent.error.code).toBe('not_found')
      const send = await call(client, 'send_email', {
        app_id,
        from: account.address,
        to: 'x@example.com',
        subject: 'x',
        text: 'x',
      })
      expect(send.isError).toBe(true)
    }
  })

  it('stops sending when the app is suspended', async () => {
    const { client } = await connectGuest('ali@example.org')
    const setup = await call(client, 'setup_app', { slug: 'alibot', name: 'Bot' })
    const { app } = setup.structuredContent
    await t.admin('PATCH', `/admin/apps/${app.id}`, { status: 'suspended' })
    const send = await call(client, 'send_email', {
      app_id: app.id,
      from: `a@${app.mail_domain}`,
      to: 'x@example.com',
      subject: 'x',
      text: 'x',
    })
    expect(send.structuredContent.error.code).toBe('forbidden')
    expect((await call(client, 'list_accounts', { app_id: app.id })).isError).toBeFalsy()
  })

  it('stays within 100 tools and offers only what the pass allows', async () => {
    const full = await connectGuest('ali@example.org')
    const all = (await full.client.listTools()).tools.map((x) => x.name)
    expect(all.length).toBeLessThanOrEqual(100)
    expect(all).toEqual(
      expect.arrayContaining(['setup_app', 'create_account', 'list_messages', 'send_email']),
    )

    const { audiences: _a, webhooks: _w, ...rest } = ALL_FEATURES
    const less = await connectGuest('veli@example.org', rest)
    const names = (await less.client.listTools()).tools.map((x) => x.name)
    const gone = all.filter((n) => !names.includes(n))
    expect(gone).toEqual(expect.arrayContaining(['send_broadcast', 'list_forms', 'create_webhook']))
    expect(gone.every((n) => /contact|topic|segment|form|broadcast|webhook/.test(n))).toBe(true)

    const none = await connectGuest('ayse@example.org', {})
    const few = (await none.client.listTools()).tools.map((x) => x.name)
    expect(few).toEqual(expect.arrayContaining(['setup_app', 'send_email', 'claim_address']))
    expect(few).not.toContain('list_messages')
    expect(few).not.toContain('create_account')
  })
})
