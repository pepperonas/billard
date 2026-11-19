// Screenshots of the scene for visual review: builds the client, serves dist/ and renders pool and snooker tables
// from a few views into temp/shots/*.png. Usage: npm run shots [-- --only=pool-top] [-- --q=low]
import { spawnSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { chromium } from 'playwright-core'

const ROOT = process.cwd()
const DIST = join(ROOT, 'dist')
const OUT = join(ROOT, 'temp/shots')
const ONLY = process.argv.find((a) => a.startsWith('--only='))?.slice(7)
const Q = process.argv.find((a) => a.startsWith('--q='))?.slice(4) ?? 'high'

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

if (!process.argv.includes('--no-build')) {
  const b = spawnSync('npm', ['run', 'build'], { stdio: 'inherit' })
  if (b.status !== 0) process.exit(b.status ?? 1)
}
mkdirSync(OUT, { recursive: true })

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.hdr': 'application/octet-stream', '.md': 'text/plain' }
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '')
  let file = join(DIST, path)
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
  if (!file.startsWith(DIST) || !existsSync(file)) {
    res.writeHead(404).end()
    return
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
  createReadStream(file).pipe(res)
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const port = server.address().port

const browser = await chromium.launch({ executablePath: browserPath(), args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] })
const shots = []
try {
  for (const table of ['pool', 'snooker'])
    for (const view of ['top', 'angle', 'pocket', 'middle', 'rail']) {
      const name = `${table}-${view}${Q === 'high' ? '' : `-${Q}`}`
      if (ONLY && !name.includes(ONLY)) continue
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
      const errors = []
      page.on('pageerror', (e) => errors.push(String(e)))
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
      await page.goto(`http://127.0.0.1:${port}/?table=${table}&view=${view}&q=${Q}`)
      await page.waitForFunction(() => window.__table?.ready, null, { timeout: 30000 })
      await page.waitForTimeout(600)
      const stats = await page.evaluate(() => window.__table.stats)
      const file = join(OUT, `${name}.png`)
      await page.screenshot({ path: file })
      shots.push(file)
      console.log(`${name}: ${stats.triangles} triangles, ${stats.drawCalls} draw calls${errors.length ? `, ERRORS: ${errors.join(' | ')}` : ''}`)
      await page.close()
    }
} finally {
  await browser.close()
  server.close()
}
for (const s of shots) console.log(s)
