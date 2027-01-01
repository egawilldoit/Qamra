import type { Provider } from '../domain/types'
import { CONNECTORS } from '../connectors'
import { type VapidKeys, parseVapidKeys } from './push/webpush'

export type Env = {
  DB: D1Database
  ASSETS: Fetcher
  /** Workers VPC binding to the restricted Hermes gateway. Absent until configured. */
  HERMES_VPC?: Fetcher

  /** https://<team>.cloudflareaccess.com */
  ACCESS_TEAM_DOMAIN?: string
  ACCESS_AUD?: string
  /** Secret. The single identity allowed in, compared with the signed JWT. */
  OWNER_EMAIL?: string
  /** https origin of this deployment. Callbacks and same-origin checks use it. */
  APP_ORIGIN?: string
  /** Synthetic local Playwright environment only; never set on deployed Workers. */
  QAMRA_LOCAL_E2E?: string

  EGA_MCP_URL?: string
  T3_MCP_URL?: string
  HERMES_MCP_URL?: string

  /** Secret. JSON object of key version to base64 256-bit key. */
  GRANT_KEYS?: string
  /** Secret. Bearer token shared with the Hermes gateway only. */
  HERMES_GATEWAY_TOKEN?: string

  /** Google Calendar. Both come from the owner's own OAuth client; the second is a secret. */
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string

  /** Web Push VAPID configuration. Push stays disabled unless all three are valid. */
  VAPID_PUBLIC_KEY?: string
  /** Secret. Base64url-encoded 32-byte P-256 private key. */
  VAPID_PRIVATE_KEY?: string
  /** mailto: or https: contact URI for push services. */
  VAPID_SUBJECT?: string
}

export type Endpoint = { url: string; fetcher: (request: Request) => Promise<Response> }

/** Destinations come from deployment configuration only, never from a caller. */
export function endpointFor(env: Env, provider: Provider): Endpoint | null {
  const raw = { ega: env.EGA_MCP_URL, t3: env.T3_MCP_URL, hermes: env.HERMES_MCP_URL }[provider]
  if (!raw || !URL.canParse(raw)) return null
  const url = new URL(raw)
  if (url.username || url.password || url.search || url.hash) return null
  if (CONNECTORS[provider].method === 'private') {
    const vpc = env.HERMES_VPC
    if (!vpc || !env.HERMES_GATEWAY_TOKEN) return null
    return { url: url.href, fetcher: (request) => vpc.fetch(request) }
  }
  if (url.protocol !== 'https:' || !env.GRANT_KEYS) return null
  return { url: url.href, fetcher: (request) => fetch(request) }
}

export function linkOriginFor(env: Env, provider: Provider): string | null {
  return provider === 'ega' && env.EGA_MCP_URL && URL.canParse(env.EGA_MCP_URL)
    ? new URL(env.EGA_MCP_URL).origin
    : null
}

export function vapidConfig(env: Env): VapidKeys | null {
  return parseVapidKeys({
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
    subject: env.VAPID_SUBJECT,
  })
}
