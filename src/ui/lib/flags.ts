import { useCallback, useSyncExternalStore } from 'react'

/** Layout choices of this browser. Without storage they last until a reload. */
export function storedFlag(key: string): boolean | null {
  try {
    const value = window.localStorage.getItem(key)
    return value === null ? null : value === '1'
  } catch {
    return null
  }
}

export function storeFlag(key: string, value: boolean): void {
  try {
    window.localStorage.setItem(key, value ? '1' : '0')
  } catch {
    // Storage may be unavailable.
  }
}

/** Browser-local favourites and recents. Persist identifiers only, never titles. */
export function storedIds(key:string):string[]{
  try{
    const value:unknown=JSON.parse(window.localStorage.getItem(key)??'[]')
    return Array.isArray(value)?value.filter((id):id is string=>typeof id==='string'&&/^[A-Za-z0-9_.-]{1,80}$/.test(id)).slice(0,100):[]
  }catch{return []}
}
export function storeIds(key:string,ids:string[]):void{
  try{window.localStorage.setItem(key,JSON.stringify(ids.slice(0,100)))}catch{/* storage unavailable */}
}


/** Both responsive sidebars subscribe to one browser-local snapshot. */
const idSnapshots=new Map<string,string[]>()
const idListeners=new Map<string,Set<()=>void>>()
function readIdSnapshot(key:string):string[]{
  let value=idSnapshots.get(key)
  if(!value){value=storedIds(key);idSnapshots.set(key,value)}
  return value
}
function publishIds(key:string,next:string[]){
  if(next===readIdSnapshot(key))return
  idSnapshots.set(key,next.slice(0,100))
  for(const listener of idListeners.get(key)??[])listener()
}
export function useSharedIds(key:string):[string[],(update:(old:string[])=>string[])=>void]{
  const subscribe=useCallback((listener:()=>void)=>{
    let listeners=idListeners.get(key)
    if(!listeners){listeners=new Set();idListeners.set(key,listeners)}
    listeners.add(listener)
    const onStorage=(event:StorageEvent)=>{if(event.key===key||event.key===null)publishIds(key,storedIds(key))}
    window.addEventListener('storage',onStorage)
    return()=>{listeners?.delete(listener);window.removeEventListener('storage',onStorage)}
  },[key])
  const snapshot=useCallback(()=>readIdSnapshot(key),[key])
  const value=useSyncExternalStore(subscribe,snapshot,snapshot)
  const update=useCallback((fn:(old:string[])=>string[])=>{
    const old=readIdSnapshot(key),next=fn(old)
    if(old===next)return
    storeIds(key,next)
    publishIds(key,next)
  },[key])
  return [value,update]
}
