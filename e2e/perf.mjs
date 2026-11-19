// Frame rate of the demo break per quality level (step-4 targets: high ≥ 60 fps on desktop Chromium; low ≥ 30 fps
// with the CPU throttled 4×). Builds the client, serves dist/, plays ?demo=break pinned to a level and takes the
// median frame time over ~5 s. Usage: npm run perf [-- --no-build] [-- --angle=metal|default|swiftshader] [-- --dpr=2]
// Headless Chromium paces requestAnimationFrame at the display rate (60 Hz here), so 60 fps is the ceiling it can show;
// the p90 frame time says how close a level runs to that ceiling. --uncapped lifts the cap to show the headroom.
// Also: --levels=high,low  --table=snooker  --extra='&msaa=0'  --seconds=5
import { spawnSync } from 'node:child_process'
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { chromium } from 'playwright-core'

const arg = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
const ANGLE = arg('angle', 'metal')
const DPR = Number(arg('dpr', '2'))
const TABLE = arg('table', 'pool')
const SECONDS = Number(arg('seconds', '5'))
const DIST = join(process.cwd(), 'dist')
// --uncapped: no vsync, no frame-rate limit, so the frame time shows the headroom above 60 fps
const UNCAPPED = process.argv.includes('--uncapped')
// --extra='&msaa=0': appended to the page query (debug parameters for measurements)
const EXTRA = arg('extra', '')
// --levels=high,low: which runs
const ONLY = arg('levels', '')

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

if (!process.argv.includes('--no-build')) {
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
const port = server.address().port

const args = [
  ...(ANGLE === 'default' ? [] : ANGLE === 'swiftshader' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [`--use-angle=${ANGLE}`, '--enable-gpu', '--ignore-gpu-blocklist']),
  ...(UNCAPPED ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
]
const browser = await chromium.launch({ executablePath: browserPath(), headless: true, args })
const runs = [
  { level: 'high', throttle: 1, target: 60 },
  { level: 'ultra', throttle: 1, target: null },
  { level: 'medium', throttle: 4, target: null },
  { level: 'low', throttle: 4, target: 30 },
]
const results = []
let gpu = 'unknown'
try {
  for (const r of runs.filter((x) => !ONLY || ONLY.split(',').includes(x.level))) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: DPR })
    const page = await ctx.newPage()
    const cdp = await ctx.newCDPSession(page)
    await page.goto(`http://127.0.0.1:${port}/?debug=1&table=${TABLE}&view=angle&demo=break&q=${r.level}${EXTRA}`)
    await page.waitForFunction(() => window.__table?.ready && window.__balls?.unpainted() === 0, null, { timeout: 60000 })
    gpu = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2')
      const ext = gl?.getExtension('WEBGL_debug_renderer_info')
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown'
    })
    await page.waitForTimeout(1500) // shaders compiled, the break under way
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: r.throttle })
    const m = await page.evaluate((seconds) => new Promise((done) => {
      const times = []
      let last = performance.now()
      const end = last + seconds * 1000
      const tick = (now) => {
        times.push(now - last)
        last = now
        if (now < end) requestAnimationFrame(tick)
        else {
          times.sort((a, b) => a - b)
          done({ frames: times.length, median: times[Math.floor(times.length / 2)], p90: times[Math.floor(times.length * 0.9)], level: window.__quality.level(), passes: window.__quality.passes().join(' ') })
        }
      }
      requestAnimationFrame(tick)
    }), SECONDS)
    const fps = 1000 / m.median
    results.push({
      level: m.level,
      cpu: `${r.throttle}×`,
      frames: m.frames,
      'median ms': +m.median.toFixed(2),
      'p90 ms': +m.p90.toFixed(2),
      fps: +fps.toFixed(1),
      target: r.target ? `≥ ${r.target}` : '',
      ok: r.target ? (fps >= r.target * 0.97 ? 'yes' : 'NO') : '',
      passes: m.passes || '(direct)',
    })
    await ctx.close()
  }
} finally {
  await browser.close()
  server.close()
}
console.log(`GPU: ${gpu} (angle ${ANGLE}${UNCAPPED ? ', uncapped' : ''}${EXTRA ? `, ${EXTRA}` : ''}), DPR ${DPR}, 1440×900, ${TABLE}, demo break, ${SECONDS} s per level`)
console.table(results)
