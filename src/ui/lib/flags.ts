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
