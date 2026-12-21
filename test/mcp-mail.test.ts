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

const ALI = 'ali@shop.mail.example.test'
const eml = (id: string, subject: string, attachment?: string) =>
  [
    'From: Ayse <ayse@example.com>',
    `To: ${ALI}`,
    `Subject: ${subject}`,
    `Message-ID: <${id}>`,
    'MIME-Version: 1.0',
    ...(attachment
      ? [
          'Content-Type: multipart/mixed; boundary="b"',
          '',
          '--b',
          'Content-Type: text/plain',
          '',
          'see notes',
          '--b',
          'Content-Type: text/csv; name="n.csv"',
          'Content-Disposition: attachment; filename="n.csv"',
          '',
          attachment,
          '--b--',
          '',
        ]
      : ['Content-Type: text/plain', '', `body of ${subject}`, '']),
  ].join('\r\n')

async function setup() {
  const a = await t.appWithKey('shop')
  const res = await t.request('POST', '/v1/accounts', { token: a.key, body: { local_part: 'ali' } })
  const { account } = await res.json()
  const put = async (raw: string) => {
    const r = await t.request('POST', `/v1/accounts/${account.id}/messages`, { token: a.key, raw })
    return (await r.json()).message as { id: string; thread_id: string }
  }
  return { ...a, account, put, client: await connect(a.key) }
}

describe('MCP mail tools', () => {
  it('are offered to app keys but not to the admin', async () => {
    const s = await setup()
    const names = (await s.client.listTools()).tools.map((x) => x.name)
    expect(names).toEqual(
      expect.arrayContaining([
        'list_mailboxes',
        'list_messages',
        'get_message',
        'get_thread',
        'get_attachment',
        'update_message',
        'delete_message',
        'reply_message',
        'forward_message',
        'create_draft',
        'send_draft',
      ]),
    )
    const admin = await connect(ADMIN_TOKEN)
    const adminNames = (await admin.listTools()).tools.map((x) => x.name)
    expect(adminNames).not.toContain('list_messages')
    expect(adminNames).not.toContain('reply_message')
  })

  it('searches, reads a thread and an attachment', async () => {
    const s = await setup()
    await s.put(eml('a@x', 'Invoice'))
    const m = await s.put(eml('b@x', 'Notes', 'a,b\n1,2'))
    const found = await call(s.client, 'list_messages', { account_id: s.account.id, q: 'notes' })
    const msgs = found.structuredContent?.messages as { id: string }[]
    expect(msgs.map((x) => x.id)).toEqual([m.id])

    const thread = await call(s.client, 'get_thread', {
      account_id: s.account.id,
      thread_id: m.thread_id,
    })
    expect(thread.isError).toBeFalsy()

    const att = await call(s.client, 'get_attachment', {
      account_id: s.account.id,
      message_id: m.id,
      index: 0,
    })
    expect(att.structuredContent).toMatchObject({ filename: 'n.csv', text: 'a,b\n1,2' })
  })

  it('marks, moves, replies as a draft and sends the draft', async () => {
    const s = await setup()
    const m = await s.put(eml('c@x', 'Question'))
    const upd = await call(s.client, 'update_message', {
      account_id: s.account.id,
      message_id: m.id,
      seen: true,
      flagged: true,
      move_to: 'archive',
    })
    expect(upd.isError).toBeFalsy()
    const msg = upd.structuredContent?.message as { keywords: string[]; mailbox_ids: string[] }
    expect(msg.keywords).toEqual(expect.arrayContaining(['$seen', '$flagged']))
    const bad = await call(s.client, 'update_message', {
      account_id: s.account.id,
      message_id: m.id,
      move_to: 'nowhere',
    })
    expect(bad.isError).toBe(true)

    const reply = await call(s.client, 'reply_message', {
      account_id: s.account.id,
      message_id: m.id,
      text: 'Yes',
      mode: 'draft',
    })
    const draft = reply.structuredContent?.draft as { id: string }
    expect(draft.id).toBeTruthy()
    const sent = await call(s.client, 'send_draft', {
      account_id: s.account.id,
      message_id: draft.id,
    })
    expect(sent.isError).toBeFalsy()
    expect(sent.structuredContent?.sent).toMatchObject({ id: expect.any(String) })
  })

  it('filters by time, unread and label for briefings', async () => {
    const s = await setup()
    const a = await s.put(eml('d@x', 'Old'))
    const cut = new Date(Date.now() + 1).toISOString()
    await new Promise((r) => setTimeout(r, 20))
    const b = await s.put(eml('e@x', 'New'))
    const since = await call(s.client, 'list_messages', { account_id: s.account.id, since: cut })
    expect((since.structuredContent?.messages as { id: string }[]).map((m) => m.id)).toEqual([b.id])

    await call(s.client, 'update_message', {
      account_id: s.account.id,
      message_id: a.id,
      seen: true,
      add_labels: ['Needs-Reply'],
    })
    const unread = await call(s.client, 'list_messages', { account_id: s.account.id, unread: true })
    expect((unread.structuredContent?.messages as { id: string }[]).map((m) => m.id)).toEqual([
      b.id,
    ])
    const labelled = await call(s.client, 'list_messages', {
      account_id: s.account.id,
      label: 'needs-reply',
    })
    expect((labelled.structuredContent?.messages as { id: string }[]).map((m) => m.id)).toEqual([
      a.id,
    ])

    const removed = await call(s.client, 'update_message', {
      account_id: s.account.id,
      message_id: a.id,
      remove_labels: ['needs-reply'],
    })
    const kw = (removed.structuredContent?.message as { keywords: string[] }).keywords
    expect(kw).toEqual(['$seen'])
  })
})
