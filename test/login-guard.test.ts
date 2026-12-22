import { type AddressInfo, connect } from 'node:net'
import nodemailer from 'nodemailer'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createImapServer } from '../src/imap/server.js'
import { ImapStore } from '../src/imap/store.js'
import { AccountAuthenticator } from '../src/jmap/auth.js'
import { silentLogger } from '../src/lib/logger.js'
import { LoginGuard } from '../src/lib/login-guard.js'
import { OutboundQueue } from '../src/outbound/queue.js'
import { createPop3Server } from '../src/pop3/server.js'
import { jmapRoutes } from '../src/routes/jmap.js'
import { MessageStore } from '../src/services/messages.js'
import { createSubmissionSmtp } from '../src/smtp/submission.js'
import { setupTestApp } from './helpers.js'

const HOUR = 3600_000
const IP = '45.0.0.1'

describe('LoginGuard', () => {
  it('blocks a client across addresses, and reports it once', () => {
    const onBlock = vi.fn()
    const g = new LoginGuard({ maxFailures: 3, windowMs: HOUR, onBlock })
    g.fail(IP, 'a@x.test', '1')
    g.fail(IP, 'b@x.test', '2')
    expect(g.blocked(IP)).toBe(false)
    g.fail(`::ffff:${IP}`, 'c@x.test', '3')
    g.fail(IP, 'd@x.test', '4')
    expect(g.blocked(IP)).toBe(true)
    expect(g.blocked('45.0.0.2')).toBe(false)
    expect(onBlock).toHaveBeenCalledTimes(1)
  })

  it('counts a repeated wrong login once and forgets after the window', () => {
    let now = 0
    const g = new LoginGuard({ maxFailures: 2, windowMs: HOUR, now: () => now })
    for (let i = 0; i < 20; i++) g.fail(IP, 'a@x.test', 'old password')
    expect(g.blocked(IP)).toBe(false)
    now = HOUR / 2
    g.fail(IP, 'a@x.test', 'other')
    expect(g.blocked(IP)).toBe(true)
    now = HOUR
    expect(g.blocked(IP)).toBe(false)
  })

  it('a correct login forgives only its own address', () => {
    const g = new LoginGuard({ maxFailures: 3, windowMs: HOUR })
    g.fail(IP, 'mine@x.test', '1')
    g.fail(IP, 'victim@x.test', '2')
    g.succeed(IP, 'mine@x.test')
    g.fail(IP, 'victim@x.test', '3')
    expect(g.blocked(IP)).toBe(false)
    g.fail(IP, 'victim@x.test', '4')
    expect(g.blocked(IP)).toBe(true)
  })

  it('counts IPv6 per /64 and never blocks private addresses', () => {
    const g = new LoginGuard({ maxFailures: 1, windowMs: HOUR })
    g.fail('2a02:ff0:1:2::1', 'a@x.test', '1')
    expect(g.blocked('2a02:ff0:1:2:ffff::9')).toBe(true)
    for (const ip of ['10.0.5.1', '::ffff:172.18.0.1', 'local', undefined]) {
      g.fail(ip, 'a@x.test', '1')
      expect(g.blocked(ip)).toBe(false)
    }
  })
})

describe('guessing mailbox passwords', () => {
  let t: Awaited<ReturnType<typeof setupTestApp>>
  let auth: AccountAuthenticator
  const PASSWORD = 'correct horse battery'

  beforeAll(async () => {
    t = await setupTestApp()
  })
  beforeEach(async () => {
    await t.reset()
    auth = new AccountAuthenticator(
      t.db,
      Date.now,
      // The tests connect from 127.0.0.1, which is exempt by default.
      new LoginGuard({ maxFailures: 3, windowMs: HOUR, exempt: () => false }),
    )
  })
  afterAll(() => t.close())

  const account = async () => {
    const a = await t.appWithKey('guard')
    const res = await t.request('POST', '/v1/accounts', {
      token: a.key,
      body: { local_part: 'ali', password: PASSWORD },
    })
    return (await res.json()).account.address as string
  }

  it('counts attempts that run at the same time', async () => {
    const address = await account()
    await Promise.all([1, 2, 3].map((i) => auth.verify(address, `wrong ${i}`, IP)))
    expect(await auth.verify(address, PASSWORD, IP)).toEqual({ ok: false, reason: 'blocked' })
    expect((await auth.verify(address, PASSWORD, '45.0.0.2')).ok).toBe(true)
  })

  it('refuses a client blocked over SMTP on IMAP, POP3 and JMAP too', async () => {
    const address = await account()
    const store = new MessageStore(t.db, t.blobs)
    const queue = new OutboundQueue(t.db, t.blobs)
    const common = {
      hostname: 'mx.example.test',
      authenticator: auth,
      logger: silentLogger,
      allowInsecureAuth: true,
      maxMessageBytes: 64 * 1024,
    }
    const smtp = createSubmissionSmtp({ ...common, queue })
    const imap = createImapServer({ ...common, store: new ImapStore(t.db, store) })
    const pop3 = createPop3Server({ ...common, store: new ImapStore(t.db, store) })
    await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', () => r()))
    for (const s of [imap, pop3]) await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
    const port = (s: { address(): unknown }) => (s.address() as AddressInfo).port
    const greeting = (p: number) =>
      new Promise<string>((resolve, reject) => {
        const socket = connect(p, '127.0.0.1')
        socket.once('data', (d) => {
          resolve(d.toString())
          socket.destroy()
        })
        socket.once('error', reject)
      })
    const login = (user: string, pass: string) =>
      nodemailer
        .createTransport({
          host: '127.0.0.1',
          port: port(smtp.server),
          ignoreTLS: true,
          auth: { user, pass },
        })
        .verify()

    try {
      expect(await greeting(port(imap))).toMatch(/^\* OK/)
      expect(await greeting(port(pop3))).toMatch(/^\+OK/)
      for (const user of ['admin@bira.test', 'info@bira.test', address]) {
        await expect(login(user, 'guess')).rejects.toThrow(/535/)
      }
      await expect(login(address, PASSWORD)).rejects.toThrow(/421/)
      expect(await greeting(port(imap))).toBe('* BYE Too many failed logins, try later\r\n')
      expect(await greeting(port(pop3))).toMatch(/^-ERR .*Too many failed logins/)

      const jmap = jmapRoutes(
        { db: t.db, store, blobs: t.blobs, logger: silentLogger, queue, maxMessageBytes: 65536 },
        auth,
      )
      const session = (ip: string) =>
        jmap.request('/session', {
          headers: {
            authorization: `Basic ${Buffer.from(`${address}:${PASSWORD}`).toString('base64')}`,
            'x-forwarded-for': ip,
          },
        })
      expect((await session('127.0.0.1')).status).toBe(429)
      expect((await session(IP)).status).toBe(200)
    } finally {
      await new Promise<void>((r) => smtp.close(() => r()))
      await new Promise<void>((r) => imap.close(() => r()))
      await new Promise<void>((r) => pop3.close(() => r()))
    }
  })
})
