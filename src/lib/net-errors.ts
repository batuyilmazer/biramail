/** Error codes that come from a single client connection, not from the server itself. */
const CLIENT_CODES = new Set([
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'SocketError',
  'TLSError',
  'ERR_SSL_WRONG_VERSION_NUMBER',
])

/**
 * True when a listener's 'error' is just one client misbehaving: a dropped connection
 * or a failed TLS handshake (scanners probing old protocols or ciphers). These are
 * logged at info so real server failures (EADDRINUSE, certificate errors) stand out.
 */
export function isClientConnectionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const { code, message } = err as { code?: unknown; message?: unknown }
  if (typeof code === 'string' && (CLIENT_CODES.has(code) || code.startsWith('ERR_SSL_'))) {
    return true
  }
  return (
    typeof message === 'string' && /SSL routines|Socket closed while initiating TLS/.test(message)
  )
}

type Log = (msg: string, fields?: Record<string, unknown>) => void

/** Listener 'error' handler: client connection noise at info, everything else at error. */
export function serverErrorHandler(name: string, logger: { info: Log; error: Log }) {
  return (err: unknown) => {
    if (isClientConnectionError(err)) {
      logger.info(`${name} connection error`, { error: String(err) })
    } else {
      logger.error(`${name} server error`, { error: String(err) })
    }
  }
}
