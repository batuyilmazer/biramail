import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PUBLIC_BODY_BYTES, TLS_REPORT_BODY_BYTES } from '../src/middleware/body-limits.js'
import { ADMIN_TOKEN, setupTestApp } from './helpers.js'

let t: Awaited<ReturnType<typeof setupTestApp>>
beforeAll(async () => {
  t = await setupTestApp()
})
beforeEach(() => t.reset())
afterAll(() => t.close())

/** A body without Content-Length; counts how much the server pulled. */
function chunked(total: number) {
  const seen = { bytes: 0 }
  const chunk = new Uint8Array(16 * 1024).fill(0x78)
  const body = new ReadableStream<Uint8Array>({
    pull(ctrl) {
      if (seen.bytes >= total) return ctrl.close()
      seen.bytes += chunk.length
      ctrl.enqueue(chunk)
    },
  })
  return { body, seen }
}

describe('request body limits', () => {
  it.each([
    '/oauth/register',
    '/oauth/token',
    '/oauth/revoke',
    '/console/login/admin',
    '/console/login/email',
    '/console/oauth',
    '/v1/signup',
    '/s/00000000-0000-4000-8000-000000000000',
    '/p/token',
    '/unsubscribe/token',
    '/autodiscover/autodiscover.xml',
    '/no-such-route',
  ])('stops reading a large body on public %s', async (path) => {
    const { body, seen } = chunked(4 * 1024 * 1024)
    const res = await t.app.request(path, { method: 'POST', body, duplex: 'half' } as RequestInit)
    expect(res.status).toBe(413)
    expect(seen.bytes).toBeLessThan(PUBLIC_BODY_BYTES * 2)
    const announced = await t.app.request(path, {
      method: 'POST',
      headers: { 'content-length': String(PUBLIC_BODY_BYTES + 1) },
      body: 'x',
    })
    expect(announced.status).toBe(413)
  })

  it('gives TLS reports 1 MiB', async () => {
    const { body, seen } = chunked(8 * 1024 * 1024)
    const res = await t.app.request('/tlsrpt', {
      method: 'POST',
      body,
      duplex: 'half',
    } as RequestInit)
    expect(res.status).toBe(413)
    expect(seen.bytes).toBeLessThan(TLS_REPORT_BODY_BYTES * 2)
  })

  it('keeps larger bodies working on authenticated routes', async () => {
    const { key } = await t.appWithKey('shop')
    const res = await t.request('POST', '/v1/templates', {
      token: key,
      body: { name: 'big', subject: 's', html: `<p>${'x'.repeat(100 * 1024)}</p>` },
    })
    expect(res.status).not.toBe(413)
    const huge = await t.request('POST', '/v1/templates', {
      token: key,
      raw: '{}',
      contentType: 'application/json',
      headers: { 'content-length': String(1024 ** 3) },
    })
    expect(huge.status).toBe(413)
  })
})

describe('authenticated bodies without a length', () => {
  it('stops reading at the ceiling and passes smaller ones', async () => {
    const { key } = await t.appWithKey('shop')
    const post = (body: ReadableStream, token: string) =>
      t.app.request('/v1/templates', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body,
        duplex: 'half',
      } as RequestInit)
    const large = chunked(32 * 1024 * 1024)
    expect((await post(large.body, key)).status).toBe(413)
    expect(large.seen.bytes).toBeLessThan(5 * 1024 * 1024)

    const stranger = chunked(32 * 1024 * 1024)
    expect((await post(stranger.body, 'bm_wrong')).status).toBe(401)
    expect(stranger.seen.bytes).toBeLessThan(256 * 1024)

    const small = new Response(JSON.stringify({ name: 'small', subject: 's', html: '<p>x</p>' }))
      .body as ReadableStream
    expect((await post(small, key)).status).toBe(201)
  })
})

describe('strict transport security', () => {
  it('is sent over HTTPS only', async () => {
    const https = await t.app.request('/health', { headers: { 'x-forwarded-proto': 'https' } })
    expect(https.headers.get('strict-transport-security')).toBe('max-age=31536000')
    const http = await t.app.request('/health')
    expect(http.headers.get('strict-transport-security')).toBeNull()
  })
})

describe('console form posts', () => {
  const login = (headers: Record<string, string>) =>
    t.app.request('https://api.mail.example.test/console/login/admin', {
      method: 'POST',
      headers: {
        host: 'api.mail.example.test',
        'content-type': 'application/x-www-form-urlencoded',
        ...headers,
      },
      body: new URLSearchParams({ token: ADMIN_TOKEN }).toString(),
    })

  it('accepts our own pages and clients that are not browsers', async () => {
    expect((await login({})).status).toBe(302)
    expect((await login({ 'sec-fetch-site': 'same-origin', origin: 'null' })).status).toBe(302)
    expect((await login({ origin: 'https://api.mail.example.test' })).status).toBe(302)
  })

  it('refuses sibling subdomains, other sites and opaque origins', async () => {
    expect((await login({ 'sec-fetch-site': 'same-site' })).status).toBe(403)
    expect((await login({ 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await login({ origin: 'https://other.mail.example.test' })).status).toBe(403)
    expect((await login({ origin: 'null' })).status).toBe(403)
  })

  it('refuses a consent posted from a sibling subdomain with a valid session', async () => {
    const cookie = ((await login({})).headers.get('set-cookie') ?? '').split(';')[0] ?? ''
    const res = await t.app.request('/console/oauth', {
      method: 'POST',
      headers: {
        cookie,
        origin: 'https://other.example.test',
        'sec-fetch-site': 'same-site',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: 'decision=allow',
    })
    expect(res.status).toBe(403)
  })
})
