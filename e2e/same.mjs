// Pictures of every room from fixed places, to compare two builds: node e2e/same.mjs --dist=<dist> --out=<dir> [--rooms=club,miami,dive] [--q=high] [--table=pool]
// Then: node e2e/same.mjs --compare=<dir a>,<dir b>   (needs ImageMagick; prints the difference per picture)
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'
import { chromium } from 'playwright-core'

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const cmp = arg('compare', '')
if (cmp) {
  const [a, b] = cmp.split(',')
  for (const f of readdirSync(a).filter((x) => x.endsWith('.png'))) {
    let out = ''
    try { out = execFileSync('magick', ['compare', '-metric', 'PSNR', join(a, f), join(b, f), join(b, f.replace('.png', '-diff.jpg'))], { stdio: 'pipe' }).toString() } catch (e) { out = String(e.stderr) }
    console.log(f.padEnd(28), 'PSNR', out.trim())
  }
  process.exit(0)
}
function browserPath() {
  const cache = join(homedir(), 'Library/Caches/ms-playwright')
  for (const d of readdirSync(cache).filter((x) => /^chromium-\d+$/.test(x)).sort().reverse()) {
    const app = join(cache, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')
    if (existsSync(app)) return app
  }
}
const DIST = arg('dist', 'dist')
const OUT = arg('out', 'temp/same')
mkdirSync(OUT, { recursive: true })
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.svg': 'image/svg+xml' }
const server = createServer((req, res) => {
  const p = join(DIST, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'))
  if (!existsSync(p)) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': TYPES[extname(p)] ?? 'application/octet-stream' }).end(readFileSync(p))
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const q = arg('q', 'high')
const table = arg('table', 'pool')
const VIEWS = [
  ['north', [0, 1.9, 0.75], [0, -3, 0.35], 62], ['south', [0, -1.9, 0.75], [0, 3, 0.35], 62],
  ['east', [-2.1, 0.2, 0.7], [3, 0, 0.35], 62], ['west', [2.1, -0.2, 0.7], [-3, 0, 0.35], 62], ['balls', [0.1, 0.5, 0.3], [0.65, 0, 0], 32],
]
const browser = await chromium.launch({ executablePath: browserPath(), args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] })
await Promise.all(arg('rooms', 'club,miami,dive').split(',').map(async (room) => {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 640 }, deviceScaleFactor: 1, reducedMotion: 'reduce' })
  await ctx.addInitScript((r) => localStorage.setItem('billard-settings', JSON.stringify({ location: r })), room)
  const page = await ctx.newPage()
  await page.goto(`http://127.0.0.1:${server.address().port}/?debug=1&hud=0&nosw=1&table=${table}&q=${q}`)
  await page.waitForFunction(() => window.__billard?.state().warmed && window.__billard.state().sharp !== false, null, { timeout: 100000, polling: 200 })
  await page.waitForTimeout(1500)
  for (const [name, at, look, fov] of VIEWS) {
    await page.evaluate(([a, l, f]) => window.__billard.lookFrom({ x: a[0], y: a[1], z: a[2] }, { x: l[0], y: l[1], z: l[2] }, f), [at, look, fov])
    await page.waitForTimeout(1200)
    await page.screenshot({ path: join(OUT, `${room}-${table}-${q}-${name}.png`) })
  }
  await ctx.close()
}))
await browser.close()
server.close()
