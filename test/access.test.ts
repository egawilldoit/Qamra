import assert from 'node:assert/strict'
import test from 'node:test'
import { requireOwner, requireSameOrigin } from '../src/worker/access.ts'
import type { Env } from '../src/worker/env.ts'
import { ApiError } from '../src/worker/errors.ts'

const env = (values: Partial<Env>): Env => values as Env
const production = env({
  APP_ORIGIN: 'https://qamra.example.com',
  ACCESS_TEAM_DOMAIN: 'https://example.cloudflareaccess.com',
  ACCESS_AUD: 'synthetic-audience',
  OWNER_EMAIL: 'owner@example.invalid',
})
const loopback = 'http://127.0.0.1:8787'
const status = (n: number) => (err: unknown) => err instanceof ApiError && err.status === n

test('production rejects requests without a valid Access JWT, even with the local flag', async () => {
  await assert.rejects(requireOwner(new Request(production.APP_ORIGIN!), production), status(401))
  await assert.rejects(requireOwner(new Request(production.APP_ORIGIN!), { ...production, QAMRA_LOCAL_E2E: '1' }), status(401))
  await assert.rejects(requireOwner(new Request(production.APP_ORIGIN!, {headers:{'cf-access-jwt-assertion':'invalid'}}), production), status(401))
})
test('local bypass needs explicit flag, exact loopback origin, and no Access settings', async () => {
  const local = env({ APP_ORIGIN: loopback, QAMRA_LOCAL_E2E: '1' })
  assert.deepEqual(await requireOwner(new Request(loopback), local), {subject:'synthetic-local-e2e'})
  await assert.rejects(requireOwner(new Request(loopback), env({ APP_ORIGIN: loopback })), status(403))
  await assert.rejects(requireOwner(new Request('https://qamra.example.com'), { ...local, APP_ORIGIN:'https://qamra.example.com' }), status(403))
  await assert.rejects(requireOwner(new Request(loopback), { ...local, ACCESS_AUD:'test' }), status(403))
  assert.throws(() => requireSameOrigin(new Request(loopback, {method:'POST'}), local), status(403))
  requireSameOrigin(new Request(loopback, {method:'POST',headers:{origin:loopback,'x-qamra-request':'1'}}),local)
})
