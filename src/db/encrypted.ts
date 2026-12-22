import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { customType } from 'drizzle-orm/pg-core'

/** Marks an encrypted value; values without it are clear text from before the key was set. */
export const ENCRYPTED_PREFIX = 'enc:v1:'

let dataKey: Buffer | null = null

/** Sets the key (DATA_ENCRYPTION_KEY); without one, secrets are stored as before. */
export function setDataKey(secret: string | undefined) {
  dataKey = secret ? createHash('sha256').update(`data-key:${secret}`).digest() : null
}

/** `enc:v1:<base64url(iv | tag | ciphertext)>`, AES-256-GCM. */
export function encryptSecret(value: string): string {
  if (!dataKey) return value
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', dataKey, iv)
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return ENCRYPTED_PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')
}

export function decryptSecret(stored: string): string {
  if (!stored.startsWith(ENCRYPTED_PREFIX)) return stored
  if (!dataKey) throw new Error('The database holds encrypted secrets: set DATA_ENCRYPTION_KEY')
  const raw = Buffer.from(stored.slice(ENCRYPTED_PREFIX.length), 'base64url')
  const decipher = createDecipheriv('aes-256-gcm', dataKey, raw.subarray(0, 12), {
    authTagLength: 16,
  })
  decipher.setAuthTag(raw.subarray(12, 28))
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
}

/** A text column whose values are encrypted when a data key is set. Not searchable by value. */
export const encryptedText = customType<{ data: string; driverData: string }>({
  dataType: () => 'text',
  toDriver: encryptSecret,
  fromDriver: decryptSecret,
})
