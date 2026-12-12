// Frame rate of the demo break per quality level (step-4 targets: high ≥ 60 fps on desktop Chromium; low ≥ 30 fps
// with the CPU throttled 4×). Builds the client, serves dist/, plays ?demo=break pinned to a level and takes the
// median frame time over ~5 s. Usage: npm run perf [-- --no-build] [-- --angle=metal|default|swiftshader] [-- --dpr=2]
// Headless Chromium paces requestAnimationFrame at the display rate (60 Hz here), so 60 fps is the ceiling it can show;
// the p90 frame time says how close a level runs to that ceiling. --uncapped lifts the cap to show the headroom.
// Also: --levels=high,low  --table=snooker  --location=miami  --extra='&msaa=0'  --seconds=5
// --pad (with --interactive): a scripted standard pad stays connected and idle (the controller's per-frame cost).
// --interactive: the played game instead of the demo (step-5 criterion: cue, guides and UI cost ≤ 1 ms per frame on
// `high`). `?table=…&q=high&cam=aim&guides=ghost`, HUD on, sound unlocked by one key press, then (a) idle aiming frames
// and (b) a full-power break (from the tv camera, the same in every build), with the frame times of its first 0.5 s and
// the first playback frame. `--compare=<dist dir>` measures another build too (e.g. a build of an older commit),
// alternating with this one `--rounds=N` times under the same load. Builds without `__billard.shoot` (step 4) strike
// by the old drag on the cue ball. `--loaf` prints long animation frames (> 60 ms) of each run with their scripts.
// The capped run (no --uncapped) is the one that shows the page's own cost: 'js' = the summed rAF callbacks per frame.
import { spawn, spawnSync } from 'node:child_process'
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs'
import { createServer, request as httpRequest } from 'node:http'
import { homedir, loadavg } from 'node:os'
import { extname, join, normalize, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const arg = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
const ANGLE = arg('angle', 'metal')
// --mobile: the phone preset (plan ruling „Phone targets“): 390×844, DPR 3, touch, a phone user agent (so the page caps
// automatic quality at medium), 4× CPU throttle from the first byte, automatic quality (no q=). Runs the interactive
// measurement (idle aiming + the break) and checks the targets: medium chosen, idle median ≤ 33.4 ms, break median
// ≤ 33.4 ms with p90 ≤ 50 ms. `--extra='&q=ultra'` pins a level (the counter case: must miss the targets).
// --net=fast4g: the first load instead (cold cache, production server dist-server, CDP throttling ≈ 9 Mbit/s down,
// 60 ms RTT, phone preset): time to the first table frame and the bytes transferred (page + service-worker precache).
const MOBILE = process.argv.includes('--mobile')
const NET = arg('net', '')
const DPR = Number(arg('dpr', MOBILE || NET ? '3' : '2'))
const PHONE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
/** Browser-context options of a run: the phone preset or the desktop window. */
const contextOptions = () => (MOBILE || NET
  ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: DPR, hasTouch: true, isMobile: true, userAgent: PHONE_UA }
  : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: DPR })
const TABLE = arg('table', 'pool')
const LOCATION = arg('location', 'club')
const pickLocation = (location) => localStorage.setItem('billard-settings', JSON.stringify({ location }))
const SECONDS = Number(arg('seconds', '5'))
const DIST = resolve(arg('dist', 'dist'))
// --uncapped: no vsync, no frame-rate limit, so the frame time shows the headroom above 60 fps
const UNCAPPED = process.argv.includes('--uncapped')
// --extra='&msaa=0': appended to the page query (debug parameters for measurements)
const EXTRA = arg('extra', '')
// --levels=high,low: which runs
const ONLY = arg('levels', '')
const INTERACTIVE = process.argv.includes('--interactive') || MOBILE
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
  for (const script of NET ? ['build', 'build:server'] : ['build']) {
    const b = spawnSync('npm', ['run', script], { stdio: 'inherit' })
    if (b.status !== 0) process.exit(b.status ?? 1)
  }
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
if (NET) {
  if (NET !== 'fast4g') throw new Error(`unknown --net=${NET} (fast4g)`)
  // the production server (dist-server, the same headers as live behind nginx, minus nginx's compression), behind a
  // counting relay: the relay sees every byte the browser fetches, the page's and the service worker's precache alike
  const child = spawn(process.execPath, ['dist-server/index.js'], { env: { ...process.env, PORT: '0', HOST: '127.0.0.1', ROOT: 'dist' }, stdio: ['ignore', 'pipe', 'inherit'] })
  const upstream = await new Promise((ok, fail) => {
    let out = ''
    child.stdout.on('data', (d) => {
      out += d
      const m = /http:\/\/[\d.]+:(\d+)/.exec(out)
      if (m) ok(Number(m[1]))
    })
    child.once('exit', (c) => fail(new Error(`game server exited (${c})`)))
  })
  let bytes = 0
  let requests = 0
  // shaping in the relay (`shared` rounds): one 9 Mbit/s link for the page AND the service worker (whose precache starts
  // during the load and competes with it; CDP throttling only reaches the page), 60 ms before each response's first byte
  let shared = false
  let linkFree = 0
  const LINK_BPS = 9e6 / 8
  const relay = createServer((req, res) => {
    const up = httpRequest({ host: '127.0.0.1', port: upstream, method: req.method, path: req.url, headers: req.headers }, (r) => {
      requests++
      const head = Object.entries(r.headers).reduce((a, [k, v]) => a + k.length + String(v).length + 4, 20)
      bytes += head
      if (!shared) {
        r.on('data', (d) => (bytes += d.length))
        res.writeHead(r.statusCode ?? 502, r.headers)
        return void r.pipe(res)
      }
      // each chunk leaves when the link is free again; the head waits one round trip
      let tail = new Promise((ok) => setTimeout(ok, 60)).then(() => res.writeHead(r.statusCode ?? 502, r.headers))
      const send = (d) => {
        const now = performance.now()
        linkFree = Math.max(linkFree, now) + (d.length / LINK_BPS) * 1000
        const at = linkFree
        tail = tail.then(() => new Promise((ok) => setTimeout(ok, Math.max(0, at - performance.now())))).then(() => ((bytes += d.length), res.write(d)))
      }
      r.on('data', send)
      r.on('end', () => tail.then(() => res.end()))
    })
    up.on('error', () => res.writeHead(502).end())
    req.pipe(up)
  })
  await new Promise((ok) => relay.listen(0, '127.0.0.1', ok))
  servers.push(relay)
  const rows = []
  try {
    for (let round = 0; round < 2 * ROUNDS; round++) {
      bytes = 0
      requests = 0
      shared = round % 2 === 1
      linkFree = 0
      const ctx = await browser.newContext(contextOptions()) // a fresh context: empty HTTP cache, no service worker
      const page = await ctx.newPage()
      const cdp = await ctx.newCDPSession(page)
      await cdp.send('Network.enable')
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 }) // the phone preset: the slow CPU parses and builds too
      // „Fast 4G“: ≈ 9 Mbit/s down, 60 ms round trip (Chrome DevTools' own preset numbers)
      if (!shared) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 60, downloadThroughput: (9e6 / 8) | 0, uploadThroughput: (1.5e6 / 8) | 0 })
      let pageBytes = 0
      cdp.on('Network.loadingFinished', (e) => (pageBytes += e.encodedDataLength))
      // the loading element hides 400 ms after the first rendered frame (app/loading.ts); the table is ready when the
      // first frame shows table and painted balls
      await page.addInitScript(() => {
        window.__perfT = {}
        new MutationObserver(() => {
          const el = document.getElementById('loading')
          if (el?.hidden && window.__perfT.loadingGone === undefined) window.__perfT.loadingGone = performance.now()
        }).observe(document, { subtree: true, attributes: true, attributeFilter: ['hidden'] })
      })
      await page.goto(`http://127.0.0.1:${relay.address().port}/?debug=1`)
      await page.waitForFunction(() => window.__billard?.state().ready, null, { timeout: 60000, polling: 50 })
      const ready = await page.evaluate(() => performance.now())
      const atReady = { bytes, pageBytes }
      await page.waitForFunction(() => window.__perfT.loadingGone !== undefined, null, { timeout: 20000 })
      // the service worker's precache runs after the start; wait until it is installed and the transfer stops
      await page.evaluate(() => navigator.serviceWorker?.ready)
      let last = -1
      for (let i = 0; i < 60 && last !== bytes; i++) {
        last = bytes
        await page.waitForTimeout(500)
      }
      const t = await page.evaluate(() => window.__perfT)
      rows.push({
        round: (round >> 1) + 1,
        throttle: shared ? 'shared link (page + SW)' : 'CDP (page only)',
        'first frame ≤ ms': Math.round(t.loadingGone - 400),
        'table ready ms': Math.round(ready),
        'page MB at ready': +(atReady.pageBytes / 1e6).toFixed(2),
        'MB at ready': +(atReady.bytes / 1e6).toFixed(2),
        'MB total (with precache)': +(bytes / 1e6).toFixed(2),
        requests,
      })
      await ctx.close()
    }
  } finally {
    await browser.close()
    for (const s of servers) s.close()
    child.kill()
  }
  console.log(`first load, cold cache, Fast 4G (9 Mbit/s, 60 ms RTT), 390×844 phone DPR ${DPR}, 4× CPU, production server without compression, load ${loadavg().map((x) => x.toFixed(2)).join(' ')}`)
  console.table(rows)
  const worst = (k) => Math.max(...rows.map((r) => r[k]))
  const verdict = [
    ['first frame ≤ 6 s', worst('first frame ≤ ms') <= 6000, `${worst('first frame ≤ ms')} ms`],
    ['first load ≤ 15 MB', worst('MB total (with precache)') <= 15, `${worst('MB total (with precache)')} MB`],
  ]
  for (const [what, ok, v] of verdict) console.log(`${ok ? 'ok  ' : 'MISS'} ${what} (worst round: ${v})`)
  process.exit(verdict.every((v) => v[1]) ? 0 : 1)
}
if (INTERACTIVE) {
  const builds = [{ name: 'this build', port }]
  if (COMPARE) {
    const c = await serve(resolve(process.cwd(), COMPARE))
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
  console.log(`GPU: ${gpu} (angle ${ANGLE}${UNCAPPED ? ', uncapped' : ''}${EXTRA ? `, ${EXTRA}` : ''}), DPR ${DPR}, ${MOBILE ? '390×844 phone, 4× CPU, automatic quality' : '1440×900, q=high'}, ${TABLE}, ${LOCATION}, interactive, ${SECONDS} s idle aiming + 4 s break, load ${loadavg().map((x) => x.toFixed(2)).join(' ')}`)
  console.table(rows)
  // medians over the rounds, per build
  const med = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
  const summary = builds.map((b) => {
    const mine = rows.filter((r) => r.build === b.name)
    const out = { build: b.name }
    for (const k of Object.keys(mine[0]).filter((k) => k !== 'build' && k !== 'round')) out[k] = typeof mine[0][k] === 'number' ? med(mine.map((r) => r[k])) : mine[0][k]
    return out
  })
  console.log('median over the rounds:')
  console.table(summary)
  if (MOBILE) {
    // the plan's phone targets, judged on this build's medians over the rounds (the level must hold in every round)
    const me = summary[summary.length - 1]
    const levels = rows.filter((r) => r.build === 'this build').map((r) => r.level)
    const verdict = [
      ['medium chosen in every round', levels.every((l) => l === 'medium'), levels.join(', ')],
      ['idle median ≤ 33.4 ms', me['idle med'] <= 33.4, me['idle med']],
      ['break median ≤ 33.4 ms', me['break med'] <= 33.4, me['break med']],
      ['break p90 ≤ 50 ms', me['break p90'] <= 50, me['break p90']],
    ]
    for (const [what, ok, v] of verdict) console.log(`${ok ? 'ok  ' : 'MISS'} ${what} (${v})`)
    console.log(`load average after: ${loadavg().map((x) => x.toFixed(2)).join(' ')}`)
    process.exit(verdict.every((v) => v[1]) ? 0 : 1)
  }
  process.exit(0)
}

/** One interactive measurement on the build served at `p`: idle aiming, then a break. */
async function interactiveRun(p) {
  const ctx = await browser.newContext(contextOptions())
  const page = await ctx.newPage()
  await page.addInitScript(pickLocation, LOCATION)
  // the phone: throttled from the first byte, so automatic quality judges the level on the slow device
  if (MOBILE) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 4 })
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
  // --pad: a standard pad connected and idle for the whole run (the controller's per-frame cost: one poll, the router)
  if (process.argv.includes('--pad')) await page.addInitScript(() => {
    const pad = { id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e)', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) }
    Object.defineProperty(Navigator.prototype, 'getGamepads', { configurable: true, value: () => [pad, null, null, null] })
  })
  if (process.argv.includes('--loaf')) await page.addInitScript(() => {
    window.__loaf = []
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (e.duration > 60) window.__loaf.push({ at: Math.round(e.startTime), dur: Math.round(e.duration), block: Math.round(e.blockingDuration), render: Math.round(e.renderStart ? e.startTime + e.duration - e.renderStart : 0), style: Math.round(e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0), scripts: e.scripts.map((x) => `${x.invokerType}:${x.invoker}:${x.sourceFunctionName}@${(x.sourceURL || '').split('/').pop()}:${x.sourceCharPosition} ${Math.round(x.duration)}ms`) })
    }).observe({ type: 'long-animation-frame', buffered: true })
  })
  await page.goto(`http://127.0.0.1:${p}/?debug=1&table=${TABLE}${MOBILE ? '' : '&q=high'}&cam=aim&guides=ghost${EXTRA}`)
  await page.waitForFunction(() => window.__billard?.state().ready, null, { timeout: 120000 })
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
  const level = () => page.evaluate(() => window.__quality?.level?.() ?? null)
  await js()
  const levelIdle = await level()
  const idle = stats(await frames(SECONDS))
  const idleJs = stats(await js())
  // the break from the tv camera in every build (step 4 handed the aim camera over to tv during a stroke anyway)
  for (let i = 0; i < 3 && (await page.evaluate(() => window.__billard.mode())) !== 'tv'; i++) await page.keyboard.press('c')
  await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 40000 })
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
  const levelEnd = await level()
  const passes = await page.evaluate(() => window.__quality?.passes?.().join(' ') ?? null)
  if (process.argv.includes('--loaf')) console.log('loaf', JSON.stringify(await page.evaluate(() => window.__loaf.filter((e) => e.at > 3000))))
  await ctx.close()
  return {
    gpu,
    row: {
      ...(MOBILE ? { level: levelIdle === levelEnd ? levelIdle : `${levelIdle}→${levelEnd}` } : {}),
      'idle med': idle.median, 'idle p90': idle.p90, 'idle js med': idleJs.median, 'idle js p90': idleJs.p90,
      'break med': brk.median, 'break p90': brk.p90, 'break max': brk.max, 'max at ms': Math.round(worst[0]), 'break js med': brkJs.median, 'break js p90': brkJs.p90,
      'first 0.5 s max': early.max,
      'first playback frame ms': run.first ? +run.first.ms.toFixed(1) : null,
      'playback starts at ms': run.first ? Math.round(run.first.at) : null,
      sound: audio === null ? 'none' : audio ? 'on' : 'locked',
      ...(MOBILE ? { passes } : {}),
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
    await page.addInitScript(pickLocation, LOCATION)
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
console.log(`GPU: ${gpu} (angle ${ANGLE}${UNCAPPED ? ', uncapped' : ''}${EXTRA ? `, ${EXTRA}` : ''}), DPR ${DPR}, 1440×900, ${TABLE}, ${LOCATION}, demo break, ${SECONDS} s per level`)
console.table(results)
