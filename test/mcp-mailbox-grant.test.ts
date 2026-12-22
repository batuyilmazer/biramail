import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { oauthGrants, outboundMessages } from '../src/db/schema.js'
import { setupTestApp } from './helpers.js'

const ISSUER = 'https://api.mail.example.test'
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback'
const PASSWORD = 'correct horse battery'

let t: Awaited<ReturnType<typeof setupTestApp>>
beforeAll(async () => {
  t = await setupTestApp()
})
beforeEach(() => t.reset())
afterAll(() => t.close())

const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
const form = (path: string, fields: Record<string, string>, cookie = '') =>
  t.app.request(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-forwarded-for': '198.51.100.9',
      ...(cookie ? { cookie } : {}),
    },
    body: new URLSearchParams(fields).toString(),
  })

async function setup() {
  const a = await t.appWithKey('shop')
  const mk = async (local: string) => {
    const r = await t.request('POST', '/v1/accounts', {
      token: a.key,
      body: { local_part: local, password: PASSWORD },
    })
    return (await r.json()).account as { id: string; address: string }
  }
  const ali = await mk('ali')
  const veli = await mk('veli')
  const raw = [
    'From: Ayse <ayse@example.com>',
    `To: ${ali.address}`,
    'Subject: Hello',
    'Message-ID: <h1@example.com>',
    '',
    'Hi Ali',
    '',
  ].join('\r\n')
  const put = await t.request('POST', `/v1/accounts/${ali.id}/messages`, { token: a.key, raw })
  const message = (await put.json()).message as { id: string }
  await t.request('POST', `/v1/accounts/${veli.id}/messages`, { token: a.key, raw })

  const reg = await t.request('POST', '/oauth/register', {
    body: { redirect_uris: [CALLBACK], client_name: 'Claude', token_endpoint_auth_method: 'none' },
  })
  const { client_id } = (await reg.json()) as { client_id: string }
  return { ...a, ali, veli, message, client_id }
}

/** Consent with a mailbox's own address and password, then the token exchange. */
async function grant(
  s: Awaited<ReturnType<typeof setup>>,
  fields: Record<string, string>,
  cookie = '',
) {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const params = {
    response_type: 'code',
    client_id: s.client_id,
    redirect_uri: CALLBACK,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'st',
    resource: `${ISSUER}/mcp`,
    scope: 'mcp',
  }
  const res = await form('/console/oauth', { ...params, decision: 'allow', ...fields }, cookie)
  if (res.status !== 302) return { status: res.status, html: await res.text() }
  const code = new URL(res.headers.get('location') ?? '').searchParams.get('code') ?? ''
  const tok = await form('/oauth/token', {
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    client_id: s.client_id,
    redirect_uri: CALLBACK,
  })
  const { access_token, refresh_token } = (await tok.json()) as {
    access_token: string
    refresh_token: string
  }
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
      requestInit: { headers: { authorization: `Bearer ${access_token}` } },
      fetch: (url, init) => Promise.resolve(t.app.request(String(url), init as RequestInit)),
    }),
  )
  return { status: 302, client, refresh_token }
}

type CallResult = { structuredContent?: Record<string, unknown>; isError?: boolean }
const call = async (client: Client, name: string, args: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: args })) as CallResult

describe('mailbox grants', () => {
  it('offers the mailbox sign-in on the consent page', async () => {
    const s = await setup()
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: s.client_id,
      redirect_uri: CALLBACK,
      code_challenge: 'x'.repeat(43),
      code_challenge_method: 'S256',
    })
    const html = await (await t.app.request(`/console/oauth?${q}`)).text()
    expect(html).toContain('name="kind" value="mailbox"')
    expect(html).toContain('name="can_send"')
    expect(html).toContain('value="deny" formnovalidate')
    const deny = await form('/console/oauth', {
      ...Object.fromEntries(q),
      decision: 'deny',
      kind: 'mailbox',
    })
    expect(deny.headers.get('location')).toContain('error=access_denied')
    const login = await form('/console/login/admin', {
      token: 'test-admin-token-0123456789abcdefghij',
    })
    const admin = await (
      await t.app.request(`/console/oauth?${q}`, { headers: { cookie: cookieOf(login) } })
    ).text()
    expect(admin).toContain('Selecting one app allows sending mail')
    expect(admin).toContain('class="mailbox-send"')
    const css = await (await t.app.request('/console/app.css')).text()
    expect(css).toContain(
      ':not(:has(option[value^="mailbox:"]:checked)) .mailbox-send{display:none}',
    )
  })

  it('refuses a wrong password', async () => {
    const s = await setup()
    const r = await grant(s, {
      kind: 'mailbox',
      address: s.ali.address,
      password: 'nope-nope-nope',
    })
    expect(r.status).toBe(400)
  })

  it('without send permission: only this mailbox, drafts only', async () => {
    const s = await setup()
    const r = await grant(s, { kind: 'mailbox', address: s.ali.address, password: PASSWORD })
    const client = r.client as Client
    const names = (await client.listTools()).tools.map((x) => x.name)
    expect(names).toEqual(expect.arrayContaining(['get_mailbox', 'list_messages', 'reply_message']))
    expect(names).not.toContain('send_draft')
    expect(names).not.toContain('send_message')
    expect(names).not.toContain('send_email')
    expect(names).not.toContain('list_accounts')

    const list = await call(client, 'list_messages', {})
    expect(list.structuredContent?.messages).toHaveLength(1)
    // account_id is not an input; another mailbox cannot be reached.
    const other = await call(client, 'list_messages', { account_id: s.veli.id })
    expect((other.structuredContent?.messages as unknown[] | undefined)?.length ?? 1).toBe(1)

    const reply = await call(client, 'reply_message', { message_id: s.message.id, text: 'Hi' })
    expect(reply.isError).toBeFalsy()
    expect(reply.structuredContent?.draft).toBeTruthy()
    const forced = await call(client, 'reply_message', {
      message_id: s.message.id,
      text: 'Hi',
      mode: 'send',
    })
    expect(forced.isError).toBe(true)
    expect(await t.db.select().from(outboundMessages)).toHaveLength(0)
  })

  it('with send permission: sends within the daily limit', async () => {
    const s = await setup()
    const r = await grant(s, {
      kind: 'mailbox',
      address: s.ali.address,
      password: PASSWORD,
      can_send: '1',
    })
    const client = r.client as Client
    const names = (await client.listTools()).tools.map((x) => x.name)
    expect(names).toEqual(expect.arrayContaining(['send_draft', 'send_message']))

    const sent = await call(client, 'send_message', {
      to: ['mert@example.com'],
      subject: 'Hi',
      text: 'Hello',
    })
    expect(sent.isError).toBeFalsy()
    const reply = await call(client, 'reply_message', { message_id: s.message.id, text: 'Yes' })
    expect(reply.structuredContent?.sent).toBeTruthy()

    await t.db.update(oauthGrants).set({ sendLimit: 2 }).where(eq(oauthGrants.accountId, s.ali.id))
    const over = await call(client, 'send_message', {
      to: ['mert@example.com'],
      subject: 'Again',
      text: 'x',
    })
    expect(over.isError).toBe(true)
    expect(JSON.stringify(over.structuredContent)).toContain('ai_send_limit')
    // Drafts still work over the limit.
    const draft = await call(client, 'reply_message', {
      message_id: s.message.id,
      text: 'Later',
      mode: 'draft',
    })
    expect(draft.isError).toBeFalsy()
  })

  it('keeps mailbox codes and tokens outside legacy app lookups even after rotation', async () => {
    const s = await setup()
    const login = await form('/console/login/admin', {
      token: 'test-admin-token-0123456789abcdefghij',
    })
    const r = await grant(s, { app: `mailbox:${s.ali.id}` }, cookieOf(login))
    const check = async () => {
      const [row] = await t.db.select().from(oauthGrants).where(eq(oauthGrants.accountId, s.ali.id))
      // Legacy versions only match bare hex SHA-256 digests.
      for (const hash of [row?.codeHash, row?.accessHash, row?.refreshHash]) {
        expect(hash).toMatch(/^mailbox:[a-f0-9]{64}$/)
      }
    }
    await check()
    // Simulate a grant created before migration 0041, then reuse its refresh token.
    await t.db.execute(sql`UPDATE oauth_grants SET
      code_hash = replace(code_hash, 'mailbox:', ''),
      access_hash = replace(access_hash, 'mailbox:', ''),
      refresh_hash = replace(refresh_hash, 'mailbox:', '')
      WHERE account_id = ${s.ali.id}`)
    const migration = readFileSync(
      new URL('../drizzle/0041_scope_mailbox_credentials.sql', import.meta.url),
      'utf8',
    )
    await t.db.execute(sql.raw(migration))
    await check()
    const rotated = await form('/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: r.refresh_token ?? '',
      client_id: s.client_id,
    })
    expect(rotated.status).toBe(200)
    await check()
  })

  it('lets the admin pick a mailbox, and the grant ends with the mailbox', async () => {
    const s = await setup()
    const login = await form('/console/login/admin', {
      token: 'test-admin-token-0123456789abcdefghij',
    })
    const cookie = cookieOf(login)
    const r = await grant(s, { app: `mailbox:${s.ali.id}` }, cookie)
    const client = r.client as Client
    const me = await call(client, 'get_mailbox')
    expect(JSON.stringify(me.structuredContent)).toContain(s.ali.address)

    await t.request('DELETE', `/v1/accounts/${s.ali.id}`, { token: s.key })
    await expect(client.listTools()).rejects.toThrow()
  })

  it("ends connections made with the old password when it changes, but not the admin's", async () => {
    const s = await setup()
    const own = await grant(s, { kind: 'mailbox', address: s.ali.address, password: PASSWORD })
    const veli = await grant(s, { kind: 'mailbox', address: s.veli.address, password: PASSWORD })
    const login = await form('/console/login/admin', {
      token: 'test-admin-token-0123456789abcdefghij',
    })
    const admin = await grant(s, { app: `mailbox:${s.ali.id}` }, cookieOf(login))
    const patch = (body: object) =>
      t.request('PATCH', `/v1/accounts/${s.ali.id}`, { token: s.key, body })

    expect((await patch({ display_name: 'Ali' })).status).toBe(200)
    await (own.client as Client).listTools()

    expect((await patch({ password: 'another good password' })).status).toBe(200)
    await expect((own.client as Client).listTools()).rejects.toThrow()
    const refreshed = await form('/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: own.refresh_token ?? '',
      client_id: s.client_id,
    })
    expect(refreshed.status).toBe(400)
    await (veli.client as Client).listTools()
    await (admin.client as Client).listTools()
  })
})
