import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { imapExpunged, jmapChanges, jmapUploads, messageMailboxes } from '../src/db/schema.js'
import { silentLogger } from '../src/lib/logger.js'
import { MaintenanceService } from '../src/services/maintenance.js'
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

const mail = (subject: string) =>
  `From: veli@example.com\r\nTo: ali@shop.mail.example.test\r\nSubject: ${subject}\r\n\r\nselam\r\n`
const DAY = 24 * 3_600_000
const maintenance = () =>
  new MaintenanceService(t.db, t.blobs, {
    changeRetentionDays: 30,
    uploadRetentionHours: 24,
    blobGraceHours: 24,
    logger: silentLogger,
  })
const age = (days: number) => new Date(Date.now() - days * DAY)

describe('maintenance', () => {
  it('prunes the JMAP change log, keeps the state and refuses older states', async () => {
    const s = await jmapAccount(t)
    const state = async () => (await s.call('Email/get', { ids: [] }))[1].state as string
    const start = await state()
    await s.deliver(mail('bir'))
    const middle = await state()
    await s.deliver(mail('iki'))
    const current = await state()
    // Everything is old now.
    await t.db.update(jmapChanges).set({ createdAt: age(40) })

    const r = await maintenance().pruneChangeLogs()
    expect(r.jmap).toBeGreaterThan(0)
    expect(await state()).toBe(current) // the newest row survived

    const [, tooOld] = await s.call('Email/changes', { sinceState: start })
    expect(tooOld).toMatchObject({ type: 'cannotCalculateChanges' })
    const [name] = await s.call('Email/changes', { sinceState: middle })
    expect(name).toBe('error') // middle row was pruned as well
    const [, fresh] = await s.call('Email/changes', { sinceState: current })
    expect(fresh).toMatchObject({ created: [], updated: [], destroyed: [] })

    // New changes after pruning are reported normally.
    const third = await s.deliver(mail('üç'))
    const [, after] = await s.call('Email/changes', { sinceState: current })
    expect(after.created).toEqual([third.id])
  })

  it('keeps recent changes', async () => {
    const s = await jmapAccount(t)
    const start = (await s.call('Email/get', { ids: [] }))[1].state as string
    await s.deliver(mail('bir'))
    expect((await maintenance().pruneChangeLogs()).jmap).toBe(0)
    const [, ch] = await s.call('Email/changes', { sinceState: start })
    expect(ch.created).toHaveLength(1)
  })

  it('prunes the IMAP expunge log and falls back to every missing UID', async () => {
    const s = await jmapAccount(t)
    const ids = [] as string[]
    for (const n of ['1', '2', '3', '4']) ids.push((await s.deliver(mail(n))).id)
    for (const id of ids.slice(0, 3)) {
      await s.call('Email/set', { destroy: [id] })
    }
    const rows = await t.db.select().from(imapExpunged)
    expect(rows).toHaveLength(3)
    const box = rows[0]?.mailboxId as string
    await t.db.update(imapExpunged).set({ createdAt: age(40) })
    const r = await maintenance().pruneChangeLogs()
    expect(r.imap).toBe(2) // the newest stays for HIGHESTMODSEQ

    const { ImapStore } = await import('../src/imap/store.js')
    const { MessageStore } = await import('../src/services/messages.js')
    const store = new ImapStore(t.db, new MessageStore(t.db, t.blobs))
    expect(await store.vanishedSince(box, 0)).toEqual([1, 2, 3])
    const [left] = await t.db
      .select({ modseq: messageMailboxes.modseq })
      .from(messageMailboxes)
      .where(eq(messageMailboxes.mailboxId, box))
    // A client newer than the pruned part still gets the exact list (empty here).
    expect(await store.vanishedSince(box, Number(await store.highestModseq(box)))).toEqual([])
    expect(left).toBeDefined()
  })

  it('forgets old uploads and deletes blobs nothing uses', async () => {
    const s = await jmapAccount(t)
    const kept = await s.deliver(mail('bir'))
    const orphan = await t.blobs.put(Buffer.from('nobody uses me'))
    const upload = await t.blobs.put(Buffer.from('an old upload'))
    await t.db.insert(jmapUploads).values({
      accountId: s.account.id,
      blobId: upload,
      type: 'text/plain',
      size: 13,
      createdAt: age(2),
    })
    const fresh = await t.blobs.put(Buffer.from('just written'))
    const root = (t.blobs as unknown as { root: string }).root
    const path = (id: string) => join(root, id.slice(0, 2), id.slice(2, 4), id)
    const old = age(3)
    for (const id of [orphan, upload]) utimesSync(path(id), old, old)
    const [{ blob }] = (await t.db.execute(
      sql`select blob_id as blob from messages where id = ${kept.id}`,
    )) as unknown as [{ blob: string }]
    utimesSync(path(blob), old, old)
    mkdirSync(join(root, 'ab', 'cd'), { recursive: true })
    const tmp = join(root, 'ab', 'cd', 'x.tmp')
    writeFileSync(tmp, 'partial')
    utimesSync(tmp, old, old)

    const r = await maintenance().run()
    expect(r.uploads).toBe(1)
    expect(r.blobs).toMatchObject({ deleted: 2, tempFiles: 1 })
    expect(existsSync(path(orphan))).toBe(false)
    expect(existsSync(path(upload))).toBe(false)
    expect(existsSync(path(blob))).toBe(true)
    expect(existsSync(path(fresh))).toBe(true)
    expect(existsSync(tmp)).toBe(false)

    // Writing an existing blob again refreshes it, so the grace period protects it.
    utimesSync(path(blob), old, old)
    await t.blobs.put((await t.blobs.get(blob)) ?? Buffer.alloc(0))
    expect((await maintenance().collectBlobs()).deleted).toBe(0)
  })

  it('skips blob collection on an empty database', async () => {
    const orphan = await t.blobs.put(Buffer.from('alone'))
    const r = await maintenance().collectBlobs(new Date(Date.now() + 10 * DAY))
    expect(r.skipped).toBeDefined()
    expect(await t.blobs.get(orphan)).not.toBeNull()
  })
})
