// Was it the network that failed, or the request itself? Only a network failure makes the computer
// stand in for a service: a bad address or key has to be seen and put right.

// The codes Node's fetch gives (in `cause`) when a connection can't be made or is lost.
const CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ENETUNREACH',
  'ENETDOWN',
  'EHOSTUNREACH',
  'EHOSTDOWN',
  'EADDRNOTAVAIL',
  'ETIMEDOUT',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET'
])

// Electron's own network stack says it in words.
const CHROMIUM = /net::ERR_(INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|ADDRESS_UNREACHABLE|NETWORK_|CONNECTION_|TIMED_OUT)/

export function networkFailed(e: unknown): boolean {
  const { message, cause } = (e ?? {}) as { message?: string; cause?: { code?: string; message?: string } }
  return CODES.has(cause?.code ?? '') || CHROMIUM.test(`${message} ${cause?.message}`)
}

// Why a request couldn't even be sent, or null when that isn't what happened. A refused header is
// not quoted: it holds the API key.
export function unsendable(e: unknown): string | null {
  const { message = '', cause } = (e ?? {}) as { message?: string; cause?: { code?: string } }
  if (/invalid header|header value|Headers\./i.test(message)) return 'The API key has a character that isn’t allowed.'
  if (cause?.code === 'ERR_INVALID_URL' || /parse URL|invalid URL/i.test(message)) return message
  return null
}
