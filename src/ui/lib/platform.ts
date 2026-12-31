/** Browser-reported platform, never guessed from the current time or locale. */
export function isApplePlatform(platform: string): boolean {
  return /Mac|iPhone|iPad|iPod/i.test(platform)
}
export function shortcutHint(platform: string, key = 'K'): string {
  return isApplePlatform(platform) ? '⌘' + key : 'Ctrl ' + key
}
export function clientPlatform(): string {
  return typeof navigator === 'undefined' ? '' : navigator.platform
}
