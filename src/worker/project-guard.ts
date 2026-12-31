/** A failed assertion rolls back every statement in a D1 batch. */
export function projectGuard(db:D1Database,condition:string,params:unknown[]){
  return db.prepare('INSERT INTO lease_guard(id,ok) VALUES(1,(SELECT 1 WHERE '+condition+')) ON CONFLICT(id) DO UPDATE SET ok=excluded.ok').bind(...params)
}
export const projectGuardFailed=(error:unknown)=>String(error).includes('lease_guard')
export const activeProjectGuard=(db:D1Database,id:string)=>projectGuard(db,'EXISTS(SELECT 1 FROM projects WHERE id=? AND archived=0)',[id])
