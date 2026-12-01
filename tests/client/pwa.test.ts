import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RELOAD_AFTER, createPwa } from '../../client/src/app/pwa'

/** A stand-in window: navigator.onLine and its events, a service worker container, timers run by hand. */
function fakeWin(o: { onLine?: boolean; controller?: boolean; waiting?: boolean } = {}) {
  const timeouts: [() => void, number][] = []
  const winListeners: Record<string, (() => void)[]> = {}
  const swListeners: Record<string, (() => void)[]> = {}
  const regListeners: Record<string, (() => void)[]> = {}
  const timers = new Map<number, () => void>()
  let next = 1
  const posted: unknown[] = []
  const makeWorker = (state: string) => {
    const l: Record<string, (() => void)[]> = {}
    const w = {
      state,
      postMessage: (m: unknown) => posted.push(m),
      addEventListener: (t: string, f: () => void) => (l[t] ??= []).push(f),
      set(s: string) {
        w.state = s
        for (const f of l.statechange ?? []) f()
      },
    }
    return w
  }
  const reg = {
    installing: null as ReturnType<typeof makeWorker> | null,
    waiting: o.waiting ? makeWorker('installed') : null,
    update: async () => {},
    addEventListener: (t: string, f: () => void) => (regListeners[t] ??= []).push(f),
  }
  const registered: string[] = []
  const reloads: number[] = []
  const nav = {
    onLine: o.onLine ?? true,
    serviceWorker: {
      controller: o.controller === false ? null : {},
      register: async (url: string) => {
        registered.push(url)
        return reg
      },
      addEventListener: (t: string, f: () => void) => (swListeners[t] ??= []).push(f),
      removeEventListener: () => {},
    },
  }
  const win = {
    navigator: nav,
    location: { reload: () => reloads.push(1) },
    addEventListener: (t: string, f: () => void) => (winListeners[t] ??= []).push(f),
    removeEventListener: (t: string, f: () => void) => (winListeners[t] = (winListeners[t] ?? []).filter((g) => g !== f)),
    setInterval: (f: () => void) => {
      timers.set(next, f)
      return next++
    },
    clearInterval: (id: number) => void timers.delete(id),
    setTimeout: (f: () => void, ms: number) => void timeouts.push([f, ms]),
  }
  return {
    win: win as unknown as Window,
    nav,
    reg,
    registered,
    reloads,
    posted,
    makeWorker,
    fire: (t: string) => (winListeners[t] ?? []).forEach((f) => f()),
    fireSw: (t: string) => (swListeners[t] ?? []).forEach((f) => f()),
    fireReg: (t: string) => (regListeners[t] ?? []).forEach((f) => f()),
    tick: () => [...timers.values()].forEach((f) => f()),
    timers,
    timeouts,
  }
}
const settle = () => new Promise((r) => setTimeout(r, 0))

describe('createPwa', () => {
  it('registers ./sw.js and offline() follows the online/offline events', async () => {
    const f = fakeWin({ onLine: true })
    const pwa = createPwa({ win: f.win, quiet: () => true, onUpdate: () => {} })
    await settle()
    expect(f.registered).toEqual(['./sw.js'])
    expect(pwa.offline()).toBe(false)
    f.nav.onLine = false
    f.fire('offline')
    expect(pwa.offline()).toBe(true)
    f.nav.onLine = true
    f.fire('online')
    expect(pwa.offline()).toBe(false)
    pwa.dispose()
  })

  it('offline() starts from navigator.onLine (a page opened offline)', () => {
    const f = fakeWin({ onLine: false })
    expect(createPwa({ win: f.win, quiet: () => true, onUpdate: () => {} }).offline()).toBe(true)
  })

  it('a new version waiting: the update is announced only once quiet() is true, and only once', async () => {
    const f = fakeWin()
    let quiet = false
    let shown = 0
    createPwa({ win: f.win, quiet: () => quiet, onUpdate: () => shown++ })
    await settle()
    // a new worker installs while a page is controlled
    const w = f.makeWorker('installing')
    f.reg.installing = w
    f.fireReg('updatefound')
    w.set('installed')
    f.tick()
    f.tick()
    expect(shown).toBe(0)
    quiet = true
    f.tick()
    expect(shown).toBe(1)
    f.tick()
    expect(shown).toBe(1)
    // nothing polls any more once announced
    expect(f.timers.size).toBe(0)
  })

  it('a worker already waiting at load is announced when quiet', async () => {
    const f = fakeWin({ waiting: true })
    let shown = 0
    createPwa({ win: f.win, quiet: () => true, onUpdate: () => shown++ })
    await settle()
    f.tick()
    expect(shown).toBe(1)
  })

  it('the first install (no page controlled yet) is no update', async () => {
    const f = fakeWin({ controller: false })
    let shown = 0
    createPwa({ win: f.win, quiet: () => true, onUpdate: () => shown++ })
    await settle()
    const w = f.makeWorker('installing')
    f.reg.installing = w
    f.fireReg('updatefound')
    w.set('installed')
    f.tick()
    expect(shown).toBe(0)
  })

  it('reload(): the waiting worker is told to take over, the page reloads once it controls', async () => {
    const f = fakeWin({ waiting: true })
    const pwa = createPwa({ win: f.win, quiet: () => true, onUpdate: () => {} })
    await settle()
    pwa.reload()
    expect(f.posted).toEqual([{ t: 'skipWaiting' }])
    expect(f.reloads.length).toBe(0)
    f.fireSw('controllerchange')
    expect(f.reloads.length).toBe(1)
    // the fallback timer after it does not reload a second time
    for (const [g] of f.timeouts) g()
    expect(f.reloads.length).toBe(1)
    // it never reloads by itself: a controller change without the person's click does nothing
    const g = fakeWin({ waiting: true })
    createPwa({ win: g.win, quiet: () => true, onUpdate: () => {} })
    await settle()
    g.fireSw('controllerchange')
    expect(g.reloads.length).toBe(0)
  })

  it('reload(): no controller change reaches the page — it reloads after RELOAD_AFTER anyway, once', async () => {
    const f = fakeWin({ waiting: true })
    const pwa = createPwa({ win: f.win, quiet: () => true, onUpdate: () => {} })
    await settle()
    pwa.reload()
    expect(f.reloads.length).toBe(0)
    expect(f.timeouts.map(([, ms]) => ms)).toEqual([RELOAD_AFTER])
    for (const [g] of f.timeouts) g()
    expect(f.reloads.length).toBe(1)
  })

  it('reload(): a new version another tab already activated — the page reloads at once', async () => {
    const f = fakeWin({ waiting: true })
    const pwa = createPwa({ win: f.win, quiet: () => true, onUpdate: () => {} })
    await settle()
    f.reg.waiting!.state = 'activated'
    pwa.reload()
    expect(f.reloads.length).toBe(1)
    expect(f.posted).toEqual([])
  })

  it('register: false (debug &nosw=1) never registers; offline() still works', async () => {
    const f = fakeWin()
    const pwa = createPwa({ win: f.win, quiet: () => true, onUpdate: () => {}, register: false })
    await settle()
    expect(f.registered).toEqual([])
    f.nav.onLine = false
    f.fire('offline')
    expect(pwa.offline()).toBe(true)
  })
})

const PUB = join(__dirname, '../../client/public')
describe('installable app: manifest and icons', () => {
  const manifest = JSON.parse(readFileSync(join(PUB, 'manifest.webmanifest'), 'utf8'))
  const pngSize = (file: string) => {
    const b = readFileSync(join(PUB, file))
    expect(b.subarray(1, 4).toString()).toBe('PNG')
    return [b.readUInt32BE(16), b.readUInt32BE(20)]
  }
  it('names, colours and display follow the plan', () => {
    expect(manifest).toMatchObject({
      name: 'Billard – 8-Ball & Snooker',
      short_name: 'Billard',
      start_url: './',
      scope: './',
      display: 'fullscreen',
      display_override: ['fullscreen', 'standalone'],
      orientation: 'any',
      theme_color: '#0d1a14',
      background_color: '#0d1a14',
    })
  })
  it('icons 192/512, one maskable, the apple touch icon; every file exists in its size', () => {
    const icons = manifest.icons as { src: string; sizes: string; purpose?: string }[]
    for (const size of ['192x192', '512x512']) expect(icons.some((i) => i.sizes === size && i.purpose !== 'maskable')).toBe(true)
    expect(icons.some((i) => i.purpose === 'maskable' && i.sizes === '512x512')).toBe(true)
    for (const i of icons) {
      expect(existsSync(join(PUB, i.src)), i.src).toBe(true)
      if (i.src.endsWith('.png')) expect(pngSize(i.src).join('x')).toBe(i.sizes)
    }
    expect(pngSize('icon-180.png')).toEqual([180, 180])
  })
  it('the page links the manifest, the icons and the title', () => {
    const html = readFileSync(join(__dirname, '../../client/index.html'), 'utf8')
    expect(html).toContain('<title>Billard</title>')
    expect(html).toMatch(/<link rel="manifest" href="\.\/manifest\.webmanifest"/)
    expect(html).toMatch(/rel="apple-touch-icon" href="\.\/icon-180\.png"/)
    expect(html).toMatch(/rel="icon" href="\.\/favicon\.svg"/)
  })
})

describe('browser tab icons and the link preview', () => {
  const PUB = join(__dirname, '../../client/public')
  const html = readFileSync(join(__dirname, '../../client/index.html'), 'utf8')
  const png = (f: string) => readFileSync(join(PUB, f))
  const meta = (attr: 'property' | 'name', key: string) => new RegExp(`<meta ${attr}="${key.replace(/[.:]/g, '\\$&')}" content="([^"]*)"`).exec(html)?.[1]

  it('favicon.svg is linked first, then the PNG sizes and favicon.ico; the files exist in their sizes', () => {
    const icons = [...html.matchAll(/<link rel="icon" href="([^"]+)"[^>]*>/g)].map((m) => m[0])
    expect(icons[0]).toMatch(/href="\.\/favicon\.svg" type="image\/svg\+xml"/)
    expect(icons).toContainEqual(expect.stringMatching(/href="\.\/favicon-32\.png" type="image\/png" sizes="32x32"/))
    expect(icons).toContainEqual(expect.stringMatching(/href="\.\/favicon-16\.png" type="image\/png" sizes="16x16"/))
    expect(icons).toContainEqual(expect.stringMatching(/href="\.\/favicon\.ico" sizes="16x16 32x32 48x48"/))
    for (const [f, n] of [['favicon-16.png', 16], ['favicon-32.png', 32]] as const) expect([png(f).readUInt32BE(16), png(f).readUInt32BE(20)], f).toEqual([n, n])
    expect(readFileSync(join(PUB, 'favicon.svg'), 'utf8')).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 64 64">/)
  })

  it('favicon.ico holds 16, 32 and 48 px PNGs', () => {
    const ico = png('favicon.ico')
    expect([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)]).toEqual([0, 1, 3])
    const sizes = [0, 1, 2].map((i) => {
      const e = 6 + 16 * i
      const data = ico.subarray(ico.readUInt32LE(e + 12), ico.readUInt32LE(e + 12) + ico.readUInt32LE(e + 8))
      expect(data.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
      expect([data.readUInt32BE(16), data.readUInt32BE(20)]).toEqual([ico[e], ico[e + 1]])
      return ico[e]
    })
    expect(sizes).toEqual([16, 32, 48])
  })

  it('the share meta point at og.jpg (1200×630 JPEG) with German alt text, site name and locale', () => {
    expect(meta('property', 'og:image')).toBe('https://billard.celox.io/og.jpg')
    expect(meta('property', 'og:image:secure_url')).toBe('https://billard.celox.io/og.jpg')
    expect(meta('property', 'og:image:type')).toBe('image/jpeg')
    expect([meta('property', 'og:image:width'), meta('property', 'og:image:height')]).toEqual(['1200', '630'])
    expect(meta('property', 'og:image:alt')).toMatch(/Billard/)
    expect(meta('property', 'og:site_name')).toBe('Billard')
    expect(meta('property', 'og:locale')).toBe('de_DE')
    expect(meta('property', 'og:title')).toBe('Billard – 8-Ball & Snooker')
    expect(meta('property', 'og:description')!.length).toBeLessThanOrEqual(110)
    expect(meta('name', 'twitter:card')).toBe('summary_large_image')
    expect(meta('name', 'twitter:image')).toBe('https://billard.celox.io/og.jpg')
    expect(html).not.toContain('og.png')
  })
})

