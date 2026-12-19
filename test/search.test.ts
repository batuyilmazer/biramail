import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { messageSearch } from '../src/db/schema.js'
import { silentLogger } from '../src/lib/logger.js'
import { prefixQuery, SearchBackfill, searchTextOf } from '../src/services/search.js'
import { setupTestApp } from './helpers.js'
import { jmapAccount } from './jmap-helpers.js'

let t: Awaited<ReturnType<typeof setupTestApp>>
beforeAll(async () => {
  t = await setupTestApp()
})
beforeEach(async () => {
  await t.reset()
})
afterAll(async () => {
  await t.close()
})

const mail = (subject: string, body: string, type = 'text/plain') =>
  `From: veli@example.com\r\nTo: ali@shop.mail.example.test\r\nSubject: ${subject}\r\nContent-Type: ${type}; charset=utf-8\r\n\r\n${body}\r\n`
const filler = 'lorem ipsum '.repeat(40) // pushes the keyword out of the 256-char preview

describe('full-text search', () => {
  it('builds prefix queries and search text', () => {
    expect(prefixQuery('Fatura  ödeme!')).toBe('fatura:* & ödeme:*')
    expect(prefixQuery("' & | !")).toBeNull()
    expect(
      searchTextOf({
        text: null,
        html: '<p>Merhaba&nbsp;<b>dünya</b></p><style>x{}</style>',
        attachments: [
          { filename: 'fatura.pdf', contentType: 'application/pdf', size: 1, contentId: null },
        ],
      }),
    ).toBe('Merhaba dünya fatura.pdf')
  })

  it('finds words deep in the body over JMAP and REST', async () => {
    const s = await jmapAccount(t)
    const hit = await s.deliver(mail('Sipariş', `${filler} kargo takip numaranız 12345`))
    const html = await s.deliver(
      mail('Bülten', `<p>${filler}</p><p>Yılbaşı indirimi</p>`, 'text/html'),
    )
    await s.deliver(mail('Başka', `${filler} hiçbir şey`))

    const ids = async (filter: Record<string, unknown>) =>
      (await s.call('Email/query', { filter }))[1].ids as string[]
    expect(await ids({ body: 'takip' })).toEqual([hit.id])
    expect(await ids({ body: 'kar tak' })).toEqual([hit.id]) // word prefixes
    expect(await ids({ text: 'indirimi' })).toEqual([html.id])
    expect(await ids({ text: 'Sipariş' })).toEqual([hit.id]) // subject still counts
    expect(await ids({ body: 'yok-boyle-bir-sey' })).toEqual([])

    const rest = await t.request('GET', `/v1/accounts/${s.account.id}/messages?q=12345`, {
      token: s.key,
    })
    expect((await rest.json()).messages.map((m: { id: string }) => m.id)).toEqual([hit.id])
  })

  it('backfills messages stored without search text', async () => {
    const s = await jmapAccount(t)
    const m = await s.deliver(mail('Eski', `${filler} arşivdeki kelime`))
    await t.db.delete(messageSearch)
    const ids = async () =>
      (await s.call('Email/query', { filter: { body: 'arşivdeki' } }))[1].ids as string[]
    expect(await ids()).toEqual([]) // not indexed: preview only
    const backfill = new SearchBackfill(t.db, t.blobs, silentLogger)
    expect(await backfill.batch()).toBe(1)
    expect(await backfill.batch()).toBe(0)
    expect(await ids()).toEqual([m.id])
    const [row] = await t.db.execute<{ n: number }>(
      sql`select count(*)::int as n from message_search`,
    )
    expect(row?.n).toBe(1)
  })
})
