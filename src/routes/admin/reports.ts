import { Hono } from 'hono'
import { z } from 'zod'
import { baseDomain } from '../../lib/base-domain.js'
import { ApiError } from '../../lib/errors.js'
import { DMARC_REPORT_LOCAL_PART } from '../../lib/local-part.js'
import { parseWith } from '../../lib/validation.js'
import type { ReportService } from '../../services/reports.js'

const DmarcQuery = z.object({
  days: z.coerce.number().int().min(1).max(366).default(30),
  domain: z.string().trim().toLowerCase().min(1).max(253).optional(),
})
const TlsQuery = z.object({ days: z.coerce.number().int().min(1).max(366).default(30) })

/**
 * The panel's "Reports" screen: `GET /admin/reports/dmarc` (per-domain totals, sending
 * sources, reports), `GET /admin/reports/dmarc/:id` (one report with its rows) and
 * `GET /admin/reports/tls`.
 */
export function adminReportRoutes(reports: ReportService) {
  return new Hono()
    .get('/dmarc', async (c) => {
      const base = baseDomain()
      return c.json({
        // Address to publish as rua= in DMARC records.
        rua: base ? `mailto:${DMARC_REPORT_LOCAL_PART}@${base}` : null,
        ...(await reports.dmarcSummary(parseWith(DmarcQuery, c.req.query()))),
      })
    })
    .get('/dmarc/:id', async (c) => {
      const r = await reports.dmarcReport(parseWith(z.uuid(), c.req.param('id')))
      if (!r) throw new ApiError(404, 'not_found', 'Report not found')
      return c.json({ report: r })
    })
    .get('/tls', async (c) =>
      c.json({ reports: await reports.tlsList(parseWith(TlsQuery, c.req.query())) }),
    )
}
