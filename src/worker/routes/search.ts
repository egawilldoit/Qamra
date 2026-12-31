import {Hono} from 'hono'
import {type AppEnv} from './input'
import {invalid} from '../errors'
import {aliasFor} from '../../domain/project'
import {GROUP_LIMIT,SEARCH_PAGES,type SearchResults,type SearchHit,type SearchGroup} from '../../shared/search'

export const searchRoutes=new Hono<AppEnv>()
const escapeLike=(value:string)=>'%'+value.replace(/[\\%_]/g,m=>'\\'+m)+'%'
const statusLabel=(status:string)=>status.replaceAll('_',' ')

searchRoutes.get('/search',async c=>{
  const query=(c.req.query('q')??'').trim()
  if(query.length>120)throw invalid('Search must be at most 120 characters.')
  const groups:SearchResults['groups']={tasks:[],projects:[],expenses:[],bots:[],sessions:[],pages:[]}
  const rawRecent=c.req.query('recent')
  const recent=new Map<SearchGroup,string[]>()
  if(rawRecent!==undefined){
    if(rawRecent.length>500)throw invalid('Invalid recent search items.')
    for(const entry of rawRecent.split(',').filter(Boolean).slice(0,5)){
      const [group,id,...extra]=entry.split(':')
      if(!group||!id||extra.length||!['tasks','projects','expenses','bots','sessions'].includes(group)||!/^[A-Za-z0-9_.-]{1,80}$/.test(id))throw invalid('Invalid recent search item.')
      const ids=recent.get(group as SearchGroup)??[]
      recent.set(group as SearchGroup,[...ids,id])
    }
  }else if(query.length<2)return c.json({groups})
  const db=c.env.DB,like=escapeLike(query),limit=GROUP_LIMIT
  const filter=(group:SearchGroup,idField:string,sql:string,values:string[])=>{
    if(rawRecent===undefined)return {sql,values}
    const ids=recent.get(group)??[]
    return ids.length?{sql:idField+' IN ('+ids.map(()=>'?').join(',')+')',values:ids}:{sql:'0=1',values:[]}
  }
  const taskFilter=filter('tasks','t.id'," (t.title LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\' OR replace(t.status,'_',' ') LIKE ? ESCAPE '\\') ",[like,like,like])
  const projectFilter=filter('projects','id',"name LIKE ? ESCAPE '\\'",[like])
  const expenseFilter=filter('expenses','id',"(COALESCE(item_label,'') LIKE ? ESCAPE '\\' OR COALESCE(merchant,'') LIKE ? ESCAPE '\\' OR replace(COALESCE(category,''),'_',' ') LIKE ? ESCAPE '\\')",[like,like,like])

  // Source aliases never reveal hidden titles. The stored title policy clears
  // private titles; explicitly filter the display projection too.
  const visibleTitle="CASE WHEN (SELECT title_policy FROM settings WHERE id=1)='titles' THEN i.title ELSE NULL END"
  const alias="i.kind || ' ' || upper(substr(replace(replace(i.id, '-', ''), '_', ''), -4))"
  const itemTitle='COALESCE('+visibleTitle+', '+alias+')'
  const activeItem='i.retired_at IS NULL AND (i.project_id IS NULL OR p.archived=0)'
  const stmts=[
    db.prepare(`SELECT t.id,t.title,t.status,t.project_id,p.name AS project_name FROM tasks t JOIN projects p ON p.id=t.project_id
      WHERE t.archived_at IS NULL AND p.archived=0 AND (${taskFilter.sql})
      ORDER BY CASE WHEN t.title=? COLLATE NOCASE THEN 0 ELSE 1 END,t.updated_at DESC,t.id LIMIT ?`).bind(...taskFilter.values,query,limit),
    db.prepare(`SELECT id,name,status FROM projects WHERE archived=0 AND is_inbox=0 AND (${projectFilter.sql})
      ORDER BY CASE WHEN name=? COLLATE NOCASE THEN 0 ELSE 1 END,name COLLATE NOCASE,id LIMIT ?`).bind(...projectFilter.values,query,limit),
    db.prepare(`SELECT id,item_label,merchant,category,amount_minor,period_id,booking_date FROM personal_expenses
      WHERE deleted_at IS NULL AND kind='expense' AND (${expenseFilter.sql})
      ORDER BY CASE WHEN item_label=? COLLATE NOCASE THEN 0 ELSE 1 END,booking_date DESC,id LIMIT ?`).bind(...expenseFilter.values,query,limit),
    ...['bot','session'].map(kind=>{const itemFilter=filter(kind==='bot'?'bots':'sessions','i.id',itemTitle+" LIKE ? ESCAPE '\\'",[like]);return db.prepare(`SELECT i.id,i.kind,i.state,${visibleTitle} AS title,p.name AS project_name FROM items i LEFT JOIN projects p ON p.id=i.project_id
      WHERE ${activeItem} AND ${kind==='bot'?"i.kind='bot'":"i.kind IN ('thread','job','incident','task')"} AND (${itemFilter.sql})
      ORDER BY CASE WHEN ${itemTitle}=? COLLATE NOCASE THEN 0 ELSE 1 END,i.observed_at DESC,i.id LIMIT ?`).bind(...itemFilter.values,query,limit)})
  ]
  const [tasks,projects,expenses,bots,sessions]=await db.batch(stmts)
  type T={id:string;title:string;status:string;project_id:string;project_name:string}
  groups.tasks=(tasks?.results??[]).map(value=>{const r=value as T;return {id:r.id,group:'tasks',label:r.title,detail:r.project_name+' · '+statusLabel(r.status),status:r.status,projectId:r.project_id}})
  groups.projects=(projects?.results??[]).map(value=>{const r=value as {id:string;name:string;status:string};return {id:r.id,group:'projects',label:r.name,detail:statusLabel(r.status),status:r.status}})
  groups.expenses=(expenses?.results??[]).map(value=>{const r=value as {id:string;item_label:string|null;merchant:string|null;category:string|null;amount_minor:number;period_id:string|null;booking_date:string};return {id:r.id,group:'expenses',label:r.item_label??r.merchant??r.category??'Expense',detail:[r.merchant,r.category&&statusLabel(r.category),r.booking_date].filter(Boolean).join(' · '),amountMinor:r.amount_minor,category:r.category,periodId:r.period_id}})
  const itemRows=(rows:unknown[],group:'bots'|'sessions'):SearchHit[]=>rows.map(value=>{const r=value as {id:string;kind:string;state:string;title:string|null;project_name:string|null};return {id:r.id,group,label:r.title??aliasFor(r.kind,r.id),detail:[statusLabel(r.kind),r.project_name,statusLabel(r.state)].filter(Boolean).join(' · '),status:r.state}})
  groups.bots=itemRows(bots?.results??[],'bots')
  groups.sessions=itemRows(sessions?.results??[],'sessions')
  groups.pages=rawRecent===undefined?SEARCH_PAGES.filter(hit=>(hit.label+' '+hit.detail).toLowerCase().includes(query.toLowerCase())).slice(0,limit):[]
  return c.json({groups})
})
