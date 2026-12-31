// The picture each room mirrors (client/src/render/room-env.ts): taken in the built game, from the middle of every room,
// with its furniture, and written to client/public/assets/env/<room>-<table>.webp. Run it again when a room changes
// (node tools/room-env.mjs [--dist=dist] [--rooms=club,miami,dive]), then build. Needs ImageMagick and Chromium.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'
import { chromium } from 'playwright-core'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const DIST = arg('dist', 'dist')
const OUT = 'client/public/assets/env'
const TMP = 'temp/room-env'
mkdirSync(TMP, { recursive: true })
function browserPath() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM
  const cache = join(homedir(), 'Library/Caches/ms-playwright')
  for (const d of readdirSync(cache).filter((x) => /^chromium-\d+$/.test(x)).sort().reverse()) {
    const app = join(cache, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')
    if (existsSync(app)) return app
  }
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.svg': 'image/svg+xml' }
const server = createServer((req, res) => {
  const p = join(DIST, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'))
  // the rooms are pictured as the page pictures them itself: without the files of the last run
  if (!existsSync(p) || /assets\/env\/.*\.webp$/.test(p)) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': TYPES[extname(p)] ?? 'application/octet-stream' }).end(readFileSync(p))
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const browser = await chromium.launch({ executablePath: browserPath(), args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] })
const jobs = arg('rooms', 'club,miami,dive').split(',').flatMap((room) => ['pool', 'snooker'].map((table) => [room, table]))
await Promise.all(jobs.map(async ([room, table]) => {
  const ctx = await browser.newContext({ viewport: { width: 400, height: 300 }, reducedMotion: 'reduce' })
  await ctx.addInitScript((r) => localStorage.setItem('billard-settings', JSON.stringify({ location: r })), room)
  const page = await ctx.newPage()
  await page.goto(`http://127.0.0.1:${server.address().port}/?debug=1&hud=0&nosw=1&q=high&table=${table}`)
  await page.waitForFunction(() => window.__billard?.state().warmed, null, { timeout: 110000, polling: 200 })
  const { url, top } = await page.evaluate(() => window.__billard.roomPicture())
  const png = join(TMP, `${room}-${table}.png`)
  writeFileSync(png, Buffer.from(url.split(',')[1], 'base64'))
  execFileSync('magick', [png, '-quality', '92', '-define', 'webp:method=6', '-define', 'webp:use-sharp-yuv=1', join(OUT, `${room}-${table}.webp`)])
  console.log(`${room}-${table}: brightest ${top.toFixed(1)}, ${readFileSync(join(OUT, `${room}-${table}.webp`)).length} bytes`)
  await ctx.close()
}))
await browser.close()
server.close()
