import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ADMIN_TOKEN, setupTestApp } from './helpers.js'

let t: Awaited<ReturnType<typeof setupTestApp>>
beforeAll(async () => {
  t = await setupTestApp()
})
beforeEach(() => t.reset())
afterAll(() => t.close())

async function connect(token: string) {
  const client = new Client({ name: 'test', version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
    fetch: (url, init) => Promise.resolve(t.app.request(String(url), init as RequestInit)),
  })
  await client.connect(transport)
  return client
}

type CallResult = { structuredContent?: Record<string, unknown>; isError?: boolean }
const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = (await client.callTool({ name, arguments: args })) as CallResult
  if (r.isError) throw new Error(`${name}: ${JSON.stringify(r)}`)
  return r.structuredContent ?? {}
}

describe('MCP admin parity', () => {
  it('turns a suspended app back on', async () => {
    const { app } = await t.appWithKey('shop')
    const client = await connect(ADMIN_TOKEN)
    await call(client, 'update_app', { app_id: app.id, status: 'suspended' })
    expect(await call(client, 'get_app', { app_id: app.id })).toMatchObject({
      app: { status: 'suspended' },
    })
    await call(client, 'update_app', { app_id: app.id, status: 'active' })
    expect(await call(client, 'get_app', { app_id: app.id })).toMatchObject({
      app: { status: 'active' },
    })
  })

  it('delivers new keys by a one-time console link unless chat is asked for', async () => {
    const { app } = await t.appWithKey('shop')
    const client = await connect(ADMIN_TOKEN)
    const made = (await call(client, 'create_api_key', {
      app_id: app.id,
      name: 'prod',
      access: 'send',
    })) as { api_key: { key?: string; reveal_url: string; prefix: string } }
    expect(made.api_key.key).toBeUndefined()
    expect(JSON.stringify(made)).not.toMatch(/bm_[A-Za-z0-9]{20,}/)
    const path = new URL(made.api_key.reveal_url).pathname
    expect(path).toMatch(/^\/console\/reveal\//)

    // Without a session: one same-site bounce, then the login page that comes back here.
    const bounce = await (await t.app.request(path)).text()
    expect(bounce).toContain('http-equiv="refresh"')
    expect(await (await t.app.request(`${path}?b=1`)).text()).toContain(
      `name="next" value="${path}"`,
    )

    const login = await t.app.request('/console/login/admin', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-forwarded-for': '198.51.100.9',
      },
      body: new URLSearchParams({ token: ADMIN_TOKEN }).toString(),
    })
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
    // Opening the link does not use it up; the button (a POST) does.
    expect(await (await t.app.request(path, { headers: { cookie } })).text()).toContain(
      'method="post"',
    )
    const shown = await (await t.app.request(path, { method: 'POST', headers: { cookie } })).text()
    const key = shown.match(/value="(bm_[^"]+)"/)?.[1]
    expect(key?.startsWith(made.api_key.prefix)).toBe(true)
    const sent = await t.request('POST', '/v1/emails', {
      token: key as string,
      body: { from: 'a@shop.example.com', to: 'b@example.org', subject: 'x', text: 'y' },
    })
    expect(sent.status).not.toBe(401)
    const again = await (await t.app.request(path, { method: 'POST', headers: { cookie } })).text()
    expect(again).not.toContain(key as string)

    const chat = (await call(client, 'create_api_key', {
      app_id: app.id,
      name: 'ci',
      deliver: 'chat',
    })) as { api_key: { key?: string } }
    expect(chat.api_key.key).toMatch(/^bm_/)
  })

  it('creates keys with chosen permissions', async () => {
    const { app } = await t.appWithKey('shop')
    const client = await connect(ADMIN_TOKEN)
    const send = await call(client, 'create_api_key', {
      app_id: app.id,
      name: 'sender',
      access: 'send',
    })
    expect(send).toMatchObject({ api_key: { permissions: ['emails.send'] } })
    const exact = await call(client, 'create_api_key', {
      app_id: app.id,
      name: 'reader',
      permissions: ['contacts.read', 'templates.read'],
    })
    expect(exact).toMatchObject({ api_key: { permissions: ['contacts.read', 'templates.read'] } })
  })

  it('reaches operator views and per-app settings', async () => {
    const { app, key } = await t.appWithKey('shop')
    const res = await t.request('POST', '/v1/accounts', { token: key, body: { local_part: 'ali' } })
    const { account } = await res.json()
    const client = await connect(ADMIN_TOKEN)

    expect(await call(client, 'get_app_usage', { app_id: app.id })).toBeTruthy()
    await call(client, 'set_account_quota', {
      app_id: app.id,
      account_id: account.id,
      quota_bytes: 5_000_000,
    })
    expect(
      await call(client, 'get_account', { app_id: app.id, account_id: account.id }),
    ).toMatchObject({ account: { quota: { quota_bytes: 5_000_000 } } })
    await call(client, 'list_suppressions', { app_id: app.id })
    await call(client, 'log_stats', { hours: 1 })
    await call(client, 'dmarc_reports')
    await call(client, 'tls_reports')
    await call(client, 'list_all_accounts', { q: 'ali' })
    await call(client, 'retry_outbound', { app_id: app.id })

    await call(client, 'set_vacation', {
      app_id: app.id,
      account_id: account.id,
      enabled: true,
      subject: 'Away',
      text_body: 'Back on Monday',
    })
    await call(client, 'set_rules', { app_id: app.id, account_id: account.id, rules: [] })
    expect(await call(client, 'get_rules', { app_id: app.id, account_id: account.id })).toEqual({
      rules: [],
    })

    const hook = (await call(client, 'create_webhook', {
      app_id: app.id,
      url: 'https://hooks.example.com/x',
      events: ['email.sent'],
    })) as { webhook: { id: string } }
    await call(client, 'update_webhook', {
      app_id: app.id,
      webhook_id: hook.webhook.id,
      enabled: false,
    })
    await call(client, 'rotate_webhook_secret', { app_id: app.id, webhook_id: hook.webhook.id })
    await call(client, 'list_webhook_deliveries', { app_id: app.id, webhook_id: hook.webhook.id })

    const topic = (await call(client, 'create_topic', { app_id: app.id, name: 'News' })) as {
      topic: { id: string }
    }
    await call(client, 'update_topic', {
      app_id: app.id,
      topic_id: topic.topic.id,
      name: 'Weekly',
    })
    const form = (await call(client, 'create_form', {
      app_id: app.id,
      name: 'Signup',
      topic_ids: [topic.topic.id],
    })) as { form: { id: string } }
    await call(client, 'update_form', { app_id: app.id, form_id: form.form.id, enabled: false })
    await call(client, 'delete_form', { app_id: app.id, form_id: form.form.id })
    await call(client, 'delete_topic', { app_id: app.id, topic_id: topic.topic.id })
    await call(client, 'import_contacts', {
      app_id: app.id,
      contacts: [{ email: 'a@example.org', first_name: 'A' }],
    })
    expect(await call(client, 'export_contacts', { app_id: app.id })).toMatchObject({
      data: [{ email: 'a@example.org' }],
    })
  })

  it('keeps sending and status tools away from guests and managers', async () => {
    const client = await connect(ADMIN_TOKEN)
    const names = (await client.listTools()).tools.map((x) => x.name)
    for (const n of ['send_batch', 'cancel_email', 'reschedule_email']) {
      expect(names).not.toContain(n)
    }
    const { key } = await t.appWithKey('shop')
    const app = await connect(key)
    const appNames = (await app.listTools()).tools.map((x) => x.name)
    expect(appNames).toEqual(expect.arrayContaining(['send_batch', 'cancel_email', 'set_rules']))
    expect(appNames).not.toContain('update_app')
  })
})
