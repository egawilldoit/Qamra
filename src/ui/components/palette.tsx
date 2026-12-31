import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from '@tanstack/react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CommandPalette, CommandPaletteInput } from '@astryxdesign/core/CommandPalette'
import type { SearchableItem, SearchSource } from '@astryxdesign/core/Typeahead'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { Stack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { api } from '../lib/api'
import { formatMadMinor } from '../../domain/money'
import { SEARCH_PAGES, type SearchHit, type SearchResults } from '../../shared/search'
import { useNativeProject } from './native'
import { Button } from './button'
import type { Space } from '../lib/spaces'
import { useAnnounce } from './live-region'
import { useSettings } from '../lib/queries'

type Action='task'|'expense'|'timer-start'|'timer-stop'|'today'|'archive-list'|'archive'
type Hit=SearchHit|{id:string;group:'actions';label:string;detail:string;action:Action;projectId?:string}
type PaletteHit=SearchableItem<{group:string;hit:Hit}>
const GROUP_LABEL={tasks:'Tasks',projects:'Projects',expenses:'Expenses',bots:'Bots',sessions:'Sessions',pages:'Pages',actions:'Actions'} as const
const actions=(running:boolean,projectId?:string):Hit[]=>[
  {id:'action:task',group:'actions',label:'New task',detail:'Capture work',action:'task'},
  {id:'action:expense',group:'actions',label:'New expense',detail:'Record spending',action:'expense'},
  {id:'action:timer-start',group:'actions',label:running?'Switch timer':'Start timer',detail:'Choose task',action:'timer-start'},
  ...(running?[{id:'action:timer-stop',group:'actions',label:'Stop timer',detail:'Save session',action:'timer-stop'} as Hit]:[]),
  {id:'action:today',group:'actions',label:'Go to Today',detail:'Work',action:'today'},
  ...(projectId&&projectId!=='unmapped'?[{id:'action:archive-current',group:'actions',label:'Archive current project',detail:'Confirm first',action:'archive',projectId} as Hit]:[]),
  {id:'action:archive-list',group:'actions',label:'Archive project…',detail:'Search project or manage projects',action:'archive-list'},
]

const flatten=(data:SearchResults):SearchHit[]=>Object.values(data.groups).flat()
function itemId(hit:Hit){return hit.group==='actions'||hit.group==='pages'?hit.id:hit.group+':'+hit.id}
function matched(hit:Hit,q:string){return (hit.label+' '+hit.detail).toLowerCase().includes(q.toLowerCase())}

export function Palette({open,onOpenChange,onQuickCreate,onTimerAction,running}:{
  open:boolean
  onOpenChange:(open:boolean)=>void
  onQuickCreate:(space:Space)=>void
  onTimerAction:(kind:'start'|'stop')=>void
  running:boolean
}){
  const navigate=useNavigate()
  const pathname=useLocation().pathname
  const currentProject=pathname.startsWith('/projects/')?pathname.split('/')[2]:undefined
  const [archiveId,setArchiveId]=useState<string|undefined>(undefined)
  const [error,setError]=useState('')
  const recent=useRef<Hit[]>([])
  const lookup=useRef(new Map<string,Hit>())
  const selected=useRef<Hit|null>(null)
  const announce=useAnnounce()
  const titlePolicy=useSettings().data?.titlePolicy
  const source=useMemo<SearchSource<PaletteHit>>(()=>{
    let controller:AbortController|null=null
    const cancel=()=>{controller?.abort();controller=null}
    const prepare=(hits:Hit[],groupOverride?:string)=>hits.map(hit=>{
      const id=itemId(hit)
      lookup.current.set(id,hit)
      return {id,label:hit.label,auxiliaryData:{group:groupOverride??GROUP_LABEL[hit.group],hit}}
    })
    return {
      bootstrap:async()=>{
        cancel();setError('')
        lookup.current.clear()
        const old=recent.current
        const ids=old.filter(hit=>hit.group!=='pages'&&hit.group!=='actions').map(hit=>hit.group+':'+hit.id)
        let refreshed:SearchHit[]=[]
        if(ids.length){
          const next=new AbortController();controller=next
          try{const result=await api<SearchResults>('/api/search?recent='+encodeURIComponent(ids.join(',')),{signal:next.signal})
            if(next.signal.aborted)return []
            refreshed=flatten(result)
          }catch{if(next.signal.aborted)return []}
        }
        // A recent entity is re-projected by the server so archived/private
        // labels cannot survive a subsequent archive or title-policy change.
        recent.current=old.flatMap(hit=>hit.group==='pages'?[hit]:refreshed.filter(fresh=>itemId(fresh)===itemId(hit)))
        const seen=new Set(recent.current.map(itemId))
        return [...prepare(recent.current,'Recent'),...prepare(actions(running,currentProject)),...prepare(SEARCH_PAGES.slice(0,4).filter(hit=>!seen.has(itemId(hit))))]
      },
      cancel,
      search:async(raw)=>{
        cancel();setError('')
        const cmd=raw.trim().startsWith('>')
        const q=raw.trim().replace(/^>\s*/,'')
        const actionHits=actions(running,currentProject).filter(hit=>!q||matched(hit,q))
        if(cmd&&(!/^archive\s+\S/i.test(q)||actionHits.some(hit=>hit.label.toLowerCase()===q.toLowerCase())))return prepare(actionHits)
        const term=cmd?q.replace(/^archive\s+/i,''):q
        if(term.length<2)return prepare(cmd?actionHits:[...actionHits,...SEARCH_PAGES.filter(hit=>matched(hit,term)).slice(0,8)])
        const next=new AbortController();controller=next
        try{
          await new Promise(resolve=>setTimeout(resolve,250))
          if(next.signal.aborted)return []
          const result=await api<SearchResults>('/api/search?q='+encodeURIComponent(term.slice(0,120)),{signal:next.signal})
          if(next.signal.aborted)return []
          if(cmd)return prepare(result.groups.projects.map(hit=>({id:'archive:'+hit.id,group:'actions',label:'Archive '+hit.label,detail:'Confirm first',action:'archive',projectId:hit.id})))
          const found=flatten(result)
          const exact=found.filter(hit=>hit.label.toLowerCase()===term.toLowerCase())
          const rest=found.filter(hit=>!exact.includes(hit))
          return prepare([...exact,...rest,...actionHits])
        }catch{
          if(!next.signal.aborted){setError('Search could not be loaded. Try again.');announce('Search could not be loaded.')}
          return []
        }
      },
    }
  },[running,currentProject,announce,titlePolicy])

  // Selection fires before the library closes its native dialog. Delay routing
  // and legacy create dialogs until the old modal surface has been dismissed.
  const go=(hit:Hit)=>{
    if(hit.group==='actions'){
      const action=hit.action
      if(action==='task'||action==='expense')onQuickCreate(action==='task'?'work':'money')
      else if(action==='timer-start'||action==='timer-stop')onTimerAction(action==='timer-start'?'start':'stop')
      else if(action==='today')void navigate({to:'/'})
      else if(action==='archive-list')void navigate({to:'/settings/projects'})
      else if(action==='archive'&&hit.projectId)setArchiveId(hit.projectId)
      return
    }
    recent.current=[hit,...recent.current.filter(old=>itemId(old)!==itemId(hit))].slice(0,5)
    if(hit.group==='tasks')void navigate({to:'/',search:{task:hit.id}})
    else if(hit.group==='projects')void navigate({to:'/projects/$id',params:{id:hit.id}})
    else if(hit.group==='expenses')void navigate({to:'/money',search:{section:'movements',movement:hit.id,...(hit.periodId?{period:hit.periodId}:{})}})
    else if(hit.group==='bots'||hit.group==='sessions')void navigate({to:'/items/$id',params:{id:hit.id}})
    else if(hit.to)void navigate({to:hit.to,search:hit.search??{}})
  }
  useEffect(()=>{
    if(open||!selected.current)return
    const hit=selected.current
    selected.current=null
    const timer=setTimeout(()=>go(hit),220)
    return()=>clearTimeout(timer)
  },[open])
  return <>
    <CommandPalette<PaletteHit> isOpen={open} onOpenChange={onOpenChange} label="Command palette" className="qamra-palette-dialog"
      searchSource={source} input={<CommandPaletteInput label="Search tasks, projects, expenses, bots and sessions" placeholder="Search tasks, projects, expenses, bots…"/>}
      width="38rem" maxHeight="75dvh" emptySearchText={error||'No results'} emptyBootstrapText="Type to search"
      onValueChange={id=>{selected.current=lookup.current.get(id)??null}}
      renderItem={item=><Stack direction="horizontal" gap={2} justify="between" align="center" className="min-w-0 w-full">
        <Text weight="medium" wordBreak="break-word">{item.label}</Text>
        <Text color="secondary" size="sm">{item.auxiliaryData?.hit.group==='expenses'?formatMadMinor(item.auxiliaryData.hit.amountMinor??0)+' · ':''}{item.auxiliaryData?.hit.detail}</Text>
      </Stack>}/>
    <ArchiveProjectDialog id={archiveId} onClose={()=>setArchiveId(undefined)} onArchived={id=>{recent.current=recent.current.filter(hit=>hit.group!=='projects'||hit.id!==id);setArchiveId(undefined)}}/>
  </>
}
function ArchiveProjectDialog({id,onClose,onArchived}:{id?:string;onClose:()=>void;onArchived:(id:string)=>void}){
  const project=useNativeProject(id??'',Boolean(id))
  const row=project.data?.project
  const client=useQueryClient(),navigate=useNavigate(),announce=useAnnounce()
  const mutation=useMutation({mutationFn:()=>api('/api/native/projects/'+encodeURIComponent(id??''),{method:'PATCH',body:{status:'archived',revision:row?.revision}}),
    onSuccess:()=>{void client.invalidateQueries({queryKey:['native']});void client.invalidateQueries({queryKey:['projects']});announce('Project archived');if(id)onArchived(id);void navigate({to:'/projects'})}})
  return <Dialog isOpen={Boolean(id)} onOpenChange={open=>{if(!open)onClose()}} className="qamra-stop-dialog" purpose="form">
    <div className="p-4"><DialogHeader title="Archive project"/>
      {row?<p className="py-3">Archive <strong>{row.name}</strong>? Its tasks and time are preserved, and you can restore it later.</p>:project.isError?<p>Could not load the project.</p>:<p>Loading project…</p>}
      {mutation.isError?<p role="alert">Could not archive this project. Refresh and try again.</p>:null}
      <div className="flex justify-end gap-2"><Button variant="quiet" onClick={onClose}>Cancel</Button><Button disabled={!row||row.isInbox||row.archived} pending={mutation.isPending} onClick={()=>mutation.mutate()}>Archive project</Button></div>
    </div>
  </Dialog>
}
