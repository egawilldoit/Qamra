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
