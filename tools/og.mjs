// Renders the link preview image dist/og.png (1200 × 630) from the built game: the fixed film view of the pool table on
// the high level, real GPU, with the name and the address on the left. Runs after every `npm run build` (postbuild),
// never in `npm test`. Usage: node tools/og.mjs [--out <file>]
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { chromium } from 'playwright-core'

const DIST = join(process.cwd(), 'dist')
const OUT = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : join(DIST, 'og.png')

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
  await page.addInitScript(() => localStorage.setItem('billard-settings', JSON.stringify({ sound: false, lang: 'de' })))
  await page.goto(`http://127.0.0.1:${server.address().port}/?debug=1&table=pool&view=film&hud=0&q=high`)
  await page.waitForFunction(() => window.__table?.ready, null, { timeout: 30_000 })
  await page.waitForFunction(() => window.__balls?.unpainted() === 0, null, { timeout: 30_000 })
  // the light map and the shadows settle in a few frames
  await page.waitForTimeout(1200)
  await page.evaluate(() => {
    const css = document.createElement('style')
    css.textContent = `
      #loading, #update-toast, #note, #hint { display: none !important; }
      .og-shade { position: fixed; inset: 0; pointer-events: none; background: linear-gradient(90deg, rgba(13,10,7,.9) 0%, rgba(13,10,7,.72) 30%, rgba(13,10,7,0) 56%); }
      .og-text { position: fixed; left: 64px; top: 0; bottom: 0; display: flex; flex-direction: column; justify-content: center; gap: 16px; color: #f1ece2; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; }
      .og-kicker { font-size: 24px; font-weight: 700; letter-spacing: .2em; text-transform: uppercase; color: #d8cdb9; }
      .og-title { font: 700 112px/.95 ui-serif, 'Iowan Old Style', Palatino, Georgia, serif; color: #f0c27a; text-shadow: 0 6px 30px rgba(0,0,0,.5); }
      .og-line { font-size: 32px; font-weight: 600; line-height: 1.3; }
      .og-url { margin-top: 8px; align-self: flex-start; font-size: 22px; font-weight: 700; padding: 8px 18px; border-radius: 999px; background: #f0c27a; color: #1b130a; }`
    const o = document.createElement('div')
    o.innerHTML = `<div class="og-shade"></div><div class="og-text"><div class="og-kicker">8-Ball · Snooker</div><div class="og-title">Billard</div><div class="og-line">Echte Physik im Browser.<br>Zu zweit, gegen den Computer<br>oder online.</div><div class="og-url">billard.celox.io</div></div>`
    document.head.append(css)
    document.body.append(o)
  })
  await page.waitForTimeout(150)
  await page.screenshot({ path: OUT, type: 'png' })
  console.log('og: written', OUT)
} finally {
  await browser.close()
  server.close()
}
