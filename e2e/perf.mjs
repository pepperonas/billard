// Frame rate of the demo break per quality level (step-4 targets: high ≥ 60 fps on desktop Chromium; low ≥ 30 fps
// with the CPU throttled 4×). Builds the client, serves dist/, plays ?demo=break pinned to a level and takes the
// median frame time over ~5 s. Usage: npm run perf [-- --no-build] [-- --angle=metal|default|swiftshader] [-- --dpr=2]
// Headless Chromium paces requestAnimationFrame at the display rate (60 Hz here), so 60 fps is the ceiling it can show;
// the p90 frame time says how close a level runs to that ceiling. --uncapped lifts the cap to show the headroom.
// Also: --levels=high,low  --table=snooker  --extra='&msaa=0'  --seconds=5
// --interactive: the played game instead of the demo (step-5 criterion: cue, guides and UI cost ≤ 1 ms per frame on
// `high`). `?table=…&q=high&cam=aim&guides=ghost`, HUD on, sound unlocked by one key press, then (a) idle aiming frames
// and (b) a full-power break (from the tv camera, the same in every build), with the frame times of its first 0.5 s and
// the first playback frame. `--compare=<dist dir>` measures another build too (e.g. a build of an older commit),
// alternating with this one `--rounds=N` times under the same load. Builds without `__billard.shoot` (step 4) strike
// by the old drag on the cue ball. `--loaf` prints long animation frames (> 60 ms) of each run with their scripts.
// The capped run (no --uncapped) is the one that shows the page's own cost: 'js' = the summed rAF callbacks per frame.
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
const INTERACTIVE = process.argv.includes('--interactive')
const COMPARE = arg('compare', '')
const ROUNDS = Number(arg('rounds', '3'))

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
/** A static server for one build directory; resolves to its port. */
async function serve(root) {
  const server = createServer((req, res) => {
    let file = join(root, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, ''))
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
    if (!file.startsWith(root) || !existsSync(file)) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
    createReadStream(file).pipe(res)
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  return { server, port: server.address().port }
}
const main = await serve(DIST)
const servers = [main.server]
const port = main.port

const args = [
  ...(ANGLE === 'default' ? [] : ANGLE === 'swiftshader' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [`--use-angle=${ANGLE}`, '--enable-gpu', '--ignore-gpu-blocklist']),
  ...(UNCAPPED ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
]
const browser = await chromium.launch({ executablePath: browserPath(), headless: true, args })
const gpuName = (page) => page.evaluate(() => {
  const gl = document.createElement('canvas').getContext('webgl2')
  const ext = gl?.getExtension('WEBGL_debug_renderer_info')
  return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown'
})
if (INTERACTIVE) {
  const builds = [{ name: 'this build', port }]
  if (COMPARE) {
    const c = await serve(join(process.cwd(), COMPARE))
    servers.push(c.server)
    builds.unshift({ name: COMPARE, port: c.port })
  }
  const rows = []
  let gpu = 'unknown'
  try {
    for (let round = 0; round < ROUNDS; round++) {
      for (const b of builds) {
        const r = await interactiveRun(b.port)
        gpu = r.gpu
        rows.push({ build: b.name, round: round + 1, ...r.row })
      }
    }
  } finally {
    await browser.close()
    for (const s of servers) s.close()
  }
  console.log(`GPU: ${gpu} (angle ${ANGLE}${UNCAPPED ? ', uncapped' : ''}${EXTRA ? `, ${EXTRA}` : ''}), DPR ${DPR}, 1440×900, ${TABLE}, q=high, interactive, ${SECONDS} s idle aiming + 4 s break`)
  console.table(rows)
  // medians over the rounds, per build
  const med = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
  const summary = builds.map((b) => {
    const mine = rows.filter((r) => r.build === b.name)
    const out = { build: b.name }
    for (const k of Object.keys(mine[0]).filter((k) => k !== 'build' && k !== 'round')) out[k] = med(mine.map((r) => r[k]))
    return out
  })
  console.log('median over the rounds:')
  console.table(summary)
  process.exit(0)
}

/** One interactive measurement on the build served at `p`: idle aiming, then a break. */
async function interactiveRun(p) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: DPR })
  const page = await ctx.newPage()
  // main-thread cost per frame: every rAF callback timed, summed per frame (the page's own frame work, not the GPU)
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window)
    window.__js = []
    let acc = 0
    let ts = -1
    window.requestAnimationFrame = (cb) => raf((t) => {
      if (t !== ts) {
        if (ts >= 0) window.__js.push(acc)
        acc = 0
        ts = t
      }
      const s0 = performance.now()
      try { cb(t) } finally { acc += performance.now() - s0 }
    })
  })
  if (process.argv.includes('--loaf')) await page.addInitScript(() => {
    window.__loaf = []
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (e.duration > 60) window.__loaf.push({ at: Math.round(e.startTime), dur: Math.round(e.duration), block: Math.round(e.blockingDuration), render: Math.round(e.renderStart ? e.startTime + e.duration - e.renderStart : 0), style: Math.round(e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0), scripts: e.scripts.map((x) => `${x.invokerType}:${x.invoker}:${x.sourceFunctionName}@${(x.sourceURL || '').split('/').pop()}:${x.sourceCharPosition} ${Math.round(x.duration)}ms`) })
    }).observe({ type: 'long-animation-frame', buffered: true })
  })
  await page.goto(`http://127.0.0.1:${p}/?debug=1&table=${TABLE}&q=high&cam=aim&guides=ghost${EXTRA}`)
  await page.waitForFunction(() => window.__billard?.state().ready, null, { timeout: 60000 })
  const gpu = await gpuName(page)
  // ball in hand at the break (step 5 shows a placement first; step 4 placed it by itself)
  await page.evaluate(() => window.__billard.state().phase === 'place' && window.__billard.aim?.({ place: 'auto' }))
  // one gesture: unlocks the sound where there is any (Shift alone changes nothing on the table)
  await page.keyboard.press('Shift')
  await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 20000 })
  await page.waitForTimeout(1500) // warm-up, shaders
  const frames = (seconds) => page.evaluate((sec) => new Promise((done) => {
    const times = []
    let last = performance.now()
    const end = last + sec * 1000
    const tick = (now) => {
      times.push(now - last)
      last = now
      if (now < end) requestAnimationFrame(tick)
      else done(times)
    }
    requestAnimationFrame(tick)
  }), seconds)
  const stats = (t) => {
    const s = [...t].sort((a, b) => a - b)
    return { median: +s[Math.floor(s.length / 2)].toFixed(2), p90: +s[Math.floor(s.length * 0.9)].toFixed(2), max: +s[s.length - 1].toFixed(1) }
  }
  const js = () => page.evaluate(() => window.__js.splice(0))
  await js()
  const idle = stats(await frames(SECONDS))
  const idleJs = stats(await js())
  // the break from the tv camera in every build (step 4 handed the aim camera over to tv during a stroke anyway)
  for (let i = 0; i < 3 && (await page.evaluate(() => window.__billard.mode())) !== 'tv'; i++) await page.keyboard.press('c')
  await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 20000 })
  await page.waitForTimeout(800)
  await js()
  const progs0 = await page.evaluate(() => window.__quality?.programsList?.().length ?? null)
  const strike = page.evaluate(() => new Promise((done) => {
    const times = []
    let last = performance.now()
    const t0 = last
    let first = null
    const tick = (now) => {
      times.push([now - t0, now - last])
      last = now
      if (first === null && window.__billard.state().playing) first = { at: now - t0, ms: times[times.length - 1][1] }
      if (now - t0 < 4000) requestAnimationFrame(tick)
      else done({ times, first })
    }
    requestAnimationFrame(tick)
  }))
  const hasShoot = await page.evaluate(() => typeof window.__billard.shoot === 'function')
  if (hasShoot) {
    const ok = await page.evaluate(() => window.__billard.shoot(0.35))
    if (!ok) throw new Error('the break was refused')
  } else {
    // step 4: press on the cue ball, drag away from the rack (towards the head rail on screen), release
    const g = await page.evaluate(() => ({ cue: window.__billard.state().cue, c: window.__billard.cornersOnScreen().corners }))
    const hx = (g.c[0].x + g.c[3].x) / 2 - (g.c[1].x + g.c[2].x) / 2
    const hy = (g.c[0].y + g.c[3].y) / 2 - (g.c[1].y + g.c[2].y) / 2
    const l = Math.hypot(hx, hy)
    await page.mouse.move(g.cue.x, g.cue.y)
    await page.mouse.down()
    await page.mouse.move(g.cue.x + (hx / l) * 400, g.cue.y + (hy / l) * 400, { steps: 4 })
    await page.mouse.up()
  }
  const run = await strike
  const brkJs = stats(await js())
  const progs1 = await page.evaluate(() => window.__quality?.programsList?.().length ?? null)
  if (process.argv.includes('--loaf')) console.log('programs', progs0, '->', progs1)
  const shots = await page.evaluate(() => window.__billard.state().shots)
  if (shots !== 1) throw new Error(`no break (shots ${shots})`)
  const brk = stats(run.times.map((x) => x[1]))
  const worst = run.times.reduce((a, b) => (b[1] > a[1] ? b : a))
  const early = stats(run.times.filter((x) => x[0] <= 500).map((x) => x[1]))
  const audio = await page.evaluate(() => window.__billard.audio?.state?.()?.unlocked ?? null)
  if (process.argv.includes('--loaf')) console.log('loaf', JSON.stringify(await page.evaluate(() => window.__loaf.filter((e) => e.at > 3000))))
  await ctx.close()
  return {
    gpu,
    row: {
      'idle med': idle.median, 'idle p90': idle.p90, 'idle js med': idleJs.median, 'idle js p90': idleJs.p90,
      'break med': brk.median, 'break p90': brk.p90, 'break max': brk.max, 'max at ms': Math.round(worst[0]), 'break js med': brkJs.median, 'break js p90': brkJs.p90,
      'first 0.5 s max': early.max,
      'first playback frame ms': run.first ? +run.first.ms.toFixed(1) : null,
      'playback starts at ms': run.first ? Math.round(run.first.at) : null,
      sound: audio === null ? 'none' : audio ? 'on' : 'locked',
    },
  }
}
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
  for (const s of servers) s.close()
}
console.log(`GPU: ${gpu} (angle ${ANGLE}${UNCAPPED ? ', uncapped' : ''}${EXTRA ? `, ${EXTRA}` : ''}), DPR ${DPR}, 1440×900, ${TABLE}, demo break, ${SECONDS} s per level`)
console.table(results)
