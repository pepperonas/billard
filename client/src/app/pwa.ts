/**
 * The installable app's page side: registers the service worker (client/public/sw.js), watches for a new version and
 * announces it only at rest (`quiet`: no stroke, not the computer's turn, no running online game), and tracks whether
 * the browser is offline (the start menu disables „Online“ then).
 *
 * A new version never takes over by itself: the waiting worker is told to (`reload()`, the toast's click), and the page
 * reloads once it controls. Until then the running page keeps its own version's files (the worker keeps them).
 */
export interface Pwa {
  /** The browser says it has no connection (navigator.onLine, then the online/offline events). */
  offline(): boolean
  /** The person asked for the new version: the waiting worker takes over, then the page reloads. */
  reload(): void
  /** Listen for online/offline changes (the open start menu); returns the unsubscribe. */
  onChange(f: () => void): () => void
  /** Debug: a new version is waiting. */
  readonly pending: boolean
  dispose(): void
}

/** How often a pending update looks whether the page is at rest. */
const POLL_MS = 500

export function createPwa(o: { win: Window; quiet: () => boolean; onUpdate: () => void; register?: boolean }): Pwa {
  const { win } = o
  const nav = win.navigator
  let offline = nav.onLine === false
  const listeners = new Set<() => void>()
  const onLine = () => {
    offline = nav.onLine === false
    for (const f of listeners) f()
  }
  win.addEventListener('online', onLine)
  win.addEventListener('offline', onLine)

  let waiting: ServiceWorker | null = null
  let announced = false
  let timer: number | null = null
  let disposed = false
  let wantReload = false
  const stopPoll = () => {
    if (timer !== null) win.clearInterval(timer)
    timer = null
  }
  const poll = () => {
    if (announced || disposed || !waiting || !o.quiet()) return
    announced = true
    stopPoll()
    o.onUpdate()
  }
  /** A new version is installed and waits: announce it as soon as the page is at rest. */
  const found = (w: ServiceWorker) => {
    // no page controlled yet: this is the first install, not an update
    if (!nav.serviceWorker.controller) return
    waiting = w
    if (timer === null && !announced) timer = win.setInterval(poll, POLL_MS)
  }

  const sw = o.register !== false && 'serviceWorker' in nav ? nav.serviceWorker : null
  if (sw) {
    sw.addEventListener('controllerchange', () => {
      if (wantReload) win.location.reload()
    })
    sw.register('./sw.js').then(
      (reg) => {
        if (disposed) return
        if (reg.waiting) found(reg.waiting)
        reg.addEventListener('updatefound', () => {
          const w = reg.installing
          if (!w) return
          w.addEventListener('statechange', () => {
            if (w.state === 'installed') found(w)
          })
        })
        // a long session (a tab left open for days) looks for a new version when the connection comes back
        win.addEventListener('online', () => void reg.update().catch(() => {}))
      },
      // no worker (private mode, a file:// page): the game plays as before
      () => {},
    )
  }

  return {
    offline: () => offline,
    reload() {
      // another tab may have activated the new version already: then no controller change will come, just reload
      if (waiting && waiting.state === 'installed') {
        wantReload = true
        waiting.postMessage({ t: 'skipWaiting' })
      } else win.location.reload()
    },
    onChange(f) {
      listeners.add(f)
      return () => void listeners.delete(f)
    },
    get pending() {
      return waiting !== null
    },
    dispose() {
      disposed = true
      stopPoll()
      listeners.clear()
      win.removeEventListener('online', onLine)
      win.removeEventListener('offline', onLine)
    },
  }
}
