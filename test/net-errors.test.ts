import { describe, expect, it } from 'vitest'
import { isClientConnectionError, serverErrorHandler } from '../src/lib/net-errors.js'

const withCode = (message: string, code?: string) => Object.assign(new Error(message), { code })

describe('isClientConnectionError', () => {
  it('treats dropped connections and failed TLS handshakes as client noise', () => {
    expect(isClientConnectionError(withCode('read ECONNRESET', 'ECONNRESET'))).toBe(true)
    expect(
      isClientConnectionError(withCode('Socket closed while initiating TLS', 'SocketError')),
    ).toBe(true)
    expect(
      isClientConnectionError(
        withCode(
          'error:0A0000C1:SSL routines:tls_post_process_client_hello:no shared cipher',
          'ERR_SSL_NO_SHARED_CIPHER',
        ),
      ),
    ).toBe(true)
    expect(
      isClientConnectionError(new Error('error:0A000102:SSL routines::unsupported protocol')),
    ).toBe(true)
  })

  it('keeps server failures as errors', () => {
    expect(isClientConnectionError(withCode('listen EADDRINUSE', 'EADDRINUSE'))).toBe(false)
    expect(isClientConnectionError(new Error('boom'))).toBe(false)
    expect(isClientConnectionError('ECONNRESET')).toBe(false)
  })
})

describe('serverErrorHandler', () => {
  it('logs client noise at info and the rest at error', () => {
    const lines: string[] = []
    const handle = serverErrorHandler('submission', {
      info: (m) => lines.push(`info ${m}`),
      error: (m) => lines.push(`error ${m}`),
    })
    handle(withCode('read ECONNRESET', 'ECONNRESET'))
    handle(withCode('listen EADDRINUSE', 'EADDRINUSE'))
    expect(lines).toEqual(['info submission connection error', 'error submission server error'])
  })
})
