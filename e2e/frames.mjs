// Longest frames around the moments that used to stall the first time (shader programs compiled on first sight):
// a stroke in the default (aim) camera, the switch to the tv camera (key C) and a replay of the last stroke (key R).
// Builds the client, serves dist/ and reports per quality level the longest requestAnimationFrame gap and the long
// tasks (> 50 ms) in a window round each moment. Usage: node e2e/frames.mjs [--no-build] [--levels=high,ultra]
// [--table=pool] [--runs=3] [--cpu=4] [--dist=<other build>] [--extra='&warm=0']
import { spawnSync } from 'node:child_process'
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { chromium } from 'playwright-core'

const arg = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
const LEVELS = arg('levels', 'high,ultra').split(',')
const TABLE = arg('table', 'pool')
const RUNS = Number(arg('runs', '3'))
const EXTRA = arg('extra', '')
// --dist=<dir>: another build (e.g. the state before a change, for a before/after comparison under the same load)
const DIST = arg('dist', join(process.cwd(), 'dist'))
// --cpu=4: CPU throttled n× (long tasks show more clearly; the machine's own load varies from run to run)
const CPU = Number(arg('cpu', '1'))

function browserPath() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM
  const cache = join(homedir(), 'Library/Caches/ms-playwright')
  const dirs = existsSync(cache) ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1])) : []
  for (const d of dirs) {
    const app = join(cache, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')
    if (existsSync(app)) return app
    const linux = join(cache, d, 'chrome-linux/chrome')
    if (existsSync(linux)) return linux
  }
  return undefined
}
if (!process.argv.includes('--no-build') && !process.argv.some((a) => a.startsWith('--dist='))) {
  const b = spawnSync('npm', ['run', 'build'], { stdio: 'inherit' })
  if (b.status !== 0) process.exit(b.status ?? 1)
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp' }
const server = createServer((req, res) => {
  let file = join(DIST, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, ''))
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
  if (!file.startsWith(DIST) || !existsSync(file)) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
  createReadStream(file).pipe(res)
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const BASE = `http://127.0.0.1:${server.address().port}/`
const browser = await chromium.launch({ executablePath: browserPath(), args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] })

/** Starts recording frame gaps and long tasks in the page. */
const arm = (page) =>
  page.evaluate(() => {
    window.__gaps = []
    window.__long = []
    new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(Math.round(e.duration)))).observe({ type: 'longtask', buffered: false })
    let last = performance.now()
    const tick = (n) => {
      window.__gaps.push(n - last)
      last = n
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
const read = (page) => page.evaluate(() => ({ gap: Math.round(Math.max(...window.__gaps.slice(1))), long: window.__long }))

async function stroke(page) {
  const s = await page.evaluate(() => window.__billard.state())
  const { x, y } = s.cue
  const { back, pxPerM } = s.aim
  await page.mouse.move(x, y)
  await page.mouse.down()
  for (let i = 1; i <= 10; i++) await page.mouse.move(x + back.x * pxPerM * 0.035 * i, y + back.y * pxPerM * 0.035 * i)
  await page.mouse.up()
}

async function fresh(q) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  if (CPU > 1) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: CPU })
  await page.goto(`${BASE}?debug=1&table=${TABLE}&q=${q}${EXTRA}`)
  await page.waitForFunction(() => window.__billard?.state().ready, null, { timeout: 40_000 })
  await page.evaluate(() => window.__billard.state().phase !== 'place' || window.__billard.aim({ place: 'auto' }))
  await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 10_000 })
  await page.waitForTimeout(500)
  return page
}

for (const q of LEVELS)
  for (let run = 0; run < RUNS; run++) {
    // 1. on a fresh page, key C twice: aim → top → tv (nothing seen from there before)
    let page = await fresh(q)
    await arm(page)
    await page.keyboard.press('c')
    await page.waitForTimeout(600)
    await page.keyboard.press('c')
    await page.waitForTimeout(1500)
    const c = await read(page)
    await page.close()
    // 2. on a fresh page, a stroke in the aim camera, then 3. key R: its replay from the tv camera
    page = await fresh(q)
    await arm(page)
    await stroke(page)
    await page.waitForTimeout(2500)
    const a = await read(page)
    await page.waitForFunction(() => !window.__billard.state().playing, null, { timeout: 30_000 })
    await page.waitForTimeout(800)
    await arm(page)
    await page.keyboard.press('r')
    await page.waitForTimeout(2500)
    const r = await read(page)
    console.log(`${q} #${run}: fresh C→top→tv ${c.gap} ms ${JSON.stringify(c.long)} · stroke ${a.gap} ms ${JSON.stringify(a.long)} · replay ${r.gap} ms ${JSON.stringify(r.long)}`)
    await page.close()
  }
await browser.close()
server.close()
