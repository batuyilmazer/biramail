import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Content-addressed storage for raw messages and other binary data. Blob id = SHA-256 hex. */
export interface BlobStore {
  put(data: Uint8Array): Promise<string>
  get(id: string): Promise<Buffer | null>
}

/** A stored blob as maintenance sees it. `id` is null for a leftover temp file. */
export interface StoredBlob {
  id: string | null
  path: string
  mtimeMs: number
}

/** A blob store that can enumerate and delete its blobs (for garbage collection). */
export interface CollectableBlobStore extends BlobStore {
  list(): AsyncIterable<StoredBlob>
  remove(blob: StoredBlob): Promise<void>
}

export const isCollectable = (b: BlobStore): b is CollectableBlobStore =>
  typeof (b as Partial<CollectableBlobStore>).list === 'function' &&
  typeof (b as Partial<CollectableBlobStore>).remove === 'function'

const BLOB_ID = /^[0-9a-f]{64}$/

/**
 * Blobs on the local filesystem under `<root>/<id[0:2]>/<id[2:4]>/<id>`. Writes are atomic
 * (temp file + rename) and identical content is stored once.
 */
export class FsBlobStore implements CollectableBlobStore {
  constructor(private readonly root: string) {}

  private path(id: string) {
    return join(this.root, id.slice(0, 2), id.slice(2, 4), id)
  }

  async put(data: Uint8Array): Promise<string> {
    const id = createHash('sha256').update(data).digest('hex')
    const target = this.path(id)
    const exists = await stat(target).then(
      () => true,
      () => false,
    )
    if (exists) {
      // Refresh the time so garbage collection's grace period covers a blob that was
      // unreferenced and is about to be referenced again.
      const now = new Date()
      await utimes(target, now, now).catch(() => {})
      return id
    }
    await mkdir(join(this.root, id.slice(0, 2), id.slice(2, 4)), { recursive: true })
    const tmp = `${target}.${randomBytes(6).toString('hex')}.tmp`
    await writeFile(tmp, data, { flag: 'wx' })
    await rename(tmp, target)
    return id
  }

  async get(id: string): Promise<Buffer | null> {
    if (!BLOB_ID.test(id)) return null
    try {
      return await readFile(this.path(id))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
  }

  async *list(): AsyncIterable<StoredBlob> {
    const dirs = async (dir: string) =>
      (await readdir(dir, { withFileTypes: true }).catch(() => []))
        .filter((e) => e.isDirectory() && /^[0-9a-f]{2}$/.test(e.name))
        .map((e) => e.name)
    for (const a of await dirs(this.root)) {
      for (const b of await dirs(join(this.root, a))) {
        const dir = join(this.root, a, b)
        for (const name of await readdir(dir).catch(() => [] as string[])) {
          const isBlob = BLOB_ID.test(name) && name.startsWith(a + b)
          if (!isBlob && !name.endsWith('.tmp')) continue
          const path = join(dir, name)
          const info = await stat(path).catch(() => null)
          if (!info?.isFile()) continue
          yield { id: isBlob ? name : null, path, mtimeMs: info.mtimeMs }
        }
      }
    }
  }

  async remove(blob: StoredBlob): Promise<void> {
    // Only paths list() produced: a blob or a temp file inside the store.
    const expected = blob.id ? this.path(blob.id) : blob.path
    if (blob.path !== expected || !blob.path.startsWith(this.root)) return
    await unlink(blob.path).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err
    })
  }
}
