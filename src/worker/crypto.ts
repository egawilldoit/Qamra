import { base64url } from '../connectors/oauth'

/**
 * AES-256-GCM with a fresh 96-bit nonce per write. The record's identity is
 * authenticated, so a ciphertext cannot be moved to another row.
 *
 * GRANT_KEYS is a JSON object of key version to base64 key: {"1":"..."}.
 * New writes use the highest version, which allows rotation.
 */
export type Sealed = { ciphertext: string; nonce: string; key_version: number }

const decode = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0))
const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))

function parseKeys(raw: string): Map<number, string> {
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null) throw new Error('invalid_key_configuration')
  return new Map(
    Object.entries(parsed).flatMap(([version, key]) =>
      typeof key === 'string' ? [[Number(version), key] as const] : [],
    ),
  )
}

async function importKey(raw: string, version: number): Promise<CryptoKey> {
  const encoded = parseKeys(raw).get(version)
  const bytes = encoded ? decode(encoded) : null
  if (bytes?.byteLength !== 32) throw new Error('invalid_key_configuration')
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function seal(keys: string, context: string, value: unknown): Promise<Sealed> {
  const version = Math.max(...parseKeys(keys).keys())
  const key = await importKey(keys, version)
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, additionalData: new TextEncoder().encode(context) },
    key,
    new TextEncoder().encode(JSON.stringify(value)),
  )
  return { ciphertext: encode(new Uint8Array(ciphertext)), nonce: encode(nonce), key_version: version }
}

export async function open(keys: string, context: string, sealed: Sealed): Promise<unknown> {
  const key = await importKey(keys, sealed.key_version)
  const plain = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: decode(sealed.nonce),
      additionalData: new TextEncoder().encode(context),
    },
    key,
    decode(sealed.ciphertext),
  )
  return JSON.parse(new TextDecoder().decode(plain))
}

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return base64url(new Uint8Array(digest))
}
