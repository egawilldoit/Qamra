import type { ContentDto } from '../shared/api'
import type { McpClient } from './mcp'

/** Reads one item in full when the owner opens it. Nothing it returns is stored. */
export type ContentReader = {
  operation: string
  read: (client: McpClient, nativeKey: string) => Promise<ContentDto>
}
