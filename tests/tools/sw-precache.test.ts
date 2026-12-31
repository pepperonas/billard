import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { injectPrecache, precachePlan, PRECACHE_MAX } from '../../tools/sw-precache'
import { levelMedia } from '../../client/src/render/media'

const ROOT = join(__dirname, '../..')
const SHELL = ['index.html', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'icon-180.png', 'favicon.svg', 'favicon-16.png', 'favicon-32.png', 'favicon.ico', 'datenschutz.html', 'impressum.html', 'legal.css', 'assets/index-AbCd1234.js', 'assets/index-AbCd1234.css', 'assets/three-Xy_z9876.js', 'assets/worker-QwEr5678.js', 'assets/ai-worker-Zx-c1234.js', 'assets/LICENSES.md']
/** Every media file of every level, as the asset build ships them. */
const ALL_MEDIA = [...new Set(['low', 'medium', 'high', 'ultra'].flatMap((q) => levelMedia(q as 'low')))]
const NOT_GAME = ['og.jpg', 'robots.txt', 'sitemap.xml']
const ALL = [...SHELL, ...ALL_MEDIA, ...NOT_GAME]
const bytes = (overrides: Record<string, string> = {}) => (f: string) => Buffer.from(overrides[f] ?? 'content of ' + f)

describe('precachePlan', () => {
  it('lists the app shell and the low/medium media, leaves out high/ultra media and files for other sites', () => {
    const { list } = precachePlan(ALL, bytes())
    for (const f of SHELL) expect(list, f).toContain(f)
    const lowMedium = new Set([...levelMedia('low'), ...levelMedia('medium')])
    for (const f of lowMedium) expect(list, f).toContain(f)
    for (const f of ALL_MEDIA.filter((f) => !lowMedium.has(f))) expect(list, f).not.toContain(f)
    for (const f of NOT_GAME) expect(list, f).not.toContain(f)
    // the level table really has media only high/ultra load (the 1024 maps), so the exclusion is tested at all
    expect(ALL_MEDIA.filter((f) => !lowMedium.has(f)).length).toBeGreaterThan(2)
  })

  it('the recorded room (assets/amb) is never installed up front, the worker stores it on first use like high media', () => {
    const amb = ['assets/amb/files.json', 'assets/amb/room-1.mp3', 'assets/amb/clink-1.mp3']
    const { list, content } = precachePlan([...ALL, ...amb], bytes())
    for (const f of amb) expect(list, f).not.toContain(f)
    for (const f of amb) expect(content, f).toContain(f + ':')
    expect(readFileSync(join(ROOT, 'client/public/sw.js'), 'utf8')).toContain('const MEDIA = /\\/assets\\/(tex|env|amb|prop)\\//')
  })

  it('models and room textures are stored on first use too', () => {
    const room = ['assets/prop/bust/bust.gltf', 'assets/prop/bust/0-512.webp', 'assets/tex/brick-2048.webp', 'assets/tex/brick-512.webp']
    const { list, content } = precachePlan([...ALL, ...room], bytes())
    for (const f of room) expect(list, f).not.toContain(f)
    for (const f of room) expect(content, f).toContain(f + ':')
  })

  it('the low/medium set follows the level table (no hand-kept list)', () => {
    const { list } = precachePlan(ALL, bytes())
    const media = list.filter((f) => /^assets\/(tex|env)\//.test(f)).sort()
    expect(media).toEqual([...new Set([...levelMedia('low'), ...levelMedia('medium')])].sort())
  })

  it('the version changes when any listed or any unhashed file changes, not when a hashed bundle keeps its name', () => {
    const sw = "const VERSION = '__VERSION__'\nconst FILES = [] /* __PRECACHE__ */\n"
    const version = (read = bytes()) => {
      const p = precachePlan(ALL, read)
      return /VERSION = '([0-9a-f]+)'/.exec(injectPrecache(sw, p.list, p.content))![1]
    }
    const base = version()
    for (const f of ['index.html', 'manifest.webmanifest', 'icon-192.png', 'assets/tex/wood-256.webp', 'assets/tex/wood-1024.webp', 'assets/env/warm_bar-512.webp', 'assets/LICENSES.md']) {
      expect(version(bytes({ [f]: 'changed' })), f).not.toBe(base)
    }
    // a hashed name carries its content: the name changes when the content does (covered by the list)
    const renamed = precachePlan(ALL.map((f) => (f === 'assets/index-AbCd1234.js' ? 'assets/index-NeWw0000.js' : f)), bytes())
    expect(/VERSION = '([0-9a-f]+)'/.exec(injectPrecache(sw, renamed.list, renamed.content))![1]).not.toBe(base)
    // the link preview image is no part of the game
    expect(version(bytes({ 'og.jpg': 'changed' }))).toBe(base)
  })

  it('injectPrecache fills both placeholders, sorted', () => {
    const out = injectPrecache("const VERSION = '__VERSION__'\nconst FILES = [] /* __PRECACHE__ */", ['b', 'a'])
    expect(out).toMatch(/const VERSION = '[0-9a-f]{12}'/)
    expect(out).toContain('const FILES = ["a","b"]')
  })

  it('a real build: the precache total stays within 15 MB', () => {
    const dist = join(ROOT, 'dist')
    if (!existsSync(join(dist, 'index.html')) || !existsSync(join(dist, 'sw.js'))) execFileSync('npx', ['vite', 'build'], { cwd: ROOT, stdio: 'ignore' })
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]))
    const files = walk(dist).map((f) => relative(dist, f).split('\\').join('/')).filter((f) => f !== 'sw.js')
    const { list } = precachePlan(files, (f) => readFileSync(join(dist, f)))
    const total = list.reduce((s, f) => s + statSync(join(dist, f)).size, 0)
    expect(total).toBeGreaterThan(500_000)
    expect(total).toBeLessThanOrEqual(PRECACHE_MAX)
    // what the built worker installs is exactly this plan
    const sw = readFileSync(join(dist, 'sw.js'), 'utf8')
    expect(JSON.parse(/const FILES = (\[.*?\])/.exec(sw)![1]!)).toEqual([...list].sort())
    // both legal pages and their stylesheet are installed (offline, the links still reach them)
    for (const f of ['datenschutz.html', 'impressum.html', 'legal.css']) expect(list, f).toContain(f)
  }, 120_000)
})
