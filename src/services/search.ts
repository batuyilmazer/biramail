import { type SQL, sql } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { messageSearch, messages } from '../db/schema.js'
import type { Logger } from '../lib/logger.js'
import type { BlobStore } from '../store/blobs.js'
import { type ParsedMessage, parseMessage } from '../store/parse.js'

/** Characters of body text kept for search per message. */
const MAX_SEARCH_TEXT = 100_000

/** Rough HTML to text, for messages without a text part. */
function htmlText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
}

/** The text a message is found by: body (text, else HTML as text) and attachment names. */
export function searchTextOf(p: Pick<ParsedMessage, 'text' | 'html' | 'attachments'>): string {
  const body = p.text ?? (p.html ? htmlText(p.html) : '')
  const names = p.attachments.map((a) => a.filename ?? '').filter(Boolean)
  return [body, ...names].join(' ').replace(/\s+/g, ' ').trim().slice(0, MAX_SEARCH_TEXT)
}

/**
 * A prefix query from what a user typed: every word must appear, each as a word prefix
 * (`fatu` finds `fatura`). Null when the input has no letters or digits.
 */
export function prefixQuery(input: string): string | null {
  const words = (input.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 12)
  return words.length ? words.map((w) => `${w}:*`).join(' & ') : null
}

/**
 * SQL condition: the message body matches `input` (full-text, word prefixes). Messages not
 * indexed yet fall back to their preview.
 */
export function bodyMatches(input: string): SQL {
  const q = prefixQuery(input)
  const like = `%${input.replace(/[\\%_]/g, (m) => `\\${m}`)}%`
  if (!q) return sql`${messages.preview} ilike ${like}`
  return sql`(exists (select 1 from ${messageSearch} s where s.message_id = ${messages.id}
    and to_tsvector('simple', s.body) @@ to_tsquery('simple', ${q}))
    or (not exists (select 1 from ${messageSearch} s where s.message_id = ${messages.id})
      and ${messages.preview} ilike ${like}))`
}

/** Saves the searchable text of a message (replacing an older one). */
export async function indexMessage(
  db: Pick<Db, 'insert'>,
  messageId: string,
  parsed: Pick<ParsedMessage, 'text' | 'html' | 'attachments'>,
): Promise<void> {
  const body = searchTextOf(parsed)
  await db
    .insert(messageSearch)
    .values({ messageId, body })
    .onConflictDoUpdate({ target: messageSearch.messageId, set: { body } })
}

/**
 * Indexes messages stored before full-text search existed (and copies made without an index
 * row): a few at a time, until none are left.
 */
export class SearchBackfill {
  private stopped = false

  constructor(
    private readonly db: Db,
    private readonly blobs: BlobStore,
    private readonly logger: Logger,
  ) {}

  /** One batch; returns how many messages it indexed. */
  async batch(size = 100): Promise<number> {
    const rows = await this.db.execute<{ id: string; blob_id: string }>(sql`
      select m.id, m.blob_id from ${messages} m
      where not exists (select 1 from ${messageSearch} s where s.message_id = m.id)
      order by m.received_at desc
      limit ${size}`)
    for (const r of rows) {
      const raw = await this.blobs.get(r.blob_id)
      const parsed = raw ? await parseMessage(raw).catch(() => null) : null
      await indexMessage(this.db, r.id, parsed ?? { text: '', html: null, attachments: [] }).catch(
        // The message was deleted meanwhile (foreign key): nothing to index.
        () => {},
      )
    }
    return rows.length
  }

  /** Runs batches in the background, pausing between them; logs the total at the end. */
  start(pauseMs = 2_000): void {
    const run = async () => {
      let total = 0
      for (;;) {
        if (this.stopped) return
        const n = await this.batch()
        total += n
        if (n === 0) break
        await new Promise((r) => setTimeout(r, pauseMs).unref())
      }
      if (total > 0) this.logger.info('search index backfilled', { messages: total })
    }
    void run().catch((err) => this.logger.error('search backfill failed', { error: String(err) }))
  }

  stop(): void {
    this.stopped = true
  }
}
