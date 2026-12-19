import { eq } from 'drizzle-orm'
import { simpleParser } from 'mailparser'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { outboundMessages } from '../src/db/schema.js'
import { render } from '../src/templates/index.js'
import { renderContent } from '../src/templates/stored.js'
import { setupTestApp } from './helpers.js'

let t: Awaited<ReturnType<typeof setupTestApp>>
beforeAll(async () => {
  t = await setupTestApp()
})
beforeEach(() => t.reset())
afterAll(() => t.close())

async function mail(id: string) {
  const [m] = await t.db.select().from(outboundMessages).where(eq(outboundMessages.id, id))
  return simpleParser((await t.blobs.get(m?.blobId ?? '')) ?? Buffer.alloc(0))
}

const FROM = 'no-reply@shop.mail.example.test'

describe('new built-in templates', () => {
  it('renders receipt lines, login details and newsletter items', () => {
    const r = render(
      'receipt',
      { order_id: 'A-1', items: [{ name: 'Pizza', quantity: 2, amount: '₺400' }], total: '₺400' },
      { appName: 'Shop', language: 'tr' },
    )
    expect(r.subject).toBe('Shop siparişin: A-1')
    expect(r.html).toContain('Pizza × 2')
    expect(r.text).toContain('Toplam: ₺400')
    const alert = render('login_alert', { time: 'now', ip: '<1>' }, { appName: 'Shop' })
    expect(alert.html).toContain('&lt;1&gt;')
    expect(alert.text).toContain('IP address: <1>')
    expect(alert.text).not.toContain('Device')
    const news = render(
      'newsletter',
      { title: 'N', items: [{ title: 'A', url: 'https://a.example/1' }] },
      { appName: 'Shop' },
    )
    expect(news.html).toContain('href="https://a.example/1"')
  })
})

describe('stored content rendering', () => {
  const md = {
    en: {
      subject: 'Hi {{name}}',
      markdown: '# Hello {{ name | friend }}\n\n**Order** [view]({{link}}) for {{app_name}}',
    },
  }

  it('fills variables, escapes HTML and keeps links intact', () => {
    const r = renderContent(
      md,
      'en',
      { name: '<b>Ali</b>', link: 'https://x.example/?a=1&b=2' },
      {
        appName: 'Shop',
      },
    )
    expect(r.subject).toBe('Hi <b>Ali</b>')
    expect(r.html).toContain('Hello &lt;b&gt;Ali&lt;/b&gt;')
    expect(r.html).toContain('<strong>Order</strong>')
    expect(r.html).toContain('href="https://x.example/?a=1&amp;b=2"')
    expect(r.html).toContain('for Shop')
    expect(r.text).toContain('view (https://x.example/?a=1&b=2)')
    expect(r.text).not.toContain('**')
  })

  it('uses fallbacks and reports missing variables', () => {
    expect(() => renderContent(md, 'en', {}, { appName: 'S' })).toThrow(
      'Missing variables for template: name, link',
    )
    const html = { en: { subject: 'x', html: '<p>{{who|there}}</p>' } }
    const r = renderContent(html, 'en', {}, { appName: 'S' })
    expect(r.html).toBe('<p>there</p>')
    expect(r.text).toBe('there')
  })

  it('does not let a value become Markdown', () => {
    const r = renderContent(
      { en: { subject: 's', markdown: 'Hi {{name}}' } },
      'en',
      { name: '**[x](javascript:alert(1))**' },
      { appName: 'S' },
    )
    expect(r.html).not.toContain('<strong>')
    expect(r.html).not.toContain('href=')
  })
})

describe('stored template API', () => {
  it('creates, lists, previews, updates and deletes templates', async () => {
    const shop = await t.appWithKey('shop')
    const req = (method: string, path: string, body?: unknown) =>
      t.request(method, path, { token: shop.key, body })

    const created = await req('POST', '/v1/templates', {
      name: 'order-shipped',
      description: 'Kargo bildirimi',
      languages: {
        tr: { subject: 'Siparişin yolda, {{name}}', markdown: 'Takip: [{{code}}]({{url}})' },
        en: { subject: 'Your order shipped, {{name}}', markdown: 'Track: [{{code}}]({{url}})' },
      },
      language: 'tr',
    })
    expect(created.status).toBe(201)
    const { template } = await created.json()
    expect(template).toMatchObject({
      name: 'order-shipped',
      type: 'custom',
      default_language: 'tr',
      languages: ['en', 'tr'],
      variables: [
        { name: 'name', required: true },
        { name: 'code', required: true },
        { name: 'url', required: true },
      ],
    })

    const dup = await req('POST', '/v1/templates', {
      name: 'order-shipped',
      subject: 'x',
      html: '<p>x</p>',
    })
    expect(dup.status).toBe(409)
    const builtinName = await req('POST', '/v1/templates', {
      name: 'welcome',
      subject: 'x',
      html: 'x',
    })
    expect(builtinName.status).toBe(400)
    const neither = await req('POST', '/v1/templates', { name: 'empty', subject: 'x' })
    expect(neither.status).toBe(422)

    const list = await (await req('GET', '/v1/templates')).json()
    const names = list.templates.map((x: { name: string; type: string }) => `${x.type}:${x.name}`)
    expect(names).toContain('builtin:receipt')
    expect(names).toContain('custom:order-shipped')

    const preview = await req('POST', '/v1/templates/order-shipped/preview', {
      variables: { name: 'Ayşe', code: 'TR1', url: 'https://kargo.example/TR1' },
      language: 'en',
    })
    expect(preview.status).toBe(200)
    expect((await preview.json()).subject).toBe('Your order shipped, Ayşe')
    const missing = await req('POST', '/v1/templates/order-shipped/preview', { variables: {} })
    expect(missing.status).toBe(422)

    const draft = await req('POST', '/v1/templates/preview', {
      subject: 'Draft {{x}}',
      markdown: '*hi*',
      variables: { x: '1' },
    })
    expect((await draft.json()).subject).toBe('Draft 1')

    const patched = await req('PATCH', '/v1/templates/order-shipped', {
      language: 'en',
      subject: 'Shipped: {{code}}',
    })
    expect(patched.status).toBe(200)
    const p = (await patched.json()).template
    expect(p.default_language).toBe('en')
    expect(p.content.en).toEqual({
      subject: 'Shipped: {{code}}',
      markdown: 'Track: [{{code}}]({{url}})',
    })
    expect(p.content.tr.subject).toBe('Siparişin yolda, {{name}}')

    const byId = await req('GET', `/v1/templates/${template.id}`)
    expect((await byId.json()).template.name).toBe('order-shipped')

    expect((await req('DELETE', '/v1/templates/receipt')).status).toBe(422)
    expect((await req('DELETE', '/v1/templates/order-shipped')).status).toBe(204)
    expect((await req('GET', '/v1/templates/order-shipped')).status).toBe(404)
  })

  it('keeps templates per app', async () => {
    const shop = await t.appWithKey('shop')
    const blog = await t.appWithKey('blog')
    await t.request('POST', '/v1/templates', {
      token: shop.key,
      body: { name: 'secret', subject: 's', html: '<p>s</p>' },
    })
    expect((await t.request('GET', '/v1/templates/secret', { token: blog.key })).status).toBe(404)
    const send = await t.request('POST', '/v1/emails', {
      token: blog.key,
      body: {
        from: 'no-reply@blog.mail.example.test',
        to: 'a@example.com',
        template: { name: 'secret' },
      },
    })
    expect(send.status).toBe(400)
  })

  it('sends with a stored template', async () => {
    const shop = await t.appWithKey('shop')
    const { template } = await (
      await t.request('POST', '/v1/templates', {
        token: shop.key,
        body: {
          name: 'promo',
          language: 'en',
          subject: '{{pct}}% off, {{name|friend}}',
          markdown: 'Use code **{{code}}** at [the shop](https://shop.example).',
        },
      })
    ).json()
    const res = await t.request('POST', '/v1/emails', {
      token: shop.key,
      body: {
        from: FROM,
        to: 'a@example.com',
        template: { name: 'promo', variables: { pct: 20, code: 'X' } },
      },
    })
    expect(res.status).toBe(200)
    const m = await mail((await res.json()).id)
    expect(m.subject).toBe('20% off, friend')
    expect(m.html).toContain('<strong>X</strong>')
    expect(m.text).toContain('the shop (https://shop.example)')

    const batch = await t.request('POST', '/v1/emails/batch', {
      token: shop.key,
      body: [
        {
          from: FROM,
          to: 'b@example.com',
          template: { name: template.id, variables: { pct: 5, code: 'Y' } },
        },
        { from: FROM, to: 'c@example.com', template: { name: 'welcome' } },
      ],
    })
    expect(batch.status).toBe(200)
    const first = await mail((await batch.json()).data[0].id)
    expect(first.subject).toBe('5% off, friend')
  })
})
