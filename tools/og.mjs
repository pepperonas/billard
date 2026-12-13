// Renders the link preview image dist/og.jpg (1200 × 630, JPEG ≤ 300 KB) from the built game: the fixed `og` view of
// the pool rack on the high level, real GPU, with the title below the rack. WhatsApp and others crop it to the centre
// square (x 285–915) for chat thumbnails, so the rack and „Billard“ sit inside that square; the tagline and the
// address sit outside it, bottom left and right. Runs after every `npm run build` (postbuild), never in `npm test`.
// The same build also renders six unbranded room previews for both table types in every venue.
// Usage: node tools/og.mjs [--out <file.jpg>] [--square <file.jpg>] (the second writes the centre square as a preview)
import { createReadStream, existsSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { chromium } from 'playwright-core'

const DIST = join(process.cwd(), 'dist')
const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null)
const OUT = arg('--out') ?? join(DIST, 'og.jpg')
const SQUARE = arg('--square')
/** WhatsApp ignores large preview images; the quality steps down until the file fits. */
const MAX_BYTES = 300 * 1024
const TARGET_BYTES = 250 * 1024

function browserPath() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM
  const cache = join(homedir(), 'Library/Caches/ms-playwright')
  if (!existsSync(cache)) return undefined
  const dirs = readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
  for (const d of dirs) {
    const app = join(cache, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')
    if (existsSync(app)) return app
    const linux = join(cache, d, 'chrome-linux/chrome')
    if (existsSync(linux)) return linux
  }
  return undefined
}

if (!existsSync(join(DIST, 'index.html'))) {
  console.error('og: dist/index.html missing, run the build first')
  process.exit(1)
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.png': 'image/png' }
const server = createServer((req, res) => {
  let file = join(DIST, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, ''))
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
  if (!file.startsWith(DIST) || !existsSync(file)) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
  createReadStream(file).pipe(res)
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))

const browser = await chromium.launch({ executablePath: browserPath(), args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] })
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })
  // no sound, no update toast: a clean picture
  await page.addInitScript(() => localStorage.setItem('billard-settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('billard-settings') ?? '{}'), sound: false, lang: 'de' })))
  await page.goto(`http://127.0.0.1:${server.address().port}/?debug=1&table=pool&view=og&hud=0&q=high`)
  await page.waitForFunction(() => window.__table?.ready, null, { timeout: 30_000 })
  await page.waitForFunction(() => window.__balls?.unpainted() === 0, null, { timeout: 30_000 })
  // the light map and the shadows settle in a few frames
  await page.waitForTimeout(1200)
  await page.evaluate(() => {
    const css = document.createElement('style')
    css.textContent = `
      #loading, #update-toast, #note, #hint { display: none !important; }
      .og-shade { position: fixed; inset: 0; pointer-events: none;
        background:
          radial-gradient(ellipse 62% 78% at 50% 34%, rgba(8,6,4,0) 40%, rgba(8,6,4,.55) 78%, rgba(8,6,4,.88) 100%),
          linear-gradient(180deg, rgba(8,6,4,0) 52%, rgba(8,6,4,.62) 74%, rgba(8,6,4,.9) 100%); }
      .og-title { position: fixed; left: 0; right: 0; top: 360px; text-align: center;
        font: 700 136px/1 ui-serif, 'Iowan Old Style', Palatino, Georgia, serif; color: #f0c27a;
        text-shadow: 0 4px 0 rgba(0,0,0,.35), 0 10px 36px rgba(0,0,0,.75); }
      .og-kicker { position: fixed; left: 0; right: 0; top: 512px; text-align: center; color: #e6dcc8;
        font: 700 26px/1 system-ui, -apple-system, 'Segoe UI', sans-serif; letter-spacing: .24em; text-transform: uppercase;
        text-shadow: 0 2px 12px rgba(0,0,0,.8); }
      .og-foot { position: fixed; bottom: 34px; font: 600 21px/1.25 system-ui, -apple-system, 'Segoe UI', sans-serif; color: #e6dcc8; }
      .og-line { left: 44px; }
      .og-url { right: 44px; font-weight: 700; padding: 8px 16px; border-radius: 999px; background: #f0c27a; color: #1b130a; }`
    const o = document.createElement('div')
    o.innerHTML = `<div class="og-shade"></div><div class="og-title">Billard</div><div class="og-kicker">8-Ball · Snooker</div><div class="og-foot og-line">Echte Physik im Browser</div><div class="og-foot og-url">billard.celox.io</div>`
    document.head.append(css)
    document.body.append(o)
  })
  await page.waitForTimeout(150)
  let quality = 95
  let jpg = await page.screenshot({ type: 'jpeg', quality })
  while (jpg.length > TARGET_BYTES && quality > 50) {
    quality -= 5
    jpg = await page.screenshot({ type: 'jpeg', quality })
  }
  if (jpg.length > MAX_BYTES) throw new Error(`og: ${jpg.length} bytes at quality ${quality}, over ${MAX_BYTES}`)
  writeFileSync(OUT, jpg)
  console.log(`og: written ${OUT} (${Math.round(jpg.length / 1024)} KB, quality ${quality})`)
  if (SQUARE) {
    await page.screenshot({ path: SQUARE, type: 'jpeg', quality: 90, clip: { x: 285, y: 0, width: 630, height: 630 } })
    console.log('og: centre square', SQUARE)
  }
  if (!arg('--out')) {
    for (const [kind, table] of [['8ball', 'pool'], ['snooker', 'snooker']]) {
      for (const venue of ['club', 'miami', 'dive']) {
        await page.evaluate((location) => {
          const settings = JSON.parse(localStorage.getItem('billard-settings') ?? '{}')
          localStorage.setItem('billard-settings', JSON.stringify({ ...settings, location }))
        }, venue)
        await page.goto(`http://127.0.0.1:${server.address().port}/?debug=1&table=${table}&view=wide&hud=0&q=high`)
        await page.waitForFunction(() => window.__table?.ready && window.__balls?.unpainted() === 0, null, { timeout: 30_000 })
        await page.waitForTimeout(600)
        const jpg = await page.screenshot({ type: 'jpeg', quality: 87 })
        if (jpg.length > MAX_BYTES) throw new Error(`Room preview too large: ${kind}-${venue}`)
        writeFileSync(join(DIST, `og-${kind}-${venue}.jpg`), jpg)
      }
    }
  }
} finally {
  await browser.close()
  server.close()
}
