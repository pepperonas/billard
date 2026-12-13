#!/usr/bin/env node
/**
 * Builds the bilingual static landing page (DE at `/`, EN at `/en/`) into `site/dist` (or argv[2]).
 * Content-hashed assets live under `/site/`; APK metadata is read from `site/release/latest.json` if present.
 */
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONTENT } from './src/content.mjs'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const SITE_DIR = join(ROOT, 'site')

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function hashOf(buf) {
  return createHash('sha256').update(buf).digest('hex').slice(0, 10)
}

function formatSize(bytes, lang) {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  const mb = (bytes / (1024 * 1024)).toFixed(1)
  return lang === 'de' ? `${mb.replace('.', ',')} MB` : `${mb} MB`
}

function androidName(minSdk) {
  const map = { 24: '7.0', 26: '8.0', 27: '8.1', 28: '9', 29: '10', 30: '11', 31: '12', 33: '13', 34: '14' }
  return map[minSdk] ?? `API ${minSdk}`
}

export function loadRelease(root = ROOT) {
  const p = join(root, 'site', 'release', 'latest.json')
  if (!existsSync(p)) return null
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

export function buildSite(outDir = join(SITE_DIR, 'dist'), root = ROOT) {
  rmSync(outDir, { recursive: true, force: true })
  const assetsOut = join(outDir, 'site')
  mkdirSync(assetsOut, { recursive: true })
  mkdirSync(join(outDir, 'en'), { recursive: true })
  mkdirSync(join(outDir, '.well-known'), { recursive: true })

  // Hash & emit CSS
  const cssBuf = readFileSync(join(root, 'site', 'src', 'style.css'))
  const cssFile = `style-${hashOf(cssBuf)}.css`
  writeFileSync(join(assetsOut, cssFile), cssBuf)

  // Hash & emit icon + screenshots
  const assetMap = new Map()
  const addAsset = (key, srcPath) => {
    const buf = readFileSync(srcPath)
    const ext = extname(srcPath)
    const name = basename(srcPath, ext)
    const hashed = `${name}-${hashOf(buf)}${ext}`
    writeFileSync(join(assetsOut, hashed), buf)
    assetMap.set(key, `/site/${hashed}`)
  }

  addAsset('icon', join(root, 'client', 'public', 'icon-192.png'))
  addAsset('favicon-svg', join(root, 'client', 'public', 'favicon.svg'))
  addAsset('favicon-32', join(root, 'client', 'public', 'favicon-32.png'))
  for (const shot of [
    'pool-film-ultra.png',
    'pool-kugelrueckgabe.jpg',
    'controller-kraft.jpg',
    'snooker-film.png',
    'pool-taschenwahl.jpg',
    'venue-club.jpg',
    'venue-miami.jpg',
    'venue-dive.jpg',
  ]) {
    addAsset(shot, join(root, 'docs', 'screenshots', shot))
  }

  const release = loadRelease(root)
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

  const renderPage = (c) => {
    const canonical = c.lang === 'de' ? 'https://billard.celox.io/' : 'https://billard.celox.io/en/'
    const apkHref = '/download'
    const apkLabel = release ? `${c.android.downloadBtn} (v${release.versionName})` : c.android.downloadBtn
    const metaHtml = release
      ? `<div class="android-meta">
          <span>${esc(c.android.versionLabel)}: <b>v${esc(release.versionName)}</b></span>
          <span>${esc(c.android.sizeLabel)}: <b>${esc(formatSize(release.size, c.lang))}</b></span>
          <span>${esc(c.android.minAndroidLabel)}: <b>${esc(androidName(release.minSdk))}+</b></span>
        </div>
        <p class="sha">${esc(c.android.shaLabel)}: ${esc(release.sha256)}</p>`
      : `<div class="android-meta"><span>${esc(c.android.versionLabel)}: <b>v${esc(pkg.version)}</b></span></div>`

    return `<!doctype html>
<html lang="${c.lang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="theme-color" content="#080d0b" />
  <title>${esc(c.title)}</title>
  <meta name="description" content="${esc(c.description)}" />
  <link rel="canonical" href="${canonical}" />
  <link rel="alternate" hreflang="de" href="https://billard.celox.io/" />
  <link rel="alternate" hreflang="en" href="https://billard.celox.io/en/" />
  <link rel="alternate" hreflang="x-default" href="https://billard.celox.io/" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Billard" />
  <meta property="og:title" content="${esc(c.title)}" />
  <meta property="og:description" content="${esc(c.description)}" />
  <meta property="og:url" content="${canonical}" />
  <meta property="og:image" content="https://billard.celox.io/play/og.jpg" />
  <meta name="twitter:card" content="summary_large_image" />
  <link rel="icon" href="${assetMap.get('favicon-svg')}" type="image/svg+xml" />
  <link rel="icon" href="${assetMap.get('favicon-32')}" type="image/png" sizes="32x32" />
  <link rel="stylesheet" href="/site/${cssFile}" />
</head>
<body>
  <header class="top">
    <div class="wrap top-inner">
      <a class="brand" href="${c.lang === 'de' ? '/' : '/en/'}">
        <img src="${assetMap.get('icon')}" alt="" width="32" height="32" />
        <span>Billard</span>
      </a>
      <nav class="nav" aria-label="Navigation">
        <a href="#venues">${esc(c.nav.venues)}</a>
        <a href="#devices">${esc(c.nav.devices)}</a>
        <a href="#features">${esc(c.nav.features)}</a>
        <a href="#android">${esc(c.nav.android)}</a>
      </nav>
      <div class="nav-actions">
        <a class="lang-pill" href="${c.altUrl}" hreflang="${c.altLang}">${esc(c.altLabel)}</a>
        <a class="btn primary sm" href="/play/">${esc(c.nav.play)}</a>
      </div>
    </div>
  </header>

  <main>
    <section class="hero">
      <div class="wrap">
        <div class="hero-grid">
          <div>
            <p class="eyebrow">${esc(c.hero.eyebrow)}</p>
            <h1>${esc(c.hero.h1)}</h1>
            <p class="lead">${esc(c.hero.lead)}</p>
            <div class="cta-row">
              <a class="btn primary" href="/play/">${esc(c.hero.ctaPlay)}</a>
              <a class="btn" href="#android">${esc(c.hero.ctaAndroid)}</a>
            </div>
            <p class="cta-meta">${esc(c.hero.ctaMeta)}</p>
          </div>
          <div class="hero-shot">
            <img src="${assetMap.get('pool-film-ultra.png')}" alt="${esc(c.hero.heroAlt)}" width="1280" height="800" />
          </div>
        </div>
        <div class="highlights">
          ${c.highlights.map((h) => `<div class="hl"><strong>${esc(h.k)}</strong><p>${esc(h.v)}</p></div>`).join('')}
        </div>
      </div>
    </section>

    <section class="sec" id="venues">
      <div class="wrap">
        <div class="sec-head">
          <p class="eyebrow">${esc(c.venues.eyebrow)}</p>
          <h2>${esc(c.venues.title)}</h2>
          <p class="sec-lead">${esc(c.venues.lead)}</p>
        </div>
        <div class="venue-grid">
          ${c.venues.items
            .map(
              (v) => `<article class="venue">
            <img class="venue-img" src="${assetMap.get(v.img)}" alt="${esc(v.alt)}" loading="lazy" />
            <div class="venue-body">
              <div class="venue-head">
                <span class="vdot ${esc(v.dot)}" aria-hidden="true"></span>
                <h3>${esc(v.name)}</h3>
                <span class="venue-tag">${esc(v.tag)}</span>
              </div>
              <p>${esc(v.text)}</p>
            </div>
          </article>`,
            )
            .join('')}
        </div>
      </div>
    </section>

    <section class="sec" id="devices">
      <div class="wrap">
        <div class="sec-head">
          <p class="eyebrow">${esc(c.devices.eyebrow)}</p>
          <h2>${esc(c.devices.title)}</h2>
          <p class="sec-lead">${esc(c.devices.lead)}</p>
        </div>
        <div class="dev-grid">
          ${c.devices.items
            .map(
              (d) => `<article class="dev-card">
            <span class="tag">${esc(d.tag)}</span>
            <h3>${esc(d.title)}</h3>
            <p>${esc(d.text)}</p>
          </article>`,
            )
            .join('')}
        </div>
      </div>
    </section>

    <section class="sec" id="features">
      <div class="wrap">
        <div class="sec-head">
          <p class="eyebrow">${esc(c.features.eyebrow)}</p>
          <h2>${esc(c.features.title)}</h2>
        </div>
        <div class="feat-grid">
          ${c.features.items
            .map(
              (f) => `<article class="card">
            <img class="card-img" src="${assetMap.get(f.img)}" alt="${esc(f.alt)}" loading="lazy" />
            <div class="card-body">
              <span class="tag">${esc(f.tag)}</span>
              <h3>${esc(f.title)}</h3>
              <p>${esc(f.text)}</p>
            </div>
          </article>`,
            )
            .join('')}
        </div>
        <div class="more-grid">
          ${c.features.more
            .map(
              (m) => `<div class="more-card">
            <h3>${esc(m.title)}</h3>
            <p>${esc(m.text)}</p>
          </div>`,
            )
            .join('')}
        </div>
      </div>
    </section>

    <section class="sec" id="android">
      <div class="wrap">
        <div class="android-box">
          <div>
            <p class="eyebrow">${esc(c.android.eyebrow)}</p>
            <h2>${esc(c.android.title)}</h2>
            <p class="lead">${esc(c.android.lead)}</p>
            <div class="cta-row">
              <a class="btn primary" href="${apkHref}">${esc(apkLabel)}</a>
              <a class="btn" href="/play/">${esc(c.hero.ctaPlay)}</a>
            </div>
            ${metaHtml}
          </div>
          <div class="steps">
            <h3>${esc(c.android.stepsTitle)}</h3>
            <ol>
              ${c.android.steps.map((s) => `<li>${esc(s)}</li>`).join('')}
            </ol>
          </div>
        </div>
      </div>
    </section>
  </main>

  <footer class="foot">
    <div class="wrap foot-inner">
      <span>${esc(c.footer.by)}</span>
      <div class="foot-links">
        <a href="/play/">${esc(c.footer.play)}</a>
        <a href="/impressum.html">${esc(c.footer.imprint)}</a>
        <a href="/datenschutz.html">${esc(c.footer.privacy)}</a>
        <a href="https://github.com/pepperonas/billard" target="_blank" rel="noopener">${esc(c.footer.source)}</a>
      </div>
    </div>
  </footer>
</body>
</html>
`
  }

  writeFileSync(join(outDir, 'index.html'), renderPage(CONTENT.de))
  writeFileSync(join(outDir, 'en', 'index.html'), renderPage(CONTENT.en))
  writeFileSync(
    join(outDir, '.well-known', 'assetlinks.json'),
    JSON.stringify(
      [
        {
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: 'io.celox.billard',
            sha256_cert_fingerprints: [
              'B7:63:CC:69:91:8C:6C:BD:4E:AF:50:DE:80:48:C2:06:CA:E7:5D:9D:49:B6:DE:D4:73:F4:53:7A:49:1D:F0:74',
            ],
          },
        },
      ],
      null,
      2,
    ) + '\n',
  )
  writeFileSync(
    join(outDir, 'robots.txt'),
    'User-agent: *\nAllow: /\nSitemap: https://billard.celox.io/sitemap.xml\n',
  )
  writeFileSync(
    join(outDir, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://billard.celox.io/</loc></url>
  <url><loc>https://billard.celox.io/en/</loc></url>
  <url><loc>https://billard.celox.io/play/</loc></url>
</urlset>
`,
  )
  return { outDir, cssFile, release }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2] ? resolve(process.argv[2]) : join(SITE_DIR, 'dist')
  const res = buildSite(out)
  console.log(`site: built ${res.outDir} (${res.cssFile})`)
}
