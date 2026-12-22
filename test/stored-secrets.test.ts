import { sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { encryptStoredSecrets } from '../src/db/encrypt-stored.js'
import { decryptSecret, encryptSecret, setDataKey } from '../src/db/encrypted.js'
import { dkimKeys, webhooks } from '../src/db/schema.js'
import { setupTestApp } from './helpers.js'

let t: Awaited<ReturnType<typeof setupTestApp>>
beforeAll(async () => {
  t = await setupTestApp()
})
beforeEach(() => t.reset())
afterEach(() => setDataKey(undefined))
afterAll(() => t.close())

const KEY = 'k'.repeat(40)
const stored = async () => {
  const dkim = await t.db.execute<{ v: string }>(sql`select private_key as v from dkim_keys`)
  const hooks = await t.db.execute<{ v: string }>(sql`select secret as v from webhooks`)
  return { dkim: dkim.map((r) => r.v), hooks: hooks.map((r) => r.v) }
}

describe('secrets at rest', () => {
  it('encrypts with a fresh nonce and detects changes', () => {
    setDataKey(KEY)
    const a = encryptSecret('hello')
    expect(a).toMatch(/^enc:v1:/)
    expect(encryptSecret('hello')).not.toBe(a)
    expect(decryptSecret(a)).toBe('hello')
    expect(decryptSecret('clear')).toBe('clear')
    expect(() => decryptSecret(`${a.slice(0, -4)}AAAA`)).toThrow()
    setDataKey('z'.repeat(40))
    expect(() => decryptSecret(a)).toThrow()
  })

  it('encrypts existing rows once and refuses to start without the key', async () => {
    const { app, key } = await t.appWithKey('shop')
    await t.db.insert(dkimKeys).values({
      appId: app.id,
      domain: 'shop.mail.example.test',
      selector: 's1',
      privateKey: 'PEM',
      publicKey: 'PUB',
    })
    const made = await t.request('POST', '/v1/webhooks', {
      token: key,
      body: { url: 'https://hooks.example.com/x', events: ['email.sent'] },
    })
    expect(made.status).toBe(201)
    const secret = (await made.json()).secret as string
    expect((await stored()).hooks).toEqual([secret])
    expect(await encryptStoredSecrets(t.db, false)).toBe(0)

    setDataKey(KEY)
    expect(await encryptStoredSecrets(t.db, true)).toBe(2)
    expect(await encryptStoredSecrets(t.db, true)).toBe(0)
    const raw = await stored()
    for (const v of [...raw.dkim, ...raw.hooks]) expect(v).toMatch(/^enc:v1:/)
    expect((await t.db.select().from(webhooks))[0]).toMatchObject({ appId: app.id, secret })
    expect((await t.db.select().from(dkimKeys))[0]?.privateKey).toBe('PEM')

    setDataKey(undefined)
    await expect(encryptStoredSecrets(t.db, false)).rejects.toThrow(/DATA_ENCRYPTION_KEY/)
  })
})
