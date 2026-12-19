import { gunzipSync, inflateRawSync } from 'node:zlib'

/** Largest report we unpack; aggregate reports are small, so more is a zip bomb. */
export const MAX_UNPACKED_BYTES = 20 * 1024 * 1024

const isGzip = (b: Buffer) => b[0] === 0x1f && b[1] === 0x8b
const isZip = (b: Buffer) => b.readUInt32LE(0) === 0x04034b50

/**
 * The first file of a ZIP archive (DMARC reporters send one XML file per archive). Reads the
 * central directory, so sizes are right even when the local header uses a data descriptor.
 */
export function firstZipEntry(zip: Buffer): Buffer {
  // End of central directory: signature 0x06054b50, searched from the end (comment ≤ 64 KiB).
  let eocd = -1
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65_535); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('zip: no end of central directory')
  const cd = zip.readUInt32LE(eocd + 16)
  if (zip.readUInt32LE(cd) !== 0x02014b50) throw new Error('zip: bad central directory')
  const method = zip.readUInt16LE(cd + 10)
  const compressed = zip.readUInt32LE(cd + 20)
  const size = zip.readUInt32LE(cd + 24)
  const local = zip.readUInt32LE(cd + 42)
  if (size > MAX_UNPACKED_BYTES) throw new Error('zip: entry too large')
  if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error('zip: bad local header')
  const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
  const data = zip.subarray(start, start + compressed)
  if (method === 0) return Buffer.from(data)
  if (method === 8) return inflateRawSync(data, { maxOutputLength: MAX_UNPACKED_BYTES })
  throw new Error(`zip: unsupported compression ${method}`)
}

/** A report attachment as plain bytes: gzip and zip are unpacked, anything else is returned. */
export function unpackReport(body: Buffer): Buffer {
  if (body.length >= 4 && isZip(body)) return firstZipEntry(body)
  if (isGzip(body)) return gunzipSync(body, { maxOutputLength: MAX_UNPACKED_BYTES })
  return body
}
