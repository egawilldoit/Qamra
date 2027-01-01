import { ConnectorError } from './errors'

/** Hard limits for one synchronization pass, shared by its concurrent scopes. */
export class Budget {
  calls = 0
  bytes = 0
  // Plain fields, so the test runner can load this file without compiling it.
  readonly maxCalls: number
  readonly maxBytes: number
  readonly deadline: number
  readonly callTimeoutMs: number
  constructor(maxCalls: number, maxBytes: number, deadline: number, callTimeoutMs: number) {
    this.maxCalls = maxCalls
    this.maxBytes = maxBytes
    this.deadline = deadline
    this.callTimeoutMs = callTimeoutMs
  }

  startCall(): AbortSignal {
    const remaining = this.deadline - Date.now()
    if (this.calls >= this.maxCalls || remaining < 500) throw new ConnectorError('budget_exhausted')
    this.calls += 1
    return AbortSignal.timeout(Math.min(this.callTimeoutMs, remaining))
  }

  addBytes(count: number): void {
    this.bytes += count
    if (this.bytes > this.maxBytes) throw new ConnectorError('response_too_large')
  }
}

export async function readText(
  response: Response,
  limit: number,
  onBytes?: (count: number) => void,
): Promise<string> {
  if (Number(response.headers.get('content-length') ?? 0) > limit) {
    await response.body?.cancel()
    throw new ConnectorError('response_too_large')
  }
  if (!response.body) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    size += value.byteLength
    try {
      onBytes?.(value.byteLength)
      if (size > limit) throw new ConnectorError('response_too_large')
    } catch (error) {
      await reader.cancel()
      throw error
    }
    text += decoder.decode(value, { stream: true })
  }
}
