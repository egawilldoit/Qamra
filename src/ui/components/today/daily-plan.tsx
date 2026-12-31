import { type ComponentProps,lazy,Suspense,useMemo,useRef,useState } from 'react'
import { Link } from '@tanstack/react-router'
import { X } from 'lucide-react'
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'
import { Dialog,DialogHeader } from '@astryxdesign/core/Dialog'
import { Stepper,Step } from '@astryxdesign/core/Stepper'
import { Stack,StackItem } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { Heading } from '@astryxdesign/core/Heading'
import type { DateInput as DateInputType } from '@astryxdesign/core/DateInput'
const DateInput=lazy(()=>import('@astryxdesign/core/DateInput').then(m=>({default:m.DateInput})))
import { TextArea } from '@astryxdesign/core/TextArea'
import { TextInput as AstryxTextInput } from '@astryxdesign/core/TextInput'
import { addDays,daysBetween } from '../../../domain/time'
import { api } from '../../lib/api'
import { useIdempotencyKey } from '../../lib/idempotency'
import { useOpenTask } from '../../lib/task-navigation'
import { useNow,formatDuration } from '../../lib/format'
import { Button,IconButton } from '../button'
import { ErrorState } from '../states'
import { Section } from '../section'
import { useNativeTaskList,useWorkTaskMutation,WorkTaskRow } from '../work-tasks'
import { type NativeTask,type NativeTodayDto } from '../native'
import { StopTimerDialog,TaskTimerButton,useNativeTimer } from '../timer'

type Action='today'|'reschedule'|'someday'|'drop'|'anytime'|'done'|'evening'
type Change={id:string;revision:number;action:Action;date?:string}
const labels:Record<Action,string>={today:'Do today',reschedule:'Reschedule',someday:'Someday',drop:'Drop',anytime:'Anytime',done:'Done',evening:'This evening'}
const TRIAGE_ACTIONS:Action[]=['today','reschedule','someday','drop','evening']
const likelyTest=(name:string|null)=>!!name&&(['hhhhhh','test74','~','qa-project alpha','qa-test','qa-test project','test on the prod db','probe'].includes(name.trim().toLowerCase())||name.trim().toLowerCase().startsWith('rt17865'))
const ref=(t:NativeTask)=>({id:t.id,revision:t.revision})
const useBulk=(date:string)=>{
  const ids=useIdempotencyKey()
  return useWorkTaskMutation((changes:Change[])=>{
    const payload={date,changes}
    return api('/api/native/tasks/bulk',{method:'POST',body:{...payload,operationId:ids.keyFor(payload).slice(3)}}).then(x=>{ids.reset();return x})
  })
}
export function TaskPlanActions({task,date}:{task:NativeTask;date:string}){
  const bulk=useBulk(date)
  const action=(action:Action)=>bulk.mutate([{...ref(task),action}])
  return <Stack direction="horizontal" wrap="wrap" gap={1}>
    <Button size="sm" variant="quiet" disabled={bulk.isPending} onClick={()=>action('today')}>Do today</Button>
    <Button size="sm" variant="quiet" disabled={bulk.isPending} onClick={()=>action('evening')}>This evening</Button>
    {!task.someday?<Button size="sm" variant="quiet" disabled={bulk.isPending} onClick={()=>action('someday')}>Someday</Button>:null}
    {bulk.isError?<ErrorState error={bulk.error}/>:null}
  </Stack>
}
export function NowCard({picks,also}:{picks:NativeTask[];also:NativeTask[]}){
  const running=useNativeTimer().data?.running
  const next=picks[0]??also.find(t=>t.status==='in_progress')??also[0]
  const [open,setOpen]=useState(false)
  const now=useNow(running?1000:15000)
  return <section aria-label="Now" className="rounded-panel border border-line bg-surface p-3">
    <Stack gap={1.5}>
      <Text color="secondary" type="supporting">Now</Text>
      {running?<Stack direction="horizontal" align="center" gap={2}>
        <StackItem size="fill" className="min-w-0"><Heading level={2} wordBreak="break-word">{running.taskTitle}</Heading><Text hasTabularNumbers color="secondary">{formatDuration(Math.max(0,Math.floor((now-running.startedAt)/1000)))}</Text></StackItem>
        <Button onClick={()=>setOpen(true)} aria-label="Stop timer in Now card">Stop</Button>
        <StopTimerDialog open={open} onOpenChange={setOpen} session={running}/>
      </Stack>:next?<Stack direction="horizontal" align="center" gap={2}>
        <StackItem size="fill" className="min-w-0"><Heading level={2} wordBreak="break-word">{next.title}</Heading><Text color="secondary">{next.projectName??'Inbox'}</Text></StackItem>
        <TaskTimerButton taskId={next.id} taskTitle={next.title} label="Start next pick"/>
      </Stack>:<Text color="secondary">Choose a first pick for today, or start any planned task.</Text>}
    </Stack>
  </section>
}

export function OverdueTriage({tasks,date,onApplied}:{tasks:NativeTask[];date:string;onApplied?:(changes:Change[])=>void}){
  const [selected,setSelected]=useState<string[]>([])
  const [limit,setLimit]=useState(8)
  const [confirm,setConfirm]=useState<{action:Action|null;rows:NativeTask[]}|null>(null)
  const [newDate,setNewDate]=useState(addDays(date,1))
  const [dateError,setDateError]=useState(false)
  const bulk=useBulk(date)
  const openTask=useOpenTask()
  const chosen=tasks.filter(t=>selected.includes(t.id))
  const visible=tasks.slice(0,limit)
  const grouped=useMemo(()=>{
    const groups=new Map<string,NativeTask[]>()
    for(const task of visible){
      const overdue=task.plannedForDate&&task.plannedForDate<date?task.plannedForDate:task.dueDate??date
      const age=daysBetween(overdue,date)
      const key=age<=2?'1–2 days':age<=7?'3–7 days':'More than a week'
      const arr=groups.get(key)??[];arr.push(task);groups.set(key,arr)
    }
    return Array.from(groups.entries()).sort((a,b)=>['1–2 days','3–7 days','More than a week'].indexOf(a[0])-['1–2 days','3–7 days','More than a week'].indexOf(b[0]))
  },[visible,date])
  const begin=(action:Action|null,rows:NativeTask[])=>{setConfirm({action,rows});setNewDate(addDays(date,1));setDateError(false);bulk.reset()}
  if(!tasks.length)return <Text color="secondary">No overdue tasks need a decision.</Text>
  return <Stack gap={2}>
    <Stack direction="horizontal" align="center" wrap="wrap" gap={1}>
      <CheckboxInput label="Select visible overdue tasks" value={visible.length>0&&visible.every(t=>selected.includes(t.id))?true:visible.some(t=>selected.includes(t.id))?'indeterminate':false}
        onChange={v=>setSelected(v?visible.slice(0,50).map(t=>t.id):[])} />
      <Text color="secondary" hasTabularNumbers>{chosen.length} selected</Text>
      {chosen.length?<Button size="sm" variant="quiet" onClick={()=>setSelected([])}>Clear</Button>:null}
    </Stack>
    {chosen.length?<Stack direction="horizontal" align="center" wrap="wrap" gap={1}>
      {TRIAGE_ACTIONS.map(action=><Button key={action} size="sm" variant={action==='today'?'primary':'quiet'} onClick={()=>begin(action,chosen)}>{labels[action]} selected</Button>)}
    </Stack>:null}
    {grouped.map(([name,rows])=><Stack key={name} gap={1}>
      <Text color="secondary" weight="medium">{name} overdue</Text>
      <ul aria-label={'Overdue '+name} className="divide-y divide-line">
        {rows.map(task=><li key={task.id} className="py-2">
          <Stack direction="horizontal" align="start" gap={2}>
            <CheckboxInput label={'Select '+task.title} isLabelHidden value={selected.includes(task.id)} isDisabled={!selected.includes(task.id)&&selected.length>=50} onChange={value=>setSelected(prior=>value?[...prior,task.id]:prior.filter(id=>id!==task.id))}/>
            <StackItem size="fill" className="min-w-0">
              <button type="button" onClick={()=>openTask(task)} className="text-left"><Text weight="medium" wordBreak="break-word">{task.title}</Text></button>
              <Text display="block" type="supporting" color="secondary">{task.projectName??'Inbox'} · {task.dueDate?'Due '+task.dueDate:'Planned '+task.plannedForDate}{likelyTest(task.projectName)?' · Likely test project':''}</Text>
            </StackItem>
            <Button size="sm" variant="quiet" aria-label={'Decide '+task.title} onClick={()=>begin(null,[task])}>Decide…</Button>
          </Stack>
        </li>)}
      </ul>
    </Stack>)}
    {limit<tasks.length?<Button variant="quiet" onClick={()=>setLimit(n=>Math.min(n+20,tasks.length))}>Show more overdue ({tasks.length-limit})</Button>:null}
    <Dialog isOpen={!!confirm} onOpenChange={open=>{if(!open&&!bulk.isPending)setConfirm(null)}} purpose="form" className="qamra-stop-dialog">
      {confirm?<Stack gap={3} className="p-4">
        <DialogHeader title={(confirm.action?labels[confirm.action]:'Decide')+' · '+confirm.rows.length+' task'+(confirm.rows.length===1?'':'s')}/>
        {!confirm.action?<Stack direction="horizontal" wrap="wrap" gap={1}>{TRIAGE_ACTIONS.map(action=><Button key={action} variant="quiet" size="sm" onClick={()=>setConfirm({...confirm,action})}>{labels[action]}</Button>)}</Stack>:null}
        <Text wordBreak="break-word">{confirm.action==='drop'?'Cancel these tasks without deleting their history.':confirm.action==='reschedule'?'Move the plan date; original deadlines are retained.':'Move these tasks together.'}</Text>
        <ul className="max-h-(--confirmation-list-height) overflow-y-auto">{confirm.rows.map(t=><li key={t.id}><Text wordBreak="break-word">{t.title}</Text></li>)}</ul>
        {confirm.action==='reschedule'?<Stack gap={1}>
          <Stack direction="horizontal" wrap="wrap" gap={1}><Button size="sm" variant="quiet" onClick={()=>setNewDate(addDays(date,1))}>Tomorrow</Button><Button size="sm" variant="quiet" onClick={()=>setNewDate(addDays(date,7))}>Next week</Button></Stack>
          <Suspense fallback={<Text color="secondary">Loading date picker…</Text>}><DateInput label="New plan date" value={(newDate||undefined) as ComponentProps<typeof DateInputType>['value']} min={addDays(date,1) as ComponentProps<typeof DateInputType>['min']} onChange={v=>setNewDate(v??'')} onEntryErrorChange={e=>setDateError(!!e)} width="100%"/></Suspense>
        </Stack>:null}
        {bulk.isError?<ErrorState error={bulk.error}/>:null}
        <Stack direction="horizontal" justify="end" gap={2} wrap="wrap"><Button variant="quiet" onClick={()=>setConfirm(null)} disabled={bulk.isPending}>Cancel</Button>
          <Button pending={bulk.isPending} disabled={!confirm.action||confirm.action==='reschedule'&&(!newDate||newDate<=date||dateError)} onClick={()=>{if(!confirm.action)return;const action=confirm.action;const changes=confirm.rows.map(t=>({...ref(t),action,...(action==='reschedule'?{date:newDate}:{})}));bulk.mutate(changes,{onSuccess:()=>{onApplied?.(changes);setSelected([]);setConfirm(null)}})}}>Confirm {confirm.action?labels[confirm.action]:'decision'}</Button>
        </Stack>
      </Stack>:null}
    </Dialog>
  </Stack>
}

export function MorningPlan({data,close}:{data:NativeTodayDto;close:()=>void}){
  const [step,setStep]=useState(0),[query,setQuery]=useState('')
  const [expectedRevision]=useState(data.plan.revision)
  const [picks,setPicks]=useState<NativeTask[]>(data.sections.picks)
  const candidates=useNativeTaskList({view:'all_open',planEligible:true,q:query,limit:30,enabled:step===1,planningDate:data.date})
  const [refreshingPicks,setRefreshingPicks]=useState(false)
  const reconcile=async(changes:Change[])=>{
    const changed=new Map(changes.map(x=>[x.id,x.action]))
    const affected=picks.filter(p=>changed.has(p.id))
    if(!affected.length)return
    setRefreshingPicks(true)
    try{
      const fresh=await Promise.all(affected.filter(p=>changed.get(p.id)==='today').map(async p=>{try{return await api<NativeTask>('/api/native/tasks/'+encodeURIComponent(p.id))}catch{return null}}))
      const byId=new Map(fresh.filter((t):t is NativeTask=>!!t&&['todo','review','in_progress'].includes(t.status)&&!t.someday).map(t=>[t.id,t]))
      setPicks(old=>old.flatMap(p=>changed.has(p.id)?(byId.has(p.id)?[byId.get(p.id)!]:[]):[p]))
    }finally{setRefreshingPicks(false)}
  }
  const ids=useIdempotencyKey()
  const mutation=useWorkTaskMutation((payload:{date:string;revision:number;picks:{id:string;revision:number}[]})=>api('/api/native/day-plan',{method:'POST',body:{...payload,operationId:ids.keyFor(payload).slice(3)}}))
  const rows=candidates.data?.pages.flatMap(p=>p.data)??[]
  const estimate=picks.reduce((sum,t)=>sum+(t.estimateMinutes??0),0)
  const noEstimate=picks.filter(t=>t.estimateMinutes===null).length
  return <Dialog isOpen onOpenChange={open=>{if(!open&&!mutation.isPending)close()}} purpose="form" className="qamra-stop-dialog qamra-plan-dialog">
    <Stack gap={3} className="p-4">
      <DialogHeader title="Morning plan"/>
      <Stepper activeStep={step} label="Daily planning progress"><Step step={0} label="Review"/><Step step={1} label="Pick"/><Step step={2} label="Capacity"/></Stepper>
      {step===0?<Stack gap={2}>
        <Heading level={2}>Review overdue</Heading>
        <Text color="secondary">{data.sections.overdue.length} tasks need a decision. Decide now or leave them in triage; they will not crowd your picks.</Text>
        {data.sections.overdue.length?<OverdueTriage tasks={data.sections.overdue} date={data.date} onApplied={changes=>void reconcile(changes)}/>:null}
      </Stack>:step===1?<Stack gap={2}>
        <Heading level={2}>Choose 3–5 tasks in order</Heading>
        <Text color="secondary">{picks.length} of 5 selected. First pick is your starting point.</Text>
        {picks.length?<ol className="divide-y divide-line">{picks.map((t,i)=><li key={t.id} className="flex gap-2 items-center py-1">
          <Text hasTabularNumbers>{i+1}.</Text><StackItem size="fill" className="min-w-0"><Text wordBreak="break-word">{t.title}</Text></StackItem>
          <IconButton label={'Remove pick '+t.title} className="shrink-0" onClick={()=>setPicks(old=>old.filter(x=>x.id!==t.id))}><X aria-hidden="true" className="size-4"/></IconButton>
        </li>)}</ol>:null}
        <AstryxTextInput label="Find a task to pick" value={query} onChange={setQuery} width="100%" />
        <Stack className="max-h-(--confirmation-list-height) overflow-y-auto"><Stack as="ul">
          {rows.map(t=><Stack as="li" key={t.id} paddingBlock={1}><CheckboxInput label={t.title} description={t.projectName??'Inbox'} value={picks.some(p=>p.id===t.id)} isDisabled={picks.length>=5&&!picks.some(p=>p.id===t.id)}
            onChange={value=>setPicks(old=>value?[...old,t]:old.filter(x=>x.id!==t.id))}/></Stack>)}
          </Stack>
          {candidates.isLoading?<Text color="secondary">Loading tasks…</Text>:null}
          {candidates.isError?<ErrorState error={candidates.error}/>:null}
          {!candidates.isLoading&&!rows.length?<Text color="secondary">No matching available tasks.</Text>:null}
          {candidates.hasNextPage?<Button size="sm" variant="quiet" disabled={candidates.isFetchingNextPage} onClick={()=>void candidates.fetchNextPage()}>Load more</Button>:null}
        </Stack>
      </Stack>:<Stack gap={2}>
        <Heading level={2}>Check your capacity</Heading>
        <Text>Estimated picks: {estimate} minutes{noEstimate?' · '+noEstimate+' without an estimate':''}.</Text>
        <Text>Daily target: {data.capacity.targetMinutes===null?'Not set':data.capacity.targetMinutes+' minutes'}</Text>
        <Text>Calendar-free estimate: {data.capacity.freeMinutes===null?'Unavailable (no saved work blocks)':data.capacity.freeMinutes+' minutes (saved blocks only, not live calendar)'}</Text>
        {data.capacity.freeMinutes!==null&&estimate>data.capacity.freeMinutes?<Text color="secondary">Your picked estimates exceed the available window. Consider fewer or smaller tasks.</Text>:null}
        <Text color="secondary">Plan for a calm finish at 18:00. Your picks are saved for this local date.</Text>
      </Stack>}
      {mutation.isError?<ErrorState error={mutation.error}/>:null}
      <Stack direction="horizontal" justify="end" wrap="wrap" gap={2}>
        <Button variant="quiet" disabled={mutation.isPending} onClick={()=>step?setStep(step-1):close()}>{step?'Back':'Cancel'}</Button>
        {step<2?<Button disabled={refreshingPicks||(step===1&&picks.length<3)} onClick={()=>setStep(step+1)}>Next</Button>:<Button pending={mutation.isPending} onClick={()=>mutation.mutate({date:data.date,revision:expectedRevision,picks:picks.map(ref)},{onSuccess:close})}>Confirm plan</Button>}
      </Stack>
    </Stack>
  </Dialog>
}

export function ShutdownPlan({data,close}:{data:NativeTodayDto;close:()=>void}){
  const [step,setStep]=useState(0),[actions,setActions]=useState<Record<string,Action>>({}),[note,setNote]=useState('')
  const [expectedRevision]=useState(data.plan.revision)
  const timer=useNativeTimer(),running=timer.data?.running
  const [stopOpen,setStopOpen]=useState(false)
  const ids=useIdempotencyKey()
  const mutation=useWorkTaskMutation((payload:{date:string;revision:number;changes:Change[];note:string})=>api('/api/native/day-plan/shutdown',{method:'POST',body:{...payload,operationId:ids.keyFor(payload).slice(3)}}))
  const picks=data.sections.picks
  const valid=picks.every(t=>actions[t.id])
  type ShutdownPayload={date:string;revision:number;changes:Change[];note:string}
  const submitted=useRef<ShutdownPayload|null>(null)
  const finish=()=>{
    if(!submitted.current)submitted.current={date:data.date,revision:expectedRevision,note,changes:picks.map(t=>({...ref(t),action:actions[t.id]!,...(actions[t.id]==='reschedule'?{date:addDays(data.date,1)}:{})}))}
    mutation.mutate(submitted.current,{onSuccess:close})
  }
  return <Dialog isOpen onOpenChange={open=>{if(!open&&!mutation.isPending)close()}} purpose="form" className="qamra-stop-dialog qamra-plan-dialog">
    <Stack gap={3} className="p-4">
      <DialogHeader title="Shutdown review"/>
      <Stepper activeStep={step} label="Shutdown progress"><Step step={0} label="Unfinished"/><Step step={1} label="Check"/><Step step={2} label="Reflect"/></Stepper>
      {step===0?<Stack gap={2}>
        <Heading level={2}>Decide unfinished picks</Heading>
        {picks.length?picks.map(t=><Stack key={t.id} gap={1.5} paddingBlock={2}>
          <Text weight="medium" wordBreak="break-word">{t.title}</Text>
          <Stack direction="horizontal" align="center" wrap="wrap" gap={1}>
            {([{value:'reschedule',label:'Tomorrow'},{value:'anytime',label:t.projectName==='Inbox'?'Inbox (clear dates)':'Anytime (clear dates)'},{value:'someday',label:'Someday'},{value:'done',label:'Done'}] as {value:Action;label:string}[]).map(option=><Button key={option.value} size="sm" aria-label={option.label+' for '+t.title} aria-pressed={actions[t.id]===option.value} variant={actions[t.id]===option.value?'primary':'quiet'} onClick={()=>setActions(old=>({...old,[t.id]:option.value}))}>{option.label}</Button>)}
          </Stack>
        </Stack>):<Text color="secondary">No unfinished picks.</Text>}
      </Stack>:step===1?<Stack gap={2}>
        <Heading level={2}>Close open loops</Heading>
        {running?<><Text>Timer running: {running.taskTitle}</Text><Button variant="quiet" onClick={()=>setStopOpen(true)}>Stop and log timer</Button><StopTimerDialog session={running} open={stopOpen} onOpenChange={setStopOpen}/></>:<Text color="secondary">{timer.isError?'Timer status unavailable. Retry before finishing.':timer.isLoading?'Checking timer…':'No running timer.'}</Text>}
        <Link to="/money" search={{section:'close'}} className="inline-flex min-h-11 items-center underline" onClick={close}>Close the money day →</Link>
        <Link to="/needs-me" className="inline-flex min-h-11 items-center underline" onClick={close}>Glance at Needs me →</Link>
        <Text color="secondary">These links open their review screens; nothing is closed or sent automatically.</Text>
      </Stack>:<Stack gap={2}>
        <Heading level={2}>One-line reflection</Heading>
        <TextArea label="Shutdown note" value={note} isReadOnly={submitted.current!==null} onChange={setNote} htmlMaxLength={500} rows={2} width="100%"/>
        <Text color="secondary">Finishing this review records the shutdown for {data.date}. Unfinished pick decisions are applied together.</Text>
      </Stack>}
      {mutation.isError?<ErrorState error={mutation.error}/>:null}
      <Stack direction="horizontal" justify="end" wrap="wrap" gap={2}>
        <Button variant="quiet" onClick={()=>submitted.current?close():step?setStep(step-1):close()} disabled={mutation.isPending}>{submitted.current?'Close review':step?'Back':'Cancel'}</Button>
        {step<2?<Button disabled={(step===0&&!valid)||(step===1&&(!!running||timer.isLoading||timer.isError))} onClick={()=>setStep(step+1)}>Next</Button>:<Button pending={mutation.isPending} disabled={!submitted.current&&(!valid||!!running||timer.isError||timer.isLoading)} onClick={finish}>Finish shutdown</Button>}
      </Stack>
    </Stack>
  </Dialog>
}

export function TodayTaskSection({title,rows,date,collapsed=false}:{title:string;rows:NativeTask[];date:string;collapsed?:boolean}){
  const open=useOpenTask()
  const [limit,setLimit]=useState(20)
  const [visible,setVisible]=useState(!collapsed)
  if(!rows.length)return null
  if(!visible)return <Button variant="quiet" aria-expanded={false} onClick={()=>setVisible(true)}>{title} ({rows.length})</Button>
  return <Section title={title} count={rows.length}>
    {collapsed?<Button size="sm" variant="quiet" aria-expanded={true} onClick={()=>setVisible(false)}>Hide {title.toLowerCase()}</Button>:null}
    <ul aria-label={title} className="divide-y divide-line/60">{rows.slice(0,limit).map(task=><WorkTaskRow key={task.id} task={task} today={date} onSelect={open}/>)}</ul>
    {rows.length>limit?<Button variant="quiet" onClick={()=>setLimit(x=>x+30)}>Show more ({rows.length-limit})</Button>:null}
  </Section>
}
