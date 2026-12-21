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
const call = async (client: Client, name: string, args: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: args })) as CallResult

describe('MCP manager parity', () => {
  it('gives the admin per-app management tools but no mail tools', async () => {
    const client = await connect(ADMIN_TOKEN)
    const names = (await client.listTools()).tools.map((x) => x.name)
    expect(names).toEqual(
      expect.arrayContaining([
        'update_account',
        'delete_account',
        'delete_webhook',
        'delete_domain',
        'release_address',
        'list_templates',
        'save_template',
        'delete_template',
        'list_contacts',
        'create_broadcast',
        'create_invite',
        'list_invites',
        'revoke_invite',
        'get_warmup',
        'update_warmup',
      ]),
    )
    for (const mail of ['list_messages', 'get_message', 'reply_message', 'send_email']) {
      expect(names).not.toContain(mail)
    }
    const del = (await client.listTools()).tools.find((x) => x.name === 'delete_account')
    expect(del?.annotations?.destructiveHint).toBe(true)
    expect(del?.inputSchema.required).toEqual(expect.arrayContaining(['app_id', 'account_id']))
  })

  it('manages forwarding, invites, templates and warm-up per app', async () => {
    const { app, key } = await t.appWithKey('shop')
    const res = await t.request('POST', '/v1/accounts', { token: key, body: { local_part: 'ali' } })
    const { account } = await res.json()
    const client = await connect(ADMIN_TOKEN)

    const fwd = await call(client, 'update_account', {
      app_id: app.id,
      account_id: account.id,
      forwarding: { to: ['ali@example.org'], keep_copy: true },
    })
    expect(fwd.isError).toBeFalsy()
    expect(JSON.stringify(fwd.structuredContent)).toContain('ali@example.org')

    const inv = await call(client, 'create_invite', { app_id: app.id, note: 'for veli' })
    expect(inv.isError).toBeFalsy()
    const list = await call(client, 'list_invites', { app_id: app.id })
    expect(list.structuredContent?.invites).toHaveLength(1)

    const tpl = await call(client, 'list_templates', { app_id: app.id })
    expect(tpl.isError).toBeFalsy()

    const warm = await call(client, 'get_warmup')
    expect(warm.isError).toBeFalsy()
    expect(warm.structuredContent).toHaveProperty('settings')

    const gone = await call(client, 'delete_account', { app_id: app.id, account_id: account.id })
    expect(gone.isError).toBeFalsy()
  })
})
