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
  /** For logs: identifiers from `safeDetail`, never source text. */
  detail: string | undefined
  constructor(code: FailureCode, retryAt?: number) {
    super(code)
    this.name = 'ConnectorError'
    this.code = code
    this.retryAt = retryAt
  }
}

const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]{0,39}$/

/**
 * Why a source refused, reduced to identifiers: an error code, or the schema
 * paths and issue codes of a validation message. Values are never included.
 */
export function safeDetail(code: unknown, text: string | undefined): string | undefined {
  if (typeof code === 'string' && IDENTIFIER.test(code)) return code
  if (!text) return undefined
  // Zod writes paths as JSON arrays, as `at tasks[3].title`, or as `tasks.3.title`.
  const paths = [
    ...text.matchAll(/"path"\s*:\s*\[([^\]]{0,200})\]/g),
    ...text.matchAll(/((?:[A-Za-z]{1,40})(?:(?:\[\d+\]|[./]\d+)(?:[./][A-Za-z]{1,40})?)+)/g),
  ].map((match) =>
    (match[1] ?? '')
      .split(/[^A-Za-z0-9_]+/)
      .filter((part) => IDENTIFIER.test(part))
      .join('.'),
  )
  const codes = [...text.matchAll(/"code"\s*:\s*"([a-z_]{1,40})"/g)].map((match) => match[1] ?? '')
  const kind = /output validation|structured content/i.test(text) ? 'invalid_output' : 'unparsed_text'
  return [kind, ...new Set([...paths, ...codes])].slice(0, 8).join(' ')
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
