/** Synthetic SQL only. Called exclusively by the isolated local E2E runner. */
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const output = resolve(process.argv[2] ?? '.wrangler/e2e/seed.sql')
const root = resolve('.wrangler/e2e') + '/'
if (!output.startsWith(root)) throw new Error('Seed output must stay in the disposable E2E directory')
const quote = (v) => v === null ? 'NULL' : typeof v === 'number' ? String(v) : "'" + String(v).replaceAll("'", "''") + "'"
const lines = []
const insert = (table, columns, rows) => {
  for (let i=0;i<rows.length;i+=50) lines.push(`INSERT INTO ${table} (${columns.join(',')}) VALUES ` +
    rows.slice(i,i+50).map(row => '('+row.map(quote).join(',')+')').join(',')+';')
}
const now = Date.now(), zone = 'Africa/Casablanca'
const date = (ms) => new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(ms)
const today = date(now), start = today.slice(0,7)+'-01'
const nextMonth = new Date(start+'T12:00:00Z');nextMonth.setUTCMonth(nextMonth.getUTCMonth()+1)
const end = new Date(nextMonth.getTime()-86400000).toISOString().slice(0,10)
const day = (offset) => date(now + offset*86400000)
lines.push("UPDATE settings SET planning_zone='Africa/Casablanca',owner_zone='Africa/Casablanca',theme='system',title_policy='titles',ega_sync_enabled=0 WHERE id=1;")
const projectName = i => i===0?'Qamra demo':i===1?'Gym demo':i===78?'QA-project alpha':i===79?'test74':'Project '+String(i+1).padStart(2,'0')
insert('projects',['id','name','sort_order','status','created_at','updated_at'],Array.from({length:80},(_,i)=>['e2e-project-'+i,projectName(i),i+1,'active',now,now]))
const tasks = Array.from({length:500},(_,i)=>{
  const status = i===0?'in_progress':i%11===0?'blocked':i%7===0?'done':'todo'
  const name = ['Prepare morning plan','Review design notes','Write receipt tests','Recurring demo review','Overdue demo task'][i] ?? 'Synthetic task '+i
  const recurrence = i===3?JSON.stringify({rule:'daily',anchorDate:today,timezone:zone,nextOccurrenceDate:day(1)}):null
  return ['e2e-task-'+i,i%20===19?'p_inbox':'e2e-project-'+(i%80),name,status,status==='blocked'?'Waiting for synthetic review':null,
    i%5===0?'high':'medium',30,i%13===0?day(-3):i%9===0?day(2):null,i<7?today:i%17===0?day(-7):null,recurrence,status==='done'?now-3600000:null,now,now]
})
insert('tasks',['id','project_id','title','status','blocked_reason','priority','estimate_minutes','due_date','planned_for_date','recurrence','completed_at','created_at','updated_at'],tasks)
insert('task_sessions',['id','task_id','started_at','ended_at','duration_seconds','outcome','handoff_note','actor_kind','local_date','created_at','updated_at'],
  Array.from({length:500},(_,i)=>{const started=now-(i+1)*3600000;return ['e2e-session-'+i,'e2e-task-'+i,started,started+1500000,1500,'in_progress','Synthetic session','user',date(started),started,started+1500000]}))
lines.push("INSERT INTO time_daily(local_date,project_id,total_seconds,session_count,updated_at) SELECT s.local_date,t.project_id,sum(s.duration_seconds),count(*),"+now+" FROM task_sessions s JOIN tasks t ON t.id=s.task_id GROUP BY s.local_date,t.project_id;")
insert('money_periods',['id','start_date','end_date','timezone','active_date','initialization','opening_movement_id','day_start_setup_completed','created_at','updated_at'],[['e2e-money',start,end,zone,today,'initialized','e2e-opening',1,now,now]])
const cats=['coffee','groceries','eating_out','transport','bills','subscriptions','household','health','other','daily_usage','personal_care','work_tools','fun','emergency']
const expenses=Array.from({length:120},(_,i)=>['e2e-expense-'+i,'expense','out',now,day(-i%Math.max(1,Number(today.slice(8)))) ,1000+i,cats[i%cats.length],'Synthetic '+cats[i%cats.length],1,'e2e-money','e2e-expense-'+i,'e2e-expense-'+i,now,now])
insert('personal_expenses',['id','kind','direction','occurred_at','booking_date','amount_minor','category','item_label','counts_in_daily','period_id','idempotency_key','create_fingerprint','created_at','updated_at'],[['e2e-opening','opening','in',now,start,500000,null,'Opening balance',0,'e2e-money','e2e-opening','e2e-opening',now,now],...expenses])
insert('money_obligations',['id','kind','description','amount_minor','period_start','period_end','due_date','purpose','counts_in_daily','category','state','state_effective_date','idempotency_key','create_fingerprint','created_at','updated_at'],[['e2e-bill','bill','Synthetic overdue bill',5500,start,end,day(-1),'fixed',0,'bills','pending',start,'e2e-bill','e2e-bill',now,now]])
lines.push("UPDATE connections SET auth_state='connected' WHERE id IN ('t3','hermes');")
insert('sync_scopes',['id','connection_id','scope','target','last_success_at','last_complete_at','extent','next_attempt_at'],[
 ['e2e-t3-active','t3','active','',now,now,'complete',now+86400000],
 ['e2e-t3-recent','t3','ended','',now,null,'partial',now+86400000],
 ['e2e-t3-failed','t3','failed','',now,now,'complete',now+86400000],
 ['e2e-hermes','hermes','bot','',now,now,'complete',now+86400000],
 ['e2e-hermes-incidents','hermes','incidents','',now,now,'complete',now+86400000]])
// Running rows are seen "later" than now: they expire after three minutes, in the middle of a test run.
const later = now+6*3600000
insert('items',['id','connection_id','kind','native_key','container_key','title','native_state','state','observed_at','digest'],[
 ['e2e-bot','hermes','bot','e2e-bot','e2e-bot','Synthetic Bot','online','online',now,'synthetic'],
 ['e2e-thread','t3','thread','e2e-thread','demo','Synthetic review thread','running','running',later,'synthetic'],
 ...Array.from({length:30},(_,i)=>['e2e-run-'+i,'t3','thread','e2e-run-'+i,'demo',i<15?'Independent code review':'Synthetic finished '+i,'completed','completed',now-i*60000,'synthetic'])])
// Live work beside items that need the owner.
const hourAgo = now-3600000
const live = (id,title,state,more={}) => ({id,title,state,connection:'t3',kind:'thread',parent:null,project:null,container:'demo',reasons:[],evidence:{},observed:later,since:null,...more})
const helper = (id,title,parent,state,agent,more={}) => live(id,title,state,{parent,...more,evidence:{relationship:'subagent',agent,...more.evidence}})
const asks = {reasons:['input_requested'],evidence:{waitKind:'input'}}
const work = [
 ...['Order emails','Price list','Stock count','Photo sizes','Delivery page'].map((title,i)=>live('e2e-failed-'+i,title,'failed',{reasons:['run_failed']})),
 live('e2e-ask','Pick the new logo','waiting',asks),
 live('e2e-shop','Make the shop faster','waiting',{project:'e2e-project-1',evidence:{waitKind:'work',agent:'claude'},changed:now-60000}),
 helper('e2e-shop-product','Product page','e2e-shop','running','claude',{project:'e2e-project-1',since:now-9*60000}),
 helper('e2e-shop-payment','Payment page','e2e-shop','running','codex',{project:'e2e-project-1',since:now-7*60000}),
 helper('e2e-shop-tests','Tests on every phone','e2e-shop','waiting','claude',{project:'e2e-project-1',evidence:{waitKind:'work'},changed:now-120000}),
 helper('e2e-shop-small','Small phones with a very long name that has to wrap or be cut without pushing the time out of the row','e2e-shop-tests','running','codex',{since:now-2*60000}),
 helper('e2e-shop-ask','Choose the picture size','e2e-shop','waiting','claude',{...asks,changed:now-180000}),
 live('e2e-pages','Check all pages','running',{evidence:{agent:'codex'},since:now-20*60000}),
 ...Array.from({length:9},(_,i)=>helper('e2e-page-'+i,'Page '+(i+1),'e2e-pages','running','codex',{since:now-(19-i)*60000})),
 live('e2e-ended','Write the help texts','completed',{evidence:{agent:'claude'},changed:now-300000}),
 helper('e2e-ended-helper','Help text for refunds','e2e-ended','running','claude',{since:now-5*60000}),
 helper('e2e-orphan','Compare two fonts','e2e-never-seen','running','opencode',{since:now-4*60000}),
 live('e2e-job','Morning summary','running',{connection:'hermes',kind:'job',container:'e2e-bot',since:now-60000}),
 live('e2e-old','Yesterday’s export','running',{observed:hourAgo}),
]
insert('items',['id','connection_id','kind','native_key','parent_key','container_key','project_id','title','native_state','state','reasons','attention_rank','attention_since','evidence','source_updated_at','observed_at','digest'],
 work.map(w=>[w.id,w.connection,w.kind,w.id,w.parent,w.container,w.project,w.title,w.state,w.state,JSON.stringify(w.reasons),w.reasons.length?(w.reasons[0]==='input_requested'?1:2):null,w.reasons.length?now-600000:null,JSON.stringify(w.evidence),w.changed??w.since??hourAgo,w.observed,'synthetic']))
insert('events',['transition_key','connection_id','item_id','before','after','observed_at'],
 work.filter(w=>w.since).map(w=>['e2e-since-'+w.id,w.connection,w.id,JSON.stringify({state:'queued'}),JSON.stringify({state:'running'}),w.since]))
insert('outcomes',['id','connection_id','item_id','execution_key','state','completed_at','observed_at','sort_at'],
 Array.from({length:30},(_,i)=>['e2e-outcome-'+i,'t3','e2e-run-'+i,'e2e-run-'+i,'completed',now-i*60000,now-i*60000,now-i*60000]))
writeFileSync(output,lines.join('\n')+'\n',{mode:0o600})
console.log('Generated synthetic E2E data: 80 projects, 500 tasks, 500 sessions, 120 expenses, one bill, and agent cache.')
