import { createElement as h } from 'react'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Biramail, renderEmail, v } from '../sdk/src/index.js'
import { setupTestApp } from './helpers.js'

let t: Awaited<ReturnType<typeof setupTestApp>>
beforeAll(async () => {
  t = await setupTestApp()
})
beforeEach(() => t.reset())
afterAll(() => t.close())

const DOMAIN = 'shop.mail.example.test'

function Welcome(props: { name: string }) {
  return h(
    'html',
    { lang: 'en' },
    h(
      'body',
      { style: { fontFamily: 'sans-serif' } },
      h('h1', null, `Hi ${props.name}`),
      h('p', null, 'Thanks for joining & welcome.'),
      h('a', { href: 'https://shop.example.com/start' }, 'Get started'),
    ),
  )
}

function Newsletter() {
  return h(
    'div',
    null,
    h('h1', null, 'Hello ', v('first_name', 'there')),
    h('a', { href: v('preferences_url') }, 'Preferences'),
  )
}

describe('React emails (rendered locally)', () => {
  it('renders a component to HTML and text', async () => {
    const out = await renderEmail(h(Welcome, { name: 'Ayşe' }))
    expect(out.html.startsWith('<!DOCTYPE html><html lang="en">')).toBe(true)
    expect(out.html).toContain('style="font-family:sans-serif"')
    expect(out.text).toBe(
      'Hi Ayşe\n\nThanks for joining & welcome.\n\nGet started (https://shop.example.com/start)',
    )
  })

  it('sends, stores templates and drafts broadcasts from React through the SDK', async () => {
    const a = await t.appWithKey('shop')
    const requests: { path: string; body: Record<string, unknown> }[] = []
    const mail = new Biramail(a.key, {
      baseUrl: 'http://biramail.test',
      fetch: ((input: string | URL | Request, init?: RequestInit) => {
        requests.push({
          path: new URL(String(input)).pathname,
          body: JSON.parse(String(init?.body ?? '{}')),
        })
        return t.app.request(String(input), init)
      }) as typeof fetch,
    })

    const sent = await mail.emails.send({
      from: `Shop <hello@${DOMAIN}>`,
      to: 'ayse@example.com',
      subject: 'Welcome',
      react: h(Welcome, { name: 'Ayşe' }),
    })
    expect(sent.error).toBeNull()
    const body = requests[0]?.body ?? {}
    expect(body.react).toBeUndefined()
    expect(String(body.html)).toContain('<h1>Hi Ayşe</h1>')
    expect(String(body.text)).toContain('Get started (https://shop.example.com/start)')

    const pushed = await mail.templates.push({
      name: 'news',
      languages: { en: { subject: 'News for {{first_name|you}}', react: h(Newsletter) } },
    })
    expect(pushed.error).toBeNull()
    expect(pushed.data?.template.variables.map((x) => x.name).sort()).toEqual([
      'first_name',
      'preferences_url',
    ])
    // Pushing again replaces the content.
    expect(
      (await mail.templates.push({ name: 'news', subject: 'Again', react: h(Newsletter) })).error,
    ).toBeNull()

    await mail.contacts.create({ email: 'ayse@example.com', firstName: 'Ayşe' })
    const b = await mail.broadcasts.create({
      name: 'R',
      from: `Shop <news@${DOMAIN}>`,
      subject: 'Hi',
      react: h(Newsletter),
    })
    expect(b.error).toBeNull()
    const preview = await mail.broadcasts.preview(b.data?.broadcast.id ?? '', 'ayse@example.com')
    expect(preview.data?.html).toContain('Hello Ayşe')
    expect(preview.data?.html).not.toContain('{{preferences_url}}')
  })
})
