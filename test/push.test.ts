import assert from 'node:assert/strict'
import test from 'node:test'
import { isQuietHour } from '../src/domain/time.ts'
import {
  type AttentionCandidate,
  attentionFingerprint,
  buildPushNotifications,
  deliverToSubscriptions,
  selectPushCandidates,
  shouldRecordDispatches,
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

test('transient push failures stay retryable and are not recorded as dispatched', async () => {
  const fixture = await generateVapidFixture()
  const uaPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])
  const uaPub = encodeBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', uaPair.publicKey)))
  const uaAuth = encodeBase64Url(crypto.getRandomValues(new Uint8Array(16)))

  const executedSql: string[] = []
  const fakeDb = {
    prepare(sql: string) {
      return {
        bind(..._args: unknown[]) {
          return { sql }
        },
      }
    },
    async batch(stmts: Array<{ sql: string }>) {
      for (const s of stmts) executedSql.push(s.sql)
      return []
    },
  } as unknown as D1Database

  const env = {
    DB: fakeDb,
    VAPID_PUBLIC_KEY: fixture.publicKey,
    VAPID_PRIVATE_KEY: fixture.privateKey,
    VAPID_SUBJECT: fixture.subject,
  } as unknown as Parameters<typeof deliverToSubscriptions>[0]

  const sub = {
    id: 'ps_1',
    endpoint: 'https://fcm.googleapis.com/fcm/send/retry-test',
    p256dh: uaPub,
    auth: uaAuth,
    label: 'Android · Chrome',
    created_at: 1000,
    updated_at: 1000,
    last_sent_at: null,
    last_error: null,
  }
  const payload = {
    title: 'Thread 1',
    body: 'T3 Code · Input requested',
    url: '/?item=t3%3Athread%3A1',
    tag: 'qamra-item-t3:thread:1',
  }

  // 503 transient failure
  const res503 = await deliverToSubscriptions(
    env,
    [sub],
    [payload],
    86_400,
    async () => new Response('unavailable', { status: 503 }),
  )
  assert.deepEqual(res503, { sent: 0, failed: 1, removed: 0 })
  assert.equal(shouldRecordDispatches(res503, 1), false)

  // Network error transient failure
  const resNet = await deliverToSubscriptions(
    env,
    [sub],
    [payload],
    86_400,
    async () => {
      throw new TypeError('network down')
    },
  )
  assert.deepEqual(resNet, { sent: 0, failed: 1, removed: 0 })
  assert.equal(shouldRecordDispatches(resNet, 1), false)

  // 410 expired removes only subscription -> no live devices left -> ok to record
  assert.equal(shouldRecordDispatches({ sent: 0, failed: 0, removed: 1 }, 1), true)
  // At least one succeeded -> ok to record
  assert.equal(shouldRecordDispatches({ sent: 1, failed: 1, removed: 0 }, 2), true)
})

test('invalid p256dh on one subscription does not prevent delivery to another valid subscription', async () => {
  const fixture = await generateVapidFixture()
  const uaPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])
  const uaPub = encodeBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', uaPair.publicKey)))
  const uaAuth = encodeBase64Url(crypto.getRandomValues(new Uint8Array(16)))

  const batchOps: Array<{ sql: string; args: unknown[] }> = []
  const fakeDb = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return { sql, args }
        },
      }
    },
    async batch(stmts: Array<{ sql: string; args: unknown[] }>) {
      batchOps.push(...stmts)
      return []
    },
  } as unknown as D1Database

  const env = {
    DB: fakeDb,
    VAPID_PUBLIC_KEY: fixture.publicKey,
    VAPID_PRIVATE_KEY: fixture.privateKey,
    VAPID_SUBJECT: fixture.subject,
  } as unknown as Parameters<typeof deliverToSubscriptions>[0]

  const badSub = {
    id: 'ps_bad',
    endpoint: 'https://fcm.googleapis.com/fcm/send/bad',
    p256dh: 'not-a-valid-key!!!',
    auth: uaAuth,
    label: 'Corrupt device',
    created_at: 1000,
    updated_at: 1000,
    last_sent_at: null,
    last_error: null,
  }
  const goodSub = {
    id: 'ps_good',
    endpoint: 'https://fcm.googleapis.com/fcm/send/good',
    p256dh: uaPub,
    auth: uaAuth,
    label: 'Android · Chrome',
    created_at: 1000,
    updated_at: 1000,
    last_sent_at: null,
    last_error: null,
  }

  const deliveredEndpoints: string[] = []
  const result = await deliverToSubscriptions(
    env,
    [badSub, goodSub],
    [
      {
        title: 'Deploy bot',
        body: 'Hermes · Delivery failed',
        url: '/?item=hermes%3Ajob%3A2',
        tag: 'qamra-item-hermes:job:2',
      },
    ],
    86_400,
    async (input) => {
      deliveredEndpoints.push(String(input))
      return new Response(null, { status: 201 })
    },
  )

  assert.deepEqual(result, { sent: 1, failed: 1, removed: 0 })
  assert.deepEqual(deliveredEndpoints, [goodSub.endpoint])
  assert.equal(shouldRecordDispatches(result, 2), true)
  assert.equal(batchOps.length, 2)
  assert.ok(batchOps[0]!.sql.includes('last_error = ?1'))
  assert.equal(batchOps[0]!.args[1], 'ps_bad')
  assert.ok(batchOps[1]!.sql.includes('last_sent_at = ?1'))
  assert.equal(batchOps[1]!.args[1], 'ps_good')
})
