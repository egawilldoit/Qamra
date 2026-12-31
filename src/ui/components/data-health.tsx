import { Popover } from '@astryxdesign/core/Popover'
import { Heading } from '@astryxdesign/core/Heading'
import { Text } from '@astryxdesign/core/Text'
import { AlertTriangle, Wifi } from 'lucide-react'
import { Link } from '@tanstack/react-router'
import type { ConnectionDto, CoverageDto } from '../../shared/api'
import { healthSources } from '../lib/data-health'
import { Button } from './button'

export function DataHealth({ connections, coverage, egaSyncEnabled, loading, unavailable }: {
  connections: ConnectionDto[]; coverage: CoverageDto[]; egaSyncEnabled: boolean; loading:boolean; unavailable:boolean
}) {
  const sources=healthSources(connections,coverage)
  const issues=sources.filter(({connection,connectionIssue,scopes})=>
    (connection.id!=='ega'||egaSyncEnabled) && (connectionIssue!==null||scopes.some(scope=>scope.issue!==null)))
  const text = loading ? 'Checking' : unavailable ? 'Unable to check sources' : issues.length ? issues.length + ' need attention' : 'Sources healthy'
  return <Popover label="Data health" presentation="popover" alignment="end" width={328}
    content={<section aria-label="Source health" className="flex max-h-[min(65dvh,520px)] min-w-0 flex-col gap-3 overflow-y-auto">
      <Heading level={2}>Data health</Heading>
      <Text as="p" display="block" color="secondary">Saved data remains available while sources sync.</Text>
      {loading ? <Text as="p" display="block">Checking sources…</Text> : unavailable ? <Text as="p" display="block">Source health could not be loaded. Try again from Connections.</Text> : sources.length ? sources.map(({connection,connectionIssue,scopes}) => {
        const disabled=connection.id==='ega'&&!egaSyncEnabled
        return <section key={connection.id} className="border-t border-line pt-2">
          <Heading level={3}>{connection.label}</Heading>
          <Text as="p" display="block" color={disabled||connectionIssue?'secondary':'primary'}>
            {disabled?'Sync disabled':connectionIssue??'Connected'}
          </Text>
          {!disabled && scopes.map((scope,index)=><Text as="p" display="block" size="sm" color="secondary" key={scope.label+index}>
            {scope.label}: {scope.issue??'up to date'}
          </Text>)}
        </section>
      }) : <Text as="p" display="block">No sources connected.</Text>}
      <Link to="/settings/connections">Manage connections</Link>
    </section>}>
    <Button variant="quiet" size="sm" aria-label={'Data health: '+text} title={'Data health: '+text}>
      {issues.length || unavailable ? <AlertTriangle aria-hidden="true" className="size-4 text-warn" /> : <Wifi aria-hidden="true" className="size-4" />}
      <span className="hidden min-[900px]:inline">Data health</span>
    </Button>
  </Popover>
}
