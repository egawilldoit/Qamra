import type { Provider } from '../domain/types'
import type { ConnectorDefinition, ScopeDefinition } from './contract'
import { ega } from './ega'
import { hermes } from './hermes'
import { t3 } from './t3'

export const CONNECTORS: Readonly<Record<Provider, ConnectorDefinition>> = { ega, t3, hermes }

export function findScope(provider: Provider, name: string): ScopeDefinition | undefined {
  return CONNECTORS[provider].scopes.find((scope) => scope.name === name)
}
