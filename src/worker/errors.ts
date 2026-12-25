export class ApiError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 503
  readonly code: string
  readonly retryAt: number | undefined
  constructor(status: ApiError['status'], code: string, message: string, retryAt?: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.retryAt = retryAt
  }
}

export const notFound = () => new ApiError(404, 'not_found', 'This is no longer available.')
export const conflict = () =>
  new ApiError(409, 'revision_conflict', 'This changed somewhere else. Reload and try again.')
export const invalid = (message: string) => new ApiError(400, 'invalid_request', message)
