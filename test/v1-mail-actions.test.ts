import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { outboundMessages, outboundRecipients } from '../src/db/schema.js'
import { prefixSubject } from '../src/services/mail-actions.js'
import { setupTestApp } from './helpers.js'

let t: Awaited<ReturnType<typeof setupTestApp>>
beforeAll(async () => {
  t = await setupTestApp()
})
beforeEach(() => t.reset())
afterAll(() => t.close())

const ALI = 'ali@shop.mail.example.test'

function eml(id: string, extra: string[] = [], attachment = false) {
  const headers = [
    'From: "Ayşe Yılmaz" <ayse@example.com>',
    `To: ${ALI}, veli@example.com`,
    'Cc: zeynep@example.com',
    'Subject: Meeting',
    'Date: Tue, 15 Dec 2026 10:00:00 +0300',
    `Message-ID: <${id}>`,
    'MIME-Version: 1.0',
    ...extra,
  ]
  if (!attachment) {
    return [...headers, 'Content-Type: text/plain; charset=utf-8', '', 'Yarın 10da?', ''].join(
      '\r\n',
    )
  }
  return [
    ...headers,
    'Content-Type: multipart/mixed; boundary="b1"',
    '',
    '--b1',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Ekte.',
    '--b1',
    'Content-Type: application/pdf; name="fatura.pdf"',
    'Content-Disposition: attachment; filename="fatura.pdf"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from('%PDF-1.4 test').toString('base64'),
    '--b1--',
    '',
  ].join('\r\n')
}

async function setup() {
  const a = await t.appWithKey('shop')
  const res = await t.request('POST', '/v1/accounts', {
    token: a.key,
    body: { local_part: 'ali', display_name: 'Ali' },
  })
  const { account } = await res.json()
  const base = `/v1/accounts/${account.id}`
  const importMsg = async (raw: string, query = '') => {
    const r = await t.request('POST', `${base}/messages${query}`, { token: a.key, raw })
    return (await r.json()).message as { id: string; thread_id: string }
  }
  const call = (method: 'GET' | 'POST', path: string, body?: unknown) =>
    t.request(method, `${base}${path}`, { token: a.key, body })
  return { ...a, account, base, importMsg, call }
}

async function rawOf(id: string) {
  const [m] = await t.db.select().from(outboundMessages).where(eq(outboundMessages.id, id))
  if (!m) throw new Error('not queued')
  return (await t.blobs.get(m.blobId))?.toString() ?? ''
}

async function recipientsOf(id: string) {
  const rows = await t.db
    .select()
    .from(outboundRecipients)
    .where(eq(outboundRecipients.messageId, id))
  return rows.map((r) => r.address).sort()
}

describe('prefixSubject', () => {
  it('adds the prefix once', () => {
    expect(prefixSubject('Re', 'Toplantı')).toBe('Re: Toplantı')
    expect(prefixSubject('Re', 'RE: Toplantı')).toBe('RE: Toplantı')
    expect(prefixSubject('Fwd', 'Fw: x')).toBe('Fw: x')
    expect(prefixSubject('Re', null)).toBe('Re:')
  })
})

describe('threads and attachments', () => {
  it('returns a whole thread oldest first, with text', async () => {
    const s = await setup()
    const first = await s.importMsg(eml('t1@example.com'))
    await s.importMsg(eml('t2@example.com', ['In-Reply-To: <t1@example.com>']))
    const res = await s.call('GET', `/threads/${first.thread_id}`)
    expect(res.status).toBe(200)
    const { messages } = await res.json()
    expect(messages.map((m: { message_id: string }) => m.message_id)).toEqual([
      't1@example.com',
      't2@example.com',
    ])
    expect(messages[0].text).toContain('Yarın 10da?')
  })

  it('404s an unknown thread', async () => {
    const s = await setup()
    const res = await s.call('GET', '/threads/00000000-0000-4000-8000-000000000000')
    expect(res.status).toBe(404)
  })

  it('downloads an attachment by index', async () => {
    const s = await setup()
    const m = await s.importMsg(eml('a1@example.com', [], true))
    const res = await s.call('GET', `/messages/${m.id}/attachments/0`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/pdf')
    expect(res.headers.get('content-disposition')).toContain('fatura.pdf')
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('%PDF-1.4 test')
    expect((await s.call('GET', `/messages/${m.id}/attachments/1`)).status).toBe(404)
  })
})

describe('reply', () => {
  it('sends a threaded reply with a quote and files it in Sent', async () => {
    const s = await setup()
    const m = await s.importMsg(eml('r1@example.com', ['References: <r0@example.com>']))
    const res = await s.call('POST', `/messages/${m.id}/reply`, { text: 'Olur.' })
    expect(res.status).toBe(201)
    const { sent } = await res.json()
    const raw = await rawOf(sent.id)
    expect(raw).toContain('Subject: Re: Meeting')
    expect(raw).toContain('In-Reply-To: <r1@example.com>')
    expect(raw).toContain('References: <r0@example.com> <r1@example.com>')
    expect(raw).toContain('From: Ali <ali@shop.mail.example.test>')
    expect(raw).toContain('> Yar')
    expect(await recipientsOf(sent.id)).toEqual(['ayse@example.com'])

    const thread = await (await s.call('GET', `/threads/${m.thread_id}`)).json()
    expect(thread.messages).toHaveLength(2)
    const sentBox = await (await s.call('GET', '/messages?mailbox=sent')).json()
    expect(sentBox.messages).toHaveLength(1)
  })

  it('reply_all adds the other recipients except ourselves', async () => {
    const s = await setup()
    const m = await s.importMsg(eml('r2@example.com'))
    const res = await s.call('POST', `/messages/${m.id}/reply`, {
      text: 'Tamam',
      reply_all: true,
      quote: false,
    })
    const { sent } = await res.json()
    expect(await recipientsOf(sent.id)).toEqual([
      'ayse@example.com',
      'veli@example.com',
      'zeynep@example.com',
    ])
    expect(await rawOf(sent.id)).not.toContain('> Yar')
  })

  it('mode draft stores the reply in Drafts without sending', async () => {
    const s = await setup()
    const m = await s.importMsg(eml('r3@example.com'))
    const res = await s.call('POST', `/messages/${m.id}/reply`, { text: 'Taslak', mode: 'draft' })
    expect(res.status).toBe(201)
    const { draft, sent } = await res.json()
    expect(sent).toBeUndefined()
    expect(draft.thread_id).toBe(m.thread_id)
    expect(await t.db.select().from(outboundMessages)).toHaveLength(0)

    const drafts = await (await s.call('GET', '/messages?mailbox=drafts')).json()
    expect(drafts.messages[0].keywords).toEqual(expect.arrayContaining(['$draft', '$seen']))

    const send = await s.call('POST', `/drafts/${draft.id}/send`)
    expect(send.status).toBe(201)
    const raw = await rawOf((await send.json()).sent.id)
    expect(raw).toContain('In-Reply-To: <r3@example.com>')
    const after = await (await s.call('GET', '/messages?mailbox=drafts')).json()
    expect(after.messages).toHaveLength(0)
  })
})

describe('forward and drafts', () => {
  it('forwards with the original attached', async () => {
    const s = await setup()
    const m = await s.importMsg(eml('f1@example.com'))
    const res = await s.call('POST', `/messages/${m.id}/forward`, {
      to: ['mert@example.com'],
      text: 'Bilgin olsun',
    })
    expect(res.status).toBe(201)
    const { sent } = await res.json()
    const raw = await rawOf(sent.id)
    expect(raw).toContain('Subject: Fwd: Meeting')
    expect(raw).toContain('message/rfc822')
    expect(await recipientsOf(sent.id)).toEqual(['mert@example.com'])
  })

  it('creates a draft without recipients, keeps bcc, then refuses to send it', async () => {
    const s = await setup()
    const res = await s.call('POST', '/drafts', { subject: 'Not', text: 'yarım' })
    expect(res.status).toBe(201)
    const { draft } = await res.json()
    expect(draft.to).toEqual([])
    const send = await s.call('POST', `/drafts/${draft.id}/send`)
    expect(send.status).toBe(422)

    const withBcc = await s.call('POST', '/drafts', {
      to: ['a@example.com'],
      bcc: ['gizli@example.com'],
      subject: 'Gizli',
      text: 'x',
    })
    const d2 = (await withBcc.json()).draft
    expect(d2.bcc).toEqual([{ name: null, email: 'gizli@example.com' }])
    const sent = await s.call('POST', `/drafts/${d2.id}/send`)
    const id = (await sent.json()).sent.id
    expect(await recipientsOf(id)).toEqual(['a@example.com', 'gizli@example.com'])
    expect(await rawOf(id)).not.toContain('gizli@')
  })

  it('queues a draft only once across concurrent sends and retries', async () => {
    const s = await setup()
    const { draft } = await (
      await s.call('POST', '/drafts', { to: ['a@example.com'], text: 'once' })
    ).json()
    const send = () => s.call('POST', `/drafts/${draft.id}/send`)
    const results = await Promise.all([send(), send()])
    expect(results.map((r) => r.status).sort()).toEqual([201, 404])
    expect((await send()).status).toBe(404)
    expect(await t.db.select().from(outboundMessages)).toHaveLength(1)
  })

  it('keeps the draft if the queue insert fails', async () => {
    const s = await setup()
    const { draft } = await (
      await s.call('POST', '/drafts', { to: ['a@example.com'], text: 'retry' })
    ).json()
    const send = () => s.call('POST', `/drafts/${draft.id}/send`)
    await t.db.execute(
      sql`ALTER TABLE outbound_messages ADD CONSTRAINT test_fail_insert CHECK (false) NOT VALID`,
    )
    try {
      expect((await send()).status).toBe(500)
    } finally {
      await t.db.execute(sql`ALTER TABLE outbound_messages DROP CONSTRAINT test_fail_insert`)
    }
    expect((await send()).status).toBe(201)
    expect(await t.db.select().from(outboundMessages)).toHaveLength(1)
  })

  it('only sends messages marked as drafts', async () => {
    const s = await setup()
    const m = await s.importMsg(eml('n1@example.com'))
    const res = await s.call('POST', `/drafts/${m.id}/send`)
    expect(res.status).toBe(422)
  })
})
