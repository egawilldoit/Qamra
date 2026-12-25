export type FailureCode =
  | 'timeout'
  | 'network'
  | 'server_error'
  | 'rate_limited'
  | 'unauthorized'
  | 'forbidden'
  | 'contract_mismatch'
  | 'tool_error'
  | 'response_too_large'
  | 'budget_exhausted'
  | 'not_configured'
  | 'grant_busy'
  | 'lease_lost'
  | 'internal'

/** Carries a safe code only. Never attach provider text, URLs or payloads. */
export class ConnectorError extends Error {
  readonly code: FailureCode
  readonly retryAt: number | undefined
  constructor(code: FailureCode, retryAt?: number) {
    super(code)
    this.name = 'ConnectorError'
    this.code = code
    this.retryAt = retryAt
  }
}

export function toFailure(error: unknown): ConnectorError {
  if (error instanceof ConnectorError) return error
  if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
    return new ConnectorError('timeout')
  }
  return new ConnectorError('internal')
}

export function parseRetryAfter(value: string | null, now: number): number | undefined {
  if (!value) return undefined
  const seconds = Number(value)
  const at = Number.isFinite(seconds) ? now + seconds * 1000 : Date.parse(value)
  return Number.isFinite(at) && at > now ? Math.min(at, now + 24 * 3_600_000) : undefined
}
