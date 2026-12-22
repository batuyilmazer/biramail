import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  BlockedTargetError,
  guardedLookup,
  isPrivateAddress,
  safeRequest,
  urlTargetProblem,
} from '../src/lib/safe-http.js'

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1',
    '127.1.2.3',
    '0.0.0.0',
    '10.1.2.3',
    '172.17.0.2',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    'fe80::1',
    'fd00::1',
    'fc12::1',
    'ff02::1',
    'not-an-ip',
  ])('blocks %s', (ip) => expect(isPrivateAddress(ip)).toBe(true))

  it.each(['1.1.1.1', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111'])(
    'allows %s',
    (ip) => expect(isPrivateAddress(ip)).toBe(false),
  )
})

describe('urlTargetProblem', () => {
  it('allows public http(s) URLs', () => {
    expect(urlTargetProblem('https://hooks.example.com/x')).toBeNull()
    expect(urlTargetProblem('http://1.1.1.1:8080/x')).toBeNull()
  })

  it.each([
    'ftp://example.com/x',
    'http://localhost/x',
    'http://LOCALHOST./x',
    'http://app.localhost/x',
    'http://rspamd:11333/',
    'http://postgres/',
    'http://nas.local/',
    'http://metadata.google.internal/',
    'http://router.home.arpa/',
    'http://0x7f.1/',
    'http://017700000001/',
    'http://[0:0:0:0:0:0:0:1]/',
    'http://[fe80::1]/',
  ])('refuses %s', (url) => expect(urlTargetProblem(url)).not.toBeNull())

  it('allows private targets when asked', () => {
    expect(urlTargetProblem('http://127.0.0.1:3000/', { allowPrivate: true })).toBeNull()
    expect(urlTargetProblem('ftp://127.0.0.1/', { allowPrivate: true })).not.toBeNull()
  })
})

describe('guardedLookup', () => {
  it('refuses names that resolve to private addresses', async () => {
    const err = await new Promise((resolve) => guardedLookup('localhost', {}, resolve))
    expect(err).toBeInstanceOf(BlockedTargetError)
    const errAll = await new Promise((resolve) =>
      guardedLookup('localhost', { all: true }, resolve),
    )
    expect(errAll).toBeInstanceOf(BlockedTargetError)
  })
})

describe('safeRequest', () => {
  let server: Server
  let base: string
  let hits = 0
  beforeAll(async () => {
    server = createServer((req, res) => {
      hits++
      if (req.url === '/redirect') {
        res.writeHead(302, { location: 'http://127.0.0.1/' })
        return res.end()
      }
      res.end('{"ok":true}')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

  it('refuses private targets without connecting', async () => {
    await expect(safeRequest(`${base}/`, { method: 'POST', body: '{}' })).rejects.toBeInstanceOf(
      BlockedTargetError,
    )
    expect(hits).toBe(0)
  })

  it('works when private targets are allowed, and does not follow redirects', async () => {
    const res = await safeRequest(`${base}/`, { allowPrivate: true, maxBodyBytes: 100 })
    expect(res).toMatchObject({ status: 200, ok: true, text: '{"ok":true}' })
    const redirect = await safeRequest(`${base}/redirect`, { allowPrivate: true })
    expect(redirect.status).toBe(302)
    expect(hits).toBe(2)
    await expect(safeRequest(`${base}/`, { allowPrivate: true, maxBodyBytes: 4 })).rejects.toThrow(
      /too large/,
    )
  })
})
