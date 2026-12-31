import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const BUILD_SCRIPT = resolve('site/build.mjs')

describe('landing page build (site/build.mjs)', () => {
  it('builds bilingual DE (/) and EN (/en/) pages with hashed assets, /play/ and /download links, and zero cheat spoilers', () => {
    const dir = mkdtempSync(join(tmpdir(), 'billard-site-'))
    try {
      execFileSync(process.execPath, [BUILD_SCRIPT, dir], { encoding: 'utf8' })
      const de = readFileSync(join(dir, 'index.html'), 'utf8')
      const en = readFileSync(join(dir, 'en', 'index.html'), 'utf8')
      const sitemap = readFileSync(join(dir, 'sitemap.xml'), 'utf8')
      const robots = readFileSync(join(dir, 'robots.txt'), 'utf8')
      const cssFile = readdirSync(join(dir, 'site')).find((f) => /^style-[0-9a-f]{10}\.css$/.test(f))

      expect(cssFile).toBeTruthy()
      expect(de).toContain('lang="de"')
      expect(de).toContain('href="/play/"')
      expect(de).toContain('href="/download"')
      expect(de).toContain('href="/en/"')
      expect(de).toContain(`/site/${cssFile}`)
      expect(de).toContain('href="/impressum.html"')
      expect(de).toContain('href="/datenschutz.html"')

      expect(en).toContain('lang="en"')
      expect(en).toContain('href="/play/"')
      expect(en).toContain('href="/download"')
      expect(en).toContain('href="/"')

      // Never leak secret cheat modes on the public landing page
      for (const html of [de, en]) {
        expect(html.toLowerCase()).not.toContain('cheat')
        expect(html.toLowerCase()).not.toContain('stealth')
        expect(html.toLowerCase()).not.toContain('kamera-linse')
        expect(html.toLowerCase()).not.toContain('haptik-modus')
      }

      expect(sitemap).toContain('https://billard.celox.io/')
      expect(sitemap).toContain('https://billard.celox.io/en/')
      expect(sitemap).toContain('https://billard.celox.io/play/')
      expect(robots).toContain('Sitemap: https://billard.celox.io/sitemap.xml')

      const assetlinks = JSON.parse(readFileSync(join(dir, '.well-known', 'assetlinks.json'), 'utf8'))
      expect(assetlinks[0].target.package_name).toBe('io.celox.billard')
      expect(assetlinks[0].target.sha256_cert_fingerprints[0]).toMatch(/^B7:63:CC:69:/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('landing page markup', () => {
  let dir = ''
  let pages: { lang: string; html: string }[] = []
  const all = (html: string, re: RegExp) => [...html.matchAll(re)]

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'billard-site-'))
    execFileSync(process.execPath, [BUILD_SCRIPT, dir], { encoding: 'utf8' })
    pages = ([['de', 'index.html'], ['en', 'en/index.html']] as const).map(([lang, file]) => ({ lang, html: readFileSync(join(dir, file), 'utf8') }))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('keeps to the production CSP: no inline style, script or handler, nothing from another host', () => {
    for (const { html } of pages) {
      expect(html).not.toMatch(/\sstyle="/)
      expect(html).not.toMatch(/<style[\s>]/)
      expect(html).not.toMatch(/\son[a-z]+="/)
      for (const [tag] of all(html, /<script\b[^>]*>/g)) expect(tag).toMatch(/src="\/site\/|application\/ld\+json/)
      for (const [, url] of all(html, /<(?:img|script|source|video)\b[^>]*?\ssrc="([^"]+)"/g)) expect(url).toMatch(/^\/site\//)
      expect(html).not.toMatch(/<link rel="(?:stylesheet|preload)"[^>]*href="https?:/)
    }
  })

  it('ships every asset it names, in the pages and in the stylesheet', () => {
    const css = readdirSync(join(dir, 'site')).find((f) => f.endsWith('.css'))!
    const texts = [...pages.map((p) => p.html), readFileSync(join(dir, 'site', css), 'utf8')]
    const urls = new Set(texts.flatMap((t) => all(t, /\/site\/[\w./-]+\.\w+/g).map((m) => m[0])))
    expect(urls.size).toBeGreaterThan(40)
    expect([...urls].filter((u) => !existsSync(join(dir, u)))).toEqual([])
  })

  it('gives every picture its size and an alt text, and lazy-loads below the hero', () => {
    for (const { html } of pages) {
      const imgs = all(html, /<img\b[^>]*>/g).map((m) => m[0])
      expect(imgs.length).toBeGreaterThan(20)
      for (const tag of imgs) {
        expect(tag).toMatch(/\swidth="\d+"/)
        expect(tag).toMatch(/\sheight="\d+"/)
        expect(tag).toMatch(/\salt="/)
      }
      const below = html.slice(html.indexOf('</h1>'))
      expect(all(below, /<img\b[^>]*loading="lazy"/g).length).toBeGreaterThan(20)
      expect(html).toMatch(/<video\b[^>]*preload="none"/)
      expect(html).not.toMatch(/<video\b[^>]*autoplay/)
    }
  })

  it('links both languages to each other and describes itself for search engines', () => {
    for (const { lang, html } of pages) {
      const self = lang === 'de' ? 'https://billard.celox.io/' : 'https://billard.celox.io/en/'
      expect(html).toContain(`<link rel="canonical" href="${self}"`)
      for (const l of ['de', 'en', 'x-default']) expect(html).toMatch(new RegExp(`hreflang="${l}"`))
      expect(html).toMatch(/<meta property="og:image" content="https:\/\/billard\.celox\.io\//)
      const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1] ?? '')
      expect(JSON.stringify(ld)).toContain('VideoGame')
      expect(JSON.stringify(ld)).not.toContain('aggregateRating')
      expect(all(html, /<h1\b/g)).toHaveLength(1)
      expect(html).not.toMatch(/undefined|\[object |NaN/)
    }
  })

  it('has every link target on the page and unique ids', () => {
    for (const { html } of pages) {
      const ids = all(html, /\sid="([^"]+)"/g).map((m) => m[1])
      expect(new Set(ids).size).toBe(ids.length)
      for (const [, id] of all(html, /href="#([^"]+)"/g)) expect(ids).toContain(id)
      for (const [, id] of all(html, /\sfor="([^"]+)"/g)) expect(ids).toContain(id)
    }
  })

  it('names the published Android version with its checksum', () => {
    const latest = JSON.parse(readFileSync(resolve('site/release/latest.json'), 'utf8'))
    for (const { html } of pages) {
      expect(html).toContain(latest.versionName)
      expect(html).toContain(latest.sha256)
    }
  })

  it('records the licence of every font it ships', () => {
    const notes = readFileSync(resolve('site/LICENSES.md'), 'utf8')
    const fonts = readdirSync(resolve('site/fonts'))
    for (const f of fonts.filter((x) => x.endsWith('.woff2'))) expect(notes).toContain(`fonts/${f}`)
    for (const f of fonts.filter((x) => x.endsWith('.txt'))) expect(notes).toContain(`fonts/${f}`)
  })
})
