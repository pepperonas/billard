import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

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
