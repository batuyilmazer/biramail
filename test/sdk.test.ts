import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { BiraMail, Biramail, verifyWebhook } from '../sdk/src/index.js'
import { silentLogger } from '../src/lib/logger.js'
import { WebhookDispatcher } from '../src/webhooks/dispatcher.js'
import { setupTestApp } from './helpers.js'

let t: Awaited<ReturnType<typeof setupTestApp>>
beforeAll(async () => {
  t = await setupTestApp()
})
beforeEach(() => t.reset())
afterAll(() => t.close())

const DOMAIN = 'shop.mail.example.test'

async function client() {
  const a = await t.appWithKey('shop')
  const fetchViaApp = ((input: string | URL | Request, init?: RequestInit) =>
    t.app.request(String(input), init)) as typeof fetch
  return new Biramail(a.key, { baseUrl: 'http://biramail.test', fetch: fetchViaApp })
}

describe('SDK', () => {
  it('sends, reads, lists, reschedules and cancels emails', async () => {
    const mail = await client()
    const sent = await mail.emails.send(
      {
        from: `Shop <hello@${DOMAIN}>`,
        to: 'ayse@example.com',
        subject: 'Merhaba',
        html: '<p>Merhaba</p>',
        attachments: [{ filename: 'a.txt', content: Buffer.from('selam') }],
        tags: [{ name: 'kind', value: 'welcome' }],
        scheduledAt: new Date(Date.now() + 3600_000),
      },
      { idempotencyKey: 'welcome-1' },
    )
    expect(sent.error).toBeNull()
    const id = sent.data?.id ?? ''

    const again = await mail.emails.send(
      {
        from: `Shop <hello@${DOMAIN}>`,
        to: 'ayse@example.com',
        subject: 'Merhaba',
        html: '<p>Merhaba</p>',
        attachments: [{ filename: 'a.txt', content: Buffer.from('selam') }],
        tags: [{ name: 'kind', value: 'welcome' }],
        scheduledAt: new Date(Date.now() + 3600_000),
      },
      { idempotencyKey: 'welcome-1' },
    )
    // The body differs (new scheduledAt), so the reused key is refused.
    expect(again.error?.name).toBe('invalid_idempotent_request')

    const got = await mail.emails.get(id)
    expect(got.data).toMatchObject({ id, subject: 'Merhaba', last_event: 'scheduled' })

    const later = new Date(Date.now() + 7200_000)
    const moved = await mail.emails.update(id, { scheduledAt: later })
    expect(moved.data?.scheduled_at).toBe(later.toISOString())
    const canceled = await mail.emails.cancel(id)
    expect(canceled.data?.last_event).toBe('canceled')

    const list = await mail.emails.list({ limit: 10 })
    expect(list.data?.data.map((e) => e.id)).toEqual([id])
  })

  it('returns errors instead of throwing', async () => {
    const mail = await client()
    const res = await mail.emails.send({
      from: 'x@example.com',
      to: 'a@example.com',
      subject: 's',
      text: 't',
    })
    expect(res.data).toBeNull()
    expect(res.error).toMatchObject({ statusCode: 422, name: 'invalid_sender' })

    const missing = await mail.emails.get('00000000-0000-4000-8000-000000000000')
    expect(missing.error?.statusCode).toBe(404)
  })

  it('sends batches and manages accounts', async () => {
    const mail = await client()
    const batch = await mail.batch.send([
      { from: `hello@${DOMAIN}`, to: 'a@example.com', subject: '1', text: '1' },
      { from: `hello@${DOMAIN}`, to: 'b@example.com', subject: '2', text: '2' },
    ])
    expect(batch.data?.data).toHaveLength(2)

    const created = await mail.accounts.create({ localPart: 'ali', displayName: 'Ali' })
    expect(created.data?.account.address).toBe(`ali@${DOMAIN}`)
    expect(created.data?.password).toBeTruthy()
    const id = created.data?.account.id ?? ''
    expect(
      (await mail.accounts.update(id, { displayName: 'Ali V.' })).data?.account.display_name,
    ).toBe('Ali V.')
    expect((await mail.accounts.list()).data?.accounts).toHaveLength(1)
    expect((await mail.accounts.remove(id)).error).toBeNull()
    expect((await mail.accounts.get(id)).error?.statusCode).toBe(404)
  })

  it('verifies webhooks delivered by the service', async () => {
    const mail = await client()
    const received: { body: string; headers: Headers }[] = []
    const hook = await mail.webhooks.create({
      url: 'https://app.example.test/hook',
      events: ['email.sent'],
    })
    const secret = hook.data?.secret ?? ''
    await mail.emails.send({
      from: `hello@${DOMAIN}`,
      to: 'a@example.com',
      subject: 'x',
      text: 'x',
    })

    const capture = (async (_url: string | URL | Request, init?: RequestInit) => {
      received.push({ body: String(init?.body), headers: new Headers(init?.headers) })
      return new Response('ok')
    }) as typeof fetch
    await new WebhookDispatcher({
      db: t.db,
      logger: silentLogger,
      fetch: capture,
      now: () => new Date(Date.now() + 1000),
    }).tick()

    const hit = received[0]
    if (!hit) throw new Error('no webhook')
    const event = verifyWebhook<{ subject: string }>(hit.body, hit.headers, secret)
    expect(event.type).toBe('email.sent')
    expect(event.data.subject).toBe('x')
    expect(() => verifyWebhook(`${hit.body} `, hit.headers, secret)).toThrow(/invalid signature/)

    // Node's IncomingHttpHeaders shape (plain object) works too.
    const plain = Object.fromEntries(hit.headers.entries())
    expect(verifyWebhook(hit.body, plain, secret).type).toBe('email.sent')
  })

  it('needs a base URL and keeps the old class name', () => {
    const saved = process.env.BIRAMAIL_BASE_URL
    delete process.env.BIRAMAIL_BASE_URL
    try {
      expect(() => new Biramail('bm_x')).toThrow(/baseUrl/)
      process.env.BIRAMAIL_BASE_URL = 'https://api.example.com/'
      expect(new BiraMail('bm_x')).toBeInstanceOf(Biramail)
    } finally {
      if (saved === undefined) delete process.env.BIRAMAIL_BASE_URL
      else process.env.BIRAMAIL_BASE_URL = saved
    }
  })

  it('manages contacts, topics, segments, forms and broadcasts', async () => {
    const mail = await client()
    const topic = (await mail.topics.create({ name: 'Weekly' })).data?.topic
    expect(topic?.default_subscription).toBe('opt_in')
    const added = await mail.contacts.create({
      email: 'ayse@example.com',
      firstName: 'Ayşe',
      properties: { plan: 'pro' },
    })
    expect(added.data?.contact).toMatchObject({ first_name: 'Ayşe', status: 'subscribed' })
    const imported = await mail.contacts.import([{ email: 'bob@example.com' }, { email: 'x' }])
    expect(imported.data).toMatchObject({ created: 1, errors: [{ row: 2 }] })
    expect((await mail.contacts.list({ search: 'ayse' })).data?.data).toHaveLength(1)
    expect(
      (await mail.contacts.update('bob@example.com', { unsubscribed: true })).data?.contact.status,
    ).toBe('unsubscribed')
    expect((await mail.contacts.stats()).data).toMatchObject({ total: 2, subscribed: 1 })
    await mail.contacts.setTopics('ayse@example.com', [{ id: topic?.id ?? '', subscribed: false }])
    expect((await mail.contacts.topics('ayse@example.com')).data?.data[0]?.subscribed).toBe(false)

    const seg = (
      await mail.segments.create({
        name: 'Pro',
        filter: { conditions: [{ field: 'properties.plan', op: 'eq', value: 'pro' }] },
      })
    ).data?.segment
    expect((await mail.segments.get(seg?.id ?? '')).data?.segment.contact_count).toBe(1)
    const form = (await mail.forms.create({ name: 'Footer', topic_ids: [topic?.id ?? ''] })).data
      ?.form
    expect(form?.url).toContain('/s/')

    const b = (
      await mail.broadcasts.create({
        name: 'News',
        from: `Shop <news@${DOMAIN}>`,
        subject: 'Hi {{first_name|there}}',
        markdown: '# News',
        segmentId: seg?.id,
      })
    ).data?.broadcast
    expect(b?.segment_id).toBe(seg?.id)
    expect((await mail.broadcasts.preview(b?.id ?? '', 'ayse@example.com')).data?.subject).toBe(
      'Hi Ayşe',
    )
    expect((await mail.broadcasts.test(b?.id ?? '', 'me@example.com')).data?.data).toHaveLength(1)
    const scheduled = await mail.broadcasts.send(b?.id ?? '', {
      scheduledAt: new Date(Date.now() + 3600_000),
    })
    expect(scheduled.data?.broadcast.status).toBe('scheduled')
    expect((await mail.broadcasts.cancel(b?.id ?? '')).data?.broadcast.status).toBe('canceled')
    expect((await mail.contacts.remove('bob@example.com')).error).toBeNull()
  })
  it('reads and answers stored mail, and manages account settings', async () => {
    const mail = await client()
    const app = await mail.app.get()
    expect(app.data?.app.slug).toBe('shop')

    const { data: created } = await mail.accounts.create({ localPart: 'ayse' })
    const accountId = created?.account.id ?? ''
    const box = mail.mailbox(accountId)

    const raw = [
      'From: Mert <mert@example.com>',
      `To: ayse@${DOMAIN}`,
      'Subject: Fatura',
      'Message-ID: <fatura-1@example.com>',
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary=b',
      '',
      '--b',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Faturan ekte.',
      '--b',
      'Content-Type: text/plain; name=fatura.txt',
      'Content-Disposition: attachment; filename=fatura.txt',
      '',
      'toplam 42',
      '--b--',
      '',
    ].join('\r\n')
    const imported = await box.import(raw, { keywords: ['$seen'] })
    expect(imported.error).toBeNull()
    const id = imported.data?.message.id ?? ''

    const folders = await box.folders()
    expect(folders.data?.mailboxes.some((m) => m.role === 'inbox')).toBe(true)
    const list = await box.list({ mailbox: 'inbox', q: 'fatura' })
    expect(list.data?.messages.map((m) => m.id)).toEqual([id])
    const unread = await box.list({ unread: true })
    expect(unread.data?.messages).toEqual([])

    const got = await box.get(id)
    expect(got.data?.message.text).toContain('Faturan ekte.')
    expect(got.data?.message.attachments[0]?.filename).toBe('fatura.txt')
    const file = await box.attachment(id, 0)
    expect(Buffer.from(file.data ?? []).toString()).toContain('toplam 42')
    const original = await box.raw(id)
    expect(Buffer.from(original.data ?? []).toString()).toContain('Subject: Fatura')

    const flagged = await box.update(id, { keywords: ['$seen', '$flagged'] })
    expect(flagged.data?.message.keywords).toContain('$flagged')
    const thread = await box.thread(got.data?.message.thread_id ?? '')
    expect(thread.data?.messages).toHaveLength(1)

    const reply = await box.reply(id, { text: 'Teşekkürler', mode: 'draft' })
    expect(reply.data?.draft?.subject).toBe('Re: Fatura')
    const draft = await box.createDraft({ to: ['mert@example.com'], subject: 'Not', text: 'x' })
    expect(draft.data?.draft?.id).toBeTruthy()

    expect((await box.remove(id)).error).toBeNull()
    expect((await box.get(id)).error?.statusCode).toBe(404)

    const vacation = await mail.vacation.set(accountId, {
      enabled: true,
      subject: 'Tatildeyim',
      textBody: 'Pazartesi dönerim',
    })
    expect(vacation.data?.vacation.enabled).toBe(true)
    expect((await mail.vacation.get(accountId)).data?.vacation.subject).toBe('Tatildeyim')

    const rules = await mail.rules.set(accountId, [
      {
        conditions: [{ field: 'subject', op: 'contains', value: 'fatura' }],
        actions: [{ type: 'flag' }],
      },
    ])
    expect(rules.data?.rules[0]?.id).toBeTruthy()
    expect((await mail.rules.get(accountId)).data?.rules).toHaveLength(1)

    expect((await mail.catchAll.set(DOMAIN, accountId)).error?.statusCode).toBe(403)
    await t.admin('PATCH', `/admin/apps/${app.data?.app.id}`, { features: { catch_all: true } })
    const catchAll = await mail.catchAll.set(DOMAIN, accountId)
    expect(catchAll.data?.catch_all.account_id).toBe(accountId)
    expect((await mail.catchAll.list()).data?.catch_all).toHaveLength(1)
    expect((await mail.catchAll.remove(DOMAIN)).error).toBeNull()

    const hook = await mail.webhooks.create({
      url: 'https://hooks.example.com/x',
      events: ['email.delivered'],
    })
    const deliveries = await mail.webhooks.deliveries(hook.data?.webhook.id ?? '', { limit: 5 })
    expect(deliveries.data?.deliveries).toEqual([])
  })
})
