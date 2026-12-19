import { XMLParser } from 'fast-xml-parser'
import { unpackReport } from './unpack.js'

/** One row of an aggregate report: mail from one source IP with one outcome. */
export interface DmarcRecord {
  sourceIp: string
  count: number
  disposition: string
  /** DMARC-aligned results the reporter evaluated. */
  dkim: string
  spf: string
  headerFrom: string
}

/** A DMARC aggregate report (RFC 7489 appendix C). */
export interface DmarcReport {
  organization: string
  reportId: string
  domain: string
  begin: Date
  end: Date
  policy: { p: string; sp?: string; pct?: number; adkim?: string; aspf?: string }
  records: DmarcRecord[]
}

const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  isArray: (name) => name === 'record',
})

const str = (v: unknown) => (v === undefined || v === null ? '' : String(v).trim())
const epoch = (v: unknown) => {
  const n = Number(str(v))
  if (!Number.isFinite(n) || n <= 0) throw new Error('dmarc: bad date range')
  return new Date(n * 1000)
}

/** Parses an aggregate report: XML, gzip or zip. Throws when it is not one. */
export function parseDmarcReport(body: Buffer): DmarcReport {
  const xml = unpackReport(body).toString('utf8')
  // biome-ignore lint/suspicious/noExplicitAny: shape is checked field by field below
  const doc = parser.parse(xml) as any
  const fb = doc?.feedback
  if (!fb || typeof fb !== 'object' || !fb.report_metadata || !fb.policy_published) {
    throw new Error('not a DMARC aggregate report')
  }
  const meta = fb.report_metadata
  const pol = fb.policy_published
  const records: DmarcRecord[] = (Array.isArray(fb.record) ? fb.record : [])
    .slice(0, 10_000)
    // biome-ignore lint/suspicious/noExplicitAny: see above
    .map((r: any) => ({
      sourceIp: str(r?.row?.source_ip),
      count: Math.max(0, Math.trunc(Number(str(r?.row?.count)) || 0)),
      disposition: str(r?.row?.policy_evaluated?.disposition) || 'none',
      dkim: str(r?.row?.policy_evaluated?.dkim) || 'fail',
      spf: str(r?.row?.policy_evaluated?.spf) || 'fail',
      headerFrom: str(r?.identifiers?.header_from).toLowerCase(),
    }))
  const pct = Number(str(pol.pct))
  return {
    organization: str(meta.org_name).slice(0, 200),
    reportId: str(meta.report_id).slice(0, 200),
    domain: str(pol.domain).toLowerCase(),
    begin: epoch(meta.date_range?.begin),
    end: epoch(meta.date_range?.end),
    policy: {
      p: str(pol.p) || 'none',
      ...(str(pol.sp) ? { sp: str(pol.sp) } : {}),
      ...(Number.isFinite(pct) && str(pol.pct) ? { pct } : {}),
      ...(str(pol.adkim) ? { adkim: str(pol.adkim) } : {}),
      ...(str(pol.aspf) ? { aspf: str(pol.aspf) } : {}),
    },
    records,
  }
}

/** Messages in the report that passed DMARC (aligned DKIM or SPF pass) and that did not. */
export function dmarcTotals(records: DmarcRecord[]) {
  let pass = 0
  let fail = 0
  for (const r of records) {
    if (r.dkim === 'pass' || r.spf === 'pass') pass += r.count
    else fail += r.count
  }
  return { pass, fail }
}
