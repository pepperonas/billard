#!/usr/bin/env node
/**
 * Builds the bilingual static landing page (DE at `/`, EN at `/en/`) into `site/dist` (or argv[2]).
 * Content-hashed assets live under `/site/`; APK metadata is read from `site/release/latest.json` if present.
 *
 * Sources: src/content.mjs (texts), src/style.css, src/site.js (the film only; the page works without it), img/ and
 * src/images.json (tools/site-shots.mjs → tools/site-images.mjs), src/strokes.json (tools/site-strokes.mjs),
 * src/medals.json (tools/site-medals.mjs), fonts/ (SIL OFL). The site's CSP allows no inline style or script: no
 * style attributes here.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

  // Content-hashed copies under /site/ (served for a year): the same source always gets the same address.
  const emitted = new Map()
  const asset = (srcPath, transform) => {
    if (!emitted.has(srcPath)) {
      const raw = readFileSync(srcPath)
      const buf = transform ? Buffer.from(transform(raw.toString('utf8'))) : raw
      const ext = extname(srcPath)
      const file = `${basename(srcPath, ext)}-${hashOf(buf)}${ext}`
      writeFileSync(join(assetsOut, file), buf)
      emitted.set(srcPath, file)
    }
    return `/site/${emitted.get(srcPath)}`
  }
  const src = (...p) => join(root, 'site', ...p)
  const img = (file) => asset(src('img', file))
  const pub = (file) => asset(join(root, 'client', 'public', file))
  // url(…) in the stylesheet points at the source files; the built one at their hashed copies
  const cssHref = asset(src('src', 'style.css'), (css) => css.replace(/url\('\.\.\/([^']+)'\)/g, (_, p) => `url('${asset(src(p))}')`))
  const cssFile = basename(cssHref)
  const jsHref = asset(src('src', 'site.js'))
  asset(src('fonts', 'OFL-Besley.txt'))
  asset(src('fonts', 'OFL-LibreFranklin.txt'))
  const fonts = ['besley.woff2', 'libre-franklin.woff2'].map((f) => asset(src('fonts', f)))
  const images = JSON.parse(readFileSync(src('src', 'images.json'), 'utf8'))
  const strokes = JSON.parse(readFileSync(src('src', 'strokes.json'), 'utf8'))
  const medals = JSON.parse(readFileSync(src('src', 'medals.json'), 'utf8'))

  const srcset = (name) => images[name].files.map((f) => `${img(f.file)} ${f.w}w`).join(', ')
  /** A picture: AVIF in its widths, the fallback file, fixed proportions. `tall` = another picture up to 899 px. */
  const picture = (name, alt, sizes, { cls = '', eager = false, tall = null } = {}) => {
    const p = images[name]
    return `<picture${cls ? ` class="${cls}"` : ''}>${
      tall ? `<source media="(max-width: 899px)" type="image/avif" srcset="${srcset(tall)}" sizes="${sizes}" width="${images[tall].w}" height="${images[tall].h}" /><source media="(max-width: 899px)" srcset="${img(images[tall].fallback)}" width="${images[tall].w}" height="${images[tall].h}" />` : ''
    }<source type="image/avif" srcset="${srcset(name)}" sizes="${sizes}" /><img src="${img(p.fallback)}" alt="${esc(alt)}" width="${p.w}" height="${p.h}" ${eager ? 'fetchpriority="high"' : 'loading="lazy" decoding="async"'} /></picture>`
  }
  const ball = (n, cls, eager = true) => {
    const p = images[`ball-${n}`]
    return `<picture class="ball ${cls}"><source type="image/avif" srcset="${srcset(`ball-${n}`)}" sizes="(max-width: 899px) 20vw, 9vw" /><img src="${img(p.fallback)}" alt="" width="${p.w}" height="${p.h}"${eager ? '' : ' loading="lazy"'} /></picture>`
  }

  const release = loadRelease(root)
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const ORIGIN = 'https://billard.celox.io'
  const mm = (v) => Math.round(v * 1000 * 10) / 10

  /** The table seen from above with the computed strokes; the five strokes are groups the radio buttons switch. */
  const diagram = (c) => {
    const L = mm(strokes.length), W = mm(strokes.width), R = mm(strokes.R)
    const pt = ([x, y]) => `${mm(x)} ${mm(-y)}`
    const line = (path) => `M${path.map(pt).join('L')}`
    const sights = []
    for (const k of [1, 2, 3, 5, 6, 7]) for (const s of [-1, 1]) sights.push([(-0.5 + k / 8) * L, s * (W / 2 + 95), 0])
    for (const k of [1, 2, 3]) for (const s of [-1, 1]) sights.push([s * (L / 2 + 95), (-0.5 + k / 4) * W, 1])
    const group = ([name, s]) => {
      const end = s.cue.at(-1), last = s.ball.at(-1)
      return `<g class="stroke s-${name}"><path class="p-ball" pathLength="1" d="${line(s.ball)}" /><path class="p-cue" pathLength="1" d="${line(s.cue)}" />${
        s.potted.includes(1) ? '' : `<circle class="rest yellow" cx="${mm(last[0])}" cy="${mm(-last[1])}" r="${R}" />`
      }<circle class="rest white" cx="${mm(end[0])}" cy="${mm(-end[1])}" r="${R}" /></g>`
    }
    return `<svg class="diagram" viewBox="${-L / 2 - 140} ${-W / 2 - 140} ${L + 280} ${W + 280}" role="img" aria-label="${esc(c.physics.diagramAlt)}">
              <rect class="d-rail" x="${-L / 2 - 136}" y="${-W / 2 - 136}" width="${L + 272}" height="${W + 272}" rx="70" />
              <rect class="d-cushion" x="${-L / 2 - 52}" y="${-W / 2 - 52}" width="${L + 104}" height="${W + 104}" />
              <rect class="d-cloth" x="${-L / 2}" y="${-W / 2}" width="${L}" height="${W}" />
              ${sights.map(([x, y, v]) => `<path class="d-sight" d="M${x} ${y}m${v ? '0-20l9 20-9 20-9-20z' : '-20 0l20-9 20 9-20 9z'}" />`).join('')}
              ${strokes.pockets.map(([x, y, r]) => `<circle class="d-pocket" cx="${mm(x + Math.sign(x) * (Math.abs(x) > 1 ? 0.012 : 0))}" cy="${mm(-y - Math.sign(y) * (Math.abs(x) > 1 ? 0.012 : 0.03))}" r="${mm(r)}" />`).join('')}
              ${Object.entries(strokes.strokes).map(([, s]) => `<path class="d-ghost" d="${line(s.cue)}" />`).join('')}
              ${Object.entries(strokes.strokes).map(group).join('\n              ')}
              <circle class="d-start" cx="${mm(strokes.object.x)}" cy="${mm(-strokes.object.y)}" r="${R}" />
              <circle class="d-start white" cx="${mm(strokes.cueBall.x)}" cy="${mm(-strokes.cueBall.y)}" r="${R}" />
            </svg>`
  }

  const renderPage = (c) => {
    const canonical = c.lang === 'de' ? `${ORIGIN}/` : `${ORIGIN}/en/`
    const TIPS = ['centre', 'top', 'bottom', 'left', 'right']
    const h1 = c.hero.h1.map((w) => (typeof w === 'string' ? esc(w) : `<br class="br-${w.br}" />`))
    // the last word and the cue ball that ends the sentence never part
    const headline = `${h1.slice(0, -1).join(' ')} <span class="nb">${h1.at(-1)}<span class="stop"><span class="sr">.</span>${ball(0, 'cue')}</span></span>`
    const ld = {
      '@context': 'https://schema.org',
      '@type': ['VideoGame', 'SoftwareApplication'],
      name: 'Billard',
      url: canonical,
      description: c.description,
      image: `${ORIGIN}/play/og.jpg`,
      inLanguage: ['de', 'en'],
      genre: c.lang === 'de' ? ['Billard', 'Sportspiel'] : ['Billiards', 'Sports'],
      gamePlatform: ['Web browser', 'Android'],
      applicationCategory: 'GameApplication',
      operatingSystem: release ? `Web, Android ${androidName(release.minSdk)}+` : 'Web, Android',
      playMode: ['SinglePlayer', 'MultiPlayer'],
      softwareVersion: pkg.version,
      license: 'https://opensource.org/license/mit',
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
      author: { '@type': 'Person', name: 'Martin Pfeffer', url: 'https://celox.io' },
    }
    const meta = [[c.app.version, release ? release.versionName : pkg.version]]
    if (release) meta.push([c.app.size, formatSize(release.size, c.lang)], [c.app.min, `${c.app.from} ${androidName(release.minSdk)}`])

    return `<!doctype html>
<html lang="${c.lang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="theme-color" content="#1c0c07" />
  <title>${esc(c.title)}</title>
  <meta name="description" content="${esc(c.description)}" />
  <link rel="canonical" href="${canonical}" />
  <link rel="alternate" hreflang="de" href="${ORIGIN}/" />
  <link rel="alternate" hreflang="en" href="${ORIGIN}/en/" />
  <link rel="alternate" hreflang="x-default" href="${ORIGIN}/" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Billard" />
  <meta property="og:locale" content="${c.lang === 'de' ? 'de_DE' : 'en_GB'}" />
  <meta property="og:title" content="${esc(c.title)}" />
  <meta property="og:description" content="${esc(c.description)}" />
  <meta property="og:url" content="${canonical}" />
  <meta property="og:image" content="${ORIGIN}/play/og.jpg" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta name="twitter:card" content="summary_large_image" />
  <link rel="icon" href="${pub('favicon.svg')}" type="image/svg+xml" />
  <link rel="icon" href="${pub('favicon-32.png')}" type="image/png" sizes="32x32" />
  ${fonts.map((f) => `<link rel="preload" href="${f}" as="font" type="font/woff2" crossorigin />`).join('\n  ')}
  <link rel="stylesheet" href="${cssHref}" />
  <script src="${jsHref}" defer></script>
  <script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
</head>
<body>
  <a class="skip" href="#main">${esc(c.skip)}</a>
  <header class="top">
    <a class="brand" href="${c.lang === 'de' ? '/' : '/en/'}">Billard</a>
    <nav class="nav" aria-label="${esc(c.nav.label)}">
      ${['rooms', 'physics', 'play', 'controls', 'app'].map((k) => `<a href="#${k}">${esc(c.nav[k])}</a>`).join('\n      ')}
    </nav>
    <a class="lang" href="${c.altUrl}" hreflang="${c.altLang}" lang="${c.altLang}">${esc(c.altLabel)}</a>
    <a class="hit small" href="/play/">${esc(c.nav.cta)}</a>
  </header>

  <main id="main">
    <section class="hero" aria-labelledby="h">
      <div class="table">
        ${picture('hero-wide', '', '100vw', { cls: 'table-img', eager: true, tall: 'hero-tall' })}
        <h1 id="h">${headline}</h1>
        ${[3, 8, 13, 6, 1, 10, 15].map((n) => ball(n, `b${n}`)).join('\n        ')}
      </div>
      <div class="hero-text">
        <p class="lead">${esc(c.hero.lead)}</p>
        <p class="cta"><a class="hit" href="/play/">${esc(c.hero.play)}</a> <a class="second" href="#app">${esc(c.hero.app)}</a></p>
        <p class="note">${esc(c.hero.note)}</p>
      </div>
    </section>

    <section class="rooms" id="rooms" aria-labelledby="rooms-h">
      <div class="intro">
        <h2 id="rooms-h">${esc(c.rooms.title)}</h2>
        <p class="lead">${esc(c.rooms.lead)}</p>
      </div>
      ${c.rooms.items
        .map(
          (r) => `<article class="room ${r.id}">
        ${picture(r.wide, r.wideAlt, '100vw', { cls: 'wide' })}
        <div class="cloth room-body">
          <h3>${esc(r.name)}</h3>
          <p>${esc(r.text)}</p>
          ${picture(r.a, r.aAlt, '(max-width: 899px) 92vw, 42vw', { cls: 'shot a' })}
          ${picture(r.b, r.bAlt, '(max-width: 899px) 60vw, 27vw', { cls: 'shot b' })}
        </div>
      </article>`,
        )
        .join('\n      ')}
    </section>

    <section class="physics" id="physics" aria-labelledby="physics-h">
      <div class="cloth blue">
        <div class="head">
          <h2 id="physics-h">${esc(c.physics.title)}</h2>
          <p class="lead">${esc(c.physics.lead)}</p>
        </div>
        <fieldset class="tips">
          <legend class="sr">${esc(c.physics.pick)}</legend>
          ${TIPS.map((t, i) => `<input type="radio" name="tip" id="tip-${t}"${i === 0 ? ' checked' : ''} />`).join('\n          ')}
          <div class="tips-stage">
            <div class="face">
              ${picture('face', '', '(max-width: 899px) 60vw, 26vw')}
              ${TIPS.map((t) => `<label for="tip-${t}" class="t-${t}"><span>${esc(c.physics.tips[t][0])}</span></label>`).join('')}
            </div>
            ${diagram(c)}
            <div class="says">
              ${TIPS.map((t) => `<p class="say s-${t}"><b>${esc(c.physics.tips[t][0])}</b> ${esc(c.physics.tips[t][1])}</p>`).join('\n              ')}
            </div>
          </div>
        </fieldset>
      </div>
      <figure class="strobe">
        ${picture('strobe', c.physics.strobeAlt, '100vw')}
        <figcaption><h3>${esc(c.physics.strobe[0])}</h3><p>${esc(c.physics.strobe[1])}</p></figcaption>
      </figure>
      <div class="cloth blue falls">
        <div class="falls-text">
          <h3>${esc(c.physics.drop[0])}</h3>
          <p>${esc(c.physics.drop[1])}</p>
        </div>
        <div class="strip" role="img" aria-label="${esc(c.physics.dropAlt)}">
          ${[1, 2, 3, 4, 5].map((i) => picture(`drop-${i}`, '', '(max-width: 899px) 34vw, 18vw')).join('\n          ')}
        </div>
        ${picture('return', c.physics.retAlt, '(max-width: 899px) 92vw, 44vw', { cls: 'ret' })}
        <div class="ret-text">
          <p class="lead">${esc(c.physics.ret)}</p>
          <dl class="facts">
            ${c.physics.facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('\n            ')}
          </dl>
        </div>
      </div>
    </section>

    <section class="film" aria-labelledby="film-h">
      ${picture('break', c.film.alt, '100vw', { cls: 'film-still' })}
      <video class="film-video" controls muted loop playsinline preload="none" aria-label="${esc(c.film.alt)}" data-pause="${esc(c.film.pause)}" data-resume="${esc(c.film.resume)}">
        <source src="${img('break-800.mp4')}" type="video/mp4" media="(max-width: 899px)" />
        <source src="${img('break-1600.mp4')}" type="video/mp4" />
      </video>
      <div class="film-text">
        <h2 id="film-h">${esc(c.film.title)}</h2>
        <p>${esc(c.film.text)}</p>
      </div>
    </section>

    <section class="cloth wine play" id="play" aria-labelledby="play-h">
      <h2 id="play-h">${esc(c.play.title)}</h2>
      <ul class="who">
        ${c.play.items.map(([k, v], i) => `<li><h3>${esc(k)}</h3><p>${esc(v)}</p>${i === 2 ? `<p class="code" role="img" aria-label="${esc(c.play.codeLabel)}: ${c.play.code}">${Array.from(c.play.code).map((x) => `<span>${x}</span>`).join('')}</p>` : ''}</li>`).join('\n        ')}
      </ul>
      ${picture('snooker', c.play.snookerAlt, '100vw', { cls: 'snooker' })}
      <div class="games">
        ${c.play.games.map(([k, v]) => `<div><h3>${esc(k)}</h3><p>${esc(v)}</p></div>`).join('\n        ')}
      </div>
    </section>

    <section class="cloth green controls" id="controls" aria-labelledby="controls-h">
      <div class="head">
        <h2 id="controls-h">${esc(c.controls.title)}</h2>
        <p class="lead">${esc(c.controls.lead)}</p>
      </div>
      <table>
        <thead><tr><td></td>${c.controls.head.slice(1).map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>
        <tbody>
          ${c.controls.rows.map((r) => `<tr><th scope="row">${esc(r[0])}</th>${r.slice(1).map((v, i) => `<td data-h="${esc(c.controls.head[i + 1])}">${esc(v)}</td>`).join('')}</tr>`).join('\n          ')}
        </tbody>
      </table>
      <p class="more">${esc(c.controls.more)}</p>
    </section>

    <section class="cloth black medals" aria-labelledby="medals-h">
      <div class="medals-text">
        <h2 id="medals-h">${esc(c.medals.title)}</h2>
        <p class="lead">${esc(c.medals.lead)}</p>
        <p>${esc(c.medals.note)}</p>
      </div>
      <ul class="rack" aria-label="${esc(c.medals.rackLabel)}">
        ${medals.rack.map((m) => `<li><img src="${asset(src('img', 'medals', `${m.key}.svg`))}" alt="" width="64" height="64" loading="lazy" /><span>${esc(m[c.lang][0])}</span></li>`).join('\n        ')}
      </ul>
    </section>

    <section class="cloth camel app" id="app" aria-labelledby="app-h">
      ${picture(`phone-${c.lang}`, c.app.phoneAlt, '(max-width: 899px) 70vw, 24vw', { cls: 'phone' })}
      <div class="app-text">
        <h2 id="app-h">${esc(c.app.title)}</h2>
        <p class="lead">${esc(c.app.lead)}</p>
        <p class="cta"><a class="hit dark" href="/download">${esc(c.app.download)}</a></p>
        <dl class="meta">
          ${meta.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('\n          ')}
        </dl>
        <h3>${esc(c.app.stepsTitle)}</h3>
        <ol>
          ${c.app.steps.map((x) => `<li>${esc(x)}</li>`).join('\n          ')}
        </ol>
        ${release ? `<p class="sha"><span>${esc(c.app.sha)}</span> <code>${esc(release.sha256)}</code></p>` : ''}
      </div>
      <div class="app-side">
        <p class="qr"><img src="${img('qr-download.svg')}" alt="${esc(c.app.qrAlt)}" width="180" height="180" loading="lazy" /> ${esc(c.app.qr)}</p>
        <h3>${esc(c.app.pwaTitle)}</h3>
        <p>${esc(c.app.pwa)}</p>
      </div>
    </section>

    <section class="end" aria-labelledby="end-h">
      ${picture('foot', '', '100vw', { cls: 'table-img', tall: 'hero-tall' })}
      <div class="end-text">
        <h2 id="end-h">${esc(c.end.title)}</h2>
        <p class="cta"><a class="hit" href="/play/">${esc(c.end.play)}</a></p>
      </div>
    </section>
  </main>

  <footer class="foot">
    <p>${esc(c.footer.privacyLine)} ${esc(c.footer.by)}, <a href="https://celox.io">celox.io</a>, ${esc(c.footer.free)}.</p>
    <nav aria-label="${esc(c.footer.label)}">
      <a href="/impressum.html">${esc(c.footer.imprint)}</a>
      <a href="/datenschutz.html">${esc(c.footer.privacy)}</a>
      <a href="https://github.com/pepperonas/billard" rel="noopener">${esc(c.footer.source)}</a>
      <a href="${c.altUrl}" hreflang="${c.altLang}" lang="${c.altLang}">${esc(c.altLabel)}</a>
    </nav>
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
