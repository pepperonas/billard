import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { injectPrecache } from '../../tools/sw-precache'

const SOURCE = readFileSync(join(__dirname, '../../client/public/sw.js'), 'utf8')
const ORIGIN = 'https://billard.test'
const abs = (u: string) => new URL(u, ORIGIN + '/').href

type Res = { body: string; ok: boolean; status: number; type: string; redirected: boolean; clone(): Res }
const res = (body: string, status = 200): Res => ({ body, ok: status < 300, status, type: 'basic', redirected: false, clone() { return this } })

/**
 * Runs sw.js against a stand-in for the browser: listeners, Cache Storage (keys in creation order, as the spec says),
 * the network (a map of what the server has) and the registration.
 */
function boot(files: string[], content = '', shared?: { stores: Map<string, Map<string, string>> }) {
  const listeners: Record<string, (e: unknown) => void> = {}
  /** A cache key as Cache Storage compares it: the full URL, its query dropped with `ignoreSearch`. */
  const key = (r: string | { url: string }, o?: { ignoreSearch?: boolean }) => {
    const u = new URL(abs(typeof r === 'string' ? r : r.url))
    if (o?.ignoreSearch) u.search = ''
    return u.href
  }
  const stores = shared?.stores ?? new Map<string, Map<string, string>>()
  const cache = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map())
    const m = stores.get(name)!
    return {
      addAll: async (reqs: { url: string }[]) => {
        const got: [string, string][] = []
        for (const r of reqs) {
          const x = await net(r)
          if (!x.ok) throw new TypeError('addAll: ' + r.url)
          got.push([r.url, x.body])
        }
        for (const [k, v] of got) m.set(k, v)
      },
      put: async (r: string | { url: string }, x: Res) => void m.set(abs(typeof r === 'string' ? r : r.url), x.body),
      match: async (r: string | { url: string }, o?: { ignoreSearch?: boolean }) => {
        const k = key(r, o)
        for (const [stored, body] of m) if (key(stored, o) === k) return res(body)
        return undefined
      },
    }
  }
  const caches = {
    open: async (n: string) => cache(n),
    has: async (n: string) => stores.has(n),
    keys: async () => [...stores.keys()],
    delete: async (n: string) => stores.delete(n),
    match: async (r: string | { url: string }, o?: { ignoreSearch?: boolean }) => {
      const k = key(r, o)
      for (const m of stores.values()) for (const [stored, body] of m) if (key(stored, o) === k) return res(body)
      return undefined
    },
  }
  const server = new Map<string, string>()
  let online = true
  const fetched: string[] = []
  const net = async (r: { url: string }) => {
    fetched.push(r.url)
    if (!online) throw new TypeError('offline')
    const path = new URL(r.url).pathname.slice(1)
    return server.has(path) ? res(server.get(path)!) : res('', 404)
  }
  class Req {
    url: string
    constructor(u: string) {
      this.url = abs(u)
    }
  }
  let skipped = 0
  let claimed = 0
  const registration = { active: null as object | null, scope: ORIGIN + '/' }
  const self = {
    addEventListener: (t: string, f: (e: unknown) => void) => (listeners[t] = f),
    skipWaiting: async () => void skipped++,
    clients: { claim: async () => void claimed++ },
    registration,
  }
  const built = injectPrecache(SOURCE, files, content)
  new Function('self', 'caches', 'fetch', 'location', 'Request', built)(self, caches, net, { origin: ORIGIN }, Req)
  const fire = async (type: string, extra: object = {}): Promise<Res | undefined | 'passed'> => {
    let done: Promise<Res> | null = null
    const waits: Promise<unknown>[] = []
    const e = { ...extra, waitUntil: (p: Promise<unknown>) => waits.push(p), respondWith: (p: Promise<Res>) => (done = p) }
    listeners[type]!(e)
    const result = done ? await done : 'passed'
    await Promise.all(waits)
    return result as Res | 'passed'
  }
  const get = (path: string, mode = 'no-cors', method = 'GET') => fire('fetch', { request: { url: abs(path), mode, method } })
  return {
    stores,
    server,
    fetched,
    registration,
    get skipped() {
      return skipped
    },
    get claimed() {
      return claimed
    },
    setOnline: (v: boolean) => (online = v),
    fire,
    get,
    version: /VERSION = '([0-9a-f]+)'/.exec(built)![1]!,
  }
}

const FILES_A = ['index.html', 'assets/index-AAAAAAAA.js', 'assets/tex/wood-256.webp']
function served(w: ReturnType<typeof boot>, files: string[], tag: string) {
  w.server.clear()
  for (const f of [...files, 'assets/tex/wood-1024.webp', 'assets/tex/wood-512.webp']) w.server.set(f, `${tag}:${f}`)
  w.server.set('', `${tag}:index.html`)
  w.server.set('datenschutz.html', `${tag}:datenschutz.html`)
}

describe('service worker', () => {
  it('install stores the page and every listed file; the first install takes over at once', async () => {
    const w = boot(FILES_A)
    served(w, FILES_A, 'A')
    await w.fire('install')
    const c = w.stores.get('billard-' + w.version)!
    for (const f of FILES_A) expect(c.get(abs(f))).toBe('A:' + f)
    expect(c.get(abs('./'))).toBe('A:index.html')
    expect(w.skipped).toBe(1)
    await w.fire('activate')
    expect(w.claimed).toBe(1)
  })

  it('an update installs but waits (no skipWaiting) until the page asks for it', async () => {
    const w = boot(FILES_A)
    served(w, FILES_A, 'A')
    w.registration.active = {}
    await w.fire('install')
    expect(w.skipped).toBe(0)
    await w.fire('message', { data: { t: 'skipWaiting' } })
    expect(w.skipped).toBe(1)
  })

  it('navigation: network first (the page stays fresh), the cached page when offline', async () => {
    const w = boot(FILES_A)
    served(w, FILES_A, 'A')
    await w.fire('install')
    await w.fire('activate')
    w.server.set('', 'A2:index.html')
    expect(((await w.get('/', 'navigate')) as Res).body).toBe('A2:index.html')
    w.setOnline(false)
    expect(((await w.get('/?table=pool', 'navigate')) as Res).body).toBe('A2:index.html')
  })

  it('a failed page (404) never becomes the offline page', async () => {
    const w = boot(FILES_A)
    served(w, FILES_A, 'A')
    await w.fire('install')
    w.server.delete('')
    expect(((await w.get('/', 'navigate')) as Res).status).toBe(404)
    w.setOnline(false)
    expect(((await w.get('/', 'navigate')) as Res).body).toBe('A:index.html')
  })

  it('another page visited online (the privacy page) never becomes the offline start page; offline each page is its own', async () => {
    const w = boot(FILES_A)
    served(w, FILES_A, 'A')
    await w.fire('install')
    await w.fire('activate')
    expect(((await w.get('/datenschutz.html', 'navigate')) as Res).body).toBe('A:datenschutz.html')
    // the game page fetched online by its file name refreshes the start page too
    w.server.set('index.html', 'A2:index.html')
    expect(((await w.get('/index.html?table=pool', 'navigate')) as Res).body).toBe('A2:index.html')
    w.setOnline(false)
    expect(((await w.get('/', 'navigate')) as Res).body).toBe('A2:index.html')
    expect(((await w.get('/?table=snooker', 'navigate')) as Res).body).toBe('A2:index.html')
    expect(((await w.get('/datenschutz.html?x=1', 'navigate')) as Res).body).toBe('A:datenschutz.html')
    // a page never visited offline: the game
    expect(((await w.get('/nope.html', 'navigate')) as Res).body).toBe('A2:index.html')
  })

  it('media: a copy stored by the previous version is never served; this version fetches its own', async () => {
    const stores = new Map<string, Map<string, string>>()
    const a = boot(FILES_A, 'a', { stores })
    served(a, FILES_A, 'A')
    await a.fire('install')
    await a.fire('activate')
    expect(((await a.get('/assets/tex/wood-1024.webp')) as Res).body).toBe('A:assets/tex/wood-1024.webp')
    const b = boot(FILES_A, 'b', { stores })
    b.registration.active = {}
    served(b, FILES_A, 'B')
    await b.fire('install')
    await b.fire('activate')
    expect(stores.has('billard-' + a.version)).toBe(true)
    expect(((await b.get('/assets/tex/wood-1024.webp')) as Res).body).toBe('B:assets/tex/wood-1024.webp')
  })

  it('hashed assets: cache first, no network', async () => {
    const w = boot(FILES_A)
    served(w, FILES_A, 'A')
    await w.fire('install')
    w.fetched.length = 0
    expect(((await w.get('/assets/index-AAAAAAAA.js')) as Res).body).toBe('A:assets/index-AAAAAAAA.js')
    expect(w.fetched).toEqual([])
  })

  it('media not installed (high/ultra) are stored on first use and then served offline', async () => {
    const w = boot(FILES_A)
    served(w, FILES_A, 'A')
    await w.fire('install')
    expect(((await w.get('/assets/tex/wood-1024.webp')) as Res).body).toBe('A:assets/tex/wood-1024.webp')
    w.setOnline(false)
    expect(((await w.get('/assets/tex/wood-1024.webp')) as Res).body).toBe('A:assets/tex/wood-1024.webp')
  })

  it('offline, a larger texture never stored falls back to an installed smaller one of the same surface', async () => {
    const w = boot(FILES_A)
    served(w, FILES_A, 'A')
    await w.fire('install')
    w.setOnline(false)
    // 1024 → 512 (not installed) → 256 (installed)
    expect(((await w.get('/assets/tex/wood-1024.webp')) as Res).body).toBe('A:assets/tex/wood-256.webp')
  })

  it('the websocket path, the account API and other origins are never intercepted', async () => {
    const w = boot(FILES_A)
    expect(await w.get('/ws')).toBe('passed')
    expect(await w.get('/api/google')).toBe('passed')
    expect(await w.get('/api/me')).toBe('passed')
    expect(await w.get('/api/google/start', 'navigate')).toBe('passed')
    expect(await w.get('/api/google/callback?code=x&state=y', 'navigate')).toBe('passed')
    expect(await w.fire('fetch', { request: { url: 'https://elsewhere.test/x.js', mode: 'cors', method: 'GET' } })).toBe('passed')
    expect(await w.get('/x', 'cors', 'POST')).toBe('passed')
  })

  it('an update: the old cache stays until the new one is complete, then only the previous version is kept for open pages', async () => {
    const stores = new Map<string, Map<string, string>>()
    const a = boot(FILES_A, 'a', { stores })
    served(a, FILES_A, 'A')
    await a.fire('install')
    await a.fire('activate')
    const FILES_B = ['index.html', 'assets/index-BBBBBBBB.js', 'assets/tex/wood-256.webp']
    const b = boot(FILES_B, 'b', { stores })
    b.registration.active = {}
    // the deploy is half done: B's bundle is not on the server yet — B's install fails, A's cache is untouched
    served(b, FILES_A, 'A')
    await expect(b.fire('install')).rejects.toThrow()
    expect(stores.has('billard-' + a.version)).toBe(true)
    // now B is served (A's files are gone from the server); B installs and activates
    served(b, FILES_B, 'B')
    await b.fire('install')
    await b.fire('activate')
    expect(stores.has('billard-' + b.version)).toBe(true)
    // the page still running A can load A's bundle (it is gone from the server)
    expect(((await b.get('/assets/index-AAAAAAAA.js')) as Res).body).toBe('A:assets/index-AAAAAAAA.js')
    // a third version drops A, keeps B
    const FILES_C = ['index.html', 'assets/index-CCCCCCCC.js', 'assets/tex/wood-256.webp']
    const c = boot(FILES_C, 'c', { stores })
    served(c, FILES_C, 'C')
    await c.fire('install')
    await c.fire('activate')
    expect([...stores.keys()].filter((k) => k.startsWith('billard-')).sort()).toEqual(['billard-' + b.version, 'billard-' + c.version].sort())
  })
})
