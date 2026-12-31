export type SearchGroup='tasks'|'projects'|'expenses'|'bots'|'sessions'|'pages'
export type SearchHit={
  id:string
  group:SearchGroup
  label:string
  detail:string
  projectId?:string
  status?:string
  amountMinor?:number
  category?:string|null
  periodId?:string|null
  to?:string
  search?:Record<string,string>
}
export type SearchResults={groups:Record<SearchGroup,SearchHit[]>}
export const GROUP_LIMIT=8
export const SEARCH_PAGES:SearchHit[]=[
  ['Today','/','Work'],['Inbox','/inbox','Work'],['Upcoming','/upcoming','Work'],['Anytime','/anytime','Work'],['Someday','/someday','Work'],['Blocked','/blocked','Work'],['Done','/done','Work'],['Projects','/projects','Work'],
  ['Money overview','/money','Money'],['Spending','/money','Money','movements'],['Bills','/money','Money','obligations'],['Budget','/money','Money','budget'],['Close month','/money','Money','close'],
  ['Agents','/agents','Agents'],['Needs me','/needs-me','Agents'],['Working','/running','Agents'],['Pinned','/pinned','Agents'],['Bots and jobs','/bots','Agents'],['Completed runs','/completed','Agents'],['Activity','/activity','System'],['Settings','/settings','System'],['Connections','/settings/connections','System'],['Manage projects','/settings/projects','System']
].map(([label,to,detail,section])=>({id:'page:'+to+(section?':'+section:''),group:'pages',label:label!,to,detail:detail!,...(section?{search:{section}}:{})}))
SEARCH_PAGES.push({id:'page:analytics:work',group:'pages',label:'Work analytics',detail:'Work',to:'/analytics',search:{tab:'work'}},{id:'page:analytics:money',group:'pages',label:'Money analytics',detail:'Money',to:'/analytics',search:{tab:'money'}})
