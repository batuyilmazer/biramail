import type { DomainResolver } from '../services/domains.js'
import { baseDomain } from './base-domain.js'

/** What live DNS says about an app's <slug>.<base> mail domain. */
export interface SubdomainDns {
  /** MX hosts found for the name. */
  mx: string[]
  /** An MX points to this server, so mail (and bounces) reach us. */
  receives: boolean
  /** A TXT v=spf1 record is published for the name. */
  spf: boolean
  /** The name has its own A/AAAA/CNAME record (that hides the *.base wildcard). */
  own_records: boolean
  warning: string | null
}

const host = (h: string) => h.toLowerCase().replace(/\.$/, '')

/**
 * Checks a sub-domain of the base domain in live DNS. A wildcard (`*.base MX/TXT`) does not
 * cover a name that has any record of its own (RFC 4592), for example an A record for a
 * website on `<slug>.base`: such a name needs its own MX and SPF.
 */
export async function probeSubdomain(
  name: string,
  mxHost: string,
  resolver: DomainResolver,
): Promise<SubdomainDns> {
  const [mx, txt, addresses] = await Promise.all([
    resolver.resolveMx(name).catch(() => []),
    resolver.resolveTxt(name).catch(() => [] as string[][]),
    resolver.resolveAddresses?.(name).catch(() => []) ?? Promise.resolve([] as string[]),
  ])
  const hosts = mx.map((m) => host(m.exchange))
  const receives = hosts.includes(host(mxHost))
  const spf = txt.some((parts) => parts.join('').toLowerCase().startsWith('v=spf1'))
  const own = addresses.length > 0
  const base = baseDomain()
  let warning: string | null = null
  if (!receives && own) {
    warning =
      `${name} has its own DNS record (A, AAAA or CNAME), so the *.${base} wildcard MX/SPF ` +
      `does not apply to it. Sending works (DKIM is signed for ${base}), but replies and ` +
      `bounces do not reach the app. Add MX ${mxHost} (priority 10) and TXT "v=spf1 mx ~all" ` +
      `for ${name}, or send from a claimed @${base} address (base_domain_access + claim_address).`
  } else if (!receives) {
    warning =
      `No MX record of ${name} points to ${mxHost}. Publish the wildcard records ` +
      `(*.${base} MX and SPF) or MX/SPF for ${name}.`
  } else if (!spf) {
    warning = `${name} has no SPF record; add TXT "v=spf1 mx ~all".`
  }
  return { mx: hosts, receives, spf, own_records: own, warning }
}
