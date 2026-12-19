import { Hono } from 'hono'
import { parseWith } from '../../lib/validation.js'
import type { Throttle } from '../../outbound/throttle.js'
import { serializeSettings, WarmupPatch, type WarmupService } from '../../services/warmup.js'

/**
 * The panel's "IP warm-up" tab: `GET /admin/warmup` (settings, today's budget, real vs seed
 * mail, placement of the last days, paused receivers) and `PATCH /admin/warmup`.
 */
export function adminWarmupRoutes(warmup: WarmupService, throttle?: Throttle) {
  const status = async () => {
    const now = new Date()
    const [b, placement] = await Promise.all([warmup.budget({ now }), warmup.placement(21, now)])
    return {
      settings: serializeSettings(b.settings, now),
      budget: b.budget,
      attempts_24h: b.attempts,
      seeds: b.seeds,
      placement,
      // Per-process state of the delivery worker; null when this process does not deliver.
      pauses: throttle ? throttle.pauses(now) : null,
    }
  }
  return new Hono()
    .get('/', async (c) => c.json(await status()))
    .patch('/', async (c) => {
      await warmup.update(parseWith(WarmupPatch, await c.req.json().catch(() => null)))
      return c.json(await status())
    })
}
