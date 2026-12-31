import { type FormEvent, useId, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { Stack, StackItem } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { Badge } from '@astryxdesign/core/Badge'
import { TextInput as AstryxTextInput } from '@astryxdesign/core/TextInput'
import { useNativeProjects, type NativeProject, formatTracked } from '../components/native'
import { api } from '../lib/api'
import { useIdempotencyKey } from '../lib/idempotency'
import { SOURCE_LABEL } from '../../domain/labels'
import type { ProjectLinkDto } from '../../shared/api'
import { Button, Field, Select, TextInput } from '../components/button'
import { useAnnounce } from '../components/live-region'
import { Loaded } from '../components/loader'
import { PageHeader, Section } from '../components/section'
import { ErrorState } from '../components/states'
import {
  useAssignLink,
  useProjectLinks,
} from '../lib/queries'

const TYPE_LABEL: Record<ProjectLinkDto['type'], string> = {
  ega_project: 'Project',
  t3_project: 'Project',
  hermes_bot: 'Bot',
  hermes_job: 'Job',
}

function useProjectAction<T>(fn:(input:T)=>Promise<unknown>){
  const client=useQueryClient()
  return useMutation({mutationFn:fn,onSettled:()=>{
    for(const key of ['native','projects','project','project-links','overview','items','activity','outcomes','today','settings'])
      void client.invalidateQueries({queryKey:[key]})
  }})
}

function CreateProject() {
  const id = useId()
  const [name, setName] = useState('')
  const keys=useIdempotencyKey()
  const create=useProjectAction((body:{name:string;idempotencyKey:string})=>api('/api/native/projects',{method:'POST',body}))
  const announce = useAnnounce()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return
    create.mutate(
      { name: name.trim(),idempotencyKey:keys.keyFor({name:name.trim()}) },
      {
        onSuccess: () => {
          setName('');keys.reset()
          announce('Project created')
        },
      },
    )
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
      <Field label="New project" htmlFor={id} className="min-w-0 flex-1 basis-52">
        <TextInput
          id={id}
          value={name}
          maxLength={80}
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <Button type="submit" pending={create.isPending} disabled={!name.trim()}>
        Create
      </Button>
      {create.isError ? <ErrorState error={create.error} /> : null}
    </form>
  )
}

const likelyTest=(name:string)=>['hhhhhh','test74','~','qa-project alpha','qa-test','qa-test project','test on the prod db','probe'].includes(name.trim().toLowerCase())||name.trim().toLowerCase().startsWith('rt17865')
type Selection={id:string;name:string;revision:number;archived:boolean;open:number;done:number;trackedSeconds:number}
type Action='archive'|'restore'|'merge'

function ProjectEditor({project,checked,onSelect,disabled}:{project:NativeProject;checked:boolean;onSelect:(value:boolean)=>void;disabled:boolean}){
  const id=useId(),[draft,setDraft]=useState<string|null>(null)
  const update=useProjectAction((body:{name:string;revision:number})=>api('/api/native/projects/'+encodeURIComponent(project.id),{method:'PATCH',body}))
  return <Stack as="li" gap={1.5} paddingBlock={3} className="min-w-0">
    <Stack direction="horizontal" align="start" gap={2}>
      <CheckboxInput label={'Select '+project.name} isLabelHidden value={checked} onChange={onSelect} isDisabled={project.isInbox||disabled}/>
      <StackItem size="fill" className="min-w-0">
        <Stack direction="horizontal" align="center" wrap="wrap" gap={1}>
          <Text weight="semibold" wordBreak="break-word">{project.name}</Text>
          {project.isInbox?<Badge label="Protected"/>:null}
          {project.archived?<Badge label="Archived"/>:null}
          {likelyTest(project.name)?<Badge label="Likely test"/>:null}
        </Stack>
        <Text type="supporting" color="secondary" hasTabularNumbers>{project.tasks.open} open · {project.tasks.done} done · {formatTracked(project.trackedSeconds)}</Text>
      </StackItem>
      {!project.isInbox?<Button variant="quiet" size="sm" aria-label={'Rename '+project.name} onClick={()=>setDraft(project.name)}>Rename</Button>:null}
    </Stack>
    {draft!==null?<form onSubmit={e=>{e.preventDefault();if(draft.trim()&&draft.trim()!==project.name)update.mutate({name:draft.trim(),revision:project.revision},{onSuccess:()=>setDraft(null)})}} className="flex flex-wrap items-end gap-2">
      <Field label="Project name" htmlFor={id} className="min-w-0 flex-1 basis-48"><TextInput id={id} maxLength={80} value={draft} onChange={e=>setDraft(e.target.value)}/></Field>
      <Button type="submit" size="sm" pending={update.isPending} disabled={!draft.trim()||draft.trim()===project.name}>Save</Button>
      <Button variant="quiet" size="sm" onClick={()=>setDraft(null)}>Cancel</Button>
    </form>:null}
    {update.isError?<ErrorState error={update.error}/>:null}
  </Stack>
}

function ProjectCleanup({projects}:{projects:NativeProject[]}){
  const [filter,setFilter]=useState<'active'|'archived'|'all'>('active')
  const [query,setQuery]=useState(''),[onlyTest,setOnlyTest]=useState(false)
  const [selected,setSelected]=useState<Set<string>>(new Set())
  const [confirmation,setConfirmation]=useState<{action:Action;rows:Selection[]}|null>(null)
  const [targetId,setTargetId]=useState(''),[receipt,setReceipt]=useState('')
  const announce=useAnnounce()
  const mutation=useProjectAction((input:{action:Action;rows:Selection[];target?:NativeProject})=>{
    if(input.action==='merge'){
      const source=input.rows[0],target=input.target
      if(!source||!target)throw new Error('Choose source and target projects.')
      return api('/api/native/projects/'+encodeURIComponent(source.id)+'/merge',{method:'POST',body:{targetId:target.id,revision:source.revision,targetRevision:target.revision}})
    }
    return api('/api/native/projects/bulk',{method:'POST',body:{action:input.action,projects:input.rows.map(p=>({id:p.id,revision:p.revision}))}})
  })
  const visible=projects.filter(p=>(filter==='all'||(filter==='archived')===p.archived)&&(!onlyTest||likelyTest(p.name))&&p.name.toLowerCase().includes(query.trim().toLowerCase()))
  const chosen=projects.filter(p=>selected.has(p.id)&&!p.isInbox)
  const eligible=visible.filter(p=>!p.isInbox)
  const targets=projects.filter(p=>!p.archived&&!p.isInbox&&p.id!==confirmation?.rows[0]?.id)
  const toggle=(id:string,value:boolean)=>setSelected(old=>{const next=new Set(old);if(value&&next.size<80)next.add(id);else if(!value)next.delete(id);return next})
  const resetSelection=()=>{setSelected(new Set());setReceipt('')}
  const begin=(action:Action)=>{
    setConfirmation({action,rows:chosen.map(p=>({id:p.id,name:p.name,revision:p.revision,archived:p.archived,open:p.tasks.open,done:p.tasks.done,trackedSeconds:p.trackedSeconds}))})
    setTargetId('');mutation.reset();setReceipt('')
  }
  const close=()=>{if(!mutation.isPending)setConfirmation(null)}
  const target=targets.find(p=>p.id===targetId)
  const actionLabel=confirmation?.action==='merge'?'Merge project':confirmation?.action==='restore'?'Restore projects':'Archive projects'
  return <Stack gap={3}>
    <Text color="secondary" wordBreak="break-word">Archive to hide a project without deleting any tasks or time. Restore it later, or merge a duplicate into one active project. Likely test names are suggestions only.</Text>
    <Stack direction="horizontal" gap={1} wrap="wrap" align="center">
      {(['active','archived','all'] as const).map(value=><Button key={value} variant={filter===value?'primary':'quiet'} size="sm" aria-pressed={filter===value} onClick={()=>{setFilter(value);resetSelection()}}>{value==='active'?'Active':value==='archived'?'Archived':'All'} ({projects.filter(p=>value==='all'||(value==='archived')===p.archived).length})</Button>)}
    </Stack>
    <AstryxTextInput label="Search projects" value={query} onChange={value=>{setQuery(value);resetSelection()}} width="100%"/>
    <CheckboxInput label="Only likely test projects" value={onlyTest} onChange={value=>{setOnlyTest(value);resetSelection()}}/>
    <Stack direction="horizontal" wrap="wrap" gap={2} align="center">
      <CheckboxInput label="Select visible projects" value={eligible.length>0&&eligible.every(p=>selected.has(p.id))?true:eligible.some(p=>selected.has(p.id))?'indeterminate':false}
        isDisabled={eligible.length===0||mutation.isPending} onChange={value=>setSelected(value?new Set(eligible.slice(0,80).map(p=>p.id)):new Set())}/>
      <Text color="secondary" hasTabularNumbers>{chosen.length} selected (max 80)</Text>
      {chosen.length?<Button variant="quiet" size="sm" onClick={resetSelection}>Clear selection</Button>:null}
    </Stack>
    <Stack direction="horizontal" wrap="wrap" gap={1.5} align="center">
      <Button variant={chosen.length>0&&chosen.every(p=>!p.archived)?'primary':'quiet'} size="sm" disabled={!chosen.length||chosen.some(p=>p.archived)} onClick={()=>begin('archive')}>Archive selected</Button>
      <Button variant={chosen.length>0&&chosen.every(p=>p.archived)?'primary':'quiet'} size="sm" disabled={!chosen.length||chosen.some(p=>!p.archived)} onClick={()=>begin('restore')}>Restore selected</Button>
      <Button variant="quiet" size="sm" disabled={chosen.length!==1||chosen[0]?.archived} onClick={()=>begin('merge')}>Merge into…</Button>
    </Stack>
    {receipt?<p role="status" className="text-sm text-ok">{receipt}</p>:null}
    {visible.length===0?<Text color="secondary">No matching projects.</Text>:<ul aria-label="Project cleanup results" className="divide-y divide-line">
      {visible.map(p=><ProjectEditor key={p.id} project={p} checked={selected.has(p.id)} onSelect={value=>toggle(p.id,value)} disabled={mutation.isPending||(!selected.has(p.id)&&chosen.length>=80)}/>)}
    </ul>}
    <Dialog isOpen={confirmation!==null} onOpenChange={open=>{if(!open)close()}} purpose="form" className="qamra-stop-dialog">
      {confirmation?<Stack gap={3} padding={3}>
        <DialogHeader title={actionLabel}/>
        <Text wordBreak="break-word">{confirmation.action==='merge'?'Move all tasks, time records and current source links into the chosen active project. The source is archived. Restoring the source will not undo the move.':confirmation.action==='archive'?'These projects will disappear from normal lists and pickers. Tasks, time and history are retained.':'These projects and their tasks will return to normal lists.'}</Text>
        <ul className="max-h-[32dvh] overflow-y-auto divide-y divide-line">{confirmation.rows.map(p=><li key={p.id} className="py-2"><Text weight="semibold" wordBreak="break-word">{p.name}</Text><Text display="block" color="secondary" type="supporting">{p.open} open · {p.done} done · {formatTracked(p.trackedSeconds)}</Text></li>)}</ul>
        {confirmation.action==='merge'?<Field label="Target project" htmlFor="merge-target-project"><Select id="merge-target-project" value={targetId} onChange={e=>setTargetId(e.target.value)}><option value="">Choose an active project</option>{targets.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>:null}
        {mutation.isError?<ErrorState error={mutation.error}/>:null}
        <Stack direction="horizontal" wrap="wrap" justify="end" gap={2}>
          <Button variant="quiet" disabled={mutation.isPending} onClick={close}>Cancel</Button>
          <Button pending={mutation.isPending} disabled={confirmation.action==='merge'&&!target} onClick={()=>mutation.mutate({action:confirmation.action,rows:confirmation.rows,target},{
            onSuccess:()=>{const msg=confirmation.action==='merge'?'Project merged. Source archived.':confirmation.rows.length+' project'+(confirmation.rows.length===1?'':'s')+(confirmation.action==='archive'?' archived.':' restored.');setReceipt(msg);announce(msg);setSelected(new Set());setConfirmation(null)}
          })}>{actionLabel}</Button>
        </Stack>
      </Stack>:null}
    </Dialog>
  </Stack>
}

function LinkRow({ link, projects }: { link: ProjectLinkDto; projects: NativeProject[] }) {
  const id = useId()
  const assign = useAssignLink()
  const announce = useAnnounce()
  // Held until the next change so one choice can always be reversed.
  const [previous, setPrevious] = useState<string | null | undefined>(undefined)
  const suggestion = projects.find((project) => project.id === link.suggestedProjectId&&!project.archived)
  const choose = (projectId: string | null, isUndo = false) => {
    const before = link.projectId
    assign.mutate(
      { id: link.id, projectId, revision: link.revision },
      {
        onSuccess: () => {
          setPrevious(isUndo ? undefined : before)
          announce(isUndo ? 'Assignment undone' : 'Assignment saved')
        },
      },
    )
  }
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <label htmlFor={id} className="min-w-0 flex-1 basis-48 break-words">
        <span className="font-medium">{link.label}</span>
        <span className="block text-xs text-ink-soft">{TYPE_LABEL[link.type]}</span>
      </label>
      <div className="flex min-w-0 flex-1 basis-56 flex-wrap items-center gap-2">
        <Select
          id={id}
          value={link.projectId ?? ''}
          disabled={assign.isPending}
          onChange={(event) => choose(event.target.value || null)}
        >
          <option value="">{link.type === 'hermes_job' ? 'Same as its bot' : 'Unmapped'}</option>
          {projects
            .filter((project) => !project.archived || project.id === link.projectId)
            .map((project) => (
              <option key={project.id} value={project.id} disabled={project.archived}>
                {project.name}{project.archived?' (archived)':''}
              </option>
            ))}
        </Select>
        {suggestion && !link.projectId ? (
          <Button variant="quiet" size="sm" disabled={assign.isPending} onClick={() => choose(suggestion.id)}>
            Use {suggestion.name}
          </Button>
        ) : null}
        {previous !== undefined ? (
          <Button variant="quiet" size="sm" disabled={assign.isPending} onClick={() => choose(previous, true)}>
            Undo
          </Button>
        ) : null}
      </div>
      {assign.isError ? <ErrorState error={assign.error} /> : null}
    </li>
  )
}

export function ProjectSettingsView() {
  const projectsQuery = useNativeProjects(true)
  const linksQuery = useProjectLinks()
  const projects = projectsQuery.data?.data ?? []
  return (
    <Stack className="mx-auto w-full max-w-[var(--content-list-width)]" gap={4}>
      <PageHeader title="Project settings" />
      <Stack gap={8}>
        <CreateProject />
        <Section title="Project cleanup">
          <Loaded query={projectsQuery} rows={3}>{({data})=><ProjectCleanup projects={data}/>}</Loaded>
        </Section>
        <Section title="Assign sources">
          <p className="max-w-[65ch] pb-2 text-sm text-ink-soft">
            Assign a Hermes bot only if it works for one project. A job can have its own project. History
            keeps the project it was recorded under.
          </p>
          <Loaded query={linksQuery} rows={4}>
            {({ data }) =>
              data.length > 0 ? (
                <div className="space-y-6">
                  {[...Map.groupBy(data, (link) => link.connectionId)].map(([source, links]) => (
                    <section key={source} aria-label={SOURCE_LABEL[source]}>
                      <h3 className="text-sm font-semibold text-ink-soft">{SOURCE_LABEL[source]}</h3>
                      <ul className="divide-y divide-line">
                        {links.map((link) => (
                          <LinkRow key={link.id} link={link} projects={projects} />
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              ) : (
                <p className="text-ink-soft">Nothing to assign yet. Projects and bots appear after the first sync.</p>
              )
            }
          </Loaded>
        </Section>
      </Stack>
    </Stack>
  )
}
