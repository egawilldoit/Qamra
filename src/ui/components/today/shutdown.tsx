import { useRef,useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Dialog,DialogHeader } from '@astryxdesign/core/Dialog'
import { Heading } from '@astryxdesign/core/Heading'
import { Stack } from '@astryxdesign/core/Stack'
import { Stepper,Step } from '@astryxdesign/core/Stepper'
import { Text } from '@astryxdesign/core/Text'
import { TextArea } from '@astryxdesign/core/TextArea'
import { addDays } from '../../../domain/time'
import { api } from '../../lib/api'
import { useIdempotencyKey } from '../../lib/idempotency'
import { Button } from '../button'
import type { NativeTodayDto } from '../native'
import { ErrorState } from '../states'
import { StopTimerDialog,useNativeTimer } from '../timer'
import { taskRef,type Action,type Change } from '../work/task-actions'
import { useWorkTaskMutation } from '../work-tasks'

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
    if(!submitted.current)submitted.current={date:data.date,revision:expectedRevision,note,changes:picks.map(t=>({...taskRef(t),action:actions[t.id]!,...(actions[t.id]==='reschedule'?{date:addDays(data.date,1)}:{})}))}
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
        <Link to="/money" search={{section:'close'}} className="inline-flex min-h-11 items-center underline" onClick={close}>Close the money day</Link>
        <Link to="/needs-me" className="inline-flex min-h-11 items-center underline" onClick={close}>Glance at Needs me</Link>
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
