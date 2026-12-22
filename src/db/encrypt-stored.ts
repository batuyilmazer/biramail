import { eq, not, sql } from 'drizzle-orm'
import type { Db } from './client.js'
import { ENCRYPTED_PREFIX } from './encrypted.js'
import { dkimKeys, webhooks } from './schema.js'

/**
 * Encrypts DKIM keys and webhook secrets stored in clear text before DATA_ENCRYPTION_KEY was
 * set, and reads every encrypted one, so a wrong or missing key stops the start instead of
 * the next delivery. Returns how many were encrypted.
 */
export async function encryptStoredSecrets(db: Db, hasKey: boolean): Promise<number> {
  return db.transaction(async (tx) => {
    // Reading decrypts: this throws when the key does not fit.
    await tx.select({ v: dkimKeys.privateKey }).from(dkimKeys)
    await tx.select({ v: webhooks.secret }).from(webhooks)
    if (!hasKey) return 0
    let n = 0
    const encrypted = `${ENCRYPTED_PREFIX}%`
    for (const k of await tx
      .select({ id: dkimKeys.id, v: dkimKeys.privateKey })
      .from(dkimKeys)
      .where(not(sql`${dkimKeys.privateKey} like ${encrypted}`))
      .for('update')) {
      await tx.update(dkimKeys).set({ privateKey: k.v }).where(eq(dkimKeys.id, k.id))
      n++
    }
    for (const w of await tx
      .select({ id: webhooks.id, v: webhooks.secret })
      .from(webhooks)
      .where(not(sql`${webhooks.secret} like ${encrypted}`))
      .for('update')) {
      await tx.update(webhooks).set({ secret: w.v }).where(eq(webhooks.id, w.id))
      n++
    }
    return n
  })
}
