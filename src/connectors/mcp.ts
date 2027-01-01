import { z } from 'zod'
import { ConnectorError, parseRetryAfter, safeDetail } from './errors'
import { type Budget, readText } from './http'

/**
 * Minimal MCP client over Streamable HTTP.
 *
 * 'stateless' speaks revision 2026-07-28: no session, a `_meta` envelope and
 * mirrored headers on every request. 'session' speaks 2025-11-25: initialize,
 * then an optional session ID that is deleted on close.
 *
 * The official SDK is not bundled: its validators would use most of the 10 ms
 * CPU allowance of a free Worker invocation.
 */
export type McpEra = 'stateless' | 'session'

const VERSION: Record<McpEra, string> = { stateless: '2026-07-28', session: '2025-11-25' }
const SESSION_VERSIONS = new Set(['2025-11-25', '2025-06-18', '2025-03-26'])
const CLIENT_INFO = { name: 'qamra', version: '1.0.0' }
const MAX_RESPONSE_BYTES = 1_500_000
const MAX_TOOL_PAGES = 5

const rpcResponse = z.object({
  id: z.union([z.string(), z.number()]).nullish(),
  result: z.record(z.string(), z.unknown()).optional(),
  error: z.object({ code: z.number() }).optional(),
})

const toolSchema = z.object({
  name: z.string(),
  inputSchema: z
    .object({
      properties: z.record(z.string(), z.unknown()).optional(),
      required: z.array(z.string()).optional(),
    })
    .optional(),
})
export type ToolDescription = z.infer<typeof toolSchema>
const toolPage = z.object({ tools: z.array(toolSchema), nextCursor: z.string().nullish() })

const toolResult = z.object({
  isError: z.boolean().optional(),
  resultType: z.string().optional(),
  structuredContent: z.unknown().optional(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
})

export type McpOptions = {
  url: string
  era: McpEra
  /** Global fetch, or a Workers VPC binding's fetch. */
  fetcher: (request: Request) => Promise<Response>
  bearer: string
  /** Compile-time allowlist. Anything else is refused before dispatch. */
  allowedTools: ReadonlySet<string>
  budget: Budget
}

export class McpClient {
  readonly #options: McpOptions
  #nextId = 1
  #sessionId: string | null = null
  #negotiated: string | null = null
  #connecting: Promise<void> | null = null

  constructor(options: McpOptions) {
    this.#options = options
  }

  /** Concurrent scopes share one handshake. */
  connect(): Promise<void> {
    this.#connecting ??= this.#handshake()
    return this.#connecting
  }

  async #handshake(): Promise<void> {
    if (this.#options.era === 'stateless') {
      this.#negotiated = VERSION.stateless
      return
    }
    const result = await this.#request('initialize', {
      protocolVersion: VERSION.session,
      capabilities: {},
      clientInfo: CLIENT_INFO,
    })
    const version = result.protocolVersion
    if (typeof version !== 'string' || !SESSION_VERSIONS.has(version)) {
      throw new ConnectorError('contract_mismatch')
    }
    this.#negotiated = version
    const accepted = await this.#send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    await accepted.body?.cancel()
  }

  async listTools(): Promise<ToolDescription[]> {
    await this.connect()
    const tools: ToolDescription[] = []
    const seen = new Set<string>()
    let cursor: string | undefined
    for (let page = 0; page < MAX_TOOL_PAGES; page += 1) {
      const parsed = toolPage.safeParse(
        await this.#request('tools/list', cursor === undefined ? {} : { cursor }),
      )
      if (!parsed.success) throw new ConnectorError('contract_mismatch')
      tools.push(...parsed.data.tools)
      if (!parsed.data.nextCursor) return tools
      cursor = parsed.data.nextCursor
      if (seen.has(cursor)) throw new ConnectorError('contract_mismatch')
      seen.add(cursor)
    }
    throw new ConnectorError('contract_mismatch')
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (!this.#options.allowedTools.has(name)) throw new ConnectorError('forbidden')
    await this.connect()
    const parsed = toolResult.safeParse(
      await this.#request('tools/call', { name, arguments: args }),
    )
    if (!parsed.success) throw new ConnectorError('contract_mismatch')
    const { isError, resultType, structuredContent, content } = parsed.data
    if (resultType !== undefined && resultType !== 'complete') {
      throw new ConnectorError('contract_mismatch')
    }
    const payload = structuredContent ?? parseTextContent(content)
    if (isError) throw classifyToolError(payload, content?.find((part) => part.type === 'text')?.text)
    if (payload === undefined) throw new ConnectorError('contract_mismatch')
    return payload
  }

  /** Best effort: an abandoned session expires on the server. */
  async close(): Promise<void> {
    if (!this.#sessionId) return
    const headers = this.#headers()
    this.#sessionId = null
    try {
      const response = await this.#options.fetcher(
        new Request(this.#options.url, {
          method: 'DELETE',
          headers,
          redirect: 'manual',
          signal: AbortSignal.timeout(2_000),
        }),
      )
      await response.body?.cancel()
    } catch {
      return
    }
  }

  #headers(): Headers {
    const headers = new Headers({
      authorization: `Bearer ${this.#options.bearer}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
    })
    if (this.#negotiated) headers.set('mcp-protocol-version', this.#negotiated)
    if (this.#sessionId) headers.set('mcp-session-id', this.#sessionId)
    return headers
  }

  async #send(message: {
    jsonrpc: '2.0'
    id?: number
    method: string
    params?: Record<string, unknown>
  }): Promise<Response> {
    const { budget, fetcher, url, era } = this.#options
    const signal = budget.startCall()
    const headers = this.#headers()
    if (era === 'stateless') {
      headers.set('mcp-method', message.method)
      const name = message.params?.name
      if (message.method === 'tools/call' && typeof name === 'string') headers.set('mcp-name', name)
    }
    let response: Response
    try {
      response = await fetcher(
        new Request(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(message),
          redirect: 'manual',
          signal,
        }),
      )
    } catch {
      throw new ConnectorError(signal.aborted ? 'timeout' : 'network')
    }
    if (response.ok) return response
    await response.body?.cancel()
    throw classifyStatus(response)
  }

  async #request(
    method: string,
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const id = this.#nextId
    this.#nextId += 1
    const response = await this.#send({
      jsonrpc: '2.0',
      id,
      method,
      params: this.#options.era === 'stateless' ? { ...params, _meta: envelope } : params,
    })
    if (method === 'initialize') this.#sessionId = response.headers.get('mcp-session-id')

    let text: string
    try {
      text = await readText(response, MAX_RESPONSE_BYTES, (n) => this.#options.budget.addBytes(n))
    } catch (error) {
      throw error instanceof ConnectorError ? error : new ConnectorError('timeout')
    }
    const isStream = response.headers.get('content-type')?.includes('text/event-stream') ?? false
    for (const candidate of isStream ? sseMessages(text) : [text]) {
      const parsed = rpcResponse.safeParse(parseJson(candidate))
      if (!parsed.success || parsed.data.id !== id) continue
      if (parsed.data.error) {
        // Invalid params, unknown method and header mismatch are contract changes.
        const contract = [-32600, -32601, -32602, -32020].includes(parsed.data.error.code)
        throw new ConnectorError(contract ? 'contract_mismatch' : 'tool_error')
      }
      if (parsed.data.result) return parsed.data.result
    }
    throw new ConnectorError('contract_mismatch')
  }
}

const envelope = {
  'io.modelcontextprotocol/protocolVersion': VERSION.stateless,
  'io.modelcontextprotocol/clientInfo': CLIENT_INFO,
  'io.modelcontextprotocol/clientCapabilities': {},
}

function classifyStatus(response: Response): ConnectorError {
  const { status } = response
  if (status === 401) return new ConnectorError('unauthorized')
  if (status === 403) return new ConnectorError('forbidden')
  if (status === 429) {
    const now = Date.now()
    return new ConnectorError(
      'rate_limited',
      parseRetryAfter(response.headers.get('retry-after'), now) ?? now + 60_000,
    )
  }
  if (status === 408 || status === 504) return new ConnectorError('timeout')
  if (status >= 500) return new ConnectorError('server_error')
  return new ConnectorError('contract_mismatch')
}

const errorPayload = z.object({ error: z.union([z.string(), z.object({ code: z.string() })]) })
const FORBIDDEN_CODES = new Set(['FORBIDDEN', 'PERMISSION_DENIED', 'INSUFFICIENT_SCOPE', 'access_denied'])
const UNAUTHORIZED_CODES = new Set(['UNAUTHENTICATED', 'UNAUTHORIZED'])

function classifyToolError(payload: unknown, text: string | undefined): ConnectorError {
  let reported: unknown
  const parsed = errorPayload.safeParse(payload)
  if (parsed.success) {
    const { error } = parsed.data
    const code = typeof error === 'string' ? error : error.code
    reported = code
    if (FORBIDDEN_CODES.has(code)) return new ConnectorError('forbidden')
    if (UNAUTHORIZED_CODES.has(code)) return new ConnectorError('unauthorized')
    if (code === 'RATE_LIMITED') return new ConnectorError('rate_limited', Date.now() + 60_000)
  }
  const failure = new ConnectorError('tool_error')
  // Google answers in prose, so a missing record is recognised by its words.
  failure.detail = text && /\b(?:not found|notFound|NOT_FOUND|has been deleted)\b/.test(text.slice(0, 2_000)) ? 'not_found' : safeDetail(reported, text)
  return failure
}

function parseTextContent(content: { type: string; text?: string | undefined }[] | undefined): unknown {
  const text = content?.find((part) => part.type === 'text')?.text
  return text === undefined ? undefined : parseJson(text)
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function* sseMessages(text: string): Generator<string> {
  for (const block of text.split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n')
    if (data) yield data
  }
}
