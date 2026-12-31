import { useEffect, useRef, useState } from 'react'
import { Popover } from '@astryxdesign/core/Popover'
import { Heading } from '@astryxdesign/core/Heading'
import { Text } from '@astryxdesign/core/Text'
import { AlertTriangle, Wifi } from 'lucide-react'
import { Link } from '@tanstack/react-router'
import type { ConnectionDto, CoverageDto } from '../../shared/api'
import { healthSources, scopeIssue } from '../lib/data-health'
import { Button } from './button'
import { useAnnounce } from './live-region'
import { useOverview } from '../lib/queries'

export function DataHealth({ connections, coverage, egaSyncEnabled, loading, unavailable }: {
  connections: ConnectionDto[]; coverage: CoverageDto[]; egaSyncEnabled: boolean; loading:boolean; unavailable:boolean
}) {
  const sources=healthSources(connections,coverage)
  const issues=sources.filter(({connection,connectionIssue,scopes})=>
    (connection.id!=='ega'||egaSyncEnabled) && (connectionIssue!==null||scopes.some(scope=>scope.issue!==null)))
  const text = loading ? 'Checking' : unavailable ? 'Unable to check sources' : issues.length ? issues.length + ' need attention' : 'Sources healthy'
  const [open,setOpen]=useState(false)
  const announce=useAnnounce()
  const previous=useRef(text)
  useEffect(()=>{
    if(open && previous.current!==text) announce('Data health: '+text)
    previous.current=text
  },[open,text,announce])
  return <Popover label="Data health" isOpen={open} onOpenChange={setOpen} presentation="popover" alignment="end" width="var(--health-panel-width)"
    content={<section aria-label="Source health" className="flex max-h-[min(65dvh,var(--health-panel-height))] px-3 py-2 min-w-0 flex-col gap-3 overflow-y-auto">
      <Heading level={2}>Data health</Heading>
      <Text as="p" display="block" color="secondary">Saved data remains available while sources sync.</Text>
      {loading ? <Text as="p" display="block">Checking sources…</Text> : null}
      {unavailable ? <Text as="p" display="block">Could not refresh source health. Showing last known details when available.</Text> : null}
      {sources.length ? sources.map(({connection,connectionIssue,scopes}) => {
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
      }) : !loading&&!unavailable ? <Text as="p" display="block">No sources connected.</Text> : null}
      <Link to="/settings/connections">Manage connections</Link>
    </section>}>
    <Button variant="quiet" size="sm" aria-label={'Data health: '+text} title={'Data health: '+text}>
      {issues.length || unavailable ? <AlertTriangle aria-hidden="true" className="size-4 text-warn" /> : <Wifi aria-hidden="true" className="size-4" />}
      <span className="hidden min-[900px]:inline"><Text color="inherit">Data health</Text></span>
    </Button>
  </Popover>
}

/** Only show a view's newly observed issue until the central health query catches up. */
export function ScopedHealthNote({coverage}:{coverage:CoverageDto[]}) {
  const overview=useOverview().data
  const latest=coverage.filter(scope=>scope.errorCode!==null && !overview?.coverage.some(global=>
    global.connectionId===scope.connectionId && global.scopeId===scope.scopeId &&
    ((global.observedAt??0)>=(scope.observedAt??0) || scopeIssue(global)===scopeIssue(scope))))
  if(!latest.length)return null
  return <Text as="p" display="block" size="sm" color="secondary">
    {latest.map(scope=>scope.label+': '+scopeIssue(scope)).join(' · ')}
  </Text>
}
