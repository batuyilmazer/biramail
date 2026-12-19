import { Hono } from 'hono'
import { z } from 'zod'
import { ApiError } from '../../lib/errors.js'
import { parseWith } from '../../lib/validation.js'
import { WARMUP_TAG, WarmupReport, type WarmupService } from '../../services/warmup.js'
import type { AppEnv } from '../../types.js'

const BudgetQuery = z.object({ seeds: z.coerce.number().int().min(0).max(10_000).optional() })

/**
 * For the warm-up add-on, with the API key it sends seed mail with. Only the base domain app
 * may use it (the warm-up is for the server's IPs, not one tenant).
 * `GET /v1/warmup/budget?seeds=N`: how many seed mails may still go out today.
 * `POST /v1/warmup/reports`: per-seed inbox / spam counts of a day.
 */
export function v1WarmupRoutes(warmup: WarmupService, baseDomainApp: string | undefined) {
  return new Hono<AppEnv>()
    .use('*', async (c, next) => {
      if (!baseDomainApp || c.var.app.slug !== baseDomainApp) {
        throw new ApiError(403, 'forbidden', 'Only the base domain app can use the warm-up API')
      }
      await next()
    })
    .get('/budget', async (c) => {
      const q = parseWith(BudgetQuery, c.req.query())
      const { settings, budget } = await warmup.budget({ seeds: q.seeds })
      return c.json({
        ...budget,
        seeding_enabled: settings.seedingEnabled,
        per_seed_cap: settings.perSeedCap,
        tapered: !!settings.taperedAt,
        tag: { name: WARMUP_TAG, value: 'seed' },
        recompute_after_seconds: 3600,
      })
    })
    .post('/reports', async (c) => {
      const body = parseWith(WarmupReport, await c.req.json().catch(() => null))
      return c.json({ stored: await warmup.report(body) })
    })
}
