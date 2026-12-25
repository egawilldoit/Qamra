import { type ConnectorDefinition, allOperations } from '../../connectors/contract'
import type { McpClient, ToolDescription } from '../../connectors/mcp'
import { sha256 } from '../crypto'

export type CapabilityStatus = 'ok' | 'missing' | 'incompatible'
export type ContractReport = { capabilities: Record<string, CapabilityStatus>; digest: string }

function statusOf(tool: ToolDescription | undefined, sent: readonly string[]): CapabilityStatus {
  if (!tool) return 'missing'
  const properties = tool.inputSchema?.properties ?? {}
  const required = tool.inputSchema?.required ?? []
  return sent.every((name) => name in properties) && required.every((name) => sent.includes(name))
    ? 'ok'
    : 'incompatible'
}

/** Compares advertised tools with the reviewed contract. New tools are ignored. */
export async function checkContract(
  client: McpClient,
  connector: ConnectorDefinition,
): Promise<ContractReport> {
  const tools = await client.listTools()
  const byName = new Map(tools.map((tool) => [tool.name, tool]))
  const capabilities: Record<string, CapabilityStatus> = {}
  const reviewed: unknown[] = []
  for (const [name, operation] of Object.entries(allOperations(connector))) {
    const tool = byName.get(name)
    capabilities[name] = statusOf(tool, operation.arguments)
    reviewed.push([name, tool?.inputSchema ?? null])
  }
  return { capabilities, digest: await sha256(JSON.stringify(reviewed)) }
}
