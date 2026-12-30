import { createRemoteJWKSet, errors, jwtVerify } from 'jose'
import type { Env } from './env'
import { ApiError } from './errors'

/** Module scope keeps signing keys warm. jose refetches on an unknown key ID. */
let cached: { teamDomain: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined

function keysFor(teamDomain: string) {
  if (cached?.teamDomain !== teamDomain) {
    cached = {
      teamDomain,
      keys: createRemoteJWKSet(new URL(`${teamDomain}/cdn-cgi/access/certs`), {
        timeoutDuration: 5_000,
        cooldownDuration: 30_000,
        cacheMaxAge: 3_600_000,
      }),
    }
  }
  return cached.keys
}

/**
 * Verifies the signed Access token for every request, assets included. A
 * missing setting denies everyone: an unconfigured deployment stays closed.
 */
export async function requireOwner(request: Request, env: Env): Promise<{ subject: string }> {
  const { ACCESS_TEAM_DOMAIN, ACCESS_AUD, OWNER_EMAIL, APP_ORIGIN } = env
  // Test-only, with three independent fail-closed guards. The runner binds to
  // loopback and writes the flag only to its ignored .dev.vars; a configured
  // Access deployment NEVER enters this branch.
  const url = new URL(request.url)
  if (env.QAMRA_LOCAL_E2E === '1' && !ACCESS_TEAM_DOMAIN && !ACCESS_AUD && !OWNER_EMAIL
      && url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.origin === APP_ORIGIN) {
    return { subject: 'synthetic-local-e2e' }
  }
  if (!ACCESS_TEAM_DOMAIN || !ACCESS_AUD || !OWNER_EMAIL || !APP_ORIGIN) {
    throw new ApiError(403, 'not_configured', 'Access is not configured.')
  }
  if (new URL(request.url).origin !== APP_ORIGIN) {
    throw new ApiError(403, 'forbidden', 'Access denied.')
  }
  const token = request.headers.get('cf-access-jwt-assertion')
  if (!token) throw new ApiError(401, 'session_expired', 'Sign in again.')
  try {
    const { payload } = await jwtVerify(token, keysFor(ACCESS_TEAM_DOMAIN), {
      issuer: ACCESS_TEAM_DOMAIN,
      audience: ACCESS_AUD,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'iat', 'sub', 'email'],
    })
    const { email, sub } = payload
    if (
      typeof email !== 'string' ||
      !sub ||
      email.trim().toLowerCase() !== OWNER_EMAIL.trim().toLowerCase()
    ) {
      throw new ApiError(403, 'forbidden', 'Access denied.')
    }
    return { subject: sub }
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error instanceof errors.JWKSTimeout) {
      throw new ApiError(503, 'sign_in_unavailable', 'Sign-in could not be checked. Try again.')
    }
    throw new ApiError(401, 'session_expired', 'Sign in again.')
  }
}

/** Same-origin proof for writes. The custom header forces a CORS preflight. */
export function requireSameOrigin(request: Request, env: Env): void {
  const site = request.headers.get('sec-fetch-site')
  if (
    request.headers.get('origin') !== env.APP_ORIGIN ||
    request.headers.get('x-qamra-request') !== '1' ||
    (site !== null && site !== 'same-origin')
  ) {
    throw new ApiError(403, 'forbidden', 'This request was not sent by Qamra.')
  }
}
