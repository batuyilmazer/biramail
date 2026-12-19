import type { AddressInfo } from 'node:net'
import { crc32, deflateRawSync, gzipSync } from 'node:zlib'
import nodemailer from 'nodemailer'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { silentLogger } from '../src/lib/logger.js'
import { dmarcTotals, parseDmarcReport } from '../src/reports/dmarc.js'
import { firstZipEntry } from '../src/reports/unpack.js'
import { AccountService } from '../src/services/accounts.js'
import { MessageStore } from '../src/services/messages.js'
import { ReportService } from '../src/services/reports.js'
import { createInboundSmtp } from '../src/smtp/inbound.js'
import { setupTestApp } from './helpers.js'

let t: Awaited<ReturnType<typeof setupTestApp>>
beforeAll(async () => {
  t = await setupTestApp()
})
beforeEach(async () => {
  await t.reset()
})
afterAll(async () => {
  await t.close()
})

const now = Math.floor(Date.now() / 1000)
const xml = (id = 'g-1') => `<?xml version="1.0" encoding="UTF-8" ?>
<feedback>
  <report_metadata>
    <org_name>google.com</org_name>
    <email>noreply-dmarc-support@google.com</email>
    <report_id>${id}</report_id>
    <date_range><begin>${now - 86400}</begin><end>${now}</end></date_range>
  </report_metadata>
  <policy_published>
    <domain>mail.example.test</domain><adkim>r</adkim><aspf>r</aspf><p>none</p><sp>none</sp><pct>100</pct>
  </policy_published>
  <record>
    <row><source_ip>178.105.247.37</source_ip><count>12</count>
      <policy_evaluated><disposition>none</disposition><dkim>pass</dkim><spf>pass</spf></policy_evaluated>
    </row>
    <identifiers><header_from>mail.example.test</header_from></identifiers>
    <auth_results><dkim><domain>mail.example.test</domain><result>pass</result></dkim></auth_results>
  </record>
  <record>
    <row><source_ip>203.0.113.9</source_ip><count>3</count>
      <policy_evaluated><disposition>none</disposition><dkim>fail</dkim><spf>fail</spf></policy_evaluated>
    </row>
    <identifiers><header_from>Mail.Example.Test</header_from></identifiers>
  </record>
</feedback>`

/** A one-file ZIP archive (deflate), as Microsoft and Google send them. */
function zip(name: string, data: Buffer): Buffer {
  const body = deflateRawSync(data)
  const crc = crc32(data)
  const n = Buffer.from(name)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt16LE(8, 8)
  local.writeUInt32LE(crc, 14)
  local.writeUInt32LE(body.length, 18)
  local.writeUInt32LE(data.length, 22)
  local.writeUInt16LE(n.length, 26)
  const cd = Buffer.alloc(46)
  cd.writeUInt32LE(0x02014b50, 0)
  cd.writeUInt16LE(20, 4)
  cd.writeUInt16LE(20, 6)
  cd.writeUInt16LE(8, 10)
  cd.writeUInt32LE(crc, 16)
  cd.writeUInt32LE(body.length, 20)
  cd.writeUInt32LE(data.length, 24)
  cd.writeUInt16LE(n.length, 28)
  cd.writeUInt32LE(0, 42)
  const cdOffset = local.length + n.length + body.length
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(1, 8)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(cd.length + n.length, 12)
  end.writeUInt32LE(cdOffset, 16)
  return Buffer.concat([local, n, body, cd, n, end])
}

describe('DMARC report parsing', () => {
  it('reads plain, gzip and zip reports', () => {
    const plain = parseDmarcReport(Buffer.from(xml()))
    expect(plain).toMatchObject({
      organization: 'google.com',
      reportId: 'g-1',
      domain: 'mail.example.test',
      policy: { p: 'none', sp: 'none', pct: 100, adkim: 'r', aspf: 'r' },
    })
    expect(plain.records).toEqual([
      {
        sourceIp: '178.105.247.37',
        count: 12,
        disposition: 'none',
        dkim: 'pass',
        spf: 'pass',
        headerFrom: 'mail.example.test',
      },
      {
        sourceIp: '203.0.113.9',
        count: 3,
        disposition: 'none',
        dkim: 'fail',
        spf: 'fail',
        headerFrom: 'mail.example.test',
      },
    ])
    expect(dmarcTotals(plain.records)).toEqual({ pass: 12, fail: 3 })
    expect(parseDmarcReport(gzipSync(xml()))).toEqual(plain)
    expect(
      parseDmarcReport(zip('google.com!mail.example.test!1!2.xml', Buffer.from(xml()))),
    ).toEqual(plain)
    expect(firstZipEntry(zip('a.xml', Buffer.from('hello'))).toString()).toBe('hello')
    expect(() => parseDmarcReport(Buffer.from('<html/>'))).toThrow()
  })
})

describe('report sinks and panel API', () => {
  it('stores DMARC reports mailed to the report address once, and lists them', async () => {
    const store = new MessageStore(t.db, t.blobs)
    const smtp = createInboundSmtp({
      hostname: 'mx.example.test',
      maxMessageBytes: 256 * 1024,
      accounts: new AccountService(t.db, store),
      store,
      logger: silentLogger,
      dmarcReportAddress: 'dmarc-reports@mail.example.test',
      reports: new ReportService(t.db),
    })
    await new Promise<void>((resolve) => smtp.listen(0, '127.0.0.1', resolve))
    try {
      const port = (smtp.server.address() as AddressInfo).port
      const send = (content: Buffer, filename: string, contentType: string) =>
        nodemailer
          .createTransport({ host: '127.0.0.1', port, secure: false, ignoreTLS: true })
          .sendMail({
            from: 'noreply-dmarc-support@google.com',
            to: 'dmarc-reports@mail.example.test',
            subject: 'Report domain: mail.example.test',
            text: 'DMARC aggregate report',
            attachments: [{ filename, content, contentType }],
          })
      await send(
        zip('r.xml', Buffer.from(xml())),
        'google.com!mail.example.test.zip',
        'application/zip',
      )
      await send(gzipSync(xml()), 'google.com!mail.example.test.xml.gz', 'application/gzip') // same id
      await send(gzipSync(xml('g-2')), 'x.xml.gz', 'application/gzip')
    } finally {
      await new Promise<void>((resolve) => smtp.close(() => resolve()))
    }

    const res = await t.admin('GET', '/admin/reports/dmarc?days=7')
    expect(res.status).toBe(200)
    const d = await res.json()
    expect(d.rua).toBe('mailto:dmarc-reports@mail.example.test')
    expect(d.domains).toEqual([{ domain: 'mail.example.test', reports: 2, pass: 24, fail: 6 }])
    expect(d.reports).toHaveLength(2)
    // Failing sources first.
    expect(d.sources[0]).toMatchObject({
      source_ip: '203.0.113.9',
      count: 6,
      dkim: 'fail',
      reporters: ['google.com'],
    })
    const one = await (await t.admin('GET', `/admin/reports/dmarc/${d.reports[0].id}`)).json()
    expect(one.report.records).toHaveLength(2)
    expect(
      (await t.admin('GET', '/admin/reports/dmarc/00000000-0000-4000-8000-000000000000')).status,
    ).toBe(404)
    const app = await t.appWithKey('shop')
    expect((await t.request('GET', '/admin/reports/dmarc', { token: app.key })).status).toBe(401)
  })

  it('stores TLS reports posted over HTTPS', async () => {
    const report = {
      'organization-name': 'Example Inc.',
      'date-range': {
        'start-datetime': '2026-12-17T00:00:00Z',
        'end-datetime': '2026-12-17T23:59:59Z',
      },
      'report-id': 'tls-1',
      policies: [
        {
          policy: { 'policy-type': 'sts', 'policy-domain': 'mail.example.test' },
          summary: { 'total-successful-session-count': 8, 'total-failure-session-count': 1 },
          'failure-details': [
            { 'result-type': 'starttls-not-supported', 'failed-session-count': 1 },
          ],
        },
      ],
    }
    for (let i = 0; i < 2; i++) {
      const res = await t.request('POST', '/tlsrpt', {
        raw: gzipSync(JSON.stringify(report)),
        contentType: 'application/tlsrpt+gzip',
      })
      expect(res.status).toBe(200)
    }
    const { reports } = await (await t.admin('GET', '/admin/reports/tls')).json()
    expect(reports).toHaveLength(1)
    expect(reports[0]).toMatchObject({
      organization: 'Example Inc.',
      successCount: 8,
      failureCount: 1,
      via: 'https',
    })
  })
})
