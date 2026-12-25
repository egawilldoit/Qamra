import type { ErrorDto } from '../../shared/api'

export const SESSION_EXPIRED_CODE = 'session_expired'

export class ApiRequestError extends Error {
  readonly status: number
  readonly code: string
  readonly requestId: string
  readonly retryAt?: number

  constructor(
    status: number,
    code: string,
    message: string,
    requestId = '',
    retryAt?: number,
  ) {
    super(message)
    this.name = 'ApiRequestError'
    this.status = status
    this.code = code
    this.requestId = requestId
    if (retryAt !== undefined) this.retryAt = retryAt
  }
}

let sessionExpired = false
const sessionListeners = new Set<() => void>()

export function getSessionExpiredSnapshot(): boolean {
  return sessionExpired
}

export function subscribeSessionExpired(listener: () => void): () => void {
  sessionListeners.add(listener)
  return () => {
    sessionListeners.delete(listener)
  }
}

function markSessionExpired(): void {
  if (sessionExpired) return
  sessionExpired = true
  for (const listener of sessionListeners) listener()
}

function sessionExpiredError(status = 401, requestId = ''): ApiRequestError {
  markSessionExpired()
  return new ApiRequestError(
    status,
    SESSION_EXPIRED_CODE,
    'Your session ended. Sign in again.',
    requestId,
  )
}

function isErrorDto(value: unknown): value is ErrorDto {
  if (typeof value !== 'object' || value === null) return false
  const error = (value as { error?: unknown }).error
  if (typeof error !== 'object' || error === null) return false
  const record = error as Record<string, unknown>
  if (typeof record.code !== 'string') return false
  if (typeof record.message !== 'string') return false
  if (typeof record.requestId !== 'string') return false
  if (record.retryAt !== undefined && typeof record.retryAt !== 'number') return false
  return true
}

export type ApiInit = {
  method?: string
  /** A blob goes as it is, everything else as JSON. */
  body?: unknown
  signal?: AbortSignal
}

async function request(path: string, init: ApiInit, accept: string): Promise<{ response: Response; isJson: boolean }> {
  const method = (
    init.method ?? (init.body !== undefined ? 'POST' : 'GET')
  ).toUpperCase()
  const isWrite = method !== 'GET' && method !== 'HEAD'

  const headers = new Headers()
  headers.set('Accept', accept)
  if (isWrite) headers.set('X-Qamra-Request', '1')
  const raw = init.body instanceof Blob ? init.body : null
  if (init.body !== undefined) headers.set('Content-Type', raw ? 'application/octet-stream' : 'application/json')

  let response: Response
  try {
    response = await fetch(path, {
      method,
      headers,
      body: raw ?? (init.body === undefined ? undefined : JSON.stringify(init.body)),
      signal: init.signal,
      credentials: 'same-origin',
      redirect: 'manual',
      cache: 'no-store',
    })
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    throw new ApiRequestError(
      0,
      'network',
      'Could not reach Qamra. Check the connection and try again.',
    )
  }

  if (
    response.type === 'opaqueredirect' ||
    response.type === 'opaque' ||
    response.type === 'error'
  ) {
    throw sessionExpiredError(401)
  }

  const contentType = response.headers.get('content-type') ?? ''
  const isJson = /\bapplication\/(?:[\w.+-]+\+)?json\b/i.test(contentType)

  if (response.status === 401) {
    let requestId = ''
    if (isJson) {
      try {
        const payload: unknown = await response.json()
        if (isErrorDto(payload)) requestId = payload.error.requestId
      } catch {
        requestId = ''
      }
    }
    throw sessionExpiredError(401, requestId)
  }
  return { response, isJson }
}

/** An answer that arrives while it is written. An error is still a normal JSON answer. */
export async function openStream(path: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  const { response, isJson } = await request(path, { signal }, 'text/event-stream')
  if (response.ok && response.body && response.headers.get('content-type')?.startsWith('text/event-stream')) {
    return response.body
  }
  await readJson(response, isJson)
  throw new ApiRequestError(response.status, 'bad_response', 'Qamra sent an answer this page could not read. Try again.')
}

export async function api<T>(path: string, init: ApiInit = {}): Promise<T> {
  const { response, isJson } = await request(path, init, 'application/json')
  return readJson<T>(response, isJson)
}

async function readJson<T>(response: Response, isJson: boolean): Promise<T> {
  if (response.status === 204 || response.status === 205) {
    return undefined as T
  }

  if (!isJson) {
    throw new ApiRequestError(
      response.status,
      'bad_response',
      'Qamra sent an answer this page could not read. Try again.',
    )
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new ApiRequestError(
      response.status,
      'bad_response',
      'Qamra sent an answer this page could not read. Try again.',
    )
  }

  if (!response.ok) {
    if (isErrorDto(payload)) {
      const { code, message, requestId, retryAt } = payload.error
      throw new ApiRequestError(response.status, code, message, requestId, retryAt)
    }
    throw new ApiRequestError(
      response.status,
      'internal',
      `The request failed (${response.status}). Try again.`,
    )
  }

  return payload as T
}
