import { sql } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import {
  imapExpunged,
  imapExpungedFloors,
  jmapChangeFloors,
  jmapChanges,
  jmapUploads,
  messages,
  outboundMessages,
} from '../db/schema.js'
import type { Logger } from '../lib/logger.js'
import { type BlobStore, isCollectable, type StoredBlob } from '../store/blobs.js'

export interface MaintenanceOptions {
  /** Prune JMAP and IMAP change-log rows older than this many days. 0 keeps them. */
  changeRetentionDays: number
  /** Forget JMAP uploads after this many hours (RFC 8620 asks for at least one). */
  uploadRetentionHours: number
  /** Blobs newer than this are never collected, so a write that is still in flight is safe. */
  blobGraceHours: number
  logger: Logger
}

export interface MaintenanceResult {
  jmapChanges: number
  imapExpunged: number
  uploads: number
  blobs: { scanned: number; deleted: number; tempFiles: number; skipped?: string }
}

const BATCH = 5_000
const BLOB_BATCH = 500
const HOUR = 3_600_000

/**
 * Housekeeping that keeps the database and blob directory from growing forever: prunes the
 * JMAP change log and IMAP expunge log (keeping the newest row of each account/mailbox so
 * states never go backwards), forgets old JMAP uploads and deletes blobs nothing refers to.
 */
export class MaintenanceService {
  private timer: NodeJS.Timeout | null = null
  private running: Promise<MaintenanceResult> | null = null

  constructor(
    private readonly db: Db,
    private readonly blobs: BlobStore,
    private readonly opts: MaintenanceOptions,
  ) {}

  /** Runs once after `delayMs`, then every `intervalMs`. */
  start(intervalMs = 24 * HOUR, delayMs = 10 * 60_000) {
    const tick = () => {
      void this.run().catch((err) =>
        this.opts.logger.error('maintenance failed', { error: String(err) }),
      )
    }
    const first = setTimeout(() => {
      tick()
      this.timer = setInterval(tick, intervalMs)
      this.timer.unref()
    }, delayMs)
    first.unref()
    this.timer = first
  }

  stop() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  /** One full pass. Concurrent calls share the pass that is already running. */
  run(now = new Date()): Promise<MaintenanceResult> {
    if (!this.running) {
      this.running = this.pass(now).finally(() => {
        this.running = null
      })
    }
    return this.running
  }

  private async pass(now: Date): Promise<MaintenanceResult> {
    const { jmap, imap } = await this.pruneChangeLogs(now)
    const uploads = await this.pruneUploads(now)
    const blobs = await this.collectBlobs(now)
    const result = { jmapChanges: jmap, imapExpunged: imap, uploads, blobs }
    this.opts.logger.info('maintenance done', result)
    return result
  }

  async pruneChangeLogs(now = new Date()): Promise<{ jmap: number; imap: number }> {
    const days = this.opts.changeRetentionDays
    if (days <= 0) return { jmap: 0, imap: 0 }
    const cutoff = new Date(now.getTime() - days * 24 * HOUR)
    let jmap = 0
    for (;;) {
      // The newest row of each account and type stays: it is the current state.
      const rows = await this.db.execute<{ n: number }>(sql`
        with doomed as (
          select c.modseq, c.account_id, c.type from ${jmapChanges} c
          where c.created_at < ${cutoff.toISOString()}::timestamptz
            and c.modseq < (
              select max(m.modseq) from ${jmapChanges} m
              where m.account_id = c.account_id and m.type = c.type)
          limit ${BATCH}
        ), floors as (
          insert into ${jmapChangeFloors} (account_id, type, modseq)
          select account_id, type, max(modseq) from doomed group by account_id, type
          on conflict (account_id, type)
            do update set modseq = greatest(${jmapChangeFloors.modseq}, excluded.modseq)
        ), gone as (
          delete from ${jmapChanges} where modseq in (select modseq from doomed) returning 1
        )
        select count(*)::int as n from gone`)
      const n = Number(rows[0]?.n ?? 0)
      jmap += n
      if (n < BATCH) break
    }
    let imap = 0
    for (;;) {
      const rows = await this.db.execute<{ n: number }>(sql`
        with doomed as (
          select e.mailbox_id, e.uid, e.modseq from ${imapExpunged} e
          where e.created_at < ${cutoff.toISOString()}::timestamptz
            and e.modseq < (
              select max(x.modseq) from ${imapExpunged} x where x.mailbox_id = e.mailbox_id)
          limit ${BATCH}
        ), floors as (
          insert into ${imapExpungedFloors} (mailbox_id, modseq)
          select mailbox_id, max(modseq) from doomed group by mailbox_id
          on conflict (mailbox_id)
            do update set modseq = greatest(${imapExpungedFloors.modseq}, excluded.modseq)
        ), gone as (
          delete from ${imapExpunged} e using doomed d
          where e.mailbox_id = d.mailbox_id and e.uid = d.uid
          returning 1
        )
        select count(*)::int as n from gone`)
      const n = Number(rows[0]?.n ?? 0)
      imap += n
      if (n < BATCH) break
    }
    return { jmap, imap }
  }

  async pruneUploads(now = new Date()): Promise<number> {
    const hours = this.opts.uploadRetentionHours
    if (hours <= 0) return 0
    const cutoff = new Date(now.getTime() - hours * HOUR)
    const rows = await this.db.execute<{ n: number }>(sql`
      with gone as (delete from ${jmapUploads} where created_at < ${cutoff.toISOString()}::timestamptz returning 1)
      select count(*)::int as n from gone`)
    return Number(rows[0]?.n ?? 0)
  }

  /** Deletes blobs older than the grace period that no message, outbound mail or upload uses. */
  async collectBlobs(now = new Date()): Promise<MaintenanceResult['blobs']> {
    const out: MaintenanceResult['blobs'] = { scanned: 0, deleted: 0, tempFiles: 0 }
    const store = this.blobs
    if (!isCollectable(store)) return { ...out, skipped: 'store cannot list blobs' }
    // Guard against a blob directory paired with an empty or wrong database.
    const [counts] = await this.db.execute<{ n: number }>(sql`
      select ((select count(*) from ${messages}) + (select count(*) from ${outboundMessages}))::int as n`)
    if (Number(counts?.n ?? 0) === 0) return { ...out, skipped: 'database has no messages' }

    const before = now.getTime() - this.opts.blobGraceHours * HOUR
    let batch: StoredBlob[] = []
    const flush = async () => {
      if (batch.length === 0) return
      const ids = batch.map((b) => b.id as string)
      const used = await this.db.execute<{ id: string }>(sql`
        select ${messages.blobId} as id from ${messages} where ${messages.blobId} in ${ids}
        union select ${outboundMessages.blobId} from ${outboundMessages}
          where ${outboundMessages.blobId} in ${ids}
        union select ${jmapUploads.blobId} from ${jmapUploads} where ${jmapUploads.blobId} in ${ids}`)
      const keep = new Set(used.map((r) => r.id))
      for (const b of batch) {
        if (keep.has(b.id as string)) continue
        await store.remove(b)
        out.deleted++
      }
      batch = []
    }
    for await (const blob of store.list()) {
      if (blob.mtimeMs >= before) continue
      if (blob.id === null) {
        await store.remove(blob)
        out.tempFiles++
        continue
      }
      out.scanned++
      batch.push(blob)
      if (batch.length >= BLOB_BATCH) await flush()
    }
    await flush()
    return out
  }
}
