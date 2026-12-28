/* Qamra Service Worker: static shell caching + Web Push notifications.
 * API responses (/api/*) are never cached so Qamra never shows stale data as fresh.
 */
const CACHE_NAME = 'qamra-shell-v1'
const SHELL_ASSETS = [
  '/manifest.webmanifest',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/badge-96.png',
  '/theme.js',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('qamra-shell-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

function isCacheableStatic(response) {
  return (
    response &&
    response.ok &&
    response.type === 'basic' &&
    !response.redirected
  )
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  // Never intercept or cache API calls or OAuth callbacks.
  if (url.pathname.startsWith('/api/')) return

  // Immutable hashed build assets: cache-first, fill on miss.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request)
        if (cached) return cached
        const response = await fetch(request)
        if (isCacheableStatic(response)) {
          cache.put(request, response.clone()).catch(() => undefined)
        }
        return response
      }),
    )
    return
  }

  // Static shell files: network-first with cache fallback when offline.
  if (SHELL_ASSETS.includes(url.pathname)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (isCacheableStatic(response)) {
            const copy = response.clone()
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => undefined)
          }
          return response
        })
        .catch(() => caches.match(request).then((cached) => cached || Response.error())),
    )
    return
  }

  // App navigation: network-first; fall back to cached app shell only if offline.
  // Never cache Cloudflare Access redirects or non-HTML responses.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const contentType = response.headers.get('content-type') || ''
          if (isCacheableStatic(response) && contentType.includes('text/html')) {
            const copy = response.clone()
            caches.open(CACHE_NAME).then((cache) => cache.put('/', copy)).catch(() => undefined)
          }
          return response
        })
        .catch(() => caches.match('/').then((cached) => cached || Response.error())),
    )
  }
})

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      let data = {}
      if (event.data) {
        try {
          data = event.data.json()
        } catch {
          try {
            data = { body: event.data.text() }
          } catch {
            data = {}
          }
        }
      }

      const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : 'Qamra'
      const body = typeof data.body === 'string' ? data.body : 'An item needs you.'
      const tag = typeof data.tag === 'string' && data.tag ? data.tag : 'qamra-needs-me'
      const url = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/'

      if (typeof data.badgeCount === 'number' && self.navigator) {
        try {
          if (data.badgeCount > 0 && typeof self.navigator.setAppBadge === 'function') {
            await self.navigator.setAppBadge(data.badgeCount)
          } else if (data.badgeCount === 0 && typeof self.navigator.clearAppBadge === 'function') {
            await self.navigator.clearAppBadge()
          }
        } catch {
          // Badging API is optional.
        }
      }

      await self.registration.showNotification(title, {
        body,
        tag,
        icon: '/icon-192.png',
        badge: '/badge-96.png',
        renotify: false,
        data: { url },
      })
    })(),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const rawUrl = event.notification.data && typeof event.notification.data.url === 'string'
    ? event.notification.data.url
    : '/'
  const targetUrl = new URL(rawUrl.startsWith('/') ? rawUrl : '/', self.location.origin).href

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windowClients) => {
      for (const client of windowClients) {
        if (new URL(client.url).origin !== self.location.origin) continue
        try {
          if ('navigate' in client && typeof client.navigate === 'function') {
            await client.navigate(targetUrl)
          } else {
            client.postMessage({ type: 'qamra:navigate', url: rawUrl })
          }
          if ('focus' in client && typeof client.focus === 'function') {
            await client.focus()
          }
          return
        } catch {
          // Fall through to opening a new window.
        }
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl)
      }
    }),
  )
})
