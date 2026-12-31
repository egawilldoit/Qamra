import { routeTitle, SPACE_HOME, SPACE_LABEL, spaceForRoute } from './spaces'
import type { Search } from './search'

export type Crumb={label:string; href?:string; search?:Search}
export function breadcrumbs(pathname:string,search:Search,entity?:string):Crumb[]{
  const space=spaceForRoute(pathname,search.tab)
  const title=routeTitle(pathname,search)
  if(pathname.startsWith('/projects/'))return [{label:'Work',href:'/'},{label:'Projects',href:'/projects'},{label:entity??'Project'}]
  if(pathname.startsWith('/items/'))return [{label:'Agents',href:'/agents'},{label:entity??'Session'}]
  if(pathname.startsWith('/settings/'))return [{label:'Settings',href:'/settings'},{label:title}]
  if(!space||title===SPACE_LABEL[space])return [{label:title}]
  return [{label:SPACE_LABEL[space],href:SPACE_HOME[space]},{label:title}]
}

export const JUMP_ROUTES:Record<string,string>={t:'/',i:'/inbox',u:'/upcoming',a:'/anytime',p:'/projects',m:'/money'}
export function shortcutAction(key:string,modified:boolean,alt:boolean,typing:boolean,dialog:boolean,chord:boolean):string|null{
  if(typing||dialog||alt)return null
  if(modified)return key.toLowerCase()==='k'?'search':null
  if(chord&&JUMP_ROUTES[key.toLowerCase()])return JUMP_ROUTES[key.toLowerCase()]!
  return key==='?'?'help':key==='/'?'search':key.toLowerCase()==='g'?'chord':key.toLowerCase()==='n'?'create':null
}
