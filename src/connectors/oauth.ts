import { z } from 'zod'
import { ConnectorError } from './errors'
import { readText } from './http'

/** Authorization code + PKCE (S256) with resource indicators and issuer checks. */

const MAX_METADATA_BYTES = 64_000

const protectedResource = z.object({
  resource: z.string(),
  authorization_servers: z.array(z.string()).min(1),
  scopes_supported: z.array(z.string()).optional(),
})
const authorizationServer = z.object({
  issuer: z.string(),
  authorization_endpoint: z.string(),
  token_endpoint: z.string(),
  registration_endpoint: z.string().optional(),
  revocation_endpoint: z.string().optional(),
  code_challenge_methods_supported: z.array(z.string()).optional(),
  scopes_supported: z.array(z.string()).optional(),
  authorization_response_iss_parameter_supported: z.boolean().optional(),
})
const registration = z.object({ client_id: z.string().min(1) })
const tokenResponse = z.object({
  access_token: z.string().min(1),
  token_type: z.string(),
  expires_in: z.number().positive().optional(),
  refresh_token: z.string().optional(),
  scope: z.string().optional(),
})

/** Encrypted at rest. Lives between the connect request and its callback. */
export const pendingAuthorizationSchema = z.object({
  issuer: z.string(),
  issRequired: z.boolean(),
  tokenEndpoint: z.string(),
  revocationEndpoint: z.string().nullable(),
  clientId: z.string(),
  verifier: z.string(),
  redirectUri: z.string(),
  resource: z.string(),
})
export type PendingAuthorization = z.infer<typeof pendingAuthorizationSchema>

/** Encrypted at rest in `grants`. */
export const grantSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string().nullable(),
  tokenEndpoint: z.string(),
  revocationEndpoint: z.string().nullable(),
  clientId: z.string(),
  resource: z.string(),
})
export type Grant = z.infer<typeof grantSchema>
export type IssuedGrant = { grant: Grant; expiresAt: number | null }

function secureUrl(value: string): URL {
  const url = URL.canParse(value) ? new URL(value) : null
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.hash) {
    throw new ConnectorError('contract_mismatch')
  }
  return url
}

const sameUrl = (a: string, b: string) => a.replace(/\/$/, '') === b.replace(/\/$/, '')

async function fetchJson(url: URL, init: RequestInit = {}): Promise<{ status: number; body: unknown }> {
  let response: Response
  try {
    response = await fetch(url, {
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(8_000),
      headers: { accept: 'application/json', ...init.headers },
    })
  } catch {
    throw new ConnectorError('network')
  }
  const text = await readText(response, MAX_METADATA_BYTES)
  try {
    return { status: response.status, body: JSON.parse(text) }
  } catch {
    return { status: response.status, body: null }
  }
}

async function firstMetadata<T>(urls: string[], schema: z.ZodType<T>): Promise<T> {
  for (const url of urls) {
    const { status, body } = await fetchJson(secureUrl(url))
    if (status !== 200) continue
    const parsed = schema.safeParse(body)
    if (parsed.success) return parsed.data
  }
  throw new ConnectorError('contract_mismatch')
}

export type AuthorizationPolicy = {
  resourceUrl: string
  /** Read scopes Qamra may request. Only advertised ones are sent. */
  readScopes: readonly string[]
}

export async function beginAuthorization(
  policy: AuthorizationPolicy,
  redirectUri: string,
  state: string,
): Promise<{ authorizeUrl: string; pending: PendingAuthorization }> {
  const resource = secureUrl(policy.resourceUrl)
  const path = resource.pathname === '/' ? '' : resource.pathname
  const resourceMetadata = await firstMetadata(
    [`${resource.origin}/.well-known/oauth-protected-resource${path}`],
    protectedResource,
  )
  if (!sameUrl(resourceMetadata.resource, policy.resourceUrl)) {
    throw new ConnectorError('contract_mismatch')
  }

  const issuerUrl = secureUrl(resourceMetadata.authorization_servers[0] ?? '')
  const issuerPath = issuerUrl.pathname === '/' ? '' : issuerUrl.pathname.replace(/\/$/, '')
  const server = await firstMetadata(
    [
      `${issuerUrl.origin}/.well-known/oauth-authorization-server${issuerPath}`,
      `${issuerUrl.origin}/.well-known/openid-configuration${issuerPath}`,
      `${issuerUrl.origin}${issuerPath}/.well-known/openid-configuration`,
    ],
    authorizationServer,
  )
  if (!sameUrl(server.issuer, issuerUrl.href)) throw new ConnectorError('contract_mismatch')
  if (!server.registration_endpoint || !server.code_challenge_methods_supported?.includes('S256')) {
    throw new ConnectorError('contract_mismatch')
  }
  for (const endpoint of [
    server.authorization_endpoint,
    server.token_endpoint,
    server.registration_endpoint,
  ]) {
    if (secureUrl(endpoint).origin !== issuerUrl.origin) throw new ConnectorError('contract_mismatch')
  }

  const advertised = new Set([
    ...(resourceMetadata.scopes_supported ?? []),
    ...(server.scopes_supported ?? []),
  ])
  const scope = policy.readScopes.filter((name) => advertised.has(name)).join(' ')
  if (policy.readScopes.length > 0 && !scope) throw new ConnectorError('contract_mismatch')

  const registered = await fetchJson(secureUrl(server.registration_endpoint), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Qamra (read-only)',
      redirect_uris: [redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      ...(scope ? { scope } : {}),
    }),
  })
  const client = registration.safeParse(registered.body)
  if (registered.status >= 400 || !client.success) throw new ConnectorError('forbidden')

  const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)))
  const challenge = base64url(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
  )
  const authorize = secureUrl(server.authorization_endpoint)
  const parameters = {
    response_type: 'code',
    client_id: client.data.client_id,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    resource: resourceMetadata.resource,
    ...(scope ? { scope } : {}),
  }
  for (const [name, value] of Object.entries(parameters)) authorize.searchParams.set(name, value)

  return {
    authorizeUrl: authorize.href,
    pending: {
      issuer: server.issuer,
      issRequired: server.authorization_response_iss_parameter_supported === true,
      tokenEndpoint: server.token_endpoint,
      revocationEndpoint:
        server.revocation_endpoint &&
        secureUrl(server.revocation_endpoint).origin === issuerUrl.origin
          ? server.revocation_endpoint
          : null,
      clientId: client.data.client_id,
      verifier,
      redirectUri,
      resource: resourceMetadata.resource,
    },
  }
}

export async function finishAuthorization(
  pending: PendingAuthorization,
  code: string,
  iss: string | null,
): Promise<IssuedGrant> {
  if (iss === null ? pending.issRequired : iss !== pending.issuer) {
    throw new ConnectorError('forbidden')
  }
  return requestToken(pending, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: pending.redirectUri,
    code_verifier: pending.verifier,
  })
}

export async function refreshGrant(grant: Grant): Promise<IssuedGrant> {
  if (!grant.refreshToken) throw new ConnectorError('unauthorized')
  return requestToken(
    grant,
    { grant_type: 'refresh_token', refresh_token: grant.refreshToken },
    grant.refreshToken,
  )
}

async function requestToken(
  client: Pick<Grant, 'tokenEndpoint' | 'revocationEndpoint' | 'clientId' | 'resource'>,
  parameters: Record<string, string>,
  previousRefreshToken: string | null = null,
): Promise<IssuedGrant> {
  const { status, body } = await fetchJson(secureUrl(client.tokenEndpoint), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      ...parameters,
      client_id: client.clientId,
      resource: client.resource,
    }).toString(),
  })
  if (status === 429) throw new ConnectorError('rate_limited', Date.now() + 60_000)
  if (status >= 500) throw new ConnectorError('server_error')
  if (status >= 400) throw new ConnectorError('unauthorized')
  const token = tokenResponse.safeParse(body)
  if (!token.success || token.data.token_type.toLowerCase() !== 'bearer') {
    throw new ConnectorError('contract_mismatch')
  }
  return {
    grant: {
      accessToken: token.data.access_token,
      refreshToken: token.data.refresh_token ?? previousRefreshToken,
      tokenEndpoint: client.tokenEndpoint,
      revocationEndpoint: client.revocationEndpoint,
      clientId: client.clientId,
      resource: client.resource,
    },
    expiresAt: token.data.expires_in ? Date.now() + token.data.expires_in * 1000 : null,
  }
}

/** Returns false when the source could not confirm. Local removal never waits on this. */
export async function revokeGrant(grant: Grant): Promise<boolean> {
  if (!grant.revocationEndpoint) return false
  try {
    const { status } = await fetchJson(secureUrl(grant.revocationEndpoint), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        token: grant.refreshToken ?? grant.accessToken,
        client_id: grant.clientId,
      }).toString(),
    })
    return status < 400
  } catch {
    return false
  }
}

export function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}
