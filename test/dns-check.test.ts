import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { probeSubdomain } from '../src/lib/dns-check.js'
import type { DomainResolver } from '../src/services/domains.js'
import { ADMIN_TOKEN, setupTestApp } from './helpers.js'

const notFound = () => Promise.reject(Object.assign(new Error('nx'), { code: 'ENOTFOUND' }))
// *.base has wildcard MX/SPF; "site" has its own A record, which hides the wildcard.
const resolver: DomainResolver = {
  resolveMx: (name) =>
    name.startsWith('site.')
      ? notFound()
      : Promise.resolve([{ exchange: 'mx.test.', priority: 10 }]),
  resolveTxt: (name) =>
    name.startsWith('site.') ? notFound() : Promise.resolve([['v=spf1 mx ~all']]),
  resolveAddresses: (name) => Promise.resolve(name.startsWith('site.') ? ['203.0.113.7'] : []),
}

describe('sub-domain DNS check', () => {
  it('sees that an own A record hides the wildcard', async () => {
    const site = await probeSubdomain('site.example.com', 'mx.test', resolver)
    expect(site).toMatchObject({ receives: false, own_records: true, spf: false })
    expect(site.warning).toContain('MX mx.test')
    const shop = await probeSubdomain('shop.example.com', 'mx.test', resolver)
    expect(shop).toMatchObject({ receives: true, spf: true, own_records: false, warning: null })
  })

  describe('routes', () => {
    let t: Awaited<ReturnType<typeof setupTestApp>>
    beforeAll(async () => {
      t = await setupTestApp({ resolver })
    })
    beforeEach(() => t.reset())
    afterAll(() => t.close())

    it('warns in the slug check and the DNS view', async () => {
      const slug = await t.request('GET', '/admin/setup/slug?slug=site', { token: ADMIN_TOKEN })
      const body = await slug.json()
      expect(body.dns).toMatchObject({ own_records: true, receives: false })
      const { app } = await t.appWithKey('site')
      const dns = await (
        await t.request('GET', `/admin/apps/${app.id}/dns`, { token: ADMIN_TOKEN })
      ).json()
      expect(dns.live?.warning ?? '').toContain('own DNS record')
    })
  })
})
