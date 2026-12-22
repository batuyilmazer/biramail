import { and, desc, eq, gte, type SQL, sql } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { dmarcReports, tlsReports } from '../db/schema.js'
import { baseDomain } from '../lib/base-domain.js'
import type { TlsReportSummary } from '../protocols/mta-sts.js'
import { type DmarcReport, dmarcTotals } from '../reports/dmarc.js'
import { appForDomain } from './domains.js'

/** A report covers one day and one domain; real ones hold a handful of policies. */
const MAX_TLS_POLICIES = 100

const date = (s: string) => {
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d
}

/** Stores DMARC aggregate and TLS reports and answers the panel's report screens. */
export class ReportService {
  constructor(private readonly db: Db) {}

  /** Whether mail of the domain is handled here; anyone can send reports about any domain. */
  async covers(domain: string): Promise<boolean> {
    const d = domain.toLowerCase().replace(/\.$/, '')
    return d === baseDomain() || (await appForDomain(this.db, d)) !== null
  }

  /** The report with only the policies of our domains, or null when none is ours. */
  async ownPolicies(r: TlsReportSummary): Promise<TlsReportSummary | null> {
    const own = new Set<string>()
    for (const domain of new Set(r.policies.slice(0, MAX_TLS_POLICIES).map((p) => p.domain))) {
      if (await this.covers(domain)) own.add(domain)
    }
    return own.size === 0
      ? null
      : { ...r, policies: r.policies.slice(0, MAX_TLS_POLICIES).filter((p) => own.has(p.domain)) }
  }

  /** Saves a report; a report sent twice (same organization and id) is stored once. */
  async saveDmarc(r: DmarcReport): Promise<boolean> {
    const { pass, fail } = dmarcTotals(r.records)
    const rows = await this.db
      .insert(dmarcReports)
      .values({
        organization: r.organization,
        reportId: r.reportId,
        domain: r.domain,
        beginAt: r.begin,
        endAt: r.end,
        policy: r.policy,
        records: r.records,
        passCount: pass,
        failCount: fail,
      })
      .onConflictDoNothing()
      .returning({ id: dmarcReports.id })
    return rows.length > 0
  }

  async saveTls(r: TlsReportSummary, via: string): Promise<boolean> {
    const rows = await this.db
      .insert(tlsReports)
      .values({
        organization: r.organization,
        reportId: r.reportId,
        beginAt: date(r.start),
        endAt: date(r.end),
        policies: r.policies as unknown as Record<string, unknown>[],
        successCount: r.policies.reduce((n, p) => n + p.success, 0),
        failureCount: r.policies.reduce((n, p) => n + p.failure, 0),
        via,
      })
      .onConflictDoNothing()
      .returning({ id: tlsReports.id })
    return rows.length > 0
  }

  /**
   * DMARC view for the last `days`: per domain totals, sending sources (IP, result) summed over
   * every report, and the reports themselves (without their rows).
   */
  async dmarcSummary(opts: { days: number; domain?: string }) {
    const since = new Date(Date.now() - opts.days * 86_400_000)
    const where: SQL[] = [gte(dmarcReports.endAt, since)]
    if (opts.domain) where.push(eq(dmarcReports.domain, opts.domain))
    const filter = and(...where)
    const [domains, sources, reports] = await Promise.all([
      this.db
        .select({
          domain: dmarcReports.domain,
          reports: sql<number>`count(*)::int`,
          pass: sql<number>`sum(${dmarcReports.passCount})::int`,
          fail: sql<number>`sum(${dmarcReports.failCount})::int`,
        })
        .from(dmarcReports)
        .where(filter)
        .groupBy(dmarcReports.domain)
        .orderBy(dmarcReports.domain),
      this.db.execute<{
        source_ip: string
        header_from: string
        dkim: string
        spf: string
        disposition: string
        count: number
        reporters: string[]
      }>(sql`
        select r->>'sourceIp' as source_ip, r->>'headerFrom' as header_from, r->>'dkim' as dkim,
          r->>'spf' as spf, r->>'disposition' as disposition,
          sum((r->>'count')::int)::int as count,
          array_agg(distinct ${dmarcReports.organization}) as reporters
        from ${dmarcReports}, jsonb_array_elements(${dmarcReports.records}) r
        where ${filter}
        group by 1, 2, 3, 4, 5
        order by (r->>'dkim' = 'pass' or r->>'spf' = 'pass'), count desc
        limit 200`),
      this.db
        .select({
          id: dmarcReports.id,
          organization: dmarcReports.organization,
          report_id: dmarcReports.reportId,
          domain: dmarcReports.domain,
          begin_at: dmarcReports.beginAt,
          end_at: dmarcReports.endAt,
          policy: dmarcReports.policy,
          pass: dmarcReports.passCount,
          fail: dmarcReports.failCount,
          received_at: dmarcReports.receivedAt,
        })
        .from(dmarcReports)
        .where(filter)
        .orderBy(desc(dmarcReports.endAt))
        .limit(200),
    ])
    return { days: opts.days, domains, sources: [...sources], reports }
  }

  async dmarcReport(id: string) {
    const [r] = await this.db.select().from(dmarcReports).where(eq(dmarcReports.id, id))
    return r ?? null
  }

  async tlsList(opts: { days: number }) {
    const since = new Date(Date.now() - opts.days * 86_400_000)
    return this.db
      .select()
      .from(tlsReports)
      .where(gte(tlsReports.receivedAt, since))
      .orderBy(desc(tlsReports.receivedAt))
      .limit(200)
  }
}
