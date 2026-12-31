// Billard service worker. The build fills in VERSION and the file list (tools/sw-precache.ts).
const VERSION = '__VERSION__'
const FILES = [] /* __PRECACHE__ */
const PREFIX = 'billard-'
const CACHE = PREFIX + VERSION
/** Stored last by install: a cache without it is a broken install and never counts as a previous version. */
const COMPLETE = './__complete__'
const MEDIA = /\/assets\/(tex|env|amb|prop)\//

/** The build's own files carry their content in their name: the copy the page has just loaded is the right one. */
const HASHED = /-[\w-]{8}\.(js|css)$/

self.addEventListener('install', (event) => {
  // cache: 'reload' fetches past the HTTP cache, so a new version never stores old bytes. addAll is all or nothing:
  // a half-done deploy fails the install and the old version keeps running.
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(['./', ...FILES].map((f) => new Request(f, HASHED.test(f) ? {} : { cache: 'reload' }))).then(() => c.put(COMPLETE, new Response('1'))))
      // the first install takes over at once (no page runs an old version); an update waits for the page's word
      .then(() => (self.registration.active ? undefined : self.skipWaiting())),
  )
})

// The page asks for the new version (its „neu laden“ toast): only then does the waiting worker take over.
self.addEventListener('message', (event) => {
  if (event.data && event.data.t === 'skipWaiting') event.waitUntil(self.skipWaiting())
  // what the page loaded before this worker was there (the first visit): stored too, so its room is there offline
  if (event.data && event.data.t === 'store' && Array.isArray(event.data.urls)) event.waitUntil(store(event.data.urls))
})

async function store(urls) {
  const c = await caches.open(CACHE)
  for (const u of urls) {
    const url = new URL(String(u), self.registration.scope ?? location.origin + '/')
    if (url.origin !== location.origin || !MEDIA.test(url.pathname) || (await c.match(url.href, { ignoreVary: true }))) continue
    try {
      const res = await fetch(url.href)
      if (res.ok) await c.put(url.href, res)
    } catch {
      return // offline again: the next visit goes on
    }
  }
}

self.addEventListener('activate', (event) => {
  // Keep this version and the newest complete one before it: a page still running the old version (another tab) can
  // load its bundles and workers after the deploy removed them from the server. Everything older goes.
  event.waitUntil(
    caches
      .keys()
      .then(async (keys) => {
        const ours = keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE)
        let keep = null
        for (const k of ours) if (await caches.open(k).then((c) => c.match(COMPLETE))) keep = k
        await Promise.all(ours.filter((k) => k !== keep).map((k) => caches.delete(k)))
      })
      .then(() => self.clients.claim()),
  )
})

/** A smaller size of the same texture (`wood-1024.webp` → `wood-512.webp` → `wood-256.webp`), null below 256. */
const smaller = (url) => {
  const m = /-(2048|1024|512)(-[nr])?\.webp$/.exec(url)
  if (!m) return null
  return url.slice(0, m.index) + '-' + Number(m[1]) / 2 + (m[2] ?? '') + '.webp'
}
/** Offline and a texture this device never stored: the nearest smaller one installed, so the table keeps its look. */
const fallback = async (url) => {
  for (let u = smaller(url); u; u = smaller(u)) {
    const hit = await caches.open(CACHE).then((c) => c.match(u, { ignoreVary: true }))
    if (hit) return hit
  }
  return Response.error()
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  // other origins, the duel's socket path and the account API are never touched; nor are the help clips (videos ask for
  // byte ranges, which the Cache API cannot store: the browser's own HTTP cache keeps them)
  if (url.origin !== location.origin || url.pathname.endsWith('/ws') || url.pathname.includes('/api/') || url.pathname.includes('/help/')) return
  if (request.mode === 'navigate') {
    // The page: network first, so a deploy shows at once; the cached copy only when offline. Only the game itself (the
    // scope root or its index.html) is the offline start page './'; any other page (the privacy page) is stored under its
    // own address, so visiting it never replaces the game shell.
    const scope = new URL(self.registration.scope ?? location.origin + '/').pathname
    const key = url.pathname === scope || url.pathname === scope + 'index.html' ? './' : url.origin + url.pathname
    event.respondWith(
      fetch(request)
        .then((res) => {
          // Only a real page is stored: no 404, no server error, no redirect.
          if (res.ok && res.type === 'basic' && !res.redirected) {
            const copy = res.clone()
            event.waitUntil(caches.open(CACHE).then((c) => c.put(key, copy)))
          }
          return res
        })
        // offline: the page asked for (its query ignored), else the game
        .catch(async () => {
          const opts = { ignoreVary: true, ignoreSearch: true }
          const c = await caches.open(CACHE)
          return (
            (await c.match(request, opts)) ??
            (await caches.match(request, opts)) ??
            (await c.match('./', { ignoreVary: true })) ??
            (await caches.match('./', { ignoreVary: true })) ??
            Response.error()
          )
        }),
    )
    return
  }
  // Built files carry a hash in their name and never change: cache first. This version's cache first, then the kept
  // previous one (a page of the old version asking for its own bundles), then the network.
  // ignoreVary: module scripts send an Origin header the precached copy lacks.
  // High/ultra media are not installed (a phone never uses them); they are stored on first use in this version's cache.
  // Media keep their names across versions: only this version's cache counts for them (never a stale copy of the last).
  const media = MEDIA.test(url.pathname)
  event.respondWith(
    caches
      .open(CACHE)
      .then((c) => c.match(request, { ignoreVary: true }))
      .then((hit) => hit ?? (media ? undefined : caches.match(request, { ignoreVary: true })))
      .then(
        (hit) =>
          hit ??
          fetch(request).then(
            (res) => {
              if (media && res.ok) {
                const copy = res.clone()
                event.waitUntil(caches.open(CACHE).then((c) => c.put(request, copy)))
              }
              return res
            },
            (err) => (media ? fallback(request.url) : Promise.reject(err)),
          ),
      ),
  )
})
