/**
 * Cloudflare Workers-compatible Web Push sender using standard Web Crypto.
 * Implements RFC 8292 (VAPID ES256) and RFC 8291 (aes128gcm payload encryption).
 */

export type VapidKeys = {
  publicKey: string
  privateKey: string
  subject: string
}

export type PushSubscriptionTarget = {
  endpoint: string
  p256dh: string
  auth: string
}

export type PushPayload = {
  title: string
  body: string
  url: string
  tag: string
  badgeCount?: number
}

export type WebPushSendResult =
  | { ok: true; status: number }
  | { ok: false; status: number; expired: boolean; error: string }

const encoder = new TextEncoder()
const RECORD_SIZE = 4096

export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0)
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const trimmed = value.trim()
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(trimmed)) {
    throw new Error('invalid_base64url')
  }
  const padded = trimmed.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (trimmed.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function concatBytes(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0
  for (const part of parts) total += part.length
  const out = new Uint8Array(new ArrayBuffer(total))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

export function parseVapidKeys(raw: {
  publicKey?: string | undefined
  privateKey?: string | undefined
  subject?: string | undefined
}): VapidKeys | null {
  const publicKey = raw.publicKey?.trim()
  const privateKey = raw.privateKey?.trim()
  const subject = raw.subject?.trim()
  if (!publicKey || !privateKey || !subject) return null
  if (!subject.startsWith('mailto:') && !subject.startsWith('https://')) return null
  try {
    const pub = decodeBase64Url(publicKey)
    const priv = decodeBase64Url(privateKey)
    if (pub.length !== 65 || pub[0] !== 0x04 || priv.length !== 32) return null
  } catch {
    return null
  }
  return { publicKey, privateKey, subject }
}

export async function createVapidAuthHeader(
  endpoint: string,
  keys: VapidKeys,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<string> {
  const audience = new URL(endpoint).origin
  const pubBytes = decodeBase64Url(keys.publicKey)
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('invalid_vapid_public_key')
  }
  const x = encodeBase64Url(pubBytes.subarray(1, 33))
  const y = encodeBase64Url(pubBytes.subarray(33, 65))

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x, y, d: keys.privateKey, ext: false },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  )

  const header = encodeBase64Url(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const payload = encodeBase64Url(
    encoder.encode(
      JSON.stringify({
        aud: audience,
        exp: nowSec + 12 * 3600,
        sub: keys.subject,
      }),
    ),
  )
  const signingInput = encoder.encode(`${header}.${payload}`)
  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signingKey, signingInput),
  )
  const jwt = `${header}.${payload}.${encodeBase64Url(signature)}`
  return `vapid t=${jwt}, k=${keys.publicKey}`
}

async function hkdfBits(
  ikmBytes: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  byteLength: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const ikmKey = await crypto.subtle.importKey('raw', ikmBytes, 'HKDF', false, ['deriveBits'])
  const derived = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    ikmKey,
    byteLength * 8,
  )
  return new Uint8Array(derived)
}

/**
 * Encrypts a push payload according to RFC 8291 (aes128gcm content coding).
 */
export async function encryptWebPushPayload(
  plaintext: Uint8Array,
  p256dh: string,
  auth: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublicBytes = decodeBase64Url(p256dh)
  const authSecret = decodeBase64Url(auth)
  if (uaPublicBytes.length !== 65 || uaPublicBytes[0] !== 0x04) {
    throw new Error('invalid_p256dh')
  }
  if (authSecret.length !== 16) {
    throw new Error('invalid_auth_secret')
  }

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  )

  const asKeyPair = (await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  )) as CryptoKeyPair

  const asPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey))
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPublicKey }, asKeyPair.privateKey, 256),
  )

  const keyInfo = concatBytes(encoder.encode('WebPush: info\0'), uaPublicBytes, asPublicBytes)
  const ikm = await hkdfBits(ecdhSecret, authSecret, keyInfo, 32)

  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)))
  const cekInfo = concatBytes(encoder.encode('Content-Encoding: aes128gcm\0'))
  const nonceInfo = concatBytes(encoder.encode('Content-Encoding: nonce\0'))
  const cekBytes = await hkdfBits(ikm, salt, cekInfo, 16)
  const nonceBytes = await hkdfBits(ikm, salt, nonceInfo, 12)

  const cek = await crypto.subtle.importKey('raw', cekBytes, { name: 'AES-GCM' }, false, ['encrypt'])

  // RFC 8188 final record delimiter byte is 0x02.
  const padded = concatBytes(plaintext, new Uint8Array([0x02]))
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonceBytes, tagLength: 128 }, cek, padded),
  )

  // RFC 8188 header: salt (16) || rs (4 BE) || idlen (1 = 65) || keyid (65)
  const rs = new Uint8Array(4)
  new DataView(rs.buffer).setUint32(0, RECORD_SIZE, false)
  const header = concatBytes(salt, rs, new Uint8Array([asPublicBytes.length]), asPublicBytes)
  return concatBytes(header, ciphertext)
}

const DEFAULT_PUSH_TIMEOUT_MS = 8_000

export async function sendWebPush(
  subscription: PushSubscriptionTarget,
  payload: PushPayload,
  keys: VapidKeys,
  options: {
    ttl?: number
    urgency?: 'very-low' | 'low' | 'normal' | 'high'
    topic?: string
    timeoutMs?: number
    fetcher?: typeof fetch
  } = {},
): Promise<WebPushSendResult> {
  const fetcher = options.fetcher ?? fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_PUSH_TIMEOUT_MS

  let authorization: string
  let body: Uint8Array<ArrayBuffer>
  try {
    authorization = await createVapidAuthHeader(subscription.endpoint, keys)
    body = await encryptWebPushPayload(
      encoder.encode(JSON.stringify(payload)),
      subscription.p256dh,
      subscription.auth,
    )
  } catch (error) {
    const code =
      error instanceof Error && /^invalid_[a-z0-9_]+$/.test(error.message)
        ? error.message
        : 'encryption_failed'
    return { ok: false, status: 0, expired: false, error: code }
  }

  const headers = new Headers({
    authorization,
    'content-encoding': 'aes128gcm',
    'content-type': 'application/octet-stream',
    ttl: String(options.ttl ?? 86_400),
    urgency: options.urgency ?? 'high',
  })
  if (options.topic && /^[A-Za-z0-9_-]{1,32}$/.test(options.topic)) {
    headers.set('topic', options.topic)
  }

  let response: Response
  try {
    response = await fetcher(subscription.endpoint, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    const timedOut =
      error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
    return { ok: false, status: 0, expired: false, error: timedOut ? 'timeout' : 'network_error' }
  }

  if (response.ok) return { ok: true, status: response.status }
  const expired = response.status === 404 || response.status === 410
  return {
    ok: false,
    status: response.status,
    expired,
    error: expired ? 'subscription_expired' : `http_${response.status}`,
  }
}
