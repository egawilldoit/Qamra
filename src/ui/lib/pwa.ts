/**
 * Client-side PWA helpers: Service Worker registration, Badging API, and Web Push.
 */

type BadgeNavigator = Navigator & {
  setAppBadge?: (count?: number) => Promise<void>
  clearAppBadge?: () => Promise<void>
}

export type BrowserPushState = 'unsupported' | 'denied' | 'granted' | 'default'

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  )
}

export function getBrowserPushState(): BrowserPushState {
  if (!isPushSupported()) return 'unsupported'
  return Notification.permission
}

export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padded =
    base64Url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (base64Url.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

export function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Browser device'
  const ua = navigator.userAgent
  const os = /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/i.test(ua)
      ? 'iOS'
      : /Mac OS X/i.test(ua)
        ? 'macOS'
        : /Windows/i.test(ua)
          ? 'Windows'
          : /Linux/i.test(ua)
            ? 'Linux'
            : 'Device'
  const browser = ua.includes('Edg/')
    ? 'Edge'
    : ua.includes('Firefox/')
      ? 'Firefox'
      : ua.includes('Chrome/')
        ? 'Chrome'
        : ua.includes('Safari/')
          ? 'Safari'
          : 'Browser'
  return `${os} · ${browser}`
}

let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null

export function registerServiceWorker(
  onNavigate?: (url: string) => void,
): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return Promise.resolve(null)
  }
  if (onNavigate) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      const data = event.data as { type?: string; url?: string } | null
      if (data?.type === 'qamra:navigate' && typeof data.url === 'string' && data.url.startsWith('/')) {
        onNavigate(data.url)
      }
    })
  }
  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .catch(() => {
        swRegistrationPromise = null
        return null
      })
  }
  return swRegistrationPromise
}

export function syncAppBadge(count: number | null): void {
  if (typeof navigator === 'undefined') return
  const nav = navigator as BadgeNavigator
  try {
    if (count !== null && count > 0 && typeof nav.setAppBadge === 'function') {
      void nav.setAppBadge(count).catch(() => undefined)
    } else if (typeof nav.clearAppBadge === 'function') {
      void nav.clearAppBadge().catch(() => undefined)
    }
  } catch {
    // Badging API is optional.
  }
}

export async function getCurrentPushSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null
  const registration =
    (await navigator.serviceWorker.getRegistration('/')) ?? (await registerServiceWorker())
  if (!registration) return null
  return registration.pushManager.getSubscription()
}

export async function subscribeDevicePush(publicKey: string): Promise<{
  endpoint: string
  keys: { p256dh: string; auth: string }
  label: string
}> {
  if (!isPushSupported()) {
    throw new Error('This browser does not support push notifications.')
  }
  const permission =
    Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
  if (permission !== 'granted') {
    throw new Error('Notification permission was not granted.')
  }
  const registered = await registerServiceWorker()
  if (!registered) {
    throw new Error('Service worker could not be registered.')
  }
  // Wait for the Service Worker to become active before subscribing on first tap.
  const registration = await navigator.serviceWorker.ready
  const existing = await registration.pushManager.getSubscription()
  const subscription =
    existing ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    }))
  const json = subscription.toJSON()
  const p256dh = json.keys?.p256dh
  const auth = json.keys?.auth
  if (!json.endpoint || !p256dh || !auth) {
    throw new Error('The browser returned an incomplete push subscription.')
  }
  return {
    endpoint: json.endpoint,
    keys: { p256dh, auth },
    label: detectDeviceLabel(),
  }
}

export async function unsubscribeDevicePush(): Promise<string | null> {
  const existing = await getCurrentPushSubscription()
  if (!existing) return null
  const endpoint = existing.endpoint
  await existing.unsubscribe()
  return endpoint
}
