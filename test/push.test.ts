import assert from 'node:assert/strict'
import test from 'node:test'
import { isQuietHour } from '../src/domain/time.ts'
import {
  type AttentionCandidate,
  attentionFingerprint,
  buildPushNotifications,
  selectPushCandidates,
} from '../src/worker/push/index.ts'
import {
  createVapidAuthHeader,
  decodeBase64Url,
  encodeBase64Url,
  encryptWebPushPayload,
  parseVapidKeys,
} from '../src/worker/push/webpush.ts'

async function generateVapidFixture() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey)
  return {
    publicKey: encodeBase64Url(rawPub),
    privateKey: jwk.d!,
    subject: 'mailto:owner@example.com',
    verifyKey: pair.publicKey,
  }
}

async function decryptAes128GcmForTest(
  encrypted: Uint8Array,
  uaPrivateKey: CryptoKey,
  uaPublicBytes: Uint8Array,
  authSecret: Uint8Array,
): Promise<Uint8Array> {
  const salt = encrypted.subarray(0, 16)
  const rs = new DataView(encrypted.buffer, encrypted.byteOffset + 16, 4).getUint32(0, false)
  assert.equal(rs, 4096)
  const idLen = encrypted[20]
  assert.equal(idLen, 65)
  const asPublicBytes = encrypted.subarray(21, 21 + idLen)
  const ciphertext = encrypted.subarray(21 + idLen)

  const asPublicKey = await crypto.subtle.importKey(
    'raw',
    asPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  )
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: asPublicKey }, uaPrivateKey, 256),
  )

  const enc = new TextEncoder()
  const concat = (...parts: Uint8Array[]) => {
    const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0))
    let off = 0
    for (const p of parts) {
      out.set(p, off)
      off += p.length
    }
    return out
  }
  const hkdf = async (ikm: Uint8Array, s: Uint8Array, info: Uint8Array, len: number) => {
    const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
    return new Uint8Array(
      await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info }, key, len * 8),
    )
  }

  const keyInfo = concat(enc.encode('WebPush: info\0'), uaPublicBytes, asPublicBytes)
  const ikm = await hkdf(ecdhSecret, authSecret, keyInfo, 32)
  const cek = await hkdf(ikm, salt, enc.encode('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(ikm, salt, enc.encode('Content-Encoding: nonce\0'), 12)
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt'])
  const padded = new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, ciphertext),
  )
  assert.equal(padded[padded.length - 1], 0x02)
  return padded.subarray(0, padded.length - 1)
}

test('parseVapidKeys fails closed on missing or invalid keys', async () => {
  const fixture = await generateVapidFixture()
  assert.equal(parseVapidKeys({}), null)
  assert.equal(parseVapidKeys({ publicKey: fixture.publicKey, privateKey: fixture.privateKey }), null)
  assert.equal(
    parseVapidKeys({ publicKey: 'bad', privateKey: fixture.privateKey, subject: fixture.subject }),
    null,
  )
  assert.equal(
    parseVapidKeys({
      publicKey: fixture.publicKey,
      privateKey: fixture.privateKey,
      subject: 'http://insecure.example.com',
    }),
    null,
  )
  const parsed = parseVapidKeys(fixture)
  assert.ok(parsed)
  assert.equal(parsed.publicKey, fixture.publicKey)
})

test('createVapidAuthHeader produces a cryptographically valid ES256 JWT', async () => {
  const fixture = await generateVapidFixture()
  const header = await createVapidAuthHeader(
    'https://fcm.googleapis.com/fcm/send/example-token',
    fixture,
    1_700_000_000,
  )
  assert.match(header, /^vapid t=[^,]+, k=/)
  const jwt = header.slice('vapid t='.length, header.indexOf(', k='))
  const parts = jwt.split('.')
  assert.equal(parts.length, 3)

  const decodedHeader = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0]!)))
  const decodedPayload = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[1]!)))
  assert.deepEqual(decodedHeader, { typ: 'JWT', alg: 'ES256' })
  assert.equal(decodedPayload.aud, 'https://fcm.googleapis.com')
  assert.equal(decodedPayload.sub, 'mailto:owner@example.com')
  assert.equal(decodedPayload.exp, 1_700_000_000 + 12 * 3600)

  const sig = decodeBase64Url(parts[2]!)
  assert.equal(sig.length, 64)
  const ok = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    fixture.verifyKey,
    sig,
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  )
  assert.equal(ok, true)
})

test('encryptWebPushPayload round-trips cleanly with RFC 8291 aes128gcm decryption', async () => {
  const uaPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])
  const uaPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', uaPair.publicKey))
  const authSecret = crypto.getRandomValues(new Uint8Array(16))

  const message = JSON.stringify({
    title: 'Deploy bot',
    body: 'Hermes · Delivery failed',
    url: '/?item=hermes%3Ajob%3A1',
    tag: 'qamra-item-hermes:job:1',
    badgeCount: 2,
  })

  const encrypted = await encryptWebPushPayload(
    new TextEncoder().encode(message),
    encodeBase64Url(uaPublicBytes),
    encodeBase64Url(authSecret),
  )

  const decrypted = await decryptAes128GcmForTest(
    encrypted,
    uaPair.privateKey,
    uaPublicBytes,
    authSecret,
  )
  assert.equal(new TextDecoder().decode(decrypted), message)
})

test('selectPushCandidates deduplicates unchanged items, notifies transitions, and prunes resolved items', () => {
  const itemA: AttentionCandidate = {
    id: 't3:thread:1',
    connection_id: 't3',
    kind: 'thread',
    native_key: '1',
    title: 'Fix auth',
    state: 'waiting',
    delivery: null,
    reasons: ['input_requested'],
    eff_rank: 1,
    eff_since: 1000,
  }
  const itemB: AttentionCandidate = {
    id: 'hermes:job:2',
    connection_id: 'hermes',
    kind: 'job',
    native_key: '2',
    title: 'Nightly report',
    state: 'completed',
    delivery: 'failed',
    reasons: ['delivery_failed'],
    eff_rank: 2,
    eff_since: 2000,
  }

  const prev = new Map<string, string>([
    [itemA.id, attentionFingerprint(itemA)],
    ['ega:task:resolved', 'blocked||blocked'],
  ])

  const first = selectPushCandidates([itemA, itemB], prev)
  assert.deepEqual(first.toNotify.map((i) => i.id), [itemB.id])
  assert.deepEqual(first.toPrune, ['ega:task:resolved'])

  // State transition on itemA triggers a new notification
  const itemAFailed: AttentionCandidate = {
    ...itemA,
    state: 'failed',
    reasons: ['run_failed'],
  }
  const second = selectPushCandidates([itemAFailed, itemB], new Map([
    [itemA.id, attentionFingerprint(itemA)],
    [itemB.id, attentionFingerprint(itemB)],
  ]))
  assert.deepEqual(second.toNotify.map((i) => i.id), [itemA.id])
  assert.deepEqual(second.toPrune, [])
})

test('buildPushNotifications respects title_policy and collapses bursts over 3 items', () => {
  const make = (n: number): AttentionCandidate => ({
    id: `t3:thread:${n}`,
    connection_id: 't3',
    kind: 'thread',
    native_key: String(n),
    title: `Secret title ${n}`,
    state: 'waiting',
    delivery: null,
    reasons: ['input_requested'],
    eff_rank: 1,
    eff_since: n * 1000,
  })

  const aliased = buildPushNotifications([make(1)], 1, 'alias')
  assert.equal(aliased.length, 1)
  assert.ok(!aliased[0]!.title.includes('Secret'))
  assert.equal(aliased[0]!.body, 'T3 Code · Input requested')
  assert.equal(aliased[0]!.url, '/?item=t3%3Athread%3A1')

  const burst = buildPushNotifications([make(1), make(2), make(3), make(4)], 4, 'titles')
  assert.equal(burst.length, 3)
  assert.equal(burst[0]!.title, 'Secret title 1')
  assert.equal(burst[2]!.url, '/needs-me')
  assert.equal(burst[2]!.body, '2 more items need you.')
})

test('isQuietHour handles disabled, daytime, and overnight ranges', () => {
  const utcAt = (hour: number) => Date.UTC(2026, 11, 28, hour, 30, 0)
  assert.equal(isQuietHour(utcAt(22), 'UTC', null, null), false)
  // Overnight 18:00 -> 08:00
  assert.equal(isQuietHour(utcAt(17), 'UTC', 18, 8), false)
  assert.equal(isQuietHour(utcAt(18), 'UTC', 18, 8), true)
  assert.equal(isQuietHour(utcAt(2), 'UTC', 18, 8), true)
  assert.equal(isQuietHour(utcAt(8), 'UTC', 18, 8), false)
  // Daytime 13:00 -> 15:00
  assert.equal(isQuietHour(utcAt(12), 'UTC', 13, 15), false)
  assert.equal(isQuietHour(utcAt(14), 'UTC', 13, 15), true)
  assert.equal(isQuietHour(utcAt(15), 'UTC', 13, 15), false)
})
