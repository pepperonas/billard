// The start menu's pictures of the three rooms: renders each room of the BUILT game (dist/) in Chromium and writes
// client/public/assets/menu/<location>.webp (480 × 320). Run by hand after the rooms changed:
//   npx vite build && node tools/menu-rooms.mjs
import { spawnSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { chromium } from 'playwright-core'

const DIST = join(process.cwd(), 'dist')
const OUT = join(process.cwd(), 'client/public/assets/menu')
/** Where each picture is taken from (simulation space, metres): the fireplace, the neon wall, the jukebox and the bar. */
const VIEWS = {
  club: [{ x: -1.9, y: 1.1, z: 0.7 }, { x: 0.9, y: -0.5, z: 0.3 }, 54],
  miami: [{ x: -0.4, y: 1.25, z: 0.6 }, { x: 0, y: -1, z: 0.52 }, 66],
  dive: [{ x: 1.0, y: -0.75, z: 0.42 }, { x: -0.55, y: 1, z: 0.62 }, 62],
}

function browserPath() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM
  const cache = join(homedir(), 'Library/Caches/ms-playwright')
  if (!existsSync(cache)) return undefined
  const dirs = readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
  for (const d of dirs)
    for (const f of ['chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-linux/chrome']) if (existsSync(join(cache, d, f))) return join(cache, d, f)
  return undefined
}

if (!existsSync(join(DIST, 'index.html'))) {
  console.error('menu-rooms: dist/index.html missing, run `npx vite build` first')
  process.exit(1)
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp' }
const server = createServer((req, res) => {
  const file = join(DIST, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/$/, '/index.html'))
  if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
  createReadStream(file).pipe(res)
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const tmp = mkdtempSync(join(tmpdir(), 'menu-rooms-'))
mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch({ executablePath: browserPath(), args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] })
try {
  for (const [room, view] of Object.entries(VIEWS)) {
    const ctx = await browser.newContext({ viewport: { width: 960, height: 640 } })
    await ctx.addInitScript((l) => localStorage.setItem('billard-settings', JSON.stringify({ location: l })), room)
    const page = await ctx.newPage()
    await page.goto(`http://127.0.0.1:${server.address().port}/?table=pool&debug=1&q=high&hud=0&cam=tv&guides=off&nosw=1`)
    await page.waitForFunction(() => window.__billard?.state().ready, null, { timeout: 90_000 })
    // out of the placement's top view, then time for the furniture to load and the room's own reflections
    await page.evaluate(() => window.__billard.aim({ place: 'auto' }))
    await page.waitForTimeout(6000)
    await page.evaluate(([p, l, f]) => window.__billard.lookFrom(p, l, f), view)
    await page.waitForTimeout(800)
    const png = join(tmp, `${room}.png`)
    await page.screenshot({ path: png })
    const r = spawnSync('cwebp', ['-quiet', '-q', '74', '-m', '6', '-resize', '480', '320', png, '-o', join(OUT, `${room}.webp`)], { stdio: 'inherit' })
    if (r.status !== 0) throw new Error('cwebp failed (brew install webp)')
    console.log(`${room}.webp ${statSync(join(OUT, `${room}.webp`)).size} bytes`)
    await ctx.close()
  }
} finally {
  await browser.close()
  server.close()
  rmSync(tmp, { recursive: true, force: true })
}
