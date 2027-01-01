// Browser checks (scene, cameras, the cue's pull-back stroke, robustness): builds the client, serves dist/ and drives
// real Chromium pages, one fresh context per check. Run with `npm run e2e` [-- --no-build] [-- --only=<part of name>[|<part>…]] [-- --shard=1/3].
// `--base=<url>` runs the checks against a live site instead (no build, no local server; e.g.
// `node e2e/run.mjs --base=https://billard.celox.io/play/ --only=online`; the root is the landing page): a check that needs a debug flag of the game server
// (`--desync`, `--clock-ms`) or a local build is skipped with a note, an assertion that only the debug server can make
// is left out with a note.
// `--counter` breaks each feature once on purpose (an init script or a style): every check must then FAIL, which
// proves the checks can see what they claim to check. The run exits non-zero if any check gives the wrong answer.
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, createReadStream, existsSync, mkdirSync, readdirSync, rmSync, statSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { chromium } from 'playwright-core'

const COUNTER = process.argv.includes('--counter')
/** `--shard=2/3`: every third check, starting at the second (several runs side by side, with --no-build). */
const SHARD = process.argv.find((a) => a.startsWith('--shard='))?.slice(8).split('/').map(Number)
let index = 0
const ONLY = process.argv.find((a) => a.startsWith('--only='))?.slice(7)
const DIST = join(process.cwd(), 'dist')
/** A live site to check (`--base=<url>`), or null: the local build. */
const REMOTE = (() => {
  const b = process.argv.find((a) => a.startsWith('--base='))?.slice(7)
  if (!b) return null
  const u = new URL(b)
  return u.href.endsWith('/') ? u.href : u.href + '/'
})()
if (REMOTE && COUNTER) {
  console.error('--counter breaks features through debug flags and local builds: not against a live site')
  process.exit(2)
}
/** Thrown by a check that cannot run against a live site; reported as skipped, not as a failure. */
class Skip extends Error {}
/** A check (or part of one) that needs the local build or a debug flag of the game server. */
const needsLocal = (what) => {
  if (REMOTE) throw new Skip(`needs ${what}: skipped against ${REMOTE}`)
}

/** Playwright's own browser if its version is installed, else the newest Chromium in its cache. */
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

if (!process.argv.includes('--no-build') && !REMOTE) {
  for (const script of ['build', 'build:server']) {
    const b = spawnSync('npm', ['run', script], { stdio: 'inherit' })
    if (b.status !== 0) process.exit(b.status ?? 1)
  }
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.hdr': 'application/octet-stream', '.md': 'text/plain', '.svg': 'image/svg+xml' }
const server = createServer((req, res) => {
  // the account API as the game server answers it without Google credentials (the static server has no accounts)
  const api = { '/api/google': { enabled: false }, '/api/me': { signedIn: false } }[new URL(req.url, 'http://x').pathname]
  if (api) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(api))
  let file = join(DIST, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, ''))
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
  if (!file.startsWith(DIST) || !existsSync(file)) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
  createReadStream(file).pipe(res)
})
if (!REMOTE) await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const BASE = REMOTE ?? `http://127.0.0.1:${server.address().port}/`
// the same GPU path as the screenshot script (ANGLE on Metal)
const browser = await chromium.launch({ executablePath: browserPath(), args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] })

const results = []
/**
 * One check in a fresh context. `caught` = a piece of the message the check must fail with under --counter: a broken
 * variant only counts as caught when the assertion it targets fires (not some other one, not a timeout).
 */
async function check(name, caught, fn, viewport = { width: 1280, height: 800 }, extra = {}) {
  if (ONLY && !ONLY.split('|').some((part) => name.includes(part))) return
  if (SHARD && index++ % SHARD[1] !== SHARD[0] - 1) return
  const ctx = await browser.newContext({ viewport, ...extra })
  const t0 = Date.now()
  try {
    await fn(ctx)
    results.push([name, true, '', Date.now() - t0, caught])
  } catch (e) {
    if (e instanceof Skip) results.push([name, null, e.message, Date.now() - t0, caught])
    else results.push([name, false, String(e.message ?? e).split('\n')[0], Date.now() - t0, caught])
  } finally {
    await ctx.close()
  }
}
const assert = (ok, msg) => {
  if (!ok) throw new Error(msg)
}
/** A phone held upright (390 × 844, touch). */
const PHONE_VP = { width: 390, height: 844 }
const PHONE_EXTRA = [{ hasTouch: true, isMobile: true }]

/**
 * The built game server (`node dist-server/index.js`, serving dist/ and the duel at /ws) for the online checks, one per
 * set of arguments, started when first needed on a free port and killed by its PID at the end.
 */
const gameServers = new Map()
/** Kills every game server this run started (by its child handle, i.e. its PID); safe to call twice. */
function killGameServers() {
  for (const { child } of gameServers.values()) if (child.exitCode === null && !child.killed) child.kill()
}
function gameServer(args = [], root = 'dist') {
  // a live site is its own game server, without debug flags
  if (REMOTE) {
    if (args.length) needsLocal(`the game server flag ${args.join(' ')}`)
    if (root !== 'dist') needsLocal(`a local build served from ${root}`)
    return Promise.resolve(REMOTE)
  }
  const key = args.join(' ') + '|' + root
  if (!gameServers.has(key)) {
    const child = spawn(process.execPath, ['dist-server/index.js', ...args], { env: { ...process.env, PORT: '0', HOST: '127.0.0.1', ROOT: root }, stdio: ['ignore', 'pipe', 'inherit'] })
    const port = new Promise((ok, fail) => {
      let out = ''
      child.stdout.on('data', (d) => {
        out += d
        const m = /http:\/\/[\d.]+:(\d+)/.exec(out)
        if (m) ok(Number(m[1]))
      })
      child.once('exit', (c) => fail(new Error(`game server exited (${c})`)))
      setTimeout(() => fail(new Error('game server did not start within 15 s')), 15_000).unref()
    })
    // a check that throws, or the runner itself, must never leave the server running: killed on exit as well
    if (gameServers.size === 0) process.once('exit', killGameServers)
    gameServers.set(key, { child, base: port.then((p) => `http://127.0.0.1:${p}/`) })
  }
  return gameServers.get(key).base
}

/** Opens the game (debug hooks on) and waits until the table and the ball numbers are there. `init` = broken variant. */
async function open(ctx, query, init = null, place = true, base = BASE) {
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  if (init) for (const i of [init].flat()) await page.addInitScript(i)
  await page.goto(`${base}?debug=1&${query}`)
  await page.waitForFunction(() => window.__billard?.state().ready, null, { timeout: 40_000 })
  // ball in hand at the start (break / D): the checks aim from the suggested spot (step 5 has a real placement UI)
  // (two frames later the camera is back from the top view the placement used)
  if (place) await page.evaluate(() => (window.__billard.state().phase !== 'place' || window.__billard.aim({ place: 'auto' })) && new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  return { page, errors }
}
const state = (page) => page.evaluate(() => window.__billard.state())

/** Colours of screen points (fractions of the viewport), read from a real screenshot (what the viewer sees). */
async function pixels(page, points) {
  const png = (await page.screenshot()).toString('base64')
  return page.evaluate(
    async ([data, pts]) => {
      const img = new Image()
      img.src = `data:image/png;base64,${data}`
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const g = c.getContext('2d')
      g.drawImage(img, 0, 0)
      return pts.map(([fx, fy]) => [...g.getImageData(Math.floor(fx * img.width), Math.floor(fy * img.height), 1, 1).data.slice(0, 3)])
    },
    [png, points],
  )
}
/** The cloth (pool and snooker: green under the warm lamp, measured ≈ rgb(30, 110, 50)): green clearly dominant. */
const isCloth = ([r, g, b]) => g > 45 && g > 1.5 * r && g > 1.2 * b
// the centre and four points round it (snooker has the blue ball on the centre spot)
const CENTRE = [[0.5, 0.5], [0.42, 0.5], [0.58, 0.5], [0.5, 0.44], [0.5, 0.56]]
async function clothInCentre(page) {
  const px = await pixels(page, CENTRE)
  const n = px.filter(isCloth).length
  assert(n >= 3, `centre is not cloth-coloured: ${JSON.stringify(px)}`)
}

/**
 * Switches the camera with key C until `mode` is on, then waits until the camera rests at THAT mode's pose
 * (`settledMode`: reset at once on a mode change, so it cannot report the previous mode's rest).
 */
async function camera(page, mode) {
  for (let i = 0; i < 7 && (await page.evaluate(() => window.__billard.mode())) !== mode; i++) await page.keyboard.press('c')
  assert((await page.evaluate(() => window.__billard.mode())) === mode, `key C never reached the ${mode} camera`)
  await page.waitForFunction((m) => window.__billard.state().settledMode === m, mode, { timeout: 10_000 })
}

/**
 * Init script: records what goes to the worker (the stroke's input and the turn before it) and what the game layer
 * answers (verdict and the turn after it). `flip` (broken variant): the page receives the answer with the turn swapped.
 */
const tapBody = (flip) => {
  window.__sent = []
  window.__answers = []
  const post = Worker.prototype.postMessage
  Worker.prototype.postMessage = function (m, ...rest) {
    if (m?.input) window.__sent.push({ input: JSON.parse(JSON.stringify(m.input)), turn: m.game?.rules?.turn ?? null })
    return post.call(this, m, ...rest)
  }
  const desc = Object.getOwnPropertyDescriptor(Worker.prototype, 'onmessage')
  Object.defineProperty(Worker.prototype, 'onmessage', {
    configurable: true,
    get() { return desc.get.call(this) },
    set(fn) {
      desc.set.call(this, fn && ((e) => {
        const d = e.data
        if (!d?.result?.ok) return fn(e)
        const r = d.game.rules
        window.__answers.push({ continues: d.result.verdict.continues, foul: d.result.verdict.foul, turn: r.turn, phase: r.phase })
        if (!flip) return fn(e)
        return fn({ data: { ...d, game: { ...d.game, rules: { ...r, turn: 1 - r.turn } } } })
      }))
    },
  })
}
// an init script is sent as source text: the flag is written into it (a closure variable would be lost)
const workerTap = (flip) => `(${tapBody.toString()})(${flip})`
const tapWorker = workerTap(false)

// --- 1. it loads and draws ---------------------------------------------------------------------------------------
for (const table of ['pool', 'snooker']) {
  await check(`${table}: loads without console errors`, 'console errors', async (ctx) => {
    // broken: the page reports an error while it starts
    const { page, errors } = await open(ctx, `table=${table}&cam=top`, COUNTER ? () => setTimeout(() => console.error('counter: broken start'), 0) : null)
    await page.waitForFunction(() => window.__billard.state().settled && window.__billard.state().frames > 10)
    await page.waitForTimeout(500)
    assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
  })
  await check(`${table}: the picture centre is cloth`, 'not cloth-coloured', async (ctx) => {
    // broken: the picture is turned to its complementary colours (the canvas draws, but not the cloth)
    const { page } = await open(ctx, `table=${table}&cam=top&guides=off`)
    if (COUNTER) await page.addStyleTag({ content: '#view{filter:hue-rotate(180deg)}' })
    await page.waitForFunction(() => window.__billard.state().settled && window.__billard.state().frames > 10)
    await page.waitForTimeout(500)
    await clothInCentre(page)
  })
}

// --- 1b. the aim guides: the default draws the cue ball's line (it crosses the picture centre in the top view), key G
// cycles the level (ghost → off: cloth again). Broken (--counter): the page starts with the guides off.
await check('pool: the aim guide is drawn by default and key G switches it off', 'no aim guide', async (ctx) => {
  const { page } = await open(ctx, `table=pool&cam=top${COUNTER ? '&guides=off' : ''}`)
  await page.waitForFunction(() => window.__billard.state().settled && window.__billard.state().frames > 10)
  await page.waitForTimeout(500)
  const warm = ([r, g, b]) => r > 150 && g > 140 && b > 110
  // the table's centre on screen (the top camera keeps the table out from under the HUD, so not the window's centre):
  // the guide runs from the cue ball through it along the table
  const c = await page.evaluate(() => window.__billard.cornersOnScreen())
  const cx = c.corners.reduce((a, p) => a + p.x, 0) / 4 / c.width
  const cy = c.corners.reduce((a, p) => a + p.y, 0) / 4 / c.height
  const on = await pixels(page, [[cx, cy], [cx, cy + 0.001], [cx, cy - 0.001], [cx, cy + 0.002], [cx, cy - 0.002]])
  assert(on.some(warm), `no aim guide: ${JSON.stringify(on)}`)
  await page.keyboard.press('g') // ghost → off
  await page.waitForTimeout(300)
  await clothInCentre(page)
})

// --- 2. the cue: pull back from the cue ball, let go -----------------------------------------------------------
/**
 * One stroke by the pull-back gesture: press on the cue ball, move back along the cue axis on screen (the page tells
 * the axis and the pixels per metre, `state().aim`) by `metres`, release.
 */
async function pullStroke(page, metres) {
  const s = await state(page)
  assert(s.cue && s.aim, 'no cue ball / aim on screen')
  const { x, y } = s.cue
  const { back, pxPerM } = s.aim
  await page.mouse.move(x, y)
  await page.mouse.down()
  for (let i = 1; i <= 10; i++) await page.mouse.move(x + (back.x * pxPerM * metres * i) / 10, y + (back.y * pxPerM * metres * i) / 10)
  await page.mouse.up()
}
const moved = (before, after) => after.balls.filter((b) => {
  const o = before.balls.find((q) => q.id === b.id)
  return Math.hypot(b.x - o.x, b.y - o.y) > 0.005
})
for (const table of ['pool', 'snooker'])
  await check(`${table}: pulling the cue back from the cue ball and letting go strikes, balls move within 3 s`, 'no stroke', async (ctx) => {
    // broken: pointer presses never reach the canvas
    const { page } = await open(ctx, `table=${table}`, COUNTER ? () => window.addEventListener('pointerdown', (e) => e.stopImmediatePropagation(), true) : null)
    await page.waitForFunction(() => window.__billard.state().settled)
    const before = await state(page)
    assert(before.aim?.cueVisible, 'the cue is not shown while aiming')
    await pullStroke(page, 0.3)
    await page.waitForTimeout(3000)
    const after = await state(page)
    assert(after.shots === 1, `no stroke (shots ${after.shots})`)
    assert(moved(before, after).length >= 2, `only ${moved(before, after).length} balls moved`)
  })

// the power comes from the pull length: a long pull sends the cue ball much farther in the first 0.1 s than a short one.
// Broken (--counter): every stroke reaches the worker with the same power.
await check('pool: the power follows the pull (long pull moves the cue ball farther)', 'kraft folgt nicht dem Auszug', async (ctx) => {
  const travel = async (metres) => {
    const { page } = await open(ctx, 'table=pool&cam=top', COUNTER ? () => {
      const post = Worker.prototype.postMessage
      Worker.prototype.postMessage = function (msg, ...rest) {
        if (msg?.input?.shot) msg.input.shot.power = 3
        return post.call(this, msg, ...rest)
      }
    } : null)
    try {
      await page.waitForFunction(() => window.__billard.state().settled)
      const before = await state(page)
      await pullStroke(page, metres)
      await page.waitForFunction(() => window.__billard.state().shots === 1, null, { timeout: 20_000 })
      await page.waitForFunction(() => window.__balls.t >= 0.1, null, { timeout: 10_000, polling: 'raf' })
      const after = await state(page)
      const a = before.balls.find((b) => b.id === 0)
      const b = after.balls.find((q) => q.id === 0)
      return Math.hypot(b.x - a.x, b.y - a.y)
    } finally {
      await page.close()
    }
  }
  const short = await travel(0.05)
  const long = await travel(0.3)
  console.log(`  cue ball after 0.1 s: short pull ${(short * 100).toFixed(1)} cm, long pull ${(long * 100).toFixed(1)} cm`)
  assert(short > 0.002 && long > 3 * short, `kraft folgt nicht dem Auszug: short ${short.toFixed(3)} m, long ${long.toFixed(3)} m`)
})

// --- 2b. the stroke does not block the page ------------------------------------------------------------------------
// The simulation of a stroke runs in a worker. Absolute criterion (a ratio against the synchronous runner was flaky: a
// cheap stroke gives ~28 ms synchronously on a fast machine): in the worker run no long task over 50 ms and the longest
// gap of a 4 ms canary timer <= 34 ms (two frames), median of 3 strokes.
// Each assertion has its own broken variant (--counter, debug query flags); a check runs the one it is given and must
// fail with the message of the assertion it targets:
//   sync  `&sync=1`      the simulation runs on the main thread          -> "not simulated in the worker"
//   gap   `&blockms=40`  worker, but the main thread stalls 40 ms        -> "longest gap" (below the long-task bar)
//   long  `&blockms=80`  worker, but the main thread stalls 80 ms        -> "long task over 50 ms"
// (No CPU throttling: the flags pin each assertion directly, whatever this machine's speed.)
const GAP_LIMIT_MS = 34
const LONG_TASK_MS = 50
/**
 * One stroke on a fresh page in the default (aim) camera — it rises behind the stroke; every program it then sees was
 * compiled up front (app/warm.ts), so nothing may pollute the measurement — the longest gap of a 4 ms canary timer while it starts. `setup` puts the game into a position first (debug flow hooks):
 * the break by default, or a snooker colour with the nomination bar up, or an 8-ball stroke with a called pocket.
 */
async function strokeGap(ctx, extraQuery, setup = null, minMoved = 8) {
  const { page } = await open(ctx, `table=${setup?.table ?? 'pool'}${extraQuery}`)
  try {
    if (setup) {
      for (const expr of setup.steps) await page.evaluate(expr)
      await page.waitForTimeout(300)
      if (setup.visible) await page.waitForFunction((sel) => { const e = document.querySelector(sel); return e && getComputedStyle(e).visibility === 'visible' && e.getClientRects().length > 0 }, setup.visible, { timeout: 5000 })
    }
    await page.waitForFunction(() => window.__billard.state().settled)
    const before = await state(page)
    await page.evaluate(() => {
      window.__long = []
      new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(Math.round(e.duration)))).observe({ type: 'longtask', buffered: false })
      // the longest time the page's thread was away between two ticks
      window.__gap = 0
      let last = performance.now()
      setInterval(() => {
        const n = performance.now()
        window.__gap = Math.max(window.__gap, n - last)
        last = n
      }, 4)
    })
    await pullStroke(page, setup?.pull ?? 0.35)
    await page.waitForFunction(() => window.__billard.state().shots === 1, null, { timeout: 20_000 })
    await page.waitForTimeout(1500)
    const after = await state(page)
    const moved = after.balls.filter((b) => {
      const o = before.balls.find((q) => q.id === b.id)
      return Math.hypot(b.x - o.x, b.y - o.y) > 0.005
    }).length
    assert(moved >= minMoved, `the stroke moved only ${moved} balls: the check would measure nothing`)
    return { gap: await page.evaluate(() => window.__gap), long: await page.evaluate(() => window.__long), sim: after.sim }
  } finally {
    await page.close()
  }
}
const median = (a) => [...a].sort((p, q) => p - q)[Math.floor(a.length / 2)]
/** Three strokes (the given broken variant under --counter) and the shared criterion; returns the runs. */
async function stutterRuns(ctx, label, variant, setup = null, minMoved = 8) {
  const q = COUNTER ? { sync: '&sync=1', gap: '&blockms=40', long: '&blockms=80' }[variant] : ''
  const runs = []
  for (let i = 0; i < 3; i++) runs.push(await strokeGap(ctx, q, setup, minMoved))
  const gw = median(runs.map((r) => r.gap))
  console.log(`  ${label}: longest gap ${gw.toFixed(0)} ms ${JSON.stringify(runs.map((r) => Math.round(r.gap)))}; long tasks ${JSON.stringify(runs.map((r) => r.long))}`)
  assert(runs.every((r) => r.sim.mode === 'worker'), `stutter: the stroke was not simulated in the worker: ${JSON.stringify(runs.map((r) => r.sim.mode))}`)
  assert(runs.every((r) => r.long.every((d) => d <= LONG_TASK_MS)), `stutter: long task over ${LONG_TASK_MS} ms in the worker run ${JSON.stringify(runs.map((r) => r.long))}`)
  assert(gw <= GAP_LIMIT_MS, `stutter: the longest gap ${gw.toFixed(0)} ms is over ${GAP_LIMIT_MS} ms (the stroke blocks the page)`)
  return runs
}
await check('pool: a break does not block the page (no long task, gap within two frames)', 'not simulated in the worker', async (ctx) => {
  const worker = await stutterRuns(ctx, 'break', 'sync')
  const sends = worker.map((r) => Math.round((r.sim.sendMs ?? 0) * 10) / 10)
  assert(worker.every((r) => r.sim.sendMs <= 4), `stutter: hand-off to the worker blocks ${JSON.stringify(sends)} ms (limit 4)`)
})

const F = 'window.__billard.flow'
const NOMINATE = { table: 'snooker', visible: '#prompt .nominate', pull: 0.2, steps: [`${F}.rules({ on: 'colour', ballInHand: 'none' })`, `window.__billard.aim({ dir: { x: 1, y: 0 } })`] }
const CALLED = { table: 'pool', visible: '#prompt', pull: 0.35, steps: [`${F}.rules({ phase: 'groups', groups: ['solids', 'stripes'], ballInHand: 'none' }, [1, 2, 3, 4, 5, 6, 7])`, `${F}.call(3)`] }
for (const [name, setup, variant, caught] of [['snooker stroke with the nomination bar up', NOMINATE, 'gap', 'longest gap'], ['8-ball stroke with a called pocket', CALLED, 'long', 'long task over 50 ms']])
  await check(`${name}: does not block the page (worker, no long task, gap within two frames)`, caught, (ctx) => stutterRuns(ctx, name, variant, setup, 1))

// --- 3. window size, aspect ratio, phone held upright ------------------------------------------------------------
for (const [w, h] of [[1280, 800], [390, 844]])
  for (const table of ['pool', 'snooker']) {
    await check(`${table} ${w}×${h}: no horizontal overflow`, 'overflow', async (ctx) => {
      const { page } = await open(ctx, `table=${table}`)
      // broken: a button wider than the window
      if (COUNTER) await page.addStyleTag({ content: '#cam-btn{min-width:1400px}' })
      // the page must not scroll sideways, and nothing may stick out of the window on either side (the buttons sit
      // at the right edge and would grow to the left, which no scroll width shows)
      const over = await page.evaluate(() => {
        const rects = [...document.querySelectorAll('#hud, #hud button, #scoreboard, #scoreboard *, #prompt, #prompt *, #actions, #actions *, #hint, #view, #spin-ui, #spin-ui *')]
          .filter((e) => e.getClientRects().length > 0)
          .map((e) => e.getBoundingClientRect())
        const w = document.documentElement.clientWidth
        return { page: document.documentElement.scrollWidth - w, body: document.body.scrollWidth - w, right: Math.max(...rects.map((r) => r.right)) - w, left: -Math.min(...rects.map((r) => r.left)) }
      })
      assert(over.page <= 0 && over.body <= 0 && over.right <= 0.5 && over.left <= 0.5, `overflow ${JSON.stringify(over)}`)
    }, { width: w, height: h })
    await check(`${table} ${w}×${h}: top and tv camera show the whole table`, 'corner off screen', async (ctx) => {
      const { page } = await open(ctx, `table=${table}`)
      // broken: the picture is blown up past the window (same aspect, so only the corner check can see it)
      if (COUNTER) await page.addStyleTag({ content: '#view{transform:scale(2)}' })
      for (const mode of ['top', 'tv']) {
        await camera(page, mode)
        const c = await page.evaluate(() => window.__billard.cornersOnScreen())
        const vw = await page.evaluate(() => document.documentElement.clientWidth)
        const vh = await page.evaluate(() => document.documentElement.clientHeight)
        // inside the window with 1 % to spare
        for (const p of c.corners)
          assert(p.x >= 0.01 * vw && p.x <= 0.99 * vw && p.y >= 0.01 * vh && p.y <= 0.99 * vh, `${mode}: corner off screen ${JSON.stringify(p)} in ${vw}×${vh}`)
      }
    }, { width: w, height: h })
    await check(`${table} ${w}×${h}: the picture is not stretched`, 'picture stretched', async (ctx) => {
      // broken: the page sizes its picture for a wrong window width
      const { page } = await open(ctx, `table=${table}`, COUNTER ? () => Object.defineProperty(window, 'innerWidth', { get: () => 1600 }) : null)
      for (const mode of ['top', 'tv']) {
        await camera(page, mode)
        const c = await page.evaluate(() => window.__billard.cornersOnScreen())
        assert(Math.abs(c.cameraAspect / c.canvasAspect - 1) < 0.01, `${mode}: picture stretched, camera ${c.cameraAspect.toFixed(3)} vs canvas ${c.canvasAspect.toFixed(3)}`)
      }
    }, { width: w, height: h })
  }

/** The HUD's boxes now (visible elements only; a slow-motion / replay badge only when it shows). */
const hudRects = (page) =>
  page.evaluate(() =>
    ['menu-btn', 'hud-right', 'scoreboard', 'shot-clock', 'prompt', 'hint', 'repick-hint', 'spin-ui', 'spin-reset', 'pad-power', 'actions', 'online-line', 'banner', 'note', 'update-toast']
      .map((id) => document.getElementById(id))
      .concat([...document.querySelectorAll('.badge.on')])
      .filter((e) => e && getComputedStyle(e).visibility !== 'hidden' && !e.closest('.off'))
      .map((e) => ({ id: e.id || e.className, r: e.getBoundingClientRect().toJSON() }))
      .filter((x) => x.r.width > 0 && x.r.height > 0),
  )
const under = (p, rects, pad = 0) => rects.filter(({ r }) => p.x + pad > r.left && p.x - pad < r.right && p.y + pad > r.top && p.y - pad < r.bottom).map((x) => x.id)

// the aim camera (Teil C): on a long shot, a raised cue and a cut back up the table, the cue ball, the ghost ball and
// the object ball are in the window and under no HUD element, desktop and phone, pool and snooker. Counter: the old
// fixed aim pose (debug &oldaim=1), which put the far balls under the scoreboard or out of the picture.
for (const [vw, vh, touch] of [[1440, 900, false], [390, 844, true]])
  await check(`aim camera ${vw}×${vh}: cue ball, ghost ball and object ball clear of the HUD`, 'aim camera: ball hidden', async (ctx) => {
    for (const [table, kind, L, W, R] of [['pool', '8ball', 2.54, 1.27, 0.028575], ['snooker', 'snooker', 3.569, 1.778, 0.02625]]) {
      const { page } = await open(ctx, `table=${table}&q=low${COUNTER ? '&oldaim=1' : ''}`)
      await page.evaluate((k) => window.__billard.setGame(k, 'training'), kind)
      await page.waitForFunction(() => window.__billard.state().ready)
      for (const [cx, cy, bx, by, elev] of [[-0.42, -0.36, 0.42, -0.36, 0], [-0.46, -0.36, 0.42, -0.36, 0.5], [0.4, 0.3, -0.42, -0.1, 0]]) {
        const cue = { x: cx * L, y: cy * W }
        const ball = { x: bx * L, y: by * W }
        await page.evaluate((b) => window.__billard.move(1, b), ball)
        const dir = { x: ball.x - cue.x, y: ball.y - cue.y }
        const l = Math.hypot(dir.x, dir.y)
        assert(await page.evaluate(({ cue, dir, elev }) => window.__billard.aim({ place: cue, dir, elev }), { cue, dir, elev }), `${table}: could not aim`)
        await page.waitForTimeout(300)
        await page.waitForFunction(() => window.__billard.state().settledMode === 'aim', null, { timeout: 10_000 })
        const rects = await hudRects(page)
        const ghost = { x: ball.x - (dir.x / l) * 2 * R, y: ball.y - (dir.y / l) * 2 * R }
        for (const [name, q] of [['cue ball', cue], ['ghost ball', ghost], ['object ball', ball]]) {
          const s = await page.evaluate((q) => window.__billard.screenOf(q.x, q.y), q)
          const inWin = s.x - s.r >= 0 && s.x + s.r <= vw && s.y - s.r >= 0 && s.y + s.r <= vh
          const hid = under(s, rects, s.r)
          assert(inWin && hid.length === 0, `aim camera: ball hidden — ${table} ${name} (elev ${elev}) at ${Math.round(s.x)},${Math.round(s.y)} ${inWin ? 'under ' + hid.join(',') : 'outside the window'}`)
        }
      }
      await page.close()
    }
  }, { width: vw, height: vh }, { hasTouch: touch, isMobile: touch })

// top and tv keep the whole table out from under the HUD (not only inside the window). Counter: &nosafe=1, the HUD
// not considered — the corners end up under the scoreboard / the spin panel
for (const [vw, vh, touch] of [[1440, 900, false], [390, 844, true]])
  await check(`top and tv ${vw}×${vh}: the table's corners are clear of the HUD`, 'overview: corner under the HUD', async (ctx) => {
    for (const table of ['pool', 'snooker']) {
      const { page } = await open(ctx, `table=${table}&q=low${COUNTER ? '&nosafe=1' : ''}`)
      for (const mode of ['top', 'tv']) {
        await camera(page, mode)
        const rects = await hudRects(page)
        const c = await page.evaluate(() => window.__billard.cornersOnScreen())
        for (const p of c.corners) {
          const hid = under(p, rects)
          assert(hid.length === 0, `overview: corner under the HUD — ${table} ${mode} at ${Math.round(p.x)},${Math.round(p.y)} under ${hid.join(',')}`)
        }
      }
      await page.close()
    }
  }, { width: vw, height: vh }, { hasTouch: touch, isMobile: touch })

// the corner check above is broken by a CSS transform, which crops the picture at any camera pose; this one breaks
// only the tv pose itself (debug `&camshift=tv:<m>` moves its target sideways), so a pass proves the check measures
// the settled tv pose and not a pose on its way or another mode's
await check('pool 1280×800: the settled tv pose frames the whole table', 'tv pose: corner off screen', async (ctx) => {
  const { page } = await open(ctx, `table=pool${COUNTER ? '&camshift=tv:1.6' : ''}`)
  await camera(page, 'top')
  await camera(page, 'tv')
  const c = await page.evaluate(() => window.__billard.cornersOnScreen())
  for (const p of c.corners)
    assert(p.x >= 0.01 * c.width && p.x <= 0.99 * c.width && p.y >= 0.01 * c.height && p.y <= 0.99 * c.height, `tv pose: corner off screen ${JSON.stringify(p)} in ${c.width}×${c.height}`)
})

/**
 * Share of a ball's disc on screen (its mesh, wherever it is: also deep in a pocket) whose pixels show its colour, read
 * from a real screenshot. `hue` = [from, to] in degrees; a pixel counts with saturation ≥ 0.35 and value ≥ 0.16.
 */
async function discShare(page, id, hue) {
  return discShareAt(page, await page.evaluate((id) => window.__billard.meshOnScreen(id), id), hue)
}
/** The same for any disc on screen `s` = { x, y, r } (CSS px): e.g. a pocket's hole (`__billard.simOnScreen`). */
async function discShareAt(page, s, hue) {
  const png = (await page.screenshot()).toString('base64')
  return page.evaluate(async ([data, s, hue]) => {
    const img = new Image()
    img.src = `data:image/png;base64,${data}`
    await img.decode()
    const k = img.width / innerWidth
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const g = c.getContext('2d')
    g.drawImage(img, 0, 0)
    // the inner 90 % of the disc (its edge blends with whatever is behind)
    const R = s.r * k * 0.9
    const cx = s.x * k
    const cy = s.y * k
    const x0 = Math.floor(cx - R)
    const y0 = Math.floor(cy - R)
    const d = g.getImageData(x0, y0, Math.ceil(2 * R) + 1, Math.ceil(2 * R) + 1)
    let n = 0
    let hit = 0
    const sum = [0, 0, 0]
    for (let y = 0; y < d.height; y++)
      for (let x = 0; x < d.width; x++) {
        if (Math.hypot(x0 + x + 0.5 - cx, y0 + y + 0.5 - cy) > R) continue
        n++
        const i = 4 * (y * d.width + x)
        for (let k = 0; k < 3; k++) sum[k] += d.data[i + k]
        const [r, gg, b] = [d.data[i] / 255, d.data[i + 1] / 255, d.data[i + 2] / 255]
        const mx = Math.max(r, gg, b)
        const mn = Math.min(r, gg, b)
        if (mx < 0.16 || mx === mn || (mx - mn) / mx < 0.35) continue
        let h = mx === r ? 60 * (((gg - b) / (mx - mn)) % 6) : mx === gg ? 60 * ((b - r) / (mx - mn) + 2) : 60 * ((r - gg) / (mx - mn) + 4)
        if (h < 0) h += 360
        if (h >= hue[0] && h <= hue[1]) hit++
      }
    return { share: n ? hit / n : 0, pixels: n, at: s, mean: sum.map((v) => Math.round(v / Math.max(1, n))) }
  }, [png, s, hue])
}

/**
 * Training on `table` (pinned to medium, `POCKET_Q` to measure another): ball `id` is sent from `at` straight into the
 * corner pocket in direction `dir` (a unit vector), the cue ball 0.3 m behind it; waits until the stroke rests and the
 * ball is potted.
 */
async function potInTraining(ctx, table, qs, id, at, dir, beforeShot = null) {
  const { page, errors } = await open(ctx, `table=${table}&q=${process.env.POCKET_Q ?? 'medium'}${qs}`, null, false)
  await page.evaluate((t) => window.__billard.setGame(t === 'pool' ? '8ball' : 'snooker', 'training'), table)
  await page.waitForFunction(() => window.__billard.game().mode === 'training' && window.__billard.state().ready, null, { timeout: 20_000 })
  await page.evaluate(() => window.__billard.state().phase !== 'place' || window.__billard.aim({ place: 'auto' }))
  assert(await page.evaluate(([id, at]) => window.__billard.move(id, at), [id, at]), 'could not place the object ball')
  assert(await page.evaluate((p) => window.__billard.move(0, p), { x: at.x - 0.3 * dir.x, y: at.y - 0.3 * dir.y }), 'could not place the cue ball')
  await page.evaluate((dir) => window.__billard.aim({ dir, a: 0, b: 0 }), dir)
  await page.waitForTimeout(200)
  if (beforeShot) await beforeShot(page)
  await page.evaluate(() => window.__billard.shoot(0.12))
  await page.waitForFunction(() => window.__billard.state().shots >= 1 && !window.__billard.state().playing, null, { timeout: 20_000 })
  const potted = (await state(page)).balls.find((b) => b.id === id)
  assert(potted?.potted, `the object ball was not potted: ${JSON.stringify(potted)}`)
  // the cue ball and the cue out of the line of sight
  assert(await page.evaluate(() => window.__billard.move(0, { x: 0.2, y: 0 })), 'could not move the cue ball away')
  await page.evaluate(() => window.__billard.aim({ dir: { x: 0, y: 1 } }))
  return { page, errors }
}

// Ball return task 3 (pool): a potted ball falls out of sight into a deep hole and rolls into the ball return at the
// head end. Training: the blue 2 is sent into the far right corner; at rest it is listed in `state().returned`, its
// mesh lies at the far end of the tray (`__billard.troughSlots()`), the settled tv camera shows blue on ≥ 20 % of its disc
// there, and nothing blue shows in that pocket's hole. Broken (--counter): `&noreturn=1`, potted balls stay hidden.
await check('pool: a potted ball leaves the hole and lies in the ball return, seen from the tv camera', 'the potted ball is not in the return', async (ctx) => {
  const u = Math.SQRT1_2
  const { page } = await potInTraining(ctx, 'pool', COUNTER ? '&noreturn=1' : '', 2, { x: 1.27 - 0.12, y: 0.635 - 0.12 }, { x: u, y: u })
  await page.waitForFunction(() => window.__billard.state().returned.includes(2), null, { timeout: 15_000 }).catch(() => {})
  const returned = (await state(page)).returned
  assert(returned.includes(2), `the potted ball is not in the return: returned ${JSON.stringify(returned)}`)
  // it rolled down the tray to its far end (the solver decides which wall it leans on)
  const slot = await page.evaluate(() => window.__billard.troughSlots()[0])
  await page.waitForFunction((s) => {
    const m = window.__billard.meshSim(2)
    return m && Math.abs(m.x - s.x) < 0.01 && Math.abs(m.y - s.y) < 0.012
  }, slot, { timeout: 15_000 }).catch(() => {})
  const m = await page.evaluate(() => window.__billard.meshSim(2))
  assert(m.visible && Math.abs(m.x - slot.x) < 0.01 && Math.abs(m.y - slot.y) < 0.012 && Math.abs(m.z - slot.z) < 0.002, `the ball does not lie at the end of the return: ${JSON.stringify(m)} vs ${JSON.stringify(slot)}`)
  await camera(page, 'tv')
  await page.waitForTimeout(400)
  const r = await discShare(page, 2, [195, 265])
  console.log(`  pool: ${(r.share * 100).toFixed(0)} % of the returned ball's ${r.pixels} disc pixels show blue`)
  assert(r.pixels >= 40, `returned ball too small on screen: its disc is only ${r.pixels} px`)
  assert(r.share >= 0.2, `the returned ball is hidden in the return: ${(r.share * 100).toFixed(1)} % of its disc shows its colour`)
  // the hole it fell into: no blue (the ball left it)
  const hole = await page.evaluate(() => {
    const p = window.__billard.pockets().find((q) => q.x > 0 && q.y > 0 && Math.abs(q.x) > 0.5)
    return window.__billard.simOnScreen(p.x, p.y, -0.01, p.r)
  })
  const h = await discShareAt(page, hole, [195, 265])
  console.log(`  pool: ${(h.share * 100).toFixed(1)} % of the pocket's ${h.pixels} hole pixels show blue`)
  assert(h.pixels >= 40 && h.share < 0.01, `the potted ball still shows in its hole: ${(h.share * 100).toFixed(1)} % of ${h.pixels} px blue`)
})

// Sicht task 2 (pool): a potted ball drops into the hole over the lip and is never faded — it darkens in the dark hole
// (its material, `shade`), then rolls into the ball return. Training, the aim camera: the blue 2 is sent into the far
// right corner, its mesh is sampled every frame (`meshSim`: opacity, shade, height) from the release until it is in
// the return. Broken (--counter): `&oldfade=1`, the ball fades out in the hole as before.
await check('pool: a potted ball drops into the hole at full opacity, darkens, and reaches the ball return', 'the potted ball faded', async (ctx) => {
  const u = Math.SQRT1_2
  const { page } = await potInTraining(ctx, 'pool', `&cam=aim${COUNTER ? '&oldfade=1' : ''}`, 2, { x: 1.27 - 0.12, y: 0.635 - 0.12 }, { x: u, y: u }, (page) =>
    page.evaluate(() => {
      window.__drop = []
      const tick = () => {
        const m = window.__billard.meshSim(2)
        if (m) window.__drop.push(m)
        if (window.__drop.length < 3000) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    }),
  )
  await page.waitForFunction(() => window.__billard.state().returned.includes(2), null, { timeout: 15_000 }).catch(() => {})
  const returned = (await state(page)).returned
  const samples = await page.evaluate(() => window.__drop)
  const inHole = samples.filter((m) => m.visible && m.z < -0.001 && m.x > 1.1 && m.y > 0.5)
  const low = Math.min(...samples.filter((m) => m.visible).map((m) => m.opacity))
  const dark = Math.min(...inHole.map((m) => m.shade))
  console.log(`  pool drop: ${samples.length} frames, ${inHole.length} in the hole, lowest opacity ${low.toFixed(3)}, darkest shade ${dark.toFixed(2)}, deepest ${(Math.min(...inHole.map((m) => m.z)) * 100).toFixed(1)} cm`)
  assert(inHole.length >= 3, `the drop was not seen: ${inHole.length} frames with the ball in the hole`)
  assert(low >= 1, `the potted ball faded: opacity down to ${low.toFixed(3)}`)
  assert(dark < 0.5, `the ball did not darken in the hole: shade down to ${dark.toFixed(2)} only`)
  assert(returned.includes(2), `the potted ball never reached the return: returned ${JSON.stringify(returned)}`)
})

// Ball return task 3 (snooker): deep net pockets, open mesh. Training: the blue (19) is sent into the near right corner
// (sim x > 0, y < 0, the side the landscape tv camera stands on); it rests deep in the net (its bottom ≥ 10 cm below
// the cloth) and the settled tv camera sees blue on ≥ 15 % of its disc through the mesh, under the rail.
// Broken (--counter): `&oldpocket=1`, the closed flat cup before the ball return (the ball rests at cloth level).
await check('snooker: a ball potted into a near corner lies deep in the net, seen through the mesh from the tv camera', 'potted ball not seen in the net', async (ctx) => {
  const u = Math.SQRT1_2
  const { page } = await potInTraining(ctx, 'snooker', COUNTER ? '&oldpocket=1' : '', 19, { x: 1.7845 - 0.12, y: -0.889 + 0.12 }, { x: u, y: -u })
  const m = await page.evaluate(() => window.__billard.meshSim(19))
  console.log(`  snooker: the potted ball rests ${(-m.z * 100).toFixed(1)} cm below the cloth`)
  assert(m.visible && m.z < -0.1, `potted ball not seen in the net: it rests ${(-m.z * 100).toFixed(1)} cm below the cloth, not deep in a net (visible ${m.visible})`)
  await camera(page, 'tv')
  await page.waitForTimeout(400)
  const r = await discShare(page, 19, [195, 265])
  console.log(`  snooker: ${(r.share * 100).toFixed(0)} % of the potted ball's ${r.pixels} disc pixels show blue (mean rgb ${r.mean})`)
  assert(r.pixels >= 40, `potted ball not seen in the net: its disc is only ${r.pixels} px`)
  assert(r.share >= 0.15, `potted ball not seen in the net: ${(r.share * 100).toFixed(1)} % of its disc shows its colour`)
})

// Net pile (snooker): two reds potted into the same corner one after the other in training lie in the net without
// intersecting — the red from the first stroke stays in the net and the second piles on it (render/pocket-world.ts). Both meshes are
// sampled every frame of the second stroke (`meshSim`); wherever both are below the cloth their centres stay at least
// 2R − 2 mm apart (0.5 mm at rest), and at rest both are visible deep in the net. Broken (--counter): `&flatnet=1`, every ball goes to
// the net's bottom (they do not see each other).
await check('snooker: two reds potted into one corner pile up in the net without intersecting', 'the reds intersect in the net', async (ctx) => {
  const u = Math.SQRT1_2
  const at = { x: 1.7845 - 0.12, y: -0.889 + 0.12 }
  const dir = { x: u, y: -u }
  const { page } = await potInTraining(ctx, 'snooker', COUNTER ? '&flatnet=1' : '', 1, at, dir)
  assert(await page.evaluate(([id, at]) => window.__billard.move(id, at), [2, at]), 'could not place the second red')
  assert(await page.evaluate((p) => window.__billard.move(0, p), { x: at.x - 0.3 * dir.x, y: at.y - 0.3 * dir.y }), 'could not place the cue ball')
  await page.evaluate((dir) => window.__billard.aim({ dir, a: 0, b: 0 }), dir)
  await page.waitForTimeout(200)
  await page.evaluate(() => {
    window.__pile = []
    const tick = () => {
      const a = window.__billard.meshSim(1)
      const b = window.__billard.meshSim(2)
      if (a && b) window.__pile.push({ a, b })
      if (window.__pile.length < 3000) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await page.evaluate(() => window.__billard.shoot(0.12))
  await page.waitForFunction(() => window.__billard.state().shots >= 2 && !window.__billard.state().playing, null, { timeout: 20_000 })
  const second = (await state(page)).balls.find((b) => b.id === 2)
  assert(second?.potted, `the second red was not potted: ${JSON.stringify(second)}`)
  await page.waitForTimeout(2500)
  const R = 0.02625
  const samples = await page.evaluate(() => window.__pile)
  const both = samples.filter(({ a, b }) => a.visible && b.visible && (a.z < -0.014 || b.z < -0.014))
  const gap = Math.min(...both.map(({ a, b }) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)))
  const a = await page.evaluate(() => window.__billard.meshSim(1))
  const b = await page.evaluate(() => window.__billard.meshSim(2))
  const end = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
  console.log(`  snooker pile: ${both.length} frames with a red in the net, closest centres ${(gap * 1000).toFixed(1)} mm, at rest ${(end * 1000).toFixed(1)} mm (2R ${(2 * R * 1000).toFixed(1)} mm), bottoms ${(a.z * 100).toFixed(1)} / ${(b.z * 100).toFixed(1)} cm`)
  assert(both.length >= 3, `the second drop was not seen: ${both.length} frames`)
  assert(a.visible && b.visible && a.z < -0.1 && b.z < -0.05, `the reds are not both in the net: ${JSON.stringify({ a, b })}`)
  assert(gap >= 2 * R - 0.002 && end >= 2 * R - 0.0005, `the reds intersect in the net: centres ${(Math.min(gap, end) * 1000).toFixed(1)} mm apart, 2R is ${(2 * R * 1000).toFixed(1)} mm`)
})

// The tavern's pint (easter egg): the cue swept across the rail knocks the glass over; it spills, falls and breaks on the
// floor, the controller gives everything it has, a new game brings a fresh pint — and no shader is compiled on the way.
// Broken (--counter): `&stillpint=1`, the cue passes through the glass.
await check('dive: the cue knocks the pint off the rail, it breaks on the floor and the controller shakes', 'the pint still stands', async (ctx) => {
  const rumble = `(() => {
    window.__rumble = []
    const pad = { id: 'Xbox (Vendor: 045e)', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
      vibrationActuator: { type: 'dual-rumble', playEffect: (k, e) => { window.__rumble.push(e); return Promise.resolve('complete') } } }
    Object.defineProperty(Navigator.prototype, 'getGamepads', { configurable: true, value: () => [pad, null, null, null] })
    localStorage.setItem('billard-settings', JSON.stringify({ location: 'dive' }))
  })()`
  const { page, errors } = await open(ctx, `table=pool&q=medium${COUNTER ? '&stillpint=1' : ''}`, rumble, false)
  await page.evaluate(() => window.__billard.setGame('8ball', 'training'))
  await page.waitForFunction(() => window.__billard.game().mode === 'training' && window.__billard.state().ready && window.__billard.state().warmed, null, { timeout: 40_000 })
  await page.evaluate(() => { window.__billard.state().phase !== 'place' || window.__billard.aim({ place: 'auto' }); window.__billard.move(0, { x: -0.42, y: 0.42 }) })
  const sweep = async () => {
    for (let i = 0; i <= 30; i++) await page.evaluate((x) => new Promise((r) => { window.__billard.aim({ dir: { x, y: -1 } }); requestAnimationFrame(r) }), -0.3 + 0.02 * i)
  }
  await page.evaluate(() => window.__billard.aim({ dir: { x: -0.3, y: -1 } }))
  await page.waitForTimeout(200)
  assert((await page.evaluate(() => window.__billard.pint())).phase === 'standing', 'no pint stands on the rail at the start')
  const programs = await page.evaluate(() => window.__quality.programsList().length)
  await sweep()
  await page.waitForFunction(() => window.__billard.pint().phase === 'broken', null, { timeout: 12_000 }).catch(() => {})
  const p = await page.evaluate(() => window.__billard.pint())
  assert(p.phase === 'broken' && p.beer === 0 && p.shards > 20, `the pint still stands: ${JSON.stringify(p)}`)
  await page.waitForTimeout(600)
  const felt = await page.evaluate(() => window.__rumble)
  assert(felt.some((e) => e.strongMagnitude === 1 && e.duration >= 800), `the controller did not shake: ${JSON.stringify(felt)}`)
  assert((await page.evaluate(() => window.__quality.programsList().length)) === programs, 'the fall compiled a new shader program')
  await page.evaluate(() => window.__billard.setGame('8ball', 'training'))
  await page.waitForTimeout(300)
  assert((await page.evaluate(() => window.__billard.pint())).phase === 'standing', 'the new game brought no fresh pint')
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
})

// The same fall is a film: it begins when the glass goes over, the game's controls are out of sight and the game stands
// still, it runs through its shots, leaves a wet floor full of glass and gives the picture back; a tap ends it at once and
// does nothing else. Broken (--counter): `&nofilm=1`.
await check('dive: the falling pint is a film — shots in order, controls hidden, the floor wet afterwards; a tap skips it', 'no film of the falling pint', async (ctx) => {
  const { page, errors } = await open(ctx, `table=pool&q=medium${COUNTER ? '&nofilm=1' : ''}`, `localStorage.setItem('billard-settings', JSON.stringify({ location: 'dive' }))`, false)
  const pint = () => page.evaluate(() => window.__billard.pint())
  const fell = async () => {
    await page.evaluate(() => window.__billard.setGame('8ball', 'training'))
    await page.waitForFunction(() => window.__billard.game().mode === 'training' && window.__billard.state().ready && window.__billard.state().warmed, null, { timeout: 40_000 })
    await page.evaluate(() => { window.__billard.state().phase !== 'place' || window.__billard.aim({ place: 'auto' }); window.__billard.move(0, { x: -0.42, y: 0.42 }); window.__billard.aim({ dir: { x: -0.3, y: -1 } }) })
    await page.waitForTimeout(200)
    // (by the clock, not by the frame: a slow machine would only shove the glass)
    await page.evaluate(() => new Promise((r) => {
      const t0 = performance.now()
      const go = () => {
        const x = -0.3 + 0.0012 * (performance.now() - t0)
        if (window.__billard.pint().film || x > 1) return r()
        window.__billard.aim({ dir: { x, y: -1 } })
        requestAnimationFrame(go)
      }
      go()
    }))
    await page.waitForFunction(() => window.__billard.pint().film !== null, null, { timeout: 3000 }).catch(() => {})
  }
  await page.evaluate(() => {
    window.__shots = []
    const see = () => { const s = window.__billard?.pint?.()?.film; if (s && window.__shots.at(-1) !== s) window.__shots.push(s); requestAnimationFrame(see) }
    see()
  })
  await fell()
  assert((await pint()).film !== null, 'no film of the falling pint')
  const programs = await page.evaluate(() => window.__quality.programsList().length)
  const hidden = await page.evaluate(() => ['menu-btn', 'cam-btn', 'scoreboard', 'spin-ui'].filter((id) => { const e = document.getElementById(id); return e && !e.hidden && getComputedStyle(e).visibility !== 'hidden' }))
  assert(hidden.length === 0, `the game's controls lie over the film: ${hidden.join()}`)
  await page.waitForFunction(() => window.__billard.pint().film === null, null, { timeout: 30_000 })
  const p = await pint()
  const shots = await page.evaluate(() => window.__shots)
  assert(shots.join() === 'over,fall,break,after', `the film's shots: ${shots.join()}`)
  assert(p.phase === 'broken' && p.wet > 0.04 && p.shards > 60, `no wet floor full of glass: ${JSON.stringify(p)}`)
  assert((await page.evaluate(() => window.__quality.programsList().length)) === programs, 'the film compiled a new shader program')
  await page.waitForFunction(() => window.__billard.state().settledMode === 'aim', null, { timeout: 5000 })
  assert(await page.evaluate(() => getComputedStyle(document.getElementById('cam-btn')).visibility) === 'visible', 'the controls did not come back')
  // again, and skipped by a click on the camera button's place
  await fell()
  const cam = await page.evaluate(() => { const r = document.getElementById('cam-btn').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, mode: window.__billard.mode() } })
  assert((await pint()).film !== null, 'a fresh pint fell without its film')
  await page.mouse.click(cam.x, cam.y)
  await page.waitForTimeout(150)
  assert((await pint()).film === null, 'a tap did not end the film')
  assert((await page.evaluate(() => window.__billard.mode())) === cam.mode, 'the tap that ended the film pressed the button under it')
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
})

// While the opponent plays the camera can be changed, and zoomed, as on one's own turn; that choice is kept for the
// opponent's turns only. Broken (--counter): the key C swallowed.
await check('the camera changes during the opponent\'s turn; the own one is back afterwards', 'the camera did not change', async (ctx) => {
  const { page } = await open(ctx, 'table=pool&ai=0&q=low', COUNTER ? () => window.addEventListener('keydown', (e) => e.key === 'c' && e.stopImmediatePropagation(), true) : null)
  const mode = () => page.evaluate(() => window.__billard.mode())
  const label = () => page.evaluate(() => document.querySelector('#cam-btn .label').textContent)
  await page.waitForFunction(() => window.__billard.state().ready)
  const own = await label()
  await page.evaluate(() => { window.__billard.state().phase !== 'place' || window.__billard.aim({ place: 'auto' }); window.__billard.flow.rules({ turn: 1, ballInHand: 'none', phase: 'open' }) })
  await page.waitForFunction(() => window.__billard.mode() === 'top', null, { timeout: 8000 })
  await page.keyboard.press('c')
  await page.waitForTimeout(100)
  const picked = await mode()
  assert(picked !== 'top', `the camera did not change during the opponent's turn: ${picked}`)
  assert((await label()) !== own, `the camera button names the wrong camera: ${await label()}`)
  const before = (await state(page)).zoom
  await page.mouse.move(640, 400)
  await page.mouse.wheel(0, -240)
  await page.waitForTimeout(150)
  assert((await state(page)).zoom !== before, 'no zoom during the opponent\'s turn')
  // it stays through the opponent's stroke
  await page.waitForFunction(() => window.__billard.state().playing, null, { timeout: 20_000 })
  assert((await mode()) === picked, `the opponent's stroke changed the camera: ${await mode()}`)
  for (let i = 0; i < 40 && (await page.evaluate(() => window.__billard.state().playing)); i++) await page.waitForTimeout(500)
  await page.evaluate(() => window.__billard.flow.rules({ turn: 0, ballInHand: 'none', phase: 'open' }))
  await page.waitForFunction(() => window.__billard.mode() === 'aim', null, { timeout: 8000 })
})

// --- 4. a lost WebGL context -------------------------------------------------------------------------------------
await check('context loss: after WEBGL_lose_context and restore the scene draws again', 'never came back', async (ctx) => {
  // broken: the restore never reaches the page
  const { page, errors } = await open(ctx, 'table=pool&cam=top&q=high&guides=off', COUNTER ? () => window.addEventListener('webglcontextrestored', (e) => e.stopImmediatePropagation(), true) : null)
  await page.waitForFunction(() => window.__billard.state().settled)
  await clothInCentre(page)
  await page.evaluate(() => {
    window.__lose = document.getElementById('view').getContext('webgl2').getExtension('WEBGL_lose_context')
    window.__lose.loseContext()
  })
  await page.waitForFunction(() => window.__billard.state().contextLost, null, { timeout: 5000 })
  await page.waitForTimeout(300)
  await page.evaluate(() => window.__lose.restoreContext())
  await page.waitForFunction(() => !window.__billard.state().contextLost, null, { timeout: 5000 }).catch(() => {
    throw new Error('the context never came back')
  })
  const f0 = (await state(page)).frames
  await page.waitForFunction((f) => window.__billard.state().frames > f + 30, f0, { timeout: 10_000 })
  await page.waitForFunction(() => window.__billard.state().ready, null, { timeout: 20_000 })
  await page.waitForTimeout(800)
  await clothInCentre(page)
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
})

/** The loading/error element as the viewer sees it: shown (not hidden, opaque, has a size) and its text. */
const message = (page) =>
  page.evaluate(() => {
    const el = document.getElementById('loading')
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    return { shown: !el.hidden && cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.5 && r.width > 0 && r.height > 0, text: el.textContent }
  })

await check('no WebGL: the page says so instead of a black page', 'no message', async (ctx) => {
  const page = await ctx.newPage()
  // the browser has no WebGL (switched off, blocked): every WebGL context request fails
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      return /webgl/.test(type) ? null : get.call(this, type, ...rest)
    }
  })
  await page.goto(`${BASE}?debug=1&table=pool`)
  // broken: the message is there but not visible
  if (COUNTER) await page.addStyleTag({ content: '#loading{visibility:hidden}' })
  await page.waitForTimeout(1500)
  const m = await message(page)
  assert(m.shown && /WebGL/.test(m.text), `no message: ${JSON.stringify(m)}`)
})

await check('context never restored: the page asks for a reload', 'no reload message', async (ctx) => {
  const { page } = await open(ctx, 'table=pool&cam=top&q=medium')
  // broken: the message is there but not visible
  if (COUNTER) await page.addStyleTag({ content: '#loading{visibility:hidden}' })
  assert(!(await message(page)).shown, 'the loading text is still shown on a running page')
  // hidden 400 ms after the first frame (the page may be ready a moment before that)
  const hid = await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 3000 }).then(() => true, () => false)
  assert(hid, 'the loading element is not hidden on a running page')
  await page.evaluate(() => document.getElementById('view').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext())
  await page.waitForTimeout(5000)
  const m = await message(page)
  assert(m.shown && m.text.length > 10, `no reload message: ${JSON.stringify(m)}`)
})

await check('typing C into a text field does not switch the camera', 'camera switched', async (ctx) => {
  // broken: the field reports itself as a plain element (the shortcut cannot tell it is typing)
  const { page } = await open(ctx, 'table=pool&cam=top', COUNTER ? () => Object.defineProperty(HTMLInputElement.prototype, 'tagName', { get: () => 'DIV' }) : null)
  await page.evaluate(() => {
    const i = document.createElement('input')
    i.id = 'typing'
    document.body.append(i)
  })
  await page.focus('#typing')
  await page.keyboard.type('c')
  const mode = await page.evaluate(() => window.__billard.mode())
  assert(mode === 'top', `camera switched while typing: ${mode}`)
  // and outside a field the key still works
  await page.evaluate(() => document.activeElement.blur())
  await page.keyboard.press('c')
  assert((await page.evaluate(() => window.__billard.mode())) !== 'top', 'key C no longer switches the camera')
})

await check('back/forward cache: the environment freed on pagehide comes back on pageshow', 'no environment', async (ctx) => {
  // broken: the page never hears pageshow
  const { page } = await open(ctx, 'table=pool&cam=top&q=medium', COUNTER ? () => window.addEventListener('pageshow', (e) => e.stopImmediatePropagation(), true) : null)
  await page.waitForFunction(() => window.__scene.environment !== null, null, { timeout: 10_000 })
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })))
  assert(await page.evaluate(() => window.__scene.environment === null), 'pagehide did not free the environment')
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  await page.waitForFunction(() => window.__scene.environment !== null, null, { timeout: 10_000 }).catch(() => {
    throw new Error('no environment after pageshow')
  })
})


// --- 5. the game around the table (step 5 / task 5) ---------------------------------------------------------------
const game = (page) => page.evaluate(() => window.__billard.game())
const activePlayer = (g) => g.hud?.players?.findIndex((p) => p.active)
await check('menu: without ?table the start menu opens, "Play" starts a game with the scoreboard', 'menu did not start', async (ctx) => {
  // broken: clicks on the Play button never arrive
  const { page, errors } = await open(ctx, '', COUNTER ? () => document.addEventListener('click', (e) => e.target?.closest?.('#menu-play') && e.stopImmediatePropagation(), true) : null, false)
  let g = await game(page)
  assert(g.menu && g.modals.length === 1, `no start menu: ${JSON.stringify(g)}`)
  assert(await page.evaluate(() => document.activeElement?.id === 'menu-play'), 'the Play button does not have the focus')
  await page.click('label:has(#menu-game-snooker)')
  await page.waitForFunction(() => window.__billard.state().kind === 'snooker', null, { timeout: 20_000 })
  await page.fill('#name-0', 'Ada')
  await page.click('#menu-play')
  await page.waitForTimeout(400)
  g = await game(page)
  assert(!g.menu && g.modals.length === 0 && g.kind === 'snooker' && g.mode === 'match', `menu did not start a game: ${JSON.stringify(g)}`)
  assert(g.hud?.players?.[0]?.name === 'Ada' && g.hud.players[0].active, `menu did not start with the names: ${JSON.stringify(g.hud)}`)
  assert(await page.evaluate(() => !document.getElementById('scoreboard').hidden), 'menu did not start: no scoreboard')
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
})

await check('decision dialog after a real foul (snooker, the cue ball hits the brown first): focus on the first option, Escape does nothing, Tab + Enter chooses', 'decision not keyboard', async (ctx) => {
  // broken: the dialog cannot take the focus
  const { page } = await open(ctx, 'table=snooker&cam=top', COUNTER ? (() => { const f = HTMLElement.prototype.focus; window.addEventListener('DOMContentLoaded', () => { HTMLElement.prototype.focus = function () { if (!this.closest?.('#modal-root .decide')) f.call(this) } }) }) : null, false)
  // the prepared foul: from the D straight onto the brown (a red is on) — the wrong ball first
  await page.evaluate(() => {
    const brown = window.__billard.state().balls.find((b) => b.id === 18)
    return window.__billard.aim({ place: { x: brown.x - 0.15, y: brown.y }, dir: { x: 1, y: 0 } })
  })
  await page.waitForFunction(() => window.__billard.state().settled && window.__billard.state().phase === 'aim', null, { timeout: 10_000 })
  const shooter = activePlayer(await game(page))
  await pullStroke(page, 0.1)
  await page.waitForFunction(() => window.__billard.state().shots === 1, null, { timeout: 20_000 })
  await page.waitForFunction(() => document.querySelector('#modal-root .decide'), null, { timeout: 30_000 }).catch(async () => {
    const g0 = await game(page)
    throw new Error(`the foul brought up no decision dialog ${JSON.stringify(g0)}`)
  })
  const options = await page.evaluate(() => [...document.querySelectorAll('#modal-root .decide [data-option]')].map((b) => b.dataset.option))
  let g = await game(page)
  console.log(`  foul ${JSON.stringify(g.banner)}; options ${JSON.stringify(options)}; decider ${activePlayer(g)} (shooter ${shooter})`)
  assert(options.includes('putBack') && options.length >= 2, `the foul offered no put-back: ${JSON.stringify(options)}`)
  assert(activePlayer(g) === 1 - shooter, `the offender decides, not the opponent (${activePlayer(g)})`)
  const focused = () => page.evaluate(() => document.activeElement?.dataset?.option ?? document.activeElement?.tagName)
  assert((await focused()) === options[0], `decision not keyboard: focus on ${await focused()}`)
  await page.keyboard.press('Escape')
  assert(await page.evaluate(() => !!document.querySelector('#modal-root .decide')), 'decision not keyboard: Escape closed the decision')
  // Tab to put-back, Enter chooses it
  for (let i = 0; i < options.indexOf('putBack'); i++) await page.keyboard.press('Tab')
  assert((await focused()) === 'putBack', `decision not keyboard: Tab went to ${await focused()}`)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(200)
  g = await game(page)
  assert(g.phase !== 'decide' && g.modals.length === 0, `decision not keyboard: still deciding ${JSON.stringify(g)}`)
  // putBack: the offender plays again
  assert(activePlayer(g) === shooter, 'decision not keyboard: putBack did not hand the table back to the offender')
})

await check('switching the game without a reload keeps GPU memory flat', 'memory grew', async (ctx) => {
  const { page } = await open(ctx, 'table=pool&cam=top&q=medium')
  await page.evaluate(() => (window.__noReload = true))
  if (COUNTER) {
    // broken: geometries and textures are never freed
    await page.evaluate(() => {
      const protos = new Set()
      window.__scene.traverse((o) => {
        for (const x of [o.geometry, ...(Array.isArray(o.material) ? o.material : [o.material]), o.material?.map]) {
          if (!x) continue
          let p = Object.getPrototypeOf(x)
          while (p && !Object.prototype.hasOwnProperty.call(p, 'dispose')) p = Object.getPrototypeOf(p)
          if (p) protos.add(p)
        }
      })
      for (const p of protos) p.dispose = function () {}
    })
  }
  const settle = async (kind) => {
    await page.waitForFunction((k) => window.__billard.state().kind === k && window.__billard.state().ready && !window.__quality.pending(), kind, { timeout: 30_000 })
    await page.waitForTimeout(700)
    return page.evaluate(() => window.__quality.memory())
  }
  const m0 = await settle('8ball')
  const seen = []
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => window.__billard.setGame('snooker', 'match'))
    seen.push(await settle('snooker'))
    await page.evaluate(() => window.__billard.setGame('8ball', 'match'))
    seen.push(await settle('8ball'))
  }
  const m1 = seen[seen.length - 1]
  console.log(`  memory pool ${JSON.stringify(m0)} → after 2 round trips ${JSON.stringify(m1)}; snooker ${JSON.stringify(seen[0])}`)
  assert(await page.evaluate(() => window.__noReload === true), 'the page reloaded')
  assert(m1.geometries <= m0.geometries + 2 && m1.textures <= m0.textures + 2, `memory grew: ${JSON.stringify(m0)} → ${JSON.stringify(m1)}`)
  assert(seen[0].geometries !== m0.geometries || seen[0].textures !== m0.textures, `memory grew check measured nothing: snooker ${JSON.stringify(seen[0])}`)
})

if (!COUNTER) await check('room graphics: a live location change keeps the frame and GPU resources', 'room switch leaked', async (ctx) => {
  const { page, errors } = await open(ctx, 'table=pool&cam=top&q=high')
  const locations = { club: 'club-fireplace', miami: 'miami-skyline', dive: 'jukebox-body' }
  const memory = () => page.evaluate(() => window.__quality.memory())
  // the furniture and the room's own reflections belong to the picture that is compared
  const furnished = () => page.waitForFunction(() => {
    let done = false
    window.__scene.traverse((o) => { if (o.name === 'room' && o.userData.env) done = true })
    return done
  }, null, { timeout: 30_000 })
  await furnished()
  await page.waitForTimeout(700)
  const initial = await memory()
  const before = await state(page)
  await page.evaluate(() => window.__billard.flow.settings())
  for (const location of ['miami', 'dive', 'club', 'miami', 'dive', 'club']) {
    await page.evaluate((loc) => document.querySelector(`input[value="${loc}"]`).click(), location)
    await page.waitForFunction(([name, loc]) => {
      const scene = window.__scene
      return !!scene.getObjectByName(name) && (loc !== 'club' || !scene.getObjectByName('jukebox-body'))
    }, [locations[location], location], { timeout: 30_000 })
    await page.waitForTimeout(250)
  }
  await furnished()
  await page.waitForTimeout(700)
  const last = await memory()
  const after = await state(page)
  assert(JSON.stringify(before.balls) === JSON.stringify(after.balls) && before.shots === after.shots, 'the room switch changed the frame')
  assert(last.geometries <= initial.geometries + 2 && last.textures <= initial.textures + 2,
    `room switch leaked: ${JSON.stringify(initial)} → ${JSON.stringify(last)}`)
  assert(errors.length === 0, errors.join(' | '))
})

await check('game over: "Play again" starts afresh — no balls, playback or result of the old game', 'restart left remnants', async (ctx) => {
  // broken: the restart button's click never arrives
  const { page } = await open(ctx, 'table=pool&cam=top', COUNTER ? () => document.addEventListener('click', (e) => e.target?.closest?.('#over-again') && e.stopImmediatePropagation(), true) : null)
  await page.waitForFunction(() => window.__billard.state().settled)
  await pullStroke(page, 0.35)
  await page.waitForFunction(() => window.__billard.state().shots === 1, null, { timeout: 20_000 })
  await page.waitForFunction(() => !window.__billard.state().playing, null, { timeout: 20_000 })
  await page.evaluate(() => window.__billard.flow.over(1))
  await page.waitForSelector('#over-again', { timeout: 5000 })
  await page.click('#over-again')
  await page.waitForTimeout(300)
  const s = await state(page)
  const g = await game(page)
  assert(s.shots === 0 && !s.playing && g.phase === 'place' && g.hud && !g.hud.over && g.modals.length === 0, `restart left remnants: ${JSON.stringify({ shots: s.shots, playing: s.playing, phase: g.phase, over: g.hud?.over, modals: g.modals })}`)
  assert(s.balls.filter((b) => b.potted && b.id !== 0).length === 0, `restart left remnants: potted balls ${JSON.stringify(s.balls.filter((b) => b.potted))}`)
})

await check('8-ball call from the aim camera: top view, six hotspots inside the window, a tap calls, back to aim, the stroke carries the call', 'hotspot off screen', async (ctx) => {
  const { page } = await open(ctx, 'table=pool', tapWorker)
  await page.waitForFunction(() => window.__billard.state().settledMode === 'aim', null, { timeout: 10_000 })
  await page.evaluate(() => window.__billard.flow.rules({ phase: 'groups', groups: ['solids', 'stripes'], ballInHand: 'none' }, [1, 2, 3, 4, 5, 6, 7]))
  await page.waitForFunction(() => window.__billard.state().settledMode === 'top', null, { timeout: 10_000 }).catch(() => {
    throw new Error('the call did not switch to the top view')
  })
  // broken: the hotspots are pushed out of the window
  if (COUNTER) await page.addStyleTag({ content: '#pocket-spots{transform:translateX(3000px)}' })
  await page.waitForTimeout(200)
  const spots = await page.evaluate(() => [...document.querySelectorAll('.pocket-spot')].map((b) => { const r = b.getBoundingClientRect(); return { n: b.textContent, x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width } }))
  const vw = await page.evaluate(() => [innerWidth, innerHeight])
  assert(spots.length === 6, `${spots.length} hotspots instead of 6`)
  for (const p of spots) assert(p.x >= 0 && p.r <= vw[0] && p.y >= 0 && p.b <= vw[1] && p.w >= 44, `hotspot off screen ${JSON.stringify(p)} in ${vw}`)
  const three = spots.find((p) => p.n === '3')
  await page.mouse.click((three.x + three.r) / 2, (three.y + three.b) / 2)
  await page.waitForTimeout(200)
  const g = await game(page)
  assert(g.call !== null && g.phase !== 'call', `the tap did not call: ${JSON.stringify(g)}`)
  assert(await page.evaluate(() => document.getElementById('pocket-spots').classList.contains('off')), 'hotspots still up after the call')
  await page.waitForFunction(() => window.__billard.state().settledMode === 'aim', null, { timeout: 10_000 }).catch(() => {
    throw new Error('the camera did not go back to aim after the call')
  })
  // the stroke with the called pocket: the game layer gets the call with it
  await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 10_000 })
  await pullStroke(page, 0.3)
  await page.waitForFunction(() => window.__billard.state().shots === 1, null, { timeout: 20_000 }).catch(() => {
    throw new Error('no stroke after the call')
  })
  const [sent] = await page.evaluate(() => window.__sent)
  assert(sent?.input?.call === g.call, `the stroke did not carry the call: sent ${JSON.stringify(sent?.input)}, called ${g.call}`)
})

// --- 5. cameras in play, zoom, replay (step 5 / task 6) -----------------------------------------------------------------
await check('ultra: switching to top and tv, a stroke and its replay compile no new shader program (warmed up front)', 'first-sight compile', async (ctx) => {
  // broken: the warm-up is switched off (debug &warm=0), programs compile on the frame they are first seen
  const { page } = await open(ctx, `table=pool&q=ultra${COUNTER ? '&warm=0' : ''}`)
  await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 10_000 })
  if (!COUNTER) await page.waitForFunction(() => window.__billard.state().warmed, null, { timeout: 20_000 })
  await page.waitForTimeout(500)
  const programs = () => page.evaluate(() => window.__quality.programsList())
  const p0 = await programs()
  const added = async (when) => {
    const now = await programs()
    const fresh = now.filter((k) => !p0.includes(k)).map((k) => k.slice(0, 40))
    assert(fresh.length === 0, `first-sight compile: ${fresh.length} new program(s) ${when}: ${JSON.stringify(fresh)}`)
  }
  await camera(page, 'top')
  await camera(page, 'tv')
  await added('at the switch to top / tv')
  await camera(page, 'aim')
  await pullStroke(page, 0.3)
  await page.waitForFunction(() => window.__billard.state().shots === 1, null, { timeout: 20_000 })
  await page.waitForFunction(() => !window.__billard.state().playing, null, { timeout: 30_000 })
  await page.keyboard.press('r')
  await page.waitForTimeout(2500)
  await added('during the stroke and its replay')
})

await check('replay: key R replays the last stroke from the tv camera, any key skips it, the game is unchanged', 'replay broken', async (ctx) => {
  // broken: key R never reaches the page
  const { page } = await open(ctx, 'table=pool', COUNTER ? () => window.addEventListener('keydown', (e) => (e.key === 'r' || e.key === 'R') && e.stopImmediatePropagation(), true) : null)
  await page.waitForFunction(() => window.__billard.state().settled)
  assert(!(await state(page)).canReplay, 'replay broken: a replay is offered before any stroke')
  await pullStroke(page, 0.25)
  await page.waitForFunction(() => window.__billard.state().shots === 1, null, { timeout: 20_000 })
  // the chosen aim camera stays during the stroke (it rises behind it)
  assert((await page.evaluate(() => window.__billard.mode())) === 'aim', 'replay broken: the stroke switched away from the chosen aim camera')
  await page.waitForFunction(() => !window.__billard.state().playing, null, { timeout: 30_000 })
  await page.waitForTimeout(300)
  const rest = await state(page)
  const game0 = JSON.stringify(await game(page))
  assert(rest.canReplay, 'replay broken: no replay offered after the stroke')
  assert(await page.evaluate(() => getComputedStyle(document.getElementById('replay-btn')).visibility === 'visible'), 'replay broken: the replay button is not shown')
  await page.keyboard.press('r')
  await page.waitForTimeout(400)
  const during = await state(page)
  assert(during.replaying, 'replay broken: key R started no replay')
  assert((await page.evaluate(() => window.__billard.mode())) === 'tv', 'replay broken: the replay is not shown from the tv camera')
  assert(!during.aim?.cueVisible, 'replay broken: the cue can be aimed during the replay')
  assert(await page.evaluate(() => document.getElementById('replay-badge').classList.contains('on')), 'replay broken: no replay badge')
  const moved = during.balls.some((b) => { const o = rest.balls.find((q) => q.id === b.id); return Math.hypot(b.x - o.x, b.y - o.y) > 0.01 })
  assert(moved, 'replay broken: the replay shows the rest position, not the stroke')
  // any key skips (and does nothing else: C would switch the camera)
  await page.keyboard.press('c')
  await page.waitForTimeout(200)
  const after = await state(page)
  assert(!after.replaying, 'replay broken: a key did not skip the replay')
  assert((await page.evaluate(() => window.__billard.mode())) === 'aim', 'replay broken: not back on the chosen camera after the replay (or C cycled it)')
  assert(JSON.stringify(after.balls) === JSON.stringify(rest.balls), 'replay broken: the balls are not where they were before the replay')
  assert(JSON.stringify(await game(page)) === game0, 'replay broken: the game changed during the replay')
  assert(after.shots === 1, `replay broken: the replay counted as a stroke (${after.shots})`)
  // a tap on the camera button and on the menu button during a replay skips it and does nothing else
  for (const btn of ['#cam-btn', '#menu-btn']) {
    await page.keyboard.press('r')
    await page.waitForTimeout(400)
    assert((await state(page)).replaying, `replay broken: no second replay before tapping ${btn}`)
    await page.click(btn)
    await page.waitForTimeout(300)
    const g = await game(page)
    assert(!(await state(page)).replaying, `replay broken: tapping ${btn} did not skip the replay`)
    assert((await page.evaluate(() => window.__billard.mode())) === 'aim', `replay broken: tapping ${btn} during the replay also cycled the camera`)
    assert(!g.modals?.length && !g.menu, `replay broken: tapping ${btn} during the replay also opened ${JSON.stringify(g.modals)}`)
  }
})

await check('replay after a scratch: the replayed cue ball moves (not frozen at the ball-in-hand suggestion)', 'scratch hidden', async (ctx) => {
  // broken: the ball-in-hand preview is also applied during the replay (debug &replaypreview=1)
  const { page } = await open(ctx, `table=pool${COUNTER ? '&replaypreview=1' : ''}`, null, false)
  await page.evaluate(() => window.__billard.setGame('8ball', 'training'))
  await page.waitForFunction(() => window.__billard.game().mode === 'training' && window.__billard.state().ready, null, { timeout: 20_000 })
  // the cue ball 60 cm (along the diagonal) off the far-left corner, struck straight into it: a scratch
  const ok = await page.evaluate(() => window.__billard.aim({ place: { x: -1.27 + 0.6, y: -0.635 + 0.6 }, dir: { x: -Math.SQRT1_2, y: -Math.SQRT1_2 }, a: 0, b: 0 }))
  assert(ok, 'could not place the cue ball for the scratch')
  await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 10_000 })
  assert(await page.evaluate(() => window.__billard.shoot(0.1)), 'the scratch stroke was refused')
  await page.waitForFunction(() => window.__billard.state().shots === 1, null, { timeout: 20_000 })
  await page.waitForFunction(() => !window.__billard.state().playing, null, { timeout: 30_000 })
  await page.waitForTimeout(300)
  const rest = await state(page)
  assert(rest.phase === 'place', `the stroke was no scratch (phase ${rest.phase})`)
  await page.keyboard.press('r')
  const xs = []
  for (let i = 0; i < 12; i++) {
    const s = await state(page)
    if (!s.replaying && i > 0) break
    const b0 = s.balls.find((b) => b.id === 0)
    xs.push(b0.potted ? 'potted' : `${b0.x.toFixed(4)},${b0.y.toFixed(4)}`)
    await page.waitForTimeout(80)
  }
  assert(new Set(xs).size >= 3, `scratch hidden: the replayed cue ball does not move (${JSON.stringify(xs)})`)
})

await check('keys C and G during a stroke change no DOM; the HUD texts follow once the stroke is over', 'DOM changed mid-stroke', async (ctx) => {
  // broken: the HUD rewrites its texts at once, even mid-stroke (debug &hudnow=1)
  const { page } = await open(ctx, `table=pool${COUNTER ? '&hudnow=1' : ''}`)
  await page.waitForFunction(() => window.__billard.state().settled)
  const label = () => page.evaluate(() => document.querySelector('#cam-btn .label').textContent)
  const hint = () => page.evaluate(() => document.getElementById('hint').textContent)
  const label0 = await label()
  const hint0 = await hint()
  await pullStroke(page, 0.3)
  await page.waitForFunction(() => window.__billard.state().shots === 1 && window.__billard.state().playing, null, { timeout: 20_000 })
  await page.evaluate(() => {
    window.__mut = []
    window.__obs = new MutationObserver((list) => {
      for (const m of list) window.__mut.push(`${m.type} ${m.target.id || m.target.parentElement?.id || m.target.nodeName} ${m.attributeName ?? ''}`)
    })
    window.__obs.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true })
  })
  await page.keyboard.press('c')
  await page.keyboard.press('g')
  await page.waitForTimeout(400)
  const s = await page.evaluate(() => ({ playing: window.__billard.state().playing, mut: window.__mut.slice(0, 8) }))
  assert(s.playing, 'the stroke was over before the keys were checked (cannot judge)')
  assert(s.mut.length === 0, `DOM changed mid-stroke after C / G: ${JSON.stringify(s.mut)}`)
  await page.waitForFunction(() => !window.__billard.state().playing, null, { timeout: 30_000 })
  await page.waitForTimeout(300)
  assert((await label()) !== label0, 'the camera label never followed key C after the stroke')
  assert((await hint()) !== hint0, 'the hint never followed key G after the stroke')
})

await check('a new game mid-stroke leaves no stroke pose on the camera', 'stroke pose kept', async (ctx) => {
  // broken: the session's dispose keeps the stroke pose (debug &keepstroke=1)
  const { page } = await open(ctx, `table=pool${COUNTER ? '&keepstroke=1' : ''}`)
  await page.waitForFunction(() => window.__billard.state().settled)
  await pullStroke(page, 0.3)
  await page.waitForFunction(() => window.__billard.state().shots === 1 && window.__billard.state().stroking, null, { timeout: 20_000 })
  // the game is restarted while the balls still roll (pause menu → new game)
  await page.evaluate(() => window.__billard.setGame('8ball', 'match'))
  await page.waitForTimeout(300)
  const s = await state(page)
  assert(!s.stroking, 'stroke pose kept: the new game\'s aim camera still holds the old stroke pose')
})

// --- feinschliff task 1: the stroke camera keeps the struck balls in view, holds, then returns --------------------------
/**
 * Logs every frame (rAF): each ball that moved since the frame before, and whether its sim position projects inside
 * the window (`__billard.screenOf`); the rail corners on screen (the camera's pose); strokes so far.
 */
// (a ball flying off the table is not counted: it leaves the table by definition)
const STROKE_LOG = `(() => {
  const log = []; window.__strokeLog = log; let prev = null
  const tick = () => {
    const b = window.__billard; const s = b.state(); const W = innerWidth, H = innerHeight
    // visible = inside the part of the window the HUD leaves free (the rig's safe area), not under the scoreboard / spin panel
    const sf = s.safe || { top: 0, bottom: 0, left: 0, right: 0 }
    const x0 = sf.left * W, x1 = W - sf.right * W, y0 = sf.top * H, y1 = H - sf.bottom * H
    const now = {}; const mov = []
    for (const x of s.balls) { now[x.id] = x; const q = prev && prev[x.id]
      if (q && !x.potted && !q.potted && !x.out && Math.hypot(x.x - q.x, x.y - q.y) > 1e-5) { const p = b.screenOf(x.x, x.y); mov.push([x.id, p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1]) } }
    prev = now
    log.push({ t: performance.now(), shots: s.shots, mov, c: b.cornersOnScreen().corners, think: s.ai ? s.ai.thinkT : 0, playing: s.playing })
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
})()`
/** Per ball: the share of its moving frames (from stroke `from` on) it was on screen (in the HUD-free part); the worst ball; the camera drift (px) in the 0.75 s after the last ball rested. */
async function strokeSeen(page, from) {
  const log = (await page.evaluate(() => window.__strokeLog)).filter((e) => e.shots >= from)
  const per = new Map()
  for (const e of log) for (const [id, on] of e.mov) {
    const r = per.get(id) ?? [0, 0]
    r[0]++
    if (on) r[1]++
    per.set(id, r)
  }
  let worst = { id: null, share: 2, n: 0 }
  for (const [id, [n, k]] of per) if (k / n < worst.share) worst = { id, share: k / n, n }
  let last = -1
  for (let i = 0; i < log.length; i++) if (log[i].mov.length) last = i
  let drift = 0
  if (last >= 0) for (let i = last; i < log.length && log[i].t <= log[last].t + 750; i++)
    for (let k = 0; k < 4; k++) drift = Math.max(drift, Math.hypot(log[i].c[k].x - log[last].c[k].x, log[i].c[k].y - log[last].c[k].y))
  const after = last >= 0 ? log[log.length - 1].t - log[last].t : 0
  if (worst.id === null) worst.share = 1
  return { balls: per.size, worst, drift, after }
}
/**
 * Training, aim camera: two balls set up for a stroke that runs out of the old stroke picture. `long`: ball 1 down the
 * table, the cue ball after it (a box over 60 % of the table: the overview); `cut`: the cue ball glances off ball 2 into
 * a corner (a fitted box).
 */
const SETUPS = {
  long: { keep: { 0: { x: -0.7, y: -0.35 }, 1: { x: -0.4, y: -0.25 } }, dir: { x: 0.95, y: 0.317 }, pull: 0.2 },
  cut: { keep: { 0: { x: -0.2, y: 0.1 }, 2: { x: 0.2, y: 0.0 } }, dir: { x: 0.99, y: -0.08 }, pull: 0.22 },
}
async function longStroke(ctx, which = 'long') {
  const setup = SETUPS[which]
  const { page } = await open(ctx, `table=pool&cam=aim${COUNTER ? '&oldcam=1' : ''}`, null, false)
  await page.evaluate(() => window.__billard.setGame('8ball', 'training'))
  await page.waitForFunction(() => window.__billard.game().mode === 'training' && window.__billard.state().ready, null, { timeout: 20_000 })
  await page.evaluate(({ keep, dir }) => {
    const B = window.__billard
    let k = 0
    for (const b of B.state().balls.filter((b) => !b.potted)) if (!(b.id in keep)) { B.move(b.id, { x: -1.15 + 0.065 * (k % 8), y: -0.58 + 0.065 * Math.floor(k / 8) }); k++ }
    for (const [id, p] of Object.entries(keep)) B.move(Number(id), p)
    B.aim({ dir })
  }, setup)
  await page.waitForFunction(() => window.__billard.state().settledMode === 'aim', null, { timeout: 15_000 })
  await page.evaluate(STROKE_LOG)
  assert(await page.evaluate((p) => window.__billard.shoot(p), setup.pull), `the ${which} stroke was refused`)
  await page.waitForFunction(() => window.__billard.state().shots === 1 && !window.__billard.state().playing, null, { timeout: 30_000 })
  await page.waitForTimeout(1200)
  return page
}
for (const [vp, extra, tag] of [[{ width: 1440, height: 900 }, [], '1440'], [PHONE_VP, PHONE_EXTRA, '390']])
  await check(`aim camera ${tag}: every ball of an own stroke stays on screen in ≥ 95 % of its moving frames`, 'ball off screen', async (ctx) => {
    // broken: the old stroke pose (cue start and first object ball only, debug &oldcam=1)
    for (const which of ['long', 'cut']) {
      const page = await longStroke(ctx, which)
      const r = await strokeSeen(page, 1)
      console.log(`  ${tag} ${which}: ${r.balls} moving balls, worst ball ${r.worst.id} on screen ${(r.worst.share * 100).toFixed(1)} % of ${r.worst.n} frames`)
      assert(r.balls >= 1, `${which}: no ball moved`)
      assert(r.worst.share >= 0.95, `ball off screen (${which}): ball ${r.worst.id} on screen in only ${(r.worst.share * 100).toFixed(1)} % of its moving frames`)
      await page.close()
    }
  }, vp, ...extra)

await check('aim camera: the camera holds still for 0.8 s after the last ball rests, then returns', 'camera moved in the hold', async (ctx) => {
  // broken: the old stroke camera (no hold: the aim pose comes back 0.5 s after the balls rest, debug &oldcam=1)
  const page = await longStroke(ctx)
  const r = await strokeSeen(page, 1)
  console.log(`  drift in the 0.75 s after the last ball rested: ${r.drift.toFixed(2)} px`)
  assert(r.after >= 1500, `the log ended ${r.after} ms after the balls rested`)
  assert(r.drift <= 1, `camera moved in the hold: the table corners moved ${r.drift.toFixed(1)} px within 0.75 s of the last ball resting`)
  // and it does go back to the aim camera afterwards
  await page.waitForFunction(() => window.__billard.state().settledMode === 'aim' && !window.__billard.state().holding, null, { timeout: 15_000 })
}, { width: 1440, height: 900 })

for (const [vp, extra, tag] of [[{ width: 1440, height: 900 }, [], '1440'], [PHONE_VP, PHONE_EXTRA, '390']])
  await check(`aim camera ${tag}: every ball of the computer's stroke stays on screen, and the computer waits for the hold`, 'computer stroke camera', async (ctx) => {
    // broken: the old stroke pose (debug &oldcam=1)
    const { page } = await open(ctx, `table=pool&cam=aim&ai=1${COUNTER ? '&oldcam=1' : ''}`)
    await page.evaluate(STROKE_LOG)
    // a soft break: the computer is on turn next (it re-racks and breaks, or plays on)
    assert(await page.evaluate(() => window.__billard.shoot(0.12)), 'the person\'s break was refused')
    await page.waitForFunction(() => window.__billard.state().shots >= 2, null, { timeout: 60_000 })
    await page.waitForFunction(() => !window.__billard.state().playing, null, { timeout: 30_000 })
    await page.waitForTimeout(1200)
    const r = await strokeSeen(page, 2)
    console.log(`  computer ${tag}: ${r.balls} moving balls, worst ball ${r.worst.id} on screen ${(r.worst.share * 100).toFixed(1)} % of ${r.worst.n} frames`)
    assert(r.balls >= 1, 'the computer\'s stroke moved no ball')
    assert(r.worst.share >= 0.95, `computer stroke camera: ball ${r.worst.id} on screen in only ${(r.worst.share * 100).toFixed(1)} % of its moving frames`)
    // the person's stroke ended in a hold the computer waited for: its think clock (it stands still while the computer
    // waits) starts only after the 0.8 s hold — whatever its search takes
    const log = await page.evaluate(() => window.__strokeLog)
    let rest = -1
    for (let i = 0; i < log.length && log[i].shots < 2; i++) if (log[i].mov.length && log[i].playing) rest = log[i].t
    const starts = log.find((e) => e.t > rest && e.think > 0)
    const gap = starts && rest > 0 ? starts.t - rest : -1
    console.log(`  the computer's think clock started ${gap.toFixed(0)} ms after the balls rested`)
    assert(gap >= 780, `computer stroke camera: the computer's turn started ${gap.toFixed(0)} ms after the balls rested, inside the 0.8 s hold`)
  }, vp, ...extra)

await check('zoom: the mouse wheel zooms the camera on now (clamped), the pull and the stroke still work', 'zoom broken', async (ctx) => {
  // broken: wheel events never reach the table
  const { page } = await open(ctx, 'table=pool&cam=aim', COUNTER ? () => window.addEventListener('wheel', (e) => e.stopImmediatePropagation(), true) : null)
  await page.evaluate(() => window.__billard.aim({ place: 'auto', dir: { x: 1, y: 0 } }))
  await page.waitForFunction(() => window.__billard.state().settledMode === 'aim')
  const d0 = await page.evaluate(() => window.__billard.cameraDistance())
  await page.mouse.move(640, 300)
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -100)
  await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 10_000 })
  const z = (await state(page)).zoom
  const d1 = await page.evaluate(() => window.__billard.cameraDistance())
  assert(z < 0.9 && d1 < 0.9 * d0, `zoom broken: zoom ${z}, distance ${d0.toFixed(2)} → ${d1.toFixed(2)}`)
  for (let i = 0; i < 40; i++) await page.mouse.wheel(0, 400)
  await page.waitForFunction(() => window.__billard.state().settledMode === 'aim', null, { timeout: 10_000 })
  const maxZoom = (await state(page)).zoom
  const maxDistance = await page.evaluate(() => window.__billard.cameraDistance())
  assert(maxZoom === 3.2, `zoom broken: not clamped at 3.2 (${maxZoom})`)
  assert(maxDistance > d0 && maxDistance < d0 * maxZoom, `zoom broken: the camera passed the room limit (${maxDistance} m)`)
  for (let i = 0; i < 20; i++) await page.mouse.wheel(0, -100)
  await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 10_000 })
  const before = await state(page)
  await pullStroke(page, 0.25)
  await page.waitForFunction(() => window.__billard.state().shots === 1, null, { timeout: 20_000 }).catch(() => {
    throw new Error('zoom broken: no stroke with the camera zoomed')
  })
  assert(before.aim.cueVisible, 'zoom broken: the cue is not shown zoomed')
})

await check('sound: no AudioContext before the first gesture; after it the stroke plays voices, sound off silences them', 'no audio after the first gesture', async (ctx) => {
  // broken: the browser has no Web Audio (the sound can then never start)
  const { page } = await open(ctx, 'table=pool', COUNTER ? () => { window.AudioContext = undefined; window.webkitAudioContext = undefined } : null, false)
  await page.waitForFunction(() => window.__billard.state().frames > 10)
  const audio = () => page.evaluate(() => window.__billard.audio.state())
  assert(!(await audio()).unlocked, 'sound: an AudioContext exists before any gesture')
  await page.evaluate(() => window.__billard.state().phase !== 'place' || window.__billard.aim({ place: 'auto' }))
  await page.waitForFunction(() => window.__billard.state().settled)
  // the first gesture is the pull on the cue ball and its release (a direct ?table= start): the context must not be made
  // during the pull or the stroke, but once the balls rest
  await pullStroke(page, 0.3)
  assert(!(await audio()).unlocked, 'sound: the context was made during the first stroke')
  await page.waitForFunction(() => window.__billard.state().shots === 1 && !window.__billard.state().playing && window.__billard.state().settled, null, { timeout: 30_000 })
  await page.waitForFunction(() => window.__billard.audio.state().unlocked, null, { timeout: 5000 }).catch(() => {
    throw new Error('no audio after the first gesture: the context was not made after the first stroke (the pull was the only gesture)')
  })
  const a = await audio()
  assert(a.unlocked && a.context === 'running', `no audio after the first gesture: ${JSON.stringify(a)}`)
  await page.evaluate(() => window.__billard.state().phase !== 'place' || window.__billard.aim({ place: 'auto' }))
  await page.waitForFunction(() => window.__billard.state().settled)
  await pullStroke(page, 0.3)
  await page.waitForFunction(() => window.__billard.audio.state().voices > 0, null, { timeout: 5000 }).catch(() => {
    throw new Error('sound: the stroke played no voice')
  })
  await page.waitForFunction(() => !window.__billard.state().playing, null, { timeout: 30_000 })
  await page.evaluate(() => window.__billard.flow.sound(false))
  await page.waitForTimeout(300)
  const off = await audio()
  assert(off.silent && off.master < 0.01, `sound: switching the sound off did not silence it: ${JSON.stringify(off)}`)
})

// --- background sounds (the room murmur and the glass clinks) can be switched off in the settings ------------------------
// Broken (--counter): `&ambkeep=1`, the page ignores the setting, the room keeps playing.
await check('background sounds: the settings segment switches the room off (gain 0) while the ball voices still play; disabled with the sound off', 'ambience:', async (ctx) => {
  const { page } = await open(ctx, `table=pool${COUNTER ? '&ambkeep=1' : ''}`, null, false)
  await page.waitForFunction(() => window.__billard.state().frames > 10)
  await page.evaluate(() => window.__billard.state().phase !== 'place' || window.__billard.aim({ place: 'auto' }))
  await page.waitForFunction(() => window.__billard.state().settled)
  await pullStroke(page, 0.3) // the first gesture: the context is made once the balls rest
  await page.waitForFunction(() => window.__billard.state().shots === 1 && !window.__billard.state().playing && window.__billard.state().settled, null, { timeout: 30_000 })
  await page.waitForFunction(() => window.__billard.audio.state().unlocked, null, { timeout: 5000 })
  const audio = () => page.evaluate(() => window.__billard.audio.state())
  const on = await audio()
  assert(on.ambience === true && on.room > 0.9, `ambience: the room is not up by default: ${JSON.stringify(on)}`)
  await page.evaluate(() => window.__billard.flow.settings())
  const row = page.locator('#settings-ambience')
  assert((await row.count()) === 1, 'ambience: the settings dialog has no „Hintergrundgeräusche“ segment')
  // directly under the sound segment
  const order = await page.evaluate(() => [...document.querySelectorAll('.settings fieldset')].map((f) => f.id || f.querySelector('legend')?.textContent))
  const soundAt = order.findIndex((x) => /^(Sound|Ton)$/.test(x))
  assert(soundAt >= 0 && order[soundAt + 1] === 'settings-ambience', `ambience: not directly under the sound segment: ${JSON.stringify(order)}`)
  await row.locator('label').nth(1).click() // „Off“
  await page.waitForTimeout(500)
  const off = await audio()
  assert(off.ambience === false && off.room < 0.01, `ambience: switching it off left the room playing: ${JSON.stringify(off)}`)
  assert(await page.evaluate(() => JSON.parse(localStorage.getItem('billard-settings')).ambience === false), 'ambience: the choice is not saved')
  await page.evaluate(() => (document.querySelector('#settings-done'))?.click())
  // a stroke: ball voices still play with the room off
  await page.evaluate(() => window.__billard.state().phase !== 'place' || window.__billard.aim({ place: 'auto' }))
  await page.waitForFunction(() => window.__billard.state().settled)
  await pullStroke(page, 0.3)
  await page.waitForFunction(() => window.__billard.audio.state().voices > 0, null, { timeout: 5000 }).catch(() => {
    throw new Error('ambience: with the background sounds off the stroke played no voice')
  })
  assert((await audio()).room < 0.01, 'ambience: the room came back during the stroke')
  await page.waitForFunction(() => !window.__billard.state().playing, null, { timeout: 30_000 })
  // sound off: the segment is disabled, like the volume slider
  await page.evaluate(() => window.__billard.flow.settings())
  await page.evaluate(() => window.__billard.flow.sound(false))
  const disabled = await page.evaluate(() => [...document.querySelectorAll('#settings-ambience input')].map((i) => i.disabled))
  assert(disabled.length === 2 && disabled.every(Boolean), `ambience: the segment is not disabled while the sound is off: ${JSON.stringify(disabled)}`)
  await page.evaluate(() => window.__billard.flow.sound(true))
  // back on: the room fades in again
  await page.evaluate(() => document.querySelector('#settings-ambience label:first-child input')?.click())
  await page.waitForTimeout(500)
  const back = await audio()
  assert(back.ambience === true && back.room > 0.9, `ambience: switching it on did not bring the room back: ${JSON.stringify(back)}`)
})

// Broken (--counter): the recordings are not served (assets/amb aborted), the page falls back to the synthetic room.
await check('background sounds: the recorded bar room (assets/amb) loads after the first gesture and its glass clinks are ready', 'recorded room:', async (ctx) => {
  if (COUNTER) await ctx.route('**/assets/amb/**', (r) => r.abort())
  const { page } = await open(ctx, 'table=pool', null, false)
  await page.waitForFunction(() => window.__billard.state().frames > 10)
  await page.evaluate(() => window.__billard.state().phase !== 'place' || window.__billard.aim({ place: 'auto' }))
  await page.waitForFunction(() => window.__billard.state().settled)
  await pullStroke(page, 0.3)
  await page.waitForFunction(() => window.__billard.audio.state().unlocked, null, { timeout: 30_000 })
  const ok = await page.waitForFunction(() => window.__billard.audio.state().recorded && window.__billard.audio.state().clinks, null, { timeout: 15_000 }).then(() => true, () => false)
  assert(ok, `recorded room: not loaded ${JSON.stringify(await page.evaluate(() => window.__billard.audio.state()))}`)
})

// the hits (cue tip, ball, cushion, pockets) are recordings once the bank has loaded after the first gesture, and a
// stroke plays them through the voice limit. Broken (--counter): assets/hit not served — every hit stays synthesized.
await check('game sounds: the recorded hits (assets/hit) load after the first gesture and a stroke plays them', 'recorded hits:', async (ctx) => {
  if (COUNTER) await ctx.route('**/assets/hit/**', (r) => r.abort())
  const { page } = await open(ctx, 'table=pool', null, false)
  await page.waitForFunction(() => window.__billard.state().frames > 10)
  await page.evaluate(() => window.__billard.state().phase !== 'place' || window.__billard.aim({ place: 'auto' }))
  await page.waitForFunction(() => window.__billard.state().settled)
  await pullStroke(page, 0.3)
  await page.waitForFunction(() => window.__billard.audio.state().unlocked, null, { timeout: 30_000 })
  const ok = await page.waitForFunction(() => ['cue', 'ball', 'cushion', 'pocket', 'pocketSnooker'].every((k) => window.__billard.audio.state().hits.includes(k)), null, { timeout: 15_000 }).then(() => true, () => false)
  assert(ok, `recorded hits: not loaded ${JSON.stringify(await page.evaluate(() => window.__billard.audio.state()))}`)
})

await check('background sounds (390×844, touch): the segment has targets of at least 44 px and stays inside the dialog', 'ambience layout:', async (ctx) => {
  const { page } = await open(ctx, 'table=pool', COUNTER ? () => document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = '#settings-ambience .seg span{min-height:24px!important}'; document.head.append(st) }) : null, false)
  await page.waitForFunction(() => window.__billard.state().frames > 10)
  await page.evaluate(() => window.__billard.flow.settings())
  await page.waitForTimeout(900) // the dialog's entrance scales it
  const r = await page.evaluate(() => {
    const row = document.querySelector('#settings-ambience')
    const d = document.querySelector('.settings-dialog')?.getBoundingClientRect()
    const labels = [...(row?.querySelectorAll('label') ?? [])].map((l) => l.getBoundingClientRect())
    return { sizes: labels.map((l) => [l.width, l.height]), n: labels.length, small: labels.filter((l) => l.width < 44 || l.height < 44).length, out: labels.filter((l) => !d || l.left < d.left - 0.5 || l.right > d.right + 0.5).length, sw: document.documentElement.scrollWidth, w: innerWidth }
  })
  assert(r.n === 2, `ambience layout: ${r.n} options`)
  assert(r.small === 0, `ambience layout: ${r.small} targets under 44 px ${JSON.stringify(r.sizes)}`)
  assert(r.out === 0 && r.sw <= r.w, `ambience layout: outside the dialog or the page overflows: ${JSON.stringify(r)}`)
}, PHONE_VP, ...PHONE_EXTRA)

await check('sound: a Space pull in progress holds the context back until it is released and the stroke is over', 'no audio after the first gesture', async (ctx) => {
  // broken: no Web Audio at all (the context never comes)
  const { page } = await open(ctx, 'table=pool', COUNTER ? () => { window.AudioContext = undefined; window.webkitAudioContext = undefined } : null, false)
  await page.waitForFunction(() => window.__billard.state().frames > 10)
  await page.evaluate(() => window.__billard.state().phase !== 'place' || window.__billard.aim({ place: 'auto' }))
  await page.waitForFunction(() => window.__billard.state().settled)
  await page.keyboard.down('Space')
  await page.waitForTimeout(500)
  assert(!(await page.evaluate(() => window.__billard.audio.state().unlocked)), 'sound: the context was made during a key pull')
  await page.keyboard.up('Space')
  await page.waitForFunction(() => window.__billard.state().shots === 1 && !window.__billard.state().playing && window.__billard.state().settled, null, { timeout: 30_000 })
  await page.waitForFunction(() => window.__billard.audio.state().unlocked, null, { timeout: 5000 }).catch(() => {
    throw new Error('no audio after the first gesture: the key pull left the context unmade')
  })
})

// --- 6. play flow end to end (step 5 / task 8) ----------------------------------------------------------------------

await check('menu → 8-ball for two → break by the pull gesture: balls move, then the player the rules name is at the table', 'wrong player at the table', async (ctx) => {
  // broken: the page gets the game layer's answer with the turn swapped
  const { page } = await open(ctx, '', COUNTER ? workerTap(true) : tapWorker, false)
  let g = await game(page)
  assert(g.menu, `no start menu: ${JSON.stringify(g)}`)
  await page.click('label:has(#menu-game-8ball)')
  await page.click('label:has(#menu-mode-match)')
  await page.fill('#name-0', 'Ada')
  await page.fill('#name-1', 'Bo')
  await page.click('#menu-play')
  await page.waitForTimeout(300)
  g = await game(page)
  assert(!g.menu && g.kind === '8ball' && g.mode === 'match' && g.hud.players.map((p) => p.name).join() === 'Ada,Bo', `the menu did not start 8-ball for two: ${JSON.stringify(g)}`)
  await page.evaluate(() => window.__billard.aim({ place: 'auto' }))
  await page.waitForFunction(() => window.__billard.state().settled && window.__billard.state().phase === 'aim', null, { timeout: 10_000 })
  const before = await state(page)
  await pullStroke(page, 0.35)
  await page.waitForFunction(() => window.__billard.state().shots === 1, null, { timeout: 20_000 })
  await page.waitForFunction(() => !window.__billard.state().playing, null, { timeout: 30_000 })
  await page.waitForTimeout(300)
  const after = await state(page)
  assert(moved(before, after).length >= 8, `the break moved only ${moved(before, after).length} balls`)
  const [sent] = await page.evaluate(() => window.__sent)
  const [ans] = await page.evaluate(() => window.__answers)
  assert(sent && ans, `no stroke through the worker: ${JSON.stringify({ sent, ans })}`)
  const expected = ans.continues ? sent.turn : 1 - sent.turn
  g = await game(page)
  console.log(`  break: turn ${sent.turn} → ${ans.turn} (continues ${ans.continues}, foul ${ans.foul}, phase ${ans.phase}); scoreboard shows ${activePlayer(g)}`)
  assert(ans.turn === expected, `the game layer's turn ${ans.turn} contradicts its verdict (continues ${ans.continues}, before ${sent.turn})`)
  assert(activePlayer(g) === ans.turn, `wrong player at the table: the scoreboard shows ${activePlayer(g)}, the rules say ${ans.turn}`)
})

await check('ball in hand: placing by dragging on the cloth, a spot outside the kitchen is refused', 'placement broken', async (ctx) => {
  // broken: pointer presses never reach the canvas
  const { page } = await open(ctx, 'table=pool', COUNTER ? () => window.addEventListener('pointerdown', (e) => e.stopImmediatePropagation(), true) : null, false)
  await page.waitForFunction(() => window.__billard.state().phase === 'place' && window.__billard.state().settledMode === 'top', null, { timeout: 10_000 })
  const at = (x, y) => page.evaluate(([x, y]) => window.__billard.screenOf(x, y), [x, y])
  const drag = async (from, to) => {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8)
  }
  // a drag into the kitchen, on to the far half of the table: refused (red ring, still placing)
  await drag(await at(-0.9, 0.2), await at(0.1, 0.3))
  const red = await page.evaluate(() => window.__billard.marker())
  await page.mouse.up()
  await page.waitForTimeout(150)
  let s = await state(page)
  assert(red?.state === 'bad', `placement broken: no red ring over a spot outside the kitchen (${JSON.stringify(red)})`)
  assert(s.phase === 'place', `placement broken: a spot outside the kitchen was taken (phase ${s.phase})`)
  // a drag inside the kitchen: taken where it was let go
  await drag(await at(-0.95, -0.25), await at(-0.85, 0.15))
  await page.mouse.up()
  await page.waitForTimeout(150)
  s = await state(page)
  const cue = s.balls.find((b) => b.id === 0)
  assert(s.phase !== 'place' && !cue.potted && Math.hypot(cue.x + 0.85, cue.y - 0.15) < 0.01, `placement broken: the drag did not place the cue ball (phase ${s.phase}, cue ${JSON.stringify(cue)})`)
})

// --- ball in hand: never in the air, and movable again until the stroke (round 2 / task 6) ----------------------------
/**
 * Two players: the breaker jumps the cue ball off the table (it leaves 30+ cm above the cloth), the opponent accepts
 * the table with Enter and has ball in hand. Returns once the place phase rests in the top view.
 */
async function scratchInTheAir(page) {
  await jumpOff(page)
  const lost = (await state(page)).balls.find((b) => b.id === 0)
  assert(lost.potted && lost.z > 0.1, `the cue ball was not lost in the air (${JSON.stringify(lost)})`)
  await page.waitForFunction(() => window.__billard.state().phase === 'decide' && window.__billard.game().modals.length > 0, null, { timeout: 10_000 })
  await page.waitForTimeout(500)
  await page.keyboard.press('Enter') // the first option: play on / accept the table
  await page.waitForFunction(() => window.__billard.state().phase === 'place' && window.__billard.state().settledMode === 'top', null, { timeout: 15_000 })
}
/** Jumps the cue ball off the table (from its suggested spot when in hand) and waits until the balls rest. */
async function jumpOff(page) {
  const n = (await state(page)).shots
  const place = (await state(page)).phase === 'place' ? 'auto' : undefined
  assert(await page.evaluate((place) => window.__billard.aim({ place, dir: { x: 0, y: 1 }, elev: 1.2, a: 0, b: 0 }), place), 'could not aim the jump')
  await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 10_000 })
  assert(await page.evaluate(() => window.__billard.shoot(0.35)), 'the jump stroke was refused')
  await page.waitForFunction((n) => window.__billard.state().shots === n + 1 && !window.__billard.state().playing, n, { timeout: 30_000 })
}
const at = (page, x, y) => page.evaluate(([x, y]) => window.__billard.screenOf(x, y), [x, y])
/** A mouse drag from screen point `from` to `to` in 8 steps; `hold` ms still before moving (a long press). */
async function mouseDrag(page, from, to, hold = 0) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  if (hold) await page.waitForTimeout(hold)
  for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8)
  await page.mouse.up()
  await page.waitForTimeout(250)
}
/** The same with one finger (touch events through CDP: real touches, not mouse emulation). */
async function touchDrag(page, from, to, hold = 0) {
  const cdp = await page.context().newCDPSession(page)
  const pt = (p) => [{ x: p.x, y: p.y, id: 1 }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(from) })
  if (hold) await page.waitForTimeout(hold)
  for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt({ x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8 }) })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForTimeout(250)
}
await check('touch (390): pulling the cue ball back and letting go strikes; a resting second finger makes the pull fine, never zooms; pushing back cancels', 'second finger did not make the pull fine', async (ctx) => {
  // counter: every pointer reads as a mouse (no fine finger, the second press ignored)
  const init = COUNTER ? () => Object.defineProperty(PointerEvent.prototype, 'pointerType', { get: () => 'mouse' }) : null
  const { page } = await open(ctx, 'table=pool', init)
  const cdp = await ctx.newCDPSession(page)
  const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: touchPoints.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), id: p.id, radiusX: 6, radiusY: 6, force: 1 })) })
  const s = await state(page)
  const { back, pxPerM } = s.aim
  const along = (m) => ({ x: s.cue.x + back.x * pxPerM * m, y: s.cue.y + back.y * pxPerM * m, id: 1 })
  const pullOf = async () => (await state(page)).aim.pull
  // pushed back to the ball before letting go: no stroke
  await touch('touchStart', along(0))
  for (let i = 1; i <= 6; i++) await touch('touchMove', along(0.01 * i))
  assert((await pullOf()) > 0.04, 'touch on the cue ball does not pull')
  for (let i = 5; i >= 0; i--) await touch('touchMove', along(0.01 * i))
  await touch('touchEnd')
  await page.waitForTimeout(300)
  assert((await state(page)).shots === 0 && (await state(page)).phase === 'aim', 'pushing back to the ball did not cancel')
  // a real pull, a resting second finger, the pull goes on
  const zoom0 = (await state(page)).zoom
  const rest = { x: 40, y: 140, id: 2 }
  await touch('touchStart', along(0))
  for (let i = 1; i <= 10; i++) await touch('touchMove', along(0.01 * i))
  const p1 = await pullOf()
  await touch('touchStart', along(0.1), rest)
  for (let i = 1; i <= 10; i++) await touch('touchMove', along(0.1 + 0.01 * i), rest)
  const p2 = await pullOf()
  assert(p2 > p1 && p2 - p1 < 0.25 * 0.1, `second finger did not make the pull fine (${p1.toFixed(3)} → ${p2.toFixed(3)})`)
  assert((await state(page)).zoom === zoom0, 'a resting finger plus a pulling finger zoomed')
  await touch('touchEnd', rest) // the listed point is the one lifted
  for (let i = 1; i <= 5; i++) await touch('touchMove', along(0.2 + 0.01 * i))
  const p3 = await pullOf()
  assert(p3 - p2 > 0.03, `lifting the second finger did not give normal speed back (${p2.toFixed(3)} → ${p3.toFixed(3)})`)
  await touch('touchEnd')
  await page.waitForFunction(() => window.__billard.state().shots === 1, null, { timeout: 8000 })
}, PHONE_VP, ...PHONE_EXTRA)

const cueNow = async (page) => (await state(page)).balls.find((b) => b.id === 0)
/** The replace button's centre if it is shown, else null. */
const replaceBtn = (page) => page.evaluate(() => {
  const b = document.getElementById('replace-btn')
  const r = b.getBoundingClientRect()
  return getComputedStyle(b).visibility === 'visible' && getComputedStyle(b).display !== 'none' && !b.closest('.off') && r.width > 0 ? { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height } : null
})

await check('ball in hand after the cue ball jumped off the table: placed, it rests on the cloth (drawn at z = 0) in the aim and tv cameras', 'cue ball floats', async (ctx) => {
  // broken: the placed cue ball keeps the height it was lost at (debug &floatcue=1)
  const { page } = await open(ctx, `table=pool${COUNTER ? '&floatcue=1' : ''}`, null, false)
  await scratchInTheAir(page)
  await mouseDrag(page, await at(page, -0.695, 0), await at(page, -0.9, 0.05))
  const s = await state(page)
  assert(s.phase === 'aim', `the drag did not place the cue ball (phase ${s.phase})`)
  await page.waitForFunction(() => window.__billard.state().settledMode === 'aim', null, { timeout: 10_000 })
  for (const cam of ['aim', 'tv']) {
    if (cam === 'tv') await camera(page, 'tv')
    const cue = await cueNow(page)
    const mesh = await page.evaluate(() => window.__billard.meshSim(0))
    await page.screenshot({ path: `temp/place/e2e-placed-${cam}${COUNTER ? '-counter' : ''}.png` }).catch(() => {})
    assert(Math.abs(cue.z) < 1e-9 && mesh.visible && Math.abs(mesh.z) < 1e-4 && Math.hypot(mesh.x - cue.x, mesh.y - cue.y) < 1e-4, `${cam}: cue ball floats — snapshot z ${cue.z.toFixed(3)} m, drawn at z ${mesh.z.toFixed(3)} m`)
  }
})

await check('ball in hand (1440, mouse): the placed cue ball is moved again and again until the stroke — long-press drag, M + arrows + Enter, the button; the stroke starts from the last spot', 'cannot move it again', async (ctx) => {
  // broken: a placed cue ball cannot be picked up again (debug &norepick=1)
  const { page } = await open(ctx, `table=pool${COUNTER ? '&norepick=1' : ''}`, tapWorker, false, BASE)
  await scratchInTheAir(page)
  await mouseDrag(page, await at(page, -0.695, 0), await at(page, -0.9, 0.05))
  assert((await state(page)).phase === 'aim', 'the first drag did not place the cue ball')
  await page.waitForFunction(() => window.__billard.state().settledMode === 'aim', null, { timeout: 10_000 })
  // twice: a long press on the cue ball picks it up, the drag moves it (in the aim camera)
  for (const y of [0.15, -0.1]) {
    const before = await cueNow(page)
    await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 10_000 })
    const from = (await state(page)).cue
    await mouseDrag(page, from, await at(page, -0.95, y), 800)
    const after = await cueNow(page)
    const s = await state(page)
    assert(s.shots === 1, `cannot move it again: the long press struck instead (${s.shots} strokes)`)
    assert(s.phase === 'aim' && Math.hypot(after.x - before.x, after.y - before.y) > 0.03, `cannot move it again: a long-press drag left the cue ball at ${JSON.stringify(before)} (now ${JSON.stringify(after)}, phase ${s.phase})`)
  }
  // twice: key M picks it up where it lies, the arrows move it, Enter puts it
  for (let i = 0; i < 2; i++) {
    const before = await cueNow(page)
    await page.keyboard.press('m')
    await page.waitForTimeout(100)
    const ph = (await state(page)).phase
    assert(ph === 'place', `cannot move it again: key M left the phase at ${ph}`)
    for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(150)
    const after = await cueNow(page)
    assert((await state(page)).phase === 'aim' && after.x > before.x + 0.005 && Math.abs(after.y - before.y) < 1e-9, `cannot move it again: M + arrows + Enter moved it from ${JSON.stringify(before)} to ${JSON.stringify(after)}`)
  }
  // twice: the button takes it back into the hand (it waits where it lay), Enter puts it
  for (let i = 0; i < 2; i++) {
    const b = await replaceBtn(page)
    assert(b, 'cannot move it again: no "Move cue ball" button after placing')
    const before = await cueNow(page)
    await page.mouse.click(b.x, b.y)
    await page.waitForTimeout(150)
    const mk = await page.evaluate(() => window.__billard.marker())
    assert((await state(page)).phase === 'place' && mk && Math.hypot(mk.p.x - before.x, mk.p.y - before.y) < 1e-9, `cannot move it again: the button did not pick it up where it lay (${JSON.stringify(mk)})`)
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(150)
  }
  // the stroke: from the last spot
  const last = await cueNow(page)
  await page.waitForFunction(() => window.__billard.state().phase === 'aim' && window.__billard.state().settled, null, { timeout: 10_000 })
  await pullStroke(page, 0.2)
  await page.waitForFunction(() => window.__billard.state().shots === 2, null, { timeout: 20_000 })
  const sent = await page.evaluate(() => window.__sent.at(-1))
  assert(sent?.input?.place && Math.hypot(sent.input.place.x - last.x, sent.input.place.y - last.y) < 1e-9, `the stroke did not start from the last spot: sent ${JSON.stringify(sent?.input?.place)}, shown ${JSON.stringify(last)}`)
}, { width: 1440, height: 900 })

await check('ball in hand (390×844, touch, snooker D): the placed cue ball is moved again by a long-press drag and by the button, any number of times', 'cannot move it again (touch)', async (ctx) => {
  const { page } = await open(ctx, `table=snooker${COUNTER ? '&norepick=1' : ''}`, null, false)
  await scratchInTheAir(page)
  await touchDrag(page, await at(page, -1.1675, 0.08), await at(page, -1.15, 0.12))
  assert((await state(page)).phase === 'aim', 'the first touch drag did not place the cue ball in the D')
  await page.waitForFunction(() => window.__billard.state().settledMode === 'aim' && window.__billard.state().settled, null, { timeout: 10_000 })
  for (const y of [0.0, 0.16]) {
    const before = await cueNow(page)
    await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 10_000 })
    const from = (await state(page)).cue
    // a short sideways drag in the aim camera: the ball stays inside the D
    await touchDrag(page, from, { x: from.x + (y === 0 ? -20 : 20), y: from.y }, 800)
    const after = await cueNow(page)
    const s = await state(page)
    assert(s.shots === 1 && Math.hypot(after.x - before.x, after.y - before.y) > 0.01, `cannot move it again (touch): a long-press drag left the cue ball at ${JSON.stringify(before)} (now ${JSON.stringify(after)}, phase ${s.phase}, ${s.shots} strokes)`)
    assert(s.phase === 'aim', `cannot move it again (touch): the long-press drag did not put it down (phase ${s.phase})`)
  }
  for (let i = 0; i < 2; i++) {
    const b = await replaceBtn(page)
    assert(b && b.w >= 44 && b.h >= 44, `cannot move it again (touch): no ≥ 44 px "Move cue ball" button (${JSON.stringify(b)})`)
    await page.touchscreen.tap(b.x, b.y)
    await page.waitForFunction(() => window.__billard.state().phase === 'place' && window.__billard.state().settledMode === 'top', null, { timeout: 10_000 })
    const mk = await page.evaluate(() => window.__billard.marker())
    const goal = { x: -1.12, y: -0.05 + 0.1 * i }
    await touchDrag(page, await at(page, mk.p.x, mk.p.y), await at(page, goal.x, goal.y))
    const c = await cueNow(page)
    assert((await state(page)).phase === 'aim' && Math.hypot(c.x - goal.x, c.y - goal.y) < 0.03, `cannot move it again (touch): after the button the drag did not place it at ${JSON.stringify(goal)} (${JSON.stringify(c)})`)
  }
}, PHONE_VP, ...PHONE_EXTRA)

await check('8-ball call with ball in hand: a drag on the placed cue ball moves it at once (the call waits)', 'not movable during the call', async (ctx) => {
  const { page } = await open(ctx, `table=pool${COUNTER ? '&norepick=1' : ''}`, null, false)
  await page.evaluate(() => window.__billard.flow.rules({ phase: 'groups', groups: ['solids', 'stripes'], ballInHand: 'anywhere' }, [1, 2, 3, 4, 5, 6, 7]))
  assert(await page.evaluate(() => window.__billard.aim({ place: { x: -0.8, y: 0 } })), 'could not place the cue ball')
  await page.waitForFunction(() => window.__billard.state().phase === 'call' && window.__billard.state().settledMode === 'top', null, { timeout: 10_000 })
  await mouseDrag(page, await at(page, -0.8, 0), await at(page, -0.6, 0.2))
  const c = await cueNow(page)
  // (the camera and its framing hold still while the picked-up ball is dragged: it lands where it was let go)
  assert((await state(page)).phase === 'call' && Math.hypot(c.x + 0.6, c.y - 0.2) < 0.01, `not movable during the call: the cue ball is at ${JSON.stringify(c)} (phase ${(await state(page)).phase})`)
  assert(await replaceBtn(page), 'not movable during the call: no "Move cue ball" button')
})

await check("ball in hand of the computer (placed, thinking): no „Ball neu setzen“ button, key M and a long press on the cue ball change nothing", 'the computer\'s ball was picked up', async (ctx) => {
  // the computer's search never answers: it stays on turn, thinking, with its placed cue ball on the table
  const silence = () => {
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (msg, ...rest) {
      if (msg && typeof msg === 'object' && 'level' in msg && 'seed' in msg) return
      return post.call(this, msg, ...rest)
    }
  }
  // broken: `&repicklocked=1` lets the person pick up a placed cue ball during the computer's turn
  const { page } = await open(ctx, `table=pool&ai=3${COUNTER ? '&repicklocked=1' : ''}`, silence, false)
  await page.evaluate(() => window.__billard.flow.rules({ phase: 'open', ballInHand: 'anywhere', turn: 1 }))
  await page.waitForFunction(() => window.__billard.state().ai?.active && window.__billard.state().phase === 'place', null, { timeout: 5000 })
  // as the computer would: its cue ball placed, its turn still on
  assert(await page.evaluate(() => window.__billard.aim({ place: { x: -0.6, y: 0.1 } })), 'could not place the computer\'s cue ball')
  await page.waitForFunction(() => window.__billard.state().phase === 'aim' && window.__billard.state().settled && window.__billard.state().ai?.active, null, { timeout: 10_000 })
  const before = await cueNow(page)
  const touched = []
  if (await replaceBtn(page)) touched.push('button shown')
  await page.keyboard.press('m')
  await page.waitForTimeout(200)
  let s = await state(page)
  let c = await cueNow(page)
  if (s.phase !== 'aim' || c.x !== before.x || c.y !== before.y) touched.push(`M (phase ${s.phase})`)
  if (s.phase === 'place') await page.keyboard.press('Enter')
  await page.waitForTimeout(200)
  const now = await cueNow(page)
  const from = await at(page, now.x, now.y)
  await mouseDrag(page, from, { x: from.x + 60, y: from.y + 20 }, 800)
  s = await state(page)
  c = await cueNow(page)
  if (s.phase !== 'aim' || c.x !== now.x || c.y !== now.y) touched.push(`long press (cue ${c.x.toFixed(3)},${c.y.toFixed(3)}, phase ${s.phase})`)
  assert(s.shots === 0 && s.ai?.active, `the computer is no longer on turn (${s.shots} strokes, ${JSON.stringify(s.ai)})`)
  assert(touched.length === 0, `the computer's ball was picked up: ${touched.join(', ')}`)
})

await check('move-the-cue-ball pill 390: compact like the hint, never at the break, shown in the first two own ball-in-hand situations only', 'pill at the break', async (ctx) => {
  // broken: `&repickpill=1` shows it on every ball in hand, the break placement too
  const { page } = await open(ctx, `table=pool${COUNTER ? '&repickpill=1' : ''}`, null, false)
  const pill = () => page.evaluate(() => {
    const el = document.getElementById('repick-hint')
    const r = el.getBoundingClientRect()
    const h = document.getElementById('hint').getBoundingClientRect()
    return { vis: el.hidden || r.height === 0 ? 'hidden' : getComputedStyle(el).visibility, w: r.width, h: r.height, top: r.top, bottom: r.bottom, left: r.left, right: r.right, hintH: h.height, text: el.textContent, prompt: document.getElementById('prompt').classList.contains('off') ? '' : document.getElementById('prompt').textContent, state: window.__billard.state().hint.repick }
  })
  // the break placement: ball in hand in the kitchen, placed, still movable — no pill
  await page.evaluate(() => window.__billard.aim({ place: 'auto' }))
  await page.waitForFunction(() => window.__billard.state().phase === 'aim' && window.__billard.state().settled, null, { timeout: 10_000 })
  await page.waitForTimeout(300)
  const brk = await pill()
  assert(brk.vis !== 'visible' && !brk.state.on && brk.state.seen === 0, `pill at the break: ${JSON.stringify(brk)}`)
  const seen = []
  for (let k = 1; k <= 3; k++) {
    // a scratch (the cue ball off the table): the next player has ball in hand
    if (k === 1) await scratchInTheAir(page)
    else await jumpOff(page)
    await page.waitForFunction(() => window.__billard.state().phase === 'place', null, { timeout: 15_000 })
    await page.evaluate(() => window.__billard.aim({ place: 'auto' }))
    await page.waitForFunction(() => window.__billard.state().phase === 'aim' && window.__billard.state().settled, null, { timeout: 10_000 })
    await page.waitForTimeout(300)
    const p = await pill()
    seen.push(p.state.on)
    if (k === 1) {
      await page.screenshot({ path: `temp/place/repick-pill-390${COUNTER ? '-counter' : ''}.png` }).catch(() => {})
      assert(p.vis === 'visible' && /lang drücken|Hold the cue/.test(p.text), `no pill in the first own ball-in-hand situation: ${JSON.stringify(p)}`)
      assert(p.h <= 30 && p.left >= 0 && p.right <= 390 && p.w <= 390 * 0.9, `the pill is not one compact line: ${p.w.toFixed(0)}×${p.h.toFixed(0)} px`)
      assert(!/lang drücken|Hold the cue/.test(p.prompt), `the prompt box still says it: ${p.prompt}`)
    }
  }
  assert(seen[0] && seen[1] && !seen[2], `pill shown in situations ${JSON.stringify(seen)} (expected the first two only)`)
  assert((await page.evaluate(() => localStorage.getItem('billard-repick-seen'))) === '2', 'the count is not stored')
}, PHONE_VP, ...PHONE_EXTRA)

await check('training: a stroke, then "Undo" puts the balls back where they were', 'training undo broken', async (ctx) => {
  // broken: clicks on the undo button never arrive
  const { page } = await open(ctx, 'table=pool', COUNTER ? () => document.addEventListener('click', (e) => e.target?.closest?.('#undo-btn') && e.stopImmediatePropagation(), true) : null, false)
  await page.evaluate(() => window.__billard.setGame('8ball', 'training'))
  await page.waitForFunction(() => window.__billard.game().mode === 'training' && window.__billard.state().ready, null, { timeout: 20_000 })
  await page.evaluate(() => window.__billard.state().phase !== 'place' || window.__billard.aim({ place: 'auto' }))
  await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 10_000 })
  const before = await state(page)
  assert(!(await game(page)).undoable, 'training undo broken: undo offered before any stroke')
  await pullStroke(page, 0.35)
  await page.waitForFunction(() => window.__billard.state().shots === 1, null, { timeout: 20_000 })
  await page.waitForFunction(() => !window.__billard.state().playing, null, { timeout: 30_000 })
  await page.waitForTimeout(300)
  const after = await state(page)
  assert(moved(before, after).length >= 8, `the training break moved only ${moved(before, after).length} balls`)
  assert((await game(page)).undoable, 'training undo broken: no undo after the stroke')
  await page.click('#undo-btn')
  await page.waitForTimeout(300)
  const back = await state(page)
  const off = back.balls.map((b) => { const o = before.balls.find((q) => q.id === b.id); return Math.hypot(b.x - o.x, b.y - o.y) + (b.potted !== o.potted ? 1 : 0) })
  assert(Math.max(...off) < 1e-6, `training undo broken: the balls are not back (largest offset ${Math.max(...off)})`)
})

await check('snooker: the nomination bar appears when a colour is on (not on a red), a tap nominates', 'nomination bar not shown', async (ctx) => {
  const { page } = await open(ctx, 'table=snooker')
  // broken: the bar is never shown
  if (COUNTER) await page.addStyleTag({ content: '#prompt .nominate{display:none !important}' })
  const bar = () => page.evaluate(() => { const e = document.querySelector('#prompt .nominate'); return !!e && !e.classList.contains('gone') && e.getClientRects().length > 0 && getComputedStyle(document.getElementById('prompt')).visibility === 'visible' && [...e.querySelectorAll('button.nom')].filter((b) => b.getClientRects().length > 0).length })
  assert(!(await bar()), 'a nomination bar is shown while a red is on')
  await page.evaluate(() => window.__billard.flow.rules({ on: 'colour', ballInHand: 'none' }))
  await page.waitForTimeout(300)
  const n = await bar()
  assert(n === 6, `nomination bar not shown with a colour on (${n} buttons)`)
  await page.click('#prompt .nominate button.nom[data-ball="21"]')
  await page.waitForTimeout(200)
  assert((await game(page)).nomination === 21, `the tap did not nominate the black: ${(await game(page)).nomination}`)
})

// The touch targets are measured as a phone sees them: coarse pointer (touch), 390×844 held upright.
await check('390×844 phone: start menu (also online), lobby and scoreboard stay inside the window, touch targets at least 44 px', 'portrait:', async (ctx) => {
  // the game server serves the page here: the online menu opens a real room for the lobby
  const { page } = await open(ctx, '', null, false, await gameServer())
  // broken: the Play button shrinks below a finger
  if (COUNTER) await page.addStyleTag({ content: '#menu-play{min-height:0 !important;height:24px !important;padding:0 !important}' })
  const measure = (sel) => page.evaluate((sel) => {
    const w = document.documentElement.clientWidth
    const h = document.documentElement.clientHeight
    const els = [...document.querySelectorAll(sel)].filter((e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility === 'visible')
    const small = els.filter((e) => e.matches('button, a, input[type=text], label:has(input[type=radio])')).map((e) => ({ e: e.id || e.textContent.trim().slice(0, 20), r: e.getBoundingClientRect() })).filter(({ r }) => r.width < 44 || r.height < 44).map(({ e, r }) => `${e} ${r.width.toFixed(0)}×${r.height.toFixed(0)}`)
    const rects = els.map((e) => e.getBoundingClientRect())
    return { n: els.length, small, page: document.documentElement.scrollWidth - w, right: Math.max(...rects.map((r) => r.right)) - w, left: -Math.min(...rects.map((r) => r.left)), bottom: Math.max(...rects.map((r) => r.bottom)) - h }
  }, sel)
  // against the computer: the strength segment is measured too (and the person's name field)
  await page.click('label:has(#menu-mode-ai)')
  await page.waitForTimeout(200)
  const m = await measure('#modal-root, #modal-root *')
  assert(m.n > 5, `portrait: the menu is not there (${m.n} elements)`)
  assert(await page.evaluate(() => [0, 1, 2, 3].every((l) => document.getElementById(`menu-level-${l}`)?.closest('label')?.getClientRects().length > 0)), 'portrait: the strength segment is not shown')
  assert(m.small.length === 0, `portrait: menu touch targets under 44 px: ${m.small.join(', ')}`)
  assert(m.page <= 0 && m.right <= 0.5 && m.left <= 0.5, `portrait: the menu runs out of the window ${JSON.stringify(m)}`)
  // online: the room choice, then „Beitreten“ with its code field
  await page.click('label:has(#menu-mode-online)')
  await page.click('label:has(#menu-room-join)')
  await page.waitForTimeout(200)
  const mo = await measure('#modal-root, #modal-root *')
  assert(await page.evaluate(() => !!document.getElementById('room-code')?.getClientRects().length && !!document.getElementById('menu-room-create')?.closest('label')?.getClientRects().length), 'portrait: the online menu does not show the room choice and the code field')
  assert(mo.small.length === 0, `portrait: online menu touch targets under 44 px: ${mo.small.join(', ')}`)
  assert(mo.page <= 0 && mo.right <= 0.5 && mo.left <= 0.5, `portrait: the online menu runs out of the window ${JSON.stringify(mo)}`)
  // „Raum erstellen“: the lobby with the code, the link and its buttons
  await page.click('label:has(#menu-room-create)')
  await page.click('#menu-play')
  await page.waitForSelector('#lobby-copy', { timeout: 10_000 })
  await page.waitForTimeout(400)
  const lo = await measure('#modal-root, #modal-root *')
  assert(lo.small.length === 0, `portrait: lobby touch targets under 44 px: ${lo.small.join(', ')}`)
  assert(lo.page <= 0 && lo.right <= 0.5 && lo.left <= 0.5 && lo.bottom <= 0.5, `portrait: the lobby runs out of the window ${JSON.stringify(lo)}`)
  await page.click('#lobby-cancel')
  await page.waitForFunction(() => window.__billard.game().menu && !!document.getElementById('menu-play'), null, { timeout: 10_000 })
  await page.click('label:has(#menu-mode-ai)')
  await page.click('#menu-play')
  await page.waitForTimeout(400)
  const h = await measure('#hud, #hud *, #prompt, #prompt *, #actions, #actions *, #spin-ui, #spin-ui *')
  assert(h.small.length === 0, `portrait: touch targets under 44 px on the table: ${h.small.join(', ')}`)
  assert(h.page <= 0 && h.right <= 0.5 && h.left <= 0.5 && h.bottom <= 0.5, `portrait: the scoreboard runs out of the window ${JSON.stringify(h)}`)
}, { width: 390, height: 844 }, { hasTouch: true, isMobile: true, deviceScaleFactor: 2 })

// --- spin and elevation: the ↺ reset, the honest elevation display, own values per player ---------------------------
/** The person's spin and elevation now (degrees of the shown and the wished elevation). */
const aimNow = (page) => page.evaluate(() => {
  const a = window.__billard.state().aim
  const d = (s) => Math.round(Math.asin(Math.min(1, Math.max(0, s))) * 180 / Math.PI)
  return { a: a.a, b: a.b, elev: a.elev, wish: a.wish, deg: d(a.elev), wishDeg: d(a.wish), minDeg: d(a.min), owner: a.owner }
})
const DEFAULT_ELEV = 0.087
// on the pool break the cue ball sits in the kitchen frozen to the long rail: aimed away from it (−y) the cue has to
// clear the rail behind (lifted), aimed into it (+y) the cue lies over the table again (the wish comes back)
const RAIL_SPOT = { x: -0.9, y: 1.27 / 2 - 0.028575 - 0.0005 }
const AWAY = { x: 0, y: -1 }
const INTO = { x: 0, y: 1 }

// Broken (--counter): a capture listener swallows the click on the ↺ button.
await check('spin panel: the ↺ button resets spin and elevation', 'the reset button did not reset', async (ctx) => {
  const swallow = () => window.addEventListener('click', (e) => e.target?.closest?.('#spin-reset') && e.stopImmediatePropagation(), true)
  const { page } = await open(ctx, 'table=pool&cam=aim', COUNTER ? swallow : null)
  await page.evaluate(() => window.__billard.aim({ a: 0.3, b: -0.2, elev: 0.3 }))
  const before = await aimNow(page)
  assert(Math.abs(before.a - 0.3) < 1e-9 && Math.abs(before.wish - 0.3) < 1e-9, `setup: spin/elevation not set ${JSON.stringify(before)}`)
  const label = await page.getAttribute('#spin-reset', 'aria-label')
  assert(label === 'Reset spin and elevation' || label === 'Effet und Neigung zurücksetzen', `reset button label: ${label}`)
  await page.click('#spin-reset')
  await page.waitForTimeout(100)
  const after = await aimNow(page)
  assert(after.a === 0 && after.b === 0 && Math.abs(after.wish - DEFAULT_ELEV) < 1e-9, `the reset button did not reset: ${JSON.stringify(after)}`)
  assert((await page.textContent('#spin-ui output')) === '5°', `the label after the reset: ${await page.textContent('#spin-ui output')}`)
})

// Broken (--counter): a capture listener swallows key 0.
await check('spin panel: key 0 resets spin and elevation', 'key 0 did not reset', async (ctx) => {
  const swallow = () => window.addEventListener('keydown', (e) => (e.code === 'Digit0' || e.code === 'Numpad0') && e.stopImmediatePropagation(), true)
  const { page } = await open(ctx, 'table=pool&cam=aim', COUNTER ? swallow : null)
  await page.evaluate(() => window.__billard.aim({ a: -0.25, b: 0.3, elev: 0.4 }))
  await page.keyboard.press('0') // a short tap
  await page.waitForTimeout(150)
  const after = await aimNow(page)
  assert(after.a === 0 && after.b === 0 && Math.abs(after.wish - DEFAULT_ELEV) < 1e-9, `key 0 did not reset: ${JSON.stringify(after)}`)
})

// the slider has the focus, the wish is 10°; the cue at the rail lifts it, aimed back over the table it returns: the
// thumb, the label and the stroke's elevation are the same number all along. Broken (--counter): `&stickythumb=1`.
await check('spin panel: thumb = label = stroke elevation after a lift at the rail and the return', 'thumb, label and stroke disagree', async (ctx) => {
  const { page } = await open(ctx, `table=pool&cam=aim${COUNTER ? '&stickythumb=1' : ''}`, null, false)
  await page.evaluate((p) => window.__billard.aim({ place: p, dir: { x: 0, y: -1 } }), RAIL_SPOT)
  // the panel shows one frame after the placement (a hidden slider cannot take the focus)
  await page.waitForFunction(() => !document.getElementById('spin-ui').classList.contains('off'))
  await page.evaluate(() => {
    const r = document.getElementById('elev')
    r.focus()
    r.value = '10'
    r.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const read = async () => ({ ...(await aimNow(page)), thumb: Number(await page.inputValue('#elev')), label: await page.textContent('#spin-ui output') })
  const at = []
  for (const dir of [AWAY, INTO]) {
    await page.evaluate((d) => window.__billard.aim({ dir: d }), dir)
    await page.waitForTimeout(150)
    at.push(await read())
  }
  const [lift, back] = at
  assert(lift.wishDeg === 10 && lift.minDeg > 12 && lift.deg === lift.minDeg, `setup: the rail does not lift the cue ${JSON.stringify(lift)}`)
  assert(back.deg === 10, `setup: the elevation did not return to the wish ${JSON.stringify(back)}`)
  assert(await page.evaluate(() => document.activeElement?.id === 'elev'), 'setup: the slider lost the focus')
  for (const r of at) assert(r.thumb === r.deg && r.label === `${r.deg}°`, `thumb, label and stroke disagree: thumb ${r.thumb}, label ${r.label}, stroke ${r.deg}°`)
})

// ↑ while the cue is lifted at the rail changes the wish (from 10°), not the lift: aimed back over the table the cue
// shows a little more than 10°, far below the lift. Broken (--counter): `&elevfromshown=1` steps from the lift.
await check('spin panel: ↑ steps from the wished elevation, not from the lift', 'ArrowUp stepped from the lift', async (ctx) => {
  const { page } = await open(ctx, `table=pool&cam=aim${COUNTER ? '&elevfromshown=1' : ''}`, null, false)
  await page.evaluate((p) => window.__billard.aim({ place: p, dir: { x: 0, y: -1 }, elev: Math.sin(10 * Math.PI / 180) }), RAIL_SPOT)
  await page.waitForTimeout(100)
  const lift = await aimNow(page)
  assert(lift.minDeg > 16 && lift.wishDeg === 10, `setup: the rail does not lift the cue ${JSON.stringify(lift)}`)
  await page.keyboard.down('ArrowUp')
  await page.waitForTimeout(120)
  await page.keyboard.up('ArrowUp')
  const up = await aimNow(page)
  await page.evaluate((d) => window.__billard.aim({ dir: d }), INTO)
  await page.waitForTimeout(100)
  const back = await aimNow(page)
  assert(up.wishDeg > 10, `setup: ArrowUp did not raise the wish ${JSON.stringify(up)}`)
  assert(back.deg === up.wishDeg && back.deg < lift.minDeg, `ArrowUp stepped from the lift: lifted ${lift.minDeg}°, after ↑ and the return ${back.deg}° (wish ${up.wishDeg}°)`)
})

// hot seat: each of the two people keeps their own spin and elevation; the turn passes back and forth (debug rules
// patch) and each finds their own values again, a reset of one leaves the other alone. Broken (--counter): `&aimshare=1`.
await check('spin panel: hot seat, each player keeps their own spin and elevation', 'the players share their values', async (ctx) => {
  const { page } = await open(ctx, `table=pool${COUNTER ? '&aimshare=1' : ''}`)
  const turn = async (t) => {
    await page.evaluate((t) => window.__billard.flow.rules({ turn: t }), t)
    await page.waitForTimeout(120)
    return aimNow(page)
  }
  await page.evaluate(() => window.__billard.aim({ a: 0.2, b: 0.1, elev: 0.3 }))
  const fresh = await turn(1)
  await page.evaluate(() => window.__billard.aim({ a: -0.3, b: -0.25, elev: 0.45 }))
  const p0 = await turn(0)
  await page.click('#spin-reset')
  const p1 = await turn(1)
  const p0again = await turn(0)
  const got = { fresh, p0, p1, p0again }
  assert(fresh.a === 0 && fresh.b === 0 && Math.abs(fresh.wish - DEFAULT_ELEV) < 1e-9 && p0.a === 0.2 && p0.wish === 0.3
    && p1.a === -0.3 && p1.wish === 0.45 && p0again.a === 0 && Math.abs(p0again.wish - DEFAULT_ELEV) < 1e-9,
  `the players share their values: ${JSON.stringify(got)}`)
})

// the person sets spin and elevation, breaks weakly; the computer aims and strikes with its own values; back on turn
// the person finds their own values again. Broken (--counter): `&aimshare=1`, one set for everyone.
await check("spin panel: the computer's turn leaves the person's spin and elevation unchanged", "the computer's turn changed the person's values", async (ctx) => {
  // the amateur: the professional now often clears the table in one visit (1.8.0 physics), which outlasts the wait
  const { page, errors } = await open(ctx, `table=pool&ai=1${COUNTER ? '&aimshare=1' : ''}`)
  const mine = { a: 0.31, b: -0.22, elev: 0.27 }
  await page.evaluate((m) => window.__billard.aim({ dir: { x: 1, y: 0.02 }, ...m }), mine)
  const before = await aimNow(page)
  assert(before.owner === 'p0', `setup: the person's values are not the person's (${before.owner})`)
  await page.evaluate(() => window.__billard.shoot(0.05))
  await page.waitForFunction(() => window.__billard.state().shots >= 2, null, { timeout: 25_000 }).catch(() => {
    throw new Error('the computer did not strike within 25 s')
  })
  // back with the person (the computer may pot and play on: wait until the person is on turn and the cue is up)
  await page.waitForFunction(() => {
    const s = window.__billard.state()
    return !s.playing && s.ai && !s.ai.active && (s.phase === 'aim' || s.phase === 'place')
  }, null, { timeout: 90_000 }).catch(() => {
    throw new Error('the turn did not come back to the person within 90 s')
  })
  await page.waitForTimeout(300)
  const after = await aimNow(page)
  assert(after.a === before.a && after.b === before.b && after.wish === before.wish,
    `the computer's turn changed the person's values: before ${JSON.stringify(before)}, after ${JSON.stringify(after)}`)
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
})

await check('keyboard alone: from the start menu to a stroke without a mouse', 'keyboard only: no stroke', async (ctx) => {
  // broken: the Space key never reaches the page
  const { page } = await open(ctx, '', COUNTER ? () => window.addEventListener('keydown', (e) => e.code === 'Space' && e.stopImmediatePropagation(), true) : null, false)
  // any pointer event during this check fails it (nothing may need the mouse)
  await page.evaluate(() => { window.__pointer = 0; for (const t of ['pointerdown', 'mousedown', 'click']) addEventListener(t, (e) => e.isTrusted && e.detail !== 0 && window.__pointer++, true) })
  assert(await page.evaluate(() => document.activeElement?.id === 'menu-play'), 'keyboard only: the Play button does not have the focus')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => !window.__billard.game().menu && window.__billard.state().phase === 'place', null, { timeout: 10_000 })
  // ball in hand: Enter takes the suggested spot (arrows would move it)
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => window.__billard.state().phase === 'aim', null, { timeout: 5000 }).catch(() => {
    throw new Error(`keyboard only: Enter did not place the cue ball`)
  })
  await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 10_000 })
  const before = await state(page)
  await page.keyboard.down('Space')
  await page.waitForTimeout(900)
  await page.keyboard.up('Space')
  await page.waitForFunction(() => window.__billard.state().shots === 1, null, { timeout: 5000 }).catch(() => {})
  await page.waitForTimeout(2000)
  const after = await state(page)
  assert(after.shots === 1 && moved(before, after).length >= 2, `keyboard only: no stroke (shots ${after.shots}, ${moved(before, after).length} balls moved)`)
  assert((await page.evaluate(() => window.__pointer)) === 0, 'keyboard only: a pointer event was needed')
})

// --- controller (step: controller / task 2): a scripted standard pad in place of navigator.getGamepads -----------------
/** Init script: one standard pad, `window.__pad = { id, buttons[17] (0/1), axes[4] }`, scripted by the check. */
const padStub = (id) => `(() => {
  window.__pad = { id: ${JSON.stringify(id)}, buttons: new Array(17).fill(0), axes: [0, 0, 0, 0] }
  const snap = () => ({ id: window.__pad.id, index: 0, connected: true, mapping: 'standard', timestamp: performance.now(),
    axes: [...window.__pad.axes], buttons: window.__pad.buttons.map((v) => ({ pressed: v > 0.5, touched: v > 0, value: v })) })
  Object.defineProperty(Navigator.prototype, 'getGamepads', { configurable: true, value: () => [snap(), null, null, null] })
})()`
const PS_ID = 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)'
const XBOX_ID = 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)'
const PAD = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, start: 9, up: 12, down: 13, left: 14, right: 15 }
/** Waits n animation frames (the router reads the pad once per frame). */
const frames = (page, n = 3) => page.evaluate((k) => new Promise((r) => { const f = () => (--k <= 0 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f) }), n)
const padHold = (page, b, on) => page.evaluate(([i, v]) => { window.__pad.buttons[i] = v }, [PAD[b], on ? 1 : 0])
/** One press of a pad button: down for a few frames, then up. */
async function padTap(page, b) {
  await padHold(page, b, true)
  await frames(page)
  await padHold(page, b, false)
  await frames(page)
}
const focusInfo = (page) => page.evaluate(() => {
  const a = document.activeElement
  return a && a !== document.body ? { id: a.id, name: a.name ?? '', type: a.type ?? '', option: a.dataset?.option ?? '', text: a.textContent?.trim().slice(0, 20) ?? '' } : null
})
/** Presses `dir` on the D-pad until `want(focus)` holds (at most `max` presses); returns whether it did. */
async function padSeek(page, dir, want, max = 12) {
  for (let i = 0; i < max; i++) {
    if (want(await focusInfo(page))) return true
    await padTap(page, dir)
  }
  return want(await focusInfo(page))
}

// A whole two-player game start and the change of turn on ONE pad: the start menu by D-pad + A (two players, 8-ball),
// ball in hand by the stick + A, the break with the power pushed up by the stick and an A tap; then the strokes go on
// with the same pad (A taps at the set power) until the other player has struck. Broken (--counter): `&nopad=1`.
await check('controller: one shared pad — menu, ball in hand by stick + A, the break by stick power + A tap, then the other player strikes with it', 'shared pad: the pad did not reach the start menu', async (ctx) => {
  const { page, errors } = await open(ctx, COUNTER ? 'nopad=1' : '', [padStub(PS_ID), tapWorker], false)
  assert((await game(page)).menu, 'no start menu')
  // the game: up until a game radio has the focus, then ←/→ to 8-ball
  const onRadio = (name) => (f) => f?.type === 'radio' && f.name === name
  // up to the opponents, then ← into the other column: the game cards; A chooses, passing over a card does not
  assert(await padSeek(page, 'up', onRadio('menu-mode')) && await padSeek(page, 'left', onRadio('menu-game')), `shared pad: the pad did not reach the start menu (focus ${JSON.stringify(await focusInfo(page))})`)
  const chosen = () => page.evaluate(() => ['menu-game', 'menu-location', 'menu-mode'].map((n) => document.querySelector(`input[name=${n}]:checked`).id).join())
  const had = await chosen()
  assert(await padSeek(page, 'left', (f) => f?.id === 'menu-game-8ball', 4), 'shared pad: 8-ball not reached')
  assert((await chosen()) === had, `shared pad: walking over the cards chose one (${had} → ${await chosen()})`)
  await padTap(page, 'a')
  assert(await page.evaluate(() => document.getElementById('menu-game-8ball').checked), 'shared pad: A did not choose 8-ball')
  assert(await padSeek(page, 'right', onRadio('menu-mode'), 5), `shared pad: no mode radio reached (${JSON.stringify(await focusInfo(page))})`)
  assert(await padSeek(page, 'right', (f) => f?.id === 'menu-mode-match', 3), 'shared pad: „2 Spieler“ not reached')
  await padTap(page, 'a')
  assert(await page.evaluate(() => document.getElementById('menu-mode-match').checked), 'shared pad: A did not choose two players')
  assert(await padSeek(page, 'down', (f) => f?.id === 'menu-play', 16), `shared pad: Play not reached (${JSON.stringify(await focusInfo(page))})`)
  await padTap(page, 'a')
  await page.waitForFunction(() => !window.__billard.game().menu && window.__billard.state().phase === 'place', null, { timeout: 10_000 }).catch(() => {
    throw new Error('shared pad: A on Play did not start')
  })
  let g = await game(page)
  assert(g.kind === '8ball' && g.mode === 'match', `shared pad: not 8-ball for two: ${g.kind} ${g.mode}`)
  // ball in hand: the stick moves the suggested spot, A places it there
  await page.waitForFunction(() => window.__billard.marker(), null, { timeout: 5000 })
  const m0 = await page.evaluate(() => window.__billard.marker().p)
  await page.evaluate(() => { window.__pad.axes[1] = -0.8 })
  await page.waitForTimeout(250)
  await page.evaluate(() => { window.__pad.axes[1] = 0 })
  await frames(page)
  const m1 = await page.evaluate(() => window.__billard.marker().p)
  assert(Math.hypot(m1.x - m0.x, m1.y - m0.y) > 0.02, `shared pad: the stick did not move the cue ball (${JSON.stringify([m0, m1])})`)
  await padTap(page, 'a')
  await page.waitForFunction(() => window.__billard.state().phase === 'aim', null, { timeout: 5000 }).catch(() => {
    throw new Error('shared pad: A did not place the cue ball')
  })
  const placed = (await state(page)).balls.find((b) => b.id === 0)
  assert(Math.hypot(placed.x - m1.x, placed.y - m1.y) < 0.01, `shared pad: placed at ${JSON.stringify(placed)}, not where the stick left it ${JSON.stringify(m1)}`)
  // strokes by holding A until both players have struck (a foul's decision: A takes the first option)
  const strokeBy = new Set()
  for (let k = 0; k < 6 && strokeBy.size < 2; k++) {
    await page.waitForFunction(() => { const s = window.__billard.state(); return s.settled && !s.playing && (s.phase === 'aim' || s.phase === 'place' || s.phase === 'decide' || s.phase === 'call') }, null, { timeout: 30_000 })
    let ph = (await state(page)).phase
    if (ph === 'decide') {
      await page.waitForFunction(() => document.querySelector('#modal-root .decide'), null, { timeout: 5000 })
      await padTap(page, 'a') // focus on the first option …
      await padTap(page, 'a') // … chosen
      continue
    }
    if (ph === 'place') {
      await padTap(page, 'a')
      await page.waitForFunction(() => window.__billard.state().phase !== 'place', null, { timeout: 5000 })
      ph = (await state(page)).phase
    }
    if (ph === 'call') {
      await padTap(page, 'right')
      await padTap(page, 'a')
    }
    await page.waitForFunction(() => window.__billard.state().settled && window.__billard.state().phase === 'aim', null, { timeout: 10_000 })
    const n = (await state(page)).shots
    // the break at full power: the right stick pulled down until the set power reaches 100 % (0.6 s), then let go
    if (k === 0) {
      await page.evaluate(() => { window.__pad.axes[3] = 1 })
      await page.waitForFunction(() => window.__billard.state().aim?.padPull >= 0.3499, null, { timeout: 3000 }).catch(() => {
        throw new Error('shared pad: the right stick did not raise the power to 100 %')
      })
      await page.evaluate(() => { window.__pad.axes[3] = 0 })
      await frames(page)
    } else {
      // every stroke starts at no power: a little for this one
      await page.evaluate(() => { window.__pad.axes[3] = 1 })
      await page.waitForTimeout(150)
      await page.evaluate(() => { window.__pad.axes[3] = 0 })
      await frames(page)
    }
    await padTap(page, 'a')
    await page.waitForFunction((s) => window.__billard.state().shots > s, n, { timeout: 5000 }).catch(() => {
      throw new Error(`shared pad: an A tap made no stroke (stroke ${k + 1})`)
    })
    await page.waitForFunction(() => !window.__billard.state().playing, null, { timeout: 30_000 })
    const sent = await page.evaluate(() => window.__sent)
    strokeBy.add(sent.at(-1).turn)
  }
  await page.waitForTimeout(300)
  g = await game(page)
  const ans = (await page.evaluate(() => window.__answers)).at(-1)
  console.log(`  pad strokes by players ${[...strokeBy].join(',')}; ${(await page.evaluate(() => window.__sent.length))} strokes`)
  assert(strokeBy.size === 2, `shared pad: only player ${[...strokeBy]} struck with the pad`)
  assert(activePlayer(g) === ans.turn, `shared pad: the scoreboard shows ${activePlayer(g)}, the rules ${ans.turn}`)
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
})

// The decision after a real foul by pad: B leaves a non-dismissible decision open, the D-pad walks to „put back“ and A
// chooses it; focus never lands on a hidden button or on one behind the top dialog. Broken: `&nopadfocus=1`.
await check('controller: the foul decision by D-pad + A; B does not dismiss it; focus never hidden or behind the dialog', 'pad decision: focus stuck', async (ctx) => {
  const { page } = await open(ctx, `table=snooker&cam=top${COUNTER ? '&nopadfocus=1' : ''}`, padStub(XBOX_ID), false)
  await page.evaluate(() => {
    const brown = window.__billard.state().balls.find((b) => b.id === 18)
    return window.__billard.aim({ place: { x: brown.x - 0.15, y: brown.y }, dir: { x: 1, y: 0 } })
  })
  await page.waitForFunction(() => window.__billard.state().settled && window.__billard.state().phase === 'aim', null, { timeout: 10_000 })
  const shooter = activePlayer(await game(page))
  await pullStroke(page, 0.1)
  await page.waitForFunction(() => document.querySelector('#modal-root .decide'), null, { timeout: 30_000 })
  // a decoy behind the dialog and a hidden button inside it: the pad must reach neither
  await page.evaluate(() => {
    const out = document.createElement('button')
    out.id = 'decoy-behind'
    out.textContent = 'behind'
    out.style.cssText = 'position:fixed;left:4px;top:50%;z-index:0'
    document.body.append(out)
    const dlg = document.querySelector('#modal-root .decide')
    const hid = document.createElement('button')
    hid.id = 'decoy-hidden'
    hid.textContent = 'hidden'
    hid.style.visibility = 'hidden'
    // right after the first option: down from the first must skip it (a hidden element cannot take the focus, so a
    // router that picked it would leave the focus stuck on the first option)
    dlg.querySelector('[data-option]').after(hid)
  })
  // the same dialog element must stay (a closed decision would be reopened by the flow at once: identity, not presence)
  await page.evaluate(() => { window.__decide = document.querySelector('#modal-root .decide') })
  await padTap(page, 'b')
  await padTap(page, 'start')
  assert(await page.evaluate(() => window.__decide.isConnected), 'pad decision: B closed the decision')
  const first = await focusInfo(page)
  await padTap(page, 'down')
  const second = await focusInfo(page)
  assert(second?.option && second.option !== first?.option, `pad decision: focus stuck at the hidden button (${JSON.stringify([first, second])})`)
  await padTap(page, 'up')
  const seen = []
  for (const d of ['down', 'down', 'down', 'down', 'right', 'up', 'up', 'up', 'up', 'left', 'down']) {
    await padTap(page, d)
    seen.push(await page.evaluate(() => { const a = document.activeElement; return { id: a?.id ?? '', inTop: !!a?.closest?.('#modal-root .decide'), vis: a ? getComputedStyle(a).visibility : '' } }))
  }
  const options = await page.evaluate(() => [...document.querySelectorAll('#modal-root .decide [data-option]')].map((b) => b.dataset.option))
  const got = await padSeek(page, 'down', (f) => f?.option === 'putBack', options.length + 2) || await padSeek(page, 'up', (f) => f?.option === 'putBack', options.length + 2)
  assert(got, `pad decision: focus never reached put-back (${JSON.stringify(await focusInfo(page))})`)
  const bad = seen.filter((s) => s.id.startsWith('decoy') || !s.inTop || s.vis !== 'visible')
  assert(bad.length === 0, `pad decision: focus left the dialog or landed on a hidden button ${JSON.stringify(bad)}`)
  await padTap(page, 'a')
  await page.waitForTimeout(200)
  const g = await game(page)
  assert(g.phase !== 'decide' && !(await page.evaluate(() => !!document.querySelector('#modal-root .decide'))), `pad decision: A did not choose ${JSON.stringify(g.phase)}`)
  assert(activePlayer(g) === shooter, 'pad decision: put-back did not hand the table back to the offender')
  // the A that chose must not have become a pull
  await page.waitForTimeout(300)
  assert((await state(page)).shots === 1, 'pad decision: the A became a stroke')
})

// The 8-ball call by pad. Broken: `&nopadfocus=1`.
await check('controller: the 8-ball call by D-pad + A', 'pad call: no pocket called', async (ctx) => {
  const { page } = await open(ctx, `table=pool${COUNTER ? '&nopadfocus=1' : ''}`, padStub(XBOX_ID))
  await page.waitForFunction(() => window.__billard.state().settledMode === 'aim', null, { timeout: 10_000 })
  await page.evaluate(() => window.__billard.flow.rules({ phase: 'groups', groups: ['solids', 'stripes'], ballInHand: 'none' }, [1, 2, 3, 4, 5, 6, 7]))
  await page.waitForFunction(() => window.__billard.state().settledMode === 'top', null, { timeout: 10_000 })
  await padTap(page, 'right')
  await padTap(page, 'down')
  const f = await page.evaluate(() => document.activeElement?.classList.contains('pocket-spot') ? document.activeElement.textContent : null)
  await padTap(page, 'a')
  await page.waitForTimeout(200)
  const g = await game(page)
  assert(g.call !== null && g.phase !== 'call', `pad call: no pocket called (focus ${f}, ${JSON.stringify({ call: g.call, phase: g.phase })})`)
  assert(!(await state(page)).aim?.pull, 'pad call: the A became a pull')
})

// The snooker nomination: with a colour on, the D-pad's → reaches the bar, A nominates and does not strike.
// Broken: `&nopadfocus=1`.
await check('controller: the snooker nomination by D-pad + A', 'pad nomination: no colour nominated', async (ctx) => {
  const { page } = await open(ctx, `table=snooker${COUNTER ? '&nopadfocus=1' : ''}`, padStub(XBOX_ID))
  await page.evaluate(() => window.__billard.flow.rules({ on: 'colour', ballInHand: 'none' }))
  await page.waitForTimeout(300)
  await padTap(page, 'right')
  await padTap(page, 'right')
  await padTap(page, 'a')
  await page.waitForTimeout(200)
  const g = await game(page)
  assert(g.nomination >= 16 && g.nomination <= 21, `pad nomination: no colour nominated (${g.nomination})`)
  assert((await state(page)).shots === 0, 'pad nomination: the nominating A struck')
})

// The table's own buttons by pad: in training, after a stroke the D-pad's → reaches „Undo“ and A takes the stroke
// back (A is no pull there). Broken: `&nopadfocus=1`.
await check('controller: training — D-pad to „Undo“, A takes the stroke back', 'pad undo: focus never reached Undo', async (ctx) => {
  const { page } = await open(ctx, `table=pool${COUNTER ? '&nopadfocus=1' : ''}`, padStub(XBOX_ID))
  await page.evaluate(() => window.__billard.setGame('8ball', 'training'))
  await page.waitForFunction(() => window.__billard.game().mode === 'training' && window.__billard.state().settled && window.__billard.state().phase === 'aim', null, { timeout: 20_000 })
  const before = await state(page)
  await pullStroke(page, 0.3)
  await page.waitForFunction(() => window.__billard.state().shots === 1, null, { timeout: 20_000 })
  await page.waitForFunction(() => !window.__billard.state().playing && window.__billard.state().settled && !document.getElementById('undo-btn').disabled, null, { timeout: 30_000 })
  const after = await state(page)
  assert(moved(before, after).length >= 1, 'pad undo: the stroke moved nothing')
  assert(await padSeek(page, 'right', (f) => f?.id === 'undo-btn', 6), `pad undo: focus never reached Undo (${JSON.stringify(await focusInfo(page))})`)
  await padTap(page, 'a')
  await page.waitForTimeout(400)
  const back = await state(page)
  assert(moved(before, back).length === 0, `pad undo: A did not undo (${moved(before, back).length} balls off their place)`)
  assert(!back.aim?.pull && back.shots === after.shots, 'pad undo: the A became a pull or a stroke')
})

// The power control: in training the right stick raises the set power, an A tap strikes; the stroke sent to the worker
// carries exactly the power of that pull (the mouse's curve); then the stick lowers it and the next tap strikes softer. The spin panel's line shows the percent. Broken (--counter): `&padhold=1`, the old A-held pull.
await check('controller: power up, A tap, power down, A tap — the worker gets the set power, the second softer', 'pad power: the stroke', async (ctx) => {
  const { page, errors } = await open(ctx, `table=pool${COUNTER ? '&padhold=1' : ''}`, [padStub(XBOX_ID), tapWorker])
  await page.evaluate(() => window.__billard.setGame('8ball', 'training'))
  const rest = () => page.waitForFunction(() => window.__billard.game().mode === 'training' && !window.__billard.state().playing && window.__billard.state().settled && window.__billard.state().phase === 'aim', null, { timeout: 30_000 })
  await rest()
  const curve = (pull) => 8 * Math.min(1, pull / 0.35) ** 1.4
  /** The right stick held at `y` for `ms`, then the set pull (the left one only aims). */
  const stickFor = async (y, ms) => {
    await page.evaluate((v) => { window.__pad.axes[3] = v }, y)
    await page.waitForTimeout(ms)
    await page.evaluate(() => { window.__pad.axes[3] = 0 })
    await frames(page)
    return (await state(page)).aim.padPull
  }
  const strike = async (label) => {
    const n = await page.evaluate(() => window.__sent.length)
    await padTap(page, 'a')
    await page.waitForFunction((k) => window.__sent.length > k, n, { timeout: 5000 }).catch(() => {
      throw new Error(`pad power: the stroke (${label}): an A tap sent no stroke`)
    })
    return page.evaluate(() => window.__sent.at(-1).input.shot.power)
  }
  const start = (await state(page)).aim.padPull
  const up = await stickFor(1, 250) // pulled down as a cue is drawn back: more power
  const p1 = await strike('up')
  console.log(`  pull ${(start / 0.35 * 100).toFixed(0)} % → ${(up / 0.35 * 100).toFixed(0)} %: power ${p1.toFixed(3)} m/s`)
  assert(Math.abs(p1 - curve(up)) < 1e-9, `pad power: the stroke after the stick up has power ${p1}, the set pull ${up} gives ${curve(up)}`)
  assert(up > start + 0.05, `pad power: the stroke — the stick did not raise the set power (${start} → ${up})`)
  await rest()
  const high = await stickFor(1, 250) // every stroke starts at no power again
  const before = await stickFor(-1, 80)
  assert(before < high, `pad power: the stroke — the stick up did not lower the power (${high} → ${before})`)
  // the D-pad zooms at the table and leaves the power alone
  const zoom = (await state(page)).zoom
  await padTap(page, 'down')
  await padTap(page, 'down')
  const down = (await state(page)).aim.padPull
  assert(down === before && (await state(page)).zoom !== zoom, `pad power: the stroke — the D-pad changed the power (${before} → ${down}) or did not zoom (${zoom})`)
  // the line shows the percent while aiming
  const line = await page.evaluate(() => { const e = document.getElementById('pad-power'); return { text: e.textContent, vis: getComputedStyle(e).visibility } })
  assert(line.vis === 'visible' && line.text.includes(String(Math.round(down / 0.35 * 100))), `pad power: the line shows ${JSON.stringify(line)} for ${(down / 0.35 * 100).toFixed(1)} %`)
  const p2 = await strike('down')
  console.log(`  then ${(down / 0.35 * 100).toFixed(0)} %: power ${p2.toFixed(3)} m/s`)
  assert(Math.abs(p2 - curve(down)) < 1e-9 && p2 < p1, `pad power: the stroke after lowering has power ${p2} (set ${curve(down)}), the first ${p1}`)
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
})

// The glyphs follow the pad: a Sony pad's help card and hint say ✕, an Xbox pad's A; the pad pressed last decides (a
// Sony pad, then an Xbox one: A). The first pad press is an A tap that strikes: the hint is not rewritten under the
// stroke (a layout change while the table renders a stroke is the 50–85 ms frame).
// Broken: `&padvendor=` the other vendor.
/** Start → pause menu → D-pad to „Bedienung“ → A: „So spielst du“ on the controller's tab, A on „Weiter“ to the stroke; then B B back. */
async function padHelp(page) {
  await padTap(page, 'start')
  await page.waitForFunction(() => document.getElementById('pause-controls'), null, { timeout: 5000 })
  // two columns under „Weiterspielen“: down, then right (from the top again if a slow frame repeated a press)
  for (let i = 0; i < 4 && (await focusInfo(page))?.id !== 'pause-controls'; i++) {
    await padSeek(page, 'up', (f) => f?.id === 'pause-resume', 5)
    await padTap(page, 'down')
    if ((await focusInfo(page))?.id === 'pause-settings') await padTap(page, 'right')
  }
  assert((await focusInfo(page))?.id === 'pause-controls', `glyphs: „Bedienung“ not reached (${JSON.stringify(await focusInfo(page))})`)
  await padTap(page, 'a')
  await page.waitForFunction(() => document.querySelector('.tour-dialog .tour-text'), null, { timeout: 5000 })
  await padTap(page, 'a')
  const help = await page.evaluate(() => ({ text: document.querySelector('.tour-text').textContent, pad: document.getElementById('tour-device-pad').checked }))
  await padTap(page, 'b')
  await padTap(page, 'b')
  await page.waitForFunction(() => !document.querySelector('#modal-root .modal'), null, { timeout: 5000 })
  return help
}
const helpShows = (vendor, help) => {
  const hasA = /(^|[\s(])A([\s,)]|$)/.test(help.text)
  return vendor === 'playstation' ? help.pad && help.text.includes('✕') && !hasA : help.pad && hasA && !help.text.includes('✕')
}
for (const [vendor, id, glyph] of [['playstation', PS_ID, '✕'], ['xbox', XBOX_ID, 'A']])
  await check(`controller glyphs (${vendor}): the controls tour and the hint line name ${glyph}`, 'glyphs: the help card does not show', async (ctx) => {
    const { page } = await open(ctx, `table=pool${COUNTER ? `&padvendor=${vendor === 'xbox' ? 'playstation' : 'xbox'}` : ''}`, padStub(id))
    // training: the held A below strikes without a rule dialog
    await page.evaluate(() => window.__billard.setGame('8ball', 'training'))
    await page.waitForFunction(() => window.__billard.game().mode === 'training' && window.__billard.state().settled && window.__billard.state().phase === 'aim', null, { timeout: 20_000 })
    // the pad starts at no power: the right stick sets some before the A tap
    await page.evaluate(() => { window.__pad.axes[3] = 1 })
    await page.waitForTimeout(150)
    await page.evaluate(() => { window.__pad.axes[3] = 0 })
    await page.waitForTimeout(200)
    const mouseHint = await page.evaluate(() => document.getElementById('hint').textContent)
    await padHold(page, 'a', true)
    await page.waitForFunction(() => window.__billard.state().aim?.striking || window.__billard.state().shots === 1, null, { timeout: 3000 })
    await page.waitForTimeout(150)
    const midStroke = await page.evaluate(() => document.getElementById('hint').textContent)
    await padHold(page, 'a', false)
    assert(midStroke === mouseHint, `glyphs: the hint was rewritten during the stroke (${JSON.stringify([mouseHint, midStroke])})`)
    await page.waitForFunction(() => window.__billard.state().shots === 1, null, { timeout: 5000 })
    await page.waitForFunction(() => !window.__billard.state().playing && window.__billard.state().settled && window.__billard.state().phase === 'aim', null, { timeout: 30_000 })
    const help = await padHelp(page)
    assert(helpShows(vendor, help), `glyphs: the help card does not show ${glyph}: ${JSON.stringify(help)}`)
    await page.waitForTimeout(300)
    const hint = await page.evaluate(() => document.getElementById('hint').textContent)
    assert(hint.includes(glyph) && hint.includes(vendor === 'playstation' ? 'R1' : 'RB'), `glyphs: the hint line does not name the pad: ${hint}`)
    if (vendor === 'playstation') {
      // the same slot now an Xbox pad, pressed: its glyphs win
      await page.evaluate((x) => { window.__pad.id = x }, XBOX_ID)
      const h2 = await padHelp(page)
      assert(helpShows('xbox', h2), `glyphs: after the Xbox pad was pressed the help still shows ${JSON.stringify(h2)}`)
    }
  })

// the computer's turn locks the person's input: a pull on the cue ball and a held Space strike nothing. The computer's
// worker never answers here (it thinks for ever and stays on turn), so any stroke in this check is a person's.
// Broken (--counter): `&ailock=0` lifts the lock.
await check("computer's turn: a pull on the cue ball, a held Space and a held pad A make no stroke of the person", "the person struck during the computer's turn: pull, space", async (ctx) => {
  const silence = () => {
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (msg, ...rest) {
      if (msg && typeof msg === 'object' && 'level' in msg && 'seed' in msg) return // the computer's search: no answer
      return post.call(this, msg, ...rest)
    }
  }
  /** A fresh page with the computer on turn (thinking for ever); `act` tries a person's stroke; true if one started. */
  const tryStroke = async (act) => {
    const { page } = await open(ctx, `table=pool&ai=3${COUNTER ? '&ailock=0' : ''}`, [silence, padStub(XBOX_ID)])
    await page.evaluate(() => window.__billard.flow.rules({ turn: 1 }))
    await page.waitForFunction(() => window.__billard.state().ai?.active && window.__billard.state().ai.thinking && window.__billard.state().phase === 'aim', null, { timeout: 5000 })
    await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 10_000 })
    await act(page)
    await page.waitForTimeout(300)
    const st = await state(page)
    const struck = !!st.aim?.striking || st.shots > 0
    if (!struck) assert(st.ai?.active && st.ai.thinking, `the computer is no longer on turn (${JSON.stringify(st.ai)})`)
    await page.close()
    return struck
  }
  const failed = []
  if (await tryStroke((page) => pullStroke(page, 0.3))) failed.push('pull')
  if (await tryStroke(async (page) => {
    await page.keyboard.down('Space')
    await page.waitForTimeout(1000)
    await page.keyboard.up('Space')
  })) failed.push('space')
  // a pad's A pressed and held for a second (its tap strikes; the pad plays only for the person)
  if (await tryStroke(async (page) => {
    await padHold(page, 'a', true)
    await page.waitForTimeout(1000)
    await padHold(page, 'a', false)
  })) failed.push('pad')
  assert(failed.length === 0, `the person struck during the computer's turn: ${failed.join(', ')}`)
})

// the computer's turn end to end: after the person's weak break the computer decides, places, aims and strikes, and
// it struck the elevation it planned (ruling R10: the session's safety net never had to raise the cue).
// Broken (--counter): the computer's answers arrive with an elevation far below the cue's reach.
await check("computer's turn: after the person's stroke the computer plays its stroke as planned (no raise)", 'the computer stroke was raised', async (ctx) => {
  const tamper = () => {
    const W = window.Worker
    window.Worker = class extends W {
      set onmessage(f) {
        super.onmessage = f && ((e) => {
          const d = e.data
          if (d && d.move && d.move.kind === 'shot') d.move.input.shot.elev = -0.5
          return f(e)
        })
      }
      get onmessage() {
        return super.onmessage
      }
    }
  }
  const { page, errors } = await open(ctx, 'table=pool&ai=3', COUNTER ? tamper : null)
  await page.evaluate(() => window.__billard.aim({ dir: { x: 1, y: 0.02 } }) && window.__billard.shoot(0.05))
  await page.waitForFunction(() => window.__billard.state().shots >= 1 && !window.__billard.state().playing, null, { timeout: 15_000 })
  await page.waitForFunction(() => window.__billard.state().shots >= 2, null, { timeout: 20_000 }).catch(() => {
    throw new Error('the computer did not strike within 20 s')
  })
  const ai = (await state(page)).ai
  assert(ai && ai.raise <= 1e-6, `the computer stroke was raised by ${ai?.raise}`)
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
})

/** Init script: the computer's search requests never reach its worker (it thinks for ever). */
const silenceAi = () => {
  const post = Worker.prototype.postMessage
  Worker.prototype.postMessage = function (msg, ...rest) {
    if (msg && typeof msg === 'object' && 'level' in msg && 'seed' in msg) return
    return post.call(this, msg, ...rest)
  }
}
const THINKING = ['KI denkt …', 'AI is thinking …']
/** The prompt line's text when it is shown, else ''. */
const promptText = (page) => page.evaluate(() => {
  const p = document.getElementById('prompt')
  return getComputedStyle(p).visibility === 'visible' ? p.querySelector('.prompt-text')?.textContent ?? '' : ''
})

// the whole pairing from the menu: „Gegen Computer“, Profi, 8-ball; the person breaks by the pull gesture, plays on with
// weak strokes until the turn passes; then the prompt says the computer thinks (no call hotspots, no nomination bar),
// its stroke reaches the shot worker within 6 s, and afterwards the scoreboard names the player the rules name.
// Broken (--counter): the computer's search never answers.
await check('menu → against the computer (pro), 8-ball: the person breaks, the computer thinks (prompt) and strikes within 6 s, the scoreboard follows the rules', 'no computer stroke', async (ctx) => {
  const { page, errors } = await open(ctx, '', COUNTER ? `${tapWorker};(${silenceAi.toString()})()` : tapWorker, false)
  await page.click('label:has(#menu-game-8ball)')
  await page.click('label:has(#menu-mode-ai)')
  await page.waitForTimeout(200)
  const shown = await page.evaluate(() => ({
    level: document.getElementById('menu-level-3')?.closest('fieldset')?.getClientRects().length > 0,
    name1: document.getElementById('name-1')?.getClientRects().length > 0,
  }))
  assert(shown.level && !shown.name1, `the menu shows the wrong fields against the computer: ${JSON.stringify(shown)}`)
  await page.click('label:has(#menu-level-3)')
  await page.fill('#name-0', 'Ada')
  await page.click('#menu-play')
  await page.waitForTimeout(300)
  let g = await game(page)
  const names = g.hud?.players?.map((p) => p.name) ?? []
  assert(!g.menu && g.kind === '8ball' && names[0] === 'Ada' && /^(KI|AI) \((Profi|Pro)\)$/.test(names[1]) && activePlayer(g) === 0, `the menu did not start 8-ball against the computer: ${JSON.stringify(g.hud)}`)
  await page.evaluate(() => window.__billard.aim({ place: 'auto' }))
  await page.waitForFunction(() => window.__billard.state().settled && window.__billard.state().phase === 'aim', null, { timeout: 10_000 })
  await pullStroke(page, 0.35)
  await page.waitForFunction(() => window.__billard.state().shots === 1, null, { timeout: 20_000 })
  // the person plays on with weak strokes until the turn passes (a stroke that reaches no ball is a foul)
  for (let i = 0; i < 6; i++) {
    await page.waitForFunction(() => !window.__billard.state().playing && !window.__billard.state().aim?.striking, null, { timeout: 30_000 })
    await page.waitForTimeout(200)
    const r = await page.evaluate(() => window.__billard.game().hud)
    if (activePlayer({ hud: r }) !== 0 || r?.over) break
    const n = (await state(page)).shots
    await page.evaluate(() => (window.__billard.state().phase !== 'place' || window.__billard.aim({ place: 'auto' })) && window.__billard.aim({ dir: { x: 1, y: 0.02 } }) && window.__billard.shoot(0.05))
    await page.waitForFunction((n) => window.__billard.state().shots > n, n, { timeout: 10_000 })
  }
  g = await game(page)
  assert(activePlayer(g) === 1, `the turn never passed to the computer: ${JSON.stringify(g.hud)}`)
  const sentBefore = await page.evaluate(() => window.__sent.length)
  const t0 = Date.now()
  await page.waitForFunction(() => window.__billard.state().ai?.thinking, null, { timeout: 3000 })
  const text = await promptText(page)
  assert(THINKING.includes(text), `the prompt does not say the computer thinks: "${text}"`)
  const spots = await page.evaluate(() => document.querySelectorAll('#pocket-spots .pocket-spot').length + document.querySelectorAll('#prompt .nominate button').length)
  assert(spots === 0, `the person's controls show during the computer's turn (${spots})`)
  await page.waitForFunction((n) => window.__sent.slice(n).some((s) => s.turn === 1), sentBefore, { timeout: 6000 - (Date.now() - t0) }).catch(() => {
    throw new Error(`no computer stroke through the worker within 6 s`)
  })
  console.log(`  the computer struck ${((Date.now() - t0) / 1000).toFixed(1)} s after its turn began`)
  await page.waitForFunction(() => { const s = window.__billard.state(); return !s.playing && !s.aim?.striking && window.__answers.length > 0 }, null, { timeout: 30_000 })
  await page.waitForTimeout(100)
  const { hud, ans } = await page.evaluate(() => ({ hud: window.__billard.game().hud, ans: window.__answers.at(-1) }))
  assert(hud.over || activePlayer({ hud }) === ans.turn, `wrong player at the table: the scoreboard shows ${activePlayer({ hud })}, the rules say ${ans.turn}`)
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
})

// the search runs in the computer's own worker: no long animation frame (> 100 ms) while the computer thinks.
// Broken (--counter): `&aisync=1` runs the search on the main thread.
await check('while the computer thinks, the main thread has no long animation frame (> 100 ms)', 'long frame while the computer thinks', async (ctx) => {
  const { page, errors } = await open(ctx, `table=pool&ai=3${COUNTER ? '&aisync=1' : ''}`)
  await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 10_000 })
  await page.evaluate(() => {
    window.__loaf = []
    window.__think = []
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__loaf.push({ start: e.startTime, end: e.startTime + e.duration, d: e.duration }) }).observe({ type: 'long-animation-frame' })
    let was = false
    const poll = () => {
      const on = !!window.__billard.state().ai?.thinking
      const now = performance.now()
      if (on && !was) window.__think.push({ from: now, to: Infinity })
      if (!on && was) window.__think.at(-1).to = now
      was = on
      requestAnimationFrame(poll)
    }
    requestAnimationFrame(poll)
  })
  // a real break first, so the computer searches an open table (its longest thinking), not the rack
  await page.evaluate(() => window.__billard.shoot(0.35))
  await page.waitForFunction(() => window.__billard.state().shots === 1 && !window.__billard.state().playing, null, { timeout: 20_000 })
  await page.waitForTimeout(100)
  await page.evaluate(() => window.__billard.state().ai?.active || window.__billard.flow.rules({ turn: 1 }))
  await page.waitForFunction(() => window.__billard.state().shots >= 2, null, { timeout: 20_000 }).catch(() => {
    throw new Error('the computer did not strike within 20 s')
  })
  const { loaf, think } = await page.evaluate(() => ({ loaf: window.__loaf, think: window.__think }))
  assert(think.length > 0, 'the computer never thought')
  const during = loaf.filter((f) => f.d > 100 && think.some((w) => f.end > w.from && f.start < w.to))
  console.log(`  thinking ${think.map((w) => `${((w.to - w.from) / 1000).toFixed(2)} s`).join(', ')}; longest frame then ${Math.max(0, ...loaf.filter((f) => think.some((w) => f.end > w.from && f.start < w.to)).map((f) => f.d)).toFixed(0)} ms`)
  assert(during.length === 0, `long frame while the computer thinks: ${during.map((f) => f.d.toFixed(0)).join(', ')} ms`)
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
})

// a menu over the table stops the computer: the pause menu opened while it thinks holds its stroke back until closed.
// Broken (--counter): `&aiblock=0` lets the computer play on behind the menu.
await check('the pause menu opened while the computer thinks holds its stroke back until it is closed', 'the computer struck behind the pause menu', async (ctx) => {
  const { page, errors } = await open(ctx, `table=pool&ai=3${COUNTER ? '&aiblock=0' : ''}`)
  await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 10_000 })
  await page.evaluate(() => window.__billard.flow.rules({ turn: 1 }))
  await page.waitForFunction(() => window.__billard.state().ai?.thinking, null, { timeout: 3000 })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  assert((await game(page)).modals.length === 1, 'the pause menu did not open')
  await page.waitForTimeout(7000)
  const s = await state(page)
  assert(s.shots === 0 && !s.aim?.striking, `the computer struck behind the pause menu (shots ${s.shots})`)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => window.__billard.state().shots >= 1, null, { timeout: 15_000 }).catch(() => {
    throw new Error('the computer did not strike after the menu closed')
  })
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
})

// --- 7. online (step 7 / task 5): two browser contexts against the built game server ------------------------------

/**
 * Init script: records every message the page's WebSocket sends (`__wsOut`) and receives (`__wsIn`), parsed. The
 * connection sets `onmessage`, so the property is wrapped (as the worker tap does).
 */
const wsTap = `(${(() => {
  window.__wsOut = []
  window.__wsIn = []
  const send = WebSocket.prototype.send
  WebSocket.prototype.send = function (d) {
    try { window.__wsOut.push(JSON.parse(d)) } catch { /* not ours */ }
    return send.call(this, d)
  }
  const desc = Object.getOwnPropertyDescriptor(WebSocket.prototype, 'onmessage')
  Object.defineProperty(WebSocket.prototype, 'onmessage', {
    configurable: true,
    get() { return desc.get.call(this) },
    set(fn) {
      desc.set.call(this, fn && ((e) => {
        try { window.__wsIn.push(JSON.parse(e.data)) } catch { /* not JSON */ }
        return fn(e)
      }))
    },
  })
}).toString()})()`
const online = (page) => page.evaluate(() => window.__billard.online())
/** The hash the server broadcast with its last move (shot or decision) to this page. */
const serverHash = (page) => page.evaluate(() => window.__wsIn.filter((m) => (m.t === 'shot' || m.t === 'decided') && typeof m.hash === 'string').at(-1)?.hash ?? null)
/** Waits until the page sits in a started online frame (its own seat, the server's game). */
const seated = (page, ms = 15_000) => page.waitForFunction(() => { const o = window.__billard?.online(); return !!o && o.session && o.started && window.__billard.state().ready }, null, { timeout: ms })
/** Both pages at rest on the same stroke number (nothing playing, no stroke on its way). */
async function bothAtRest(a, b, shotNo, ms = 30_000) {
  const rest = (n) => { const s = window.__billard.state(); const o = window.__billard.online(); return !!o && o.shotNo >= n && !s.playing && !s.aim?.striking }
  await Promise.all([a.waitForFunction(rest, shotNo, { timeout: ms }), b.waitForFunction(rest, shotNo, { timeout: ms })])
  await a.waitForTimeout(300)
}
/** A room: A creates it (`?online=create`), B joins it (`?online=join`); both seated. `initA` / `initB`: extra init scripts. */
async function room(base, ctxA, ctxB, o = {}) {
  const A = await open(ctxA, `online=create&table=${o.table ?? 'pool'}${o.qa ?? ''}`, [wsTap, ...(o.initA ?? [])], false, base)
  await A.page.waitForFunction(() => window.__billard.online()?.code, null, { timeout: 15_000 })
  const code = (await online(A.page)).code
  const B = await open(ctxB, `online=join&room=${code}${o.qb ?? ''}`, [wsTap, ...(o.initB ?? [])], false, base)
  await Promise.all([seated(A.page), seated(B.page)])
  return { a: A.page, b: B.page, code, errors: [...A.errors, ...B.errors] }
}
const ONLINE_CTX = { viewport: { width: 1280, height: 800 } }

// A creates an 8-ball room from the menu, B opens A's link (the menu on „Beitreten“ with the code), A breaks by the
// pull gesture, B sees the stroke play; both end on the server's hash and show the same player at the table. The
// server runs with `--desync` (debug): its game drifts from every client's replay after each stroke, so the clients
// must notice the mismatch and adopt the server's state. Broken (--counter): `&nohash=1`, the hashes are never compared.
await check('online: a room from the menu, B joins by the link; A breaks, B sees it; both end on the server\'s hash and turn', "not on the server's hash", async (ctx) => {
  // (live: no --desync, so the drift assertion is left out below)
  const base = await gameServer(REMOTE ? [] : ['--desync'])
  const ctxB = await browser.newContext(ONLINE_CTX)
  try {
    const { page: a, errors } = await open(ctx, COUNTER ? 'nohash=1' : '', wsTap, false, base)
    await a.click('label:has(#menu-game-8ball)')
    await a.click('label:has(#menu-mode-online)')
    await a.click('label:has(#menu-room-create)')
    await a.fill('#name-0', 'Ada')
    assert((await a.textContent('#menu-play')).trim().length > 0 && !(await a.isVisible('#room-code')), 'the code field shows for „Raum erstellen“')
    await a.click('#menu-play')
    await a.waitForSelector('#lobby-link', { timeout: 10_000 })
    const link = await a.inputValue('#lobby-link')
    const code = (await online(a)).code
    assert(new URL(link).searchParams.get('room') === code && new URL(link).searchParams.get('preview')?.startsWith('8ball-') && (await a.textContent('#lobby-text')).includes(code), `the lobby does not show the code and its link: ${link}`)
    const { page: b, errors: eb } = await open(ctxB, `room=${code}${COUNTER ? '&nohash=1' : ''}`, wsTap, false, base)
    const g0 = await game(b)
    assert(g0.menu && (await b.inputValue('#room-code')) === code && (await b.isVisible('#room-code')), `the link did not open „Beitreten“ with the code: ${JSON.stringify(g0)}`)
    await b.fill('#name-0', 'Bo')
    await b.click('#menu-play')
    await Promise.all([seated(a), seated(b)])
    await a.waitForTimeout(400)
    const [oa, ob] = [await online(a), await online(b)]
    assert(oa.seat === 0 && ob.seat === 1 && oa.hash === ob.hash && oa.shotNo === 0, `both do not see the same start: ${JSON.stringify([oa, ob])}`)
    assert((await game(a)).online.dialog === null, 'the lobby is still open after the start')
    assert((await game(b)).hud.players.map((p) => p.name).join() === 'Ada,Bo', `B's scoreboard does not name both: ${JSON.stringify((await game(b)).hud)}`)
    // B watches for the opponent's stroke playing
    await b.evaluate(() => { window.__sawPlay = false; setInterval(() => { if (window.__billard.state().playing) window.__sawPlay = true }, 30) })
    const place = { x: -0.83, y: 0.21 }
    await a.evaluate((place) => window.__billard.aim({ place, dir: { x: 1, y: -0.09 } }), place)
    await a.waitForFunction(() => window.__billard.state().settled && window.__billard.state().phase === 'aim', null, { timeout: 10_000 })
    await b.waitForFunction((place) => {
      const cue = window.__billard.meshSim(0)
      return cue?.visible && Math.hypot(cue.x - place.x, cue.y - place.y) < 0.002
        && /zielt|is aiming/.test(document.querySelector('#prompt').textContent)
    }, place, { timeout: 10_000 })
    await pullStroke(a, 0.35)
    await bothAtRest(a, b, 1)
    assert(await b.evaluate(() => window.__sawPlay), 'B never saw the stroke play')
    const [fa, fb, sa, sb] = [await online(a), await online(b), await serverHash(a), await serverHash(b)]
    console.log(`  after the break: shotNo ${fa.shotNo}/${fb.shotNo}, mismatches A ${fa.mismatches} B ${fb.mismatches}`)
    assert(sa && fa.hash === sa && fb.hash === sb && sa === sb, `not on the server's hash (A on it: ${fa.hash === sa}, B on it: ${fb.hash === sb}, both got the same: ${sa === sb})`)
    if (REMOTE) console.log(`  note: no --desync against ${REMOTE}, the drift assertion is left out (mismatches ${fa.mismatches}/${fb.mismatches})`)
    else assert(fa.mismatches >= 1 && fb.mismatches >= 1, `the server's drift went unnoticed (mismatches ${fa.mismatches}/${fb.mismatches})`)
    const [ga, gb] = [await game(a), await game(b)]
    assert(activePlayer(ga) === activePlayer(gb) && activePlayer(ga) >= 0, `the scoreboards disagree about the turn: ${activePlayer(ga)} / ${activePlayer(gb)}`)
    assert([...errors, ...eb].length === 0, `console errors: ${[...errors, ...eb].join(' | ')}`)
  } finally {
    await ctxB.close()
  }
})

// B reloads mid-game: it resumes its seat from the tab's sessionStorage (no menu) with the same game; A sees the away
// line with its countdown and then „B ist zurück“. Broken (--counter): the stored room is wiped before the reload.
await check('online: B reloads mid-game and resumes its seat; A sees the away line, then "back"', 'did not resume', async (ctx) => {
  const base = await gameServer()
  const ctxB = await browser.newContext(ONLINE_CTX)
  try {
    const { page: a, errors } = await open(ctx, 'online=create&table=pool', wsTap, false, base)
    await a.waitForFunction(() => window.__billard.online()?.code, null, { timeout: 15_000 })
    const code = (await online(a)).code
    const { page: b } = await open(ctxB, `room=${code}`, wsTap, false, base)
    await b.click('#menu-play')
    await Promise.all([seated(a), seated(b)])
    await a.evaluate(() => window.__billard.aim({ place: 'auto', dir: { x: 1, y: 0.01 } }) && window.__billard.shoot(0.3))
    await bothAtRest(a, b, 1)
    const before = await online(a)
    await a.evaluate(() => {
      window.__lines = []
      window.__banners = []
      setInterval(() => {
        const l = window.__billard.game().online.line
        if (l && window.__lines.at(-1) !== l) window.__lines.push(l)
        const ban = document.getElementById('banner')
        if (ban.classList.contains('show') && window.__banners.at(-1) !== ban.textContent) window.__banners.push(ban.textContent)
      }, 40)
    })
    if (COUNTER) await b.evaluate(() => sessionStorage.removeItem('billard-room'))
    await b.reload()
    await b.waitForFunction(() => window.__billard?.state().ready, null, { timeout: 40_000 })
    await seated(b, 15_000).catch(() => {})
    const ob = await online(b)
    assert(ob?.session && ob.seat === 1 && ob.hash === before.hash && !(await game(b)).menu, `B did not resume: ${JSON.stringify({ online: ob, menu: (await game(b)).menu })}`)
    await a.waitForFunction(() => window.__banners.some((t) => /zurück|is back/.test(t)), null, { timeout: 10_000 }).catch(() => {})
    const { lines, banners } = await a.evaluate(() => ({ lines: window.__lines, banners: window.__banners }))
    console.log(`  A saw: ${JSON.stringify(lines)} then ${JSON.stringify(banners)}`)
    assert(lines.some((l) => /ist weg – wartet noch \d+ s|left – waiting \d+ s more/.test(l)), `A never showed the away line: ${JSON.stringify(lines)}`)
    assert(banners.some((t) => /ist zurück|is back/.test(t)), `A never showed "back": ${JSON.stringify(banners)}`)
    assert((await game(a)).online.line === null, `the away line stays after B is back: ${(await game(a)).online.line}`)
    assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
  } finally {
    await ctxB.close()
  }
})

// the page not on turn takes no input: B (the opponent places the break) puts the cue ball down by the debug hook, pulls
// on it and holds Space — no `shot` leaves B's socket and B starts no stroke. Broken (--counter): `&ailock=0`.
// The socket half (no `shot` sent) only guards against a regression in OnlineGame.run, which never sends for the seat
// not on turn (it replays the opponent's move instead) — with the lock off the page still sends nothing; the counter
// variant is caught by the other half, `struck` (B's own stroke animation starts).
await check('online: input out of turn — no shot leaves the socket, no stroke starts', 'out of turn', async (ctx) => {
  const base = await gameServer()
  const ctxB = await browser.newContext(ONLINE_CTX)
  try {
    const { a, b, errors } = await room(base, ctx, ctxB, { qb: COUNTER ? '&ailock=0' : '' })
    await b.evaluate(() => { window.__struck = false; setInterval(() => { if (window.__billard.state().aim?.striking) window.__struck = true }, 20) })
    await b.waitForFunction(() => window.__billard.state().settled, null, { timeout: 10_000 })
    await b.evaluate(() => window.__billard.aim({ place: 'auto', dir: { x: 1, y: 0.01 } }))
    await b.waitForTimeout(300)
    if ((await state(b)).cue) await pullStroke(b, 0.3)
    await b.waitForTimeout(300)
    await b.keyboard.down('Space')
    await b.waitForTimeout(1000)
    await b.keyboard.up('Space')
    await b.waitForTimeout(800)
    const { shots, struck } = await b.evaluate(() => ({ shots: window.__wsOut.filter((m) => m.t === 'shot').length, struck: window.__struck }))
    assert(shots === 0 && !struck, `out of turn: B ${struck ? 'started a stroke' : ''}${shots ? `, ${shots} shot(s) left the socket` : ''}`)
    assert((await online(a)).shotNo === 0, 'the game moved')
    assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
  } finally {
    await ctxB.close()
  }
})

// the shot clock: with a 3 s clock (`--clock-ms=3000`) nobody moves; the clock shows its warning, runs out, the server
// plays the auto move, and both pages end on the same game. Broken (--counter): the normal 60 s clock (no auto move).
await check('online: the shot clock runs out, the server moves for the player, both pages show it', 'no auto move', async (ctx) => {
  const base = await gameServer(COUNTER ? [] : ['--clock-ms=3000'])
  const ctxB = await browser.newContext(ONLINE_CTX)
  try {
    const { a, b, errors } = await room(base, ctx, ctxB)
    await a.evaluate(() => {
      window.__clocks = []
      setInterval(() => { const c = window.__billard.game().online.clock; if (c && window.__clocks.at(-1) !== c) window.__clocks.push(c) }, 40)
    })
    await b.waitForFunction(() => window.__wsIn.some((m) => m.t === 'shot' && m.auto), null, { timeout: 12_000 }).catch(() => {
      throw new Error('no auto move within 12 s')
    })
    // the frame goes on by clock until a seat misses three in a row (a forfeit). `over` alone is not the end of the
    // page's frame: the opponent's last strokes, sent before it, are still replayed here (the opponent source aims and
    // pulls 1.2 s before each — no stroke on its way, nothing playing), and the end dialog opens only once every move the
    // server sent has been played (flow.ts, `hasMoveFor`). So each page is read when its end dialog is open.
    const ended = () => { const o = window.__billard.online(); const s = window.__billard.state(); return !!o?.over && window.__billard.game().online.dialog === 'over' && !s.playing && !s.aim?.striking }
    const endOf = (p, who) => p.waitForFunction(ended, null, { timeout: 60_000 }).catch(() => { throw new Error(`no end dialog on ${who} after the forfeit`) })
    await Promise.all([endOf(a, 'A'), endOf(b, 'B')])
    const [oa, ob] = [await online(a), await online(b)]
    const [ha, hb] = [await serverHash(a), await serverHash(b)]
    const clocks = await a.evaluate(() => window.__clocks)
    console.log(`  clock texts ${JSON.stringify(clocks.slice(0, 4))}; ended at shotNo ${oa.shotNo}/${ob.shotNo}, over ${JSON.stringify(oa.over)}`)
    assert(oa.shotNo >= 1 && oa.hash === ob.hash && JSON.stringify(oa.over) === JSON.stringify(ob.over), `the pages disagree after the auto moves: ${JSON.stringify([oa, ob])}`)
    assert(oa.hash === ha && ob.hash === hb, `a page ended off the server's last move: ${JSON.stringify({ a: oa.hash, server: ha, b: ob.hash, serverB: hb })}`)
    assert(clocks.some((c) => /^(Noch \d+ s|\d+ s left)$/.test(c)), `the clock never showed its warning: ${JSON.stringify(clocks)}`)
    assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
  } finally {
    await ctxB.close()
  }
})

// --- the installable app (step 8): the production server's headers matter, so these run against the game server ---

/** Waits until a service worker controls the page (the first load installs and claims it). */
const controlled = (page, timeout = 20_000) => page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout })

// installable: the manifest link, the manifest itself (name, icons 192/512 and maskable, start_url, all icons served as
// PNG), Chromium's own installability verdict, and a service worker controlling the page after the first load.
// Broken (--counter): the manifest link is removed from the page.
await check('pwa: installable — a valid manifest, its icons, no installability error, the service worker controls the page', 'manifest:', async (ctx) => {
  const base = await gameServer()
  const { page, errors } = await open(ctx, 'table=pool', COUNTER ? () => document.addEventListener('DOMContentLoaded', () => document.querySelector('link[rel="manifest"]')?.remove()) : null, false, base)
  const href = await page.evaluate(() => document.querySelector('link[rel="manifest"]')?.href ?? null)
  assert(href, 'manifest: the page links none')
  const r = await page.request.get(href)
  assert(r.ok() && /application\/manifest\+json/.test(r.headers()['content-type'] ?? ''), `manifest: ${r.status()} ${r.headers()['content-type']}`)
  const m = await r.json()
  const icons = m.icons ?? []
  assert(m.name === 'Billard – 8-Ball & Snooker' && m.short_name === 'Billard' && m.start_url === './' && m.display === 'fullscreen', `manifest: wrong fields ${JSON.stringify(m)}`)
  for (const size of ['192x192', '512x512']) assert(icons.some((i) => i.sizes === size && i.purpose !== 'maskable'), `manifest: no ${size} icon`)
  assert(icons.some((i) => i.purpose === 'maskable'), 'manifest: no maskable icon')
  for (const i of icons) {
    const ir = await page.request.get(new URL(i.src, href).href)
    assert(ir.ok() && ir.headers()['content-type'] === i.type, `manifest: icon ${i.src} ${ir.status()} ${ir.headers()['content-type']}`)
  }
  for (const f of ['sw.js', 'manifest.webmanifest']) {
    const h = (await page.request.get(base + f)).headers()
    assert(h['cache-control'] === 'no-cache', `${f} is cached by the browser: ${h['cache-control']}`)
  }
  await controlled(page).catch(() => {
    throw new Error('service worker: the page is not controlled after the first load')
  })
  const cdp = await ctx.newCDPSession(page)
  // (every context here is incognito: that one verdict says nothing about the page)
  const installabilityErrors = (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.filter((e) => e.errorId !== 'in-incognito')
  assert(installabilityErrors.length === 0, `not installable: ${JSON.stringify(installabilityErrors)}`)
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
})

// offline: one visit, then the browser goes offline and reloads. The start menu opens from the cache, „Online“ is
// disabled with its hint, a game against the computer starts and the person's break plays.
// Broken (--counter): `&nosw=1` registers no service worker, so the offline reload has nothing to load.
await check('pwa: offline after one visit — the menu loads, „Online“ is disabled with the hint, a stroke against the computer plays', 'offline:', async (ctx) => {
  const base = await gameServer()
  const { page } = await open(ctx, COUNTER ? 'nosw=1' : '', null, false, base)
  // (the broken variant never gets a worker: give it the same time, then go on)
  await controlled(page, COUNTER ? 3000 : 20_000).catch(() => {})
  await ctx.setOffline(true)
  try {
    await page.reload({ timeout: 15_000 })
    await page.waitForFunction(() => window.__billard?.state().ready, null, { timeout: 30_000 })
  } catch (e) {
    throw new Error(`offline: the page did not start (${String(e.message).split('\n')[0]})`)
  }
  const menu = await page.evaluate(() => {
    const radio = document.getElementById('menu-mode-online')
    const hint = document.getElementById('menu-offline')
    return { disabled: radio?.disabled, hint: hint && hint.getClientRects().length > 0 ? hint.textContent : null, offline: window.__billard.pwa.state().offline }
  })
  assert(menu.offline && menu.disabled && /Online (braucht eine Verbindung|needs a connection)/.test(menu.hint ?? ''), `offline: the menu offers online play ${JSON.stringify(menu)}`)
  await page.click('label:has(#menu-mode-ai)')
  await page.click('#menu-play')
  await page.evaluate(() => window.__billard.aim({ place: 'auto' }))
  await page.waitForFunction(() => window.__billard.state().settled && window.__billard.state().phase === 'aim', null, { timeout: 10_000 })
  await pullStroke(page, 0.35)
  await page.waitForFunction(() => window.__billard.state().shots === 1, null, { timeout: 20_000 }).catch(() => {
    throw new Error('offline: the stroke against the computer did not play')
  })
  const g = await game(page)
  assert(/^(KI|AI) \(/.test(g.hud?.players?.[1]?.name ?? ''), `offline: not a game against the computer ${JSON.stringify(g.hud)}`)
})

const PWA_TMP = join(process.cwd(), 'temp/e2e-pwa')
/** A build of the client into `dir` with its own label (`__billard.pwa.state().build`): A and B differ in the main bundle. */
function buildInto(dir, label) {
  const b = spawnSync('npx', ['vite', 'build', '--outDir', dir, '--emptyOutDir', '--logLevel', 'warn'], { env: { ...process.env, BILLARD_BUILD: label }, stdio: ['ignore', 'ignore', 'inherit'] })
  if (b.status !== 0) throw new Error(`build ${label} failed`)
}
/** A deploy: the served directory's content replaced by the new build's (old files gone, as with rsync --delete). */
function deploy(from, to) {
  rmSync(to, { recursive: true, force: true })
  mkdirSync(to, { recursive: true })
  cpSync(from, to, { recursive: true })
}

// update (Review Focus 1): build A is served and installed. While the person holds a pull on the cue ball, build B
// replaces A on the server (A's bundles are gone) and the page looks for an update: B installs and waits, and its toast
// shows only at rest — not during the pull, not during the stroke, then after it. Page A still loads its own bundle
// (from the kept cache). A reload runs B without a 404 (A's worker still controls it), the toast shows again, and its
// click activates B and reloads. Broken (--counter): the toast is suppressed (a style hides it).
await check('pwa: update — build B deployed over A: the toast shows only at rest, the reload works (no 404), the click activates B', 'no update toast', async (ctx) => {
  needsLocal('two local builds served by a local game server')
  buildInto(join(PWA_TMP, 'a'), 'e2e-a')
  buildInto(join(PWA_TMP, 'b'), 'e2e-b')
  const served = join(PWA_TMP, 'served')
  deploy(join(PWA_TMP, 'a'), served)
  const base = await gameServer([], served)
  const hide = () => document.addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), { textContent: '#update-toast { visibility: hidden !important }' })))
  const { page, errors } = await open(ctx, 'table=pool', COUNTER ? hide : null, true, base)
  const notFound = []
  page.on('response', (r) => r.status() === 404 && notFound.push(r.url()))
  await controlled(page)
  assert((await page.evaluate(() => window.__billard.pwa.state().build)) === 'e2e-a', 'update: build A is not running')
  await page.waitForFunction(() => window.__billard.state().settled && window.__billard.state().phase === 'aim', null, { timeout: 10_000 })
  const toastShown = () => page.evaluate(() => getComputedStyle(document.getElementById('update-toast')).visibility === 'visible')
  // the person holds a pull on the cue ball; meanwhile B is deployed and the page looks for an update
  const s = await state(page)
  const { x, y } = s.cue
  const { back, pxPerM } = s.aim
  await page.mouse.move(x, y)
  await page.mouse.down()
  for (let i = 1; i <= 10; i++) await page.mouse.move(x + (back.x * pxPerM * 0.3 * i) / 10, y + (back.y * pxPerM * 0.3 * i) / 10)
  deploy(join(PWA_TMP, 'b'), served)
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()))
  await page.waitForFunction(() => window.__billard.pwa.state().pending, null, { timeout: 20_000 }).catch(() => {
    throw new Error('update: no new version waiting after the deploy')
  })
  await page.waitForTimeout(1200)
  assert(!(await toastShown()), 'update: the toast showed while the person pulled the cue')
  // page A still loads its own main bundle, gone from the server: the kept cache serves it
  const own = await page.evaluate(() => fetch(document.querySelector('script[type="module"]').src).then((r) => r.status))
  assert(own === 200, `update: page A cannot load its own bundle after the deploy (${own})`)
  await page.mouse.up()
  await page.waitForFunction(() => window.__billard.state().playing || window.__billard.state().aim?.striking, null, { timeout: 5000 })
  // every frame while the stroke plays: still no toast
  const midStroke = await page.evaluate(() => new Promise((done) => {
    let seen = false
    const look = () => {
      if (getComputedStyle(document.getElementById('update-toast')).visibility === 'visible') seen = true
      const s = window.__billard.state()
      if (s.playing || s.aim?.striking) requestAnimationFrame(look)
      else done(seen)
    }
    look()
  }))
  assert(!midStroke, 'update: the toast showed during the stroke')
  const atRest = () => page.waitForFunction(() => getComputedStyle(document.getElementById('update-toast')).visibility === 'visible', null, { timeout: 5000 }).catch(() => {
    throw new Error('no update toast at rest')
  })
  await atRest()
  // a reload without the toast: A's worker still controls the page, the server has only B — B runs, nothing 404s
  await page.reload()
  await page.waitForFunction(() => window.__billard?.state().ready, null, { timeout: 40_000 }).catch(() => {
    throw new Error(`update: the reload after the deploy did not start (404s: ${notFound.join(', ')})`)
  })
  const st = await page.evaluate(() => window.__billard.pwa.state())
  assert(st.build === 'e2e-b' && st.controlled && notFound.length === 0, `update: the reload runs ${st.build}, 404s: ${notFound.join(', ')}`)
  await atRest()
  // the click: B takes over and the page reloads under it
  const keys = () => page.evaluate(() => caches.keys())
  const before = await keys()
  await Promise.all([page.waitForEvent('load', { timeout: 20_000 }), page.click('#update-toast')])
  await page.waitForFunction(() => window.__billard?.state().ready, null, { timeout: 40_000 })
  await page.waitForTimeout(500)
  const after = await page.evaluate(() => ({ toast: !document.getElementById('update-toast').classList.contains('off'), pending: window.__billard.pwa.state().pending }))
  const cacheKeys = await keys()
  assert(!after.toast && !after.pending && before.length === 2 && cacheKeys.length === 2 && cacheKeys.some((k) => !before.includes(k)) === false, `update: the click did not activate B ${JSON.stringify({ after, before, cacheKeys })}`)
  assert(notFound.length === 0 && errors.length === 0, `update: 404s ${notFound.join(', ')}; console errors: ${errors.join(' | ')}`)
})

// legal and link preview (step 8 / task 4), against the production server (its content types): the start menu's footer
// links the privacy page and the imprint, both pages of this site (real addresses: no-JS visitors and crawlers reach
// them; the app opens them as dialogs, checked below); robots.txt and sitemap.xml are served; the page names og.jpg,
// a 1200×630 JPEG of at most 300 KB (WhatsApp drops larger previews), and favicon.ico is served as an icon.
// Broken (--counter): the footer is removed from the start menu.
await check('legal: the start menu links privacy and imprint; robots.txt, sitemap.xml, og.jpg and favicon.ico are served', 'legal:', async (ctx) => {
  const base = await gameServer()
  // (observed from the document's start: the module builds the menu before DOMContentLoaded)
  const hide = () => new MutationObserver(() => document.querySelector('.menu-legal')?.remove()).observe(document, { childList: true, subtree: true })
  const { page, errors } = await open(ctx, '', COUNTER ? hide : null, false, base)
  const links = await page.evaluate(() => [...document.querySelectorAll('#modal-root .menu-legal a')].filter((a) => a.getClientRects().length > 0).map((a) => ({ id: a.id, text: a.textContent, href: a.getAttribute('href'), target: a.target })))
  assert(links.length === 2, `legal: the start menu shows ${links.length} legal links ${JSON.stringify(links)}`)
  assert(links[0].id === 'menu-privacy' && links[0].href === './datenschutz.html' && /Datenschutz|Privacy/.test(links[0].text) && !links[0].target, `legal: no privacy link ${JSON.stringify(links[0])}`)
  assert(links[1].id === 'menu-imprint' && links[1].href === './impressum.html' && /Impressum|Imprint/.test(links[1].text) && !links[1].target, `legal: no imprint link ${JSON.stringify(links[1])}`)
  const robots = await page.request.get(base + 'robots.txt')
  assert(robots.ok() && /^text\/plain/.test(robots.headers()['content-type']) && (await robots.text()).includes('Sitemap: https://billard.celox.io/sitemap.xml'), `legal: robots.txt ${robots.status()} ${robots.headers()['content-type']}`)
  const map = await page.request.get(base + 'sitemap.xml')
  assert(map.ok() && /^application\/xml/.test(map.headers()['content-type']) && (await map.text()).includes('<loc>https://billard.celox.io/</loc>') && (await map.text()).includes('<loc>https://billard.celox.io/datenschutz.html</loc>') && (await map.text()).includes('<loc>https://billard.celox.io/impressum.html</loc>'), `legal: sitemap.xml ${map.status()} ${map.headers()['content-type']}`)
  const meta = await page.evaluate(() => ({ og: document.querySelector('meta[property="og:image"]')?.content, tw: document.querySelector('meta[name="twitter:card"]')?.content, twImage: document.querySelector('meta[name="twitter:image"]')?.content, canonical: document.querySelector('link[rel="canonical"]')?.href }))
  assert(meta.og === 'https://billard.celox.io/og.jpg' && meta.tw === 'summary_large_image' && meta.twImage === meta.og && meta.canonical === 'https://billard.celox.io/', `legal: link preview meta ${JSON.stringify(meta)}`)
  const og = await page.request.get(base + 'og.jpg')
  const jpg = og.ok() ? await og.body() : Buffer.alloc(0)
  // the frame size from the JPEG's start-of-frame segment (SOF0–SOF2)
  let size = []
  for (let i = 2; i + 9 < jpg.length && jpg[i] === 0xff; i += 2 + jpg.readUInt16BE(i + 2)) {
    if (jpg[i + 1] >= 0xc0 && jpg[i + 1] <= 0xc2) {
      size = [jpg.readUInt16BE(i + 7), jpg.readUInt16BE(i + 5)]
      break
    }
  }
  assert(og.headers()['content-type'] === 'image/jpeg' && size.join('×') === '1200×630' && jpg.length <= 300 * 1024, `legal: og.jpg ${og.status()} ${og.headers()['content-type']} ${size.join('×')} ${jpg.length} bytes`)
  const ico = await page.request.get(base + 'favicon.ico')
  assert(ico.ok() && ico.headers()['content-type'] === 'image/x-icon' && (await ico.body()).readUInt16LE(2) === 1, `legal: favicon.ico ${ico.status()} ${ico.headers()['content-type']}`)
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
})

// both legal pages standalone, against the production server: text/html, the same look (legal.css: the club's dark
// ground, the gold title), their favicons, a way back that reaches the start menu; the privacy page names the imprint on
// this site. Broken (--counter): legal.css is not served.
await check('legal pages: /datenschutz.html and /impressum.html load standalone with legal.css and lead back to the start menu', 'legal pages:', async (ctx) => {
  const base = await gameServer()
  const page = await ctx.newPage()
  if (COUNTER) await page.route('**/legal.css', (r) => r.abort())
  for (const [file, h1, text] of [['datenschutz.html', 'Datenschutzerklärung für Billard', '1. Verantwortlicher'], ['impressum.html', 'Impressum', 'Angaben gemäß § 5 DDG']]) {
    const res = await page.goto(base + file)
    assert(res.ok() && res.headers()['content-type'] === 'text/html; charset=utf-8', `legal pages: ${file} ${res.status()} ${res.headers()['content-type']}`)
    const p = await page.evaluate(() => ({
      h1: document.querySelector('h1')?.textContent,
      bg: getComputedStyle(document.body).backgroundColor,
      gold: getComputedStyle(document.querySelector('h1')).color,
      back: document.querySelector('a.back')?.getAttribute('href'),
      backH: document.querySelector('a.back')?.getBoundingClientRect().height,
      icons: [...document.querySelectorAll('link[rel="icon"]')].map((l) => l.getAttribute('href')),
      text: document.querySelector('main')?.textContent ?? '',
      imprint: [...document.querySelectorAll('main a')].filter((a) => /Impressum/.test(a.textContent)).map((a) => a.getAttribute('href')),
    }))
    assert(p.h1 === h1 && p.bg === 'rgb(13, 26, 20)' && p.gold === 'rgb(240, 194, 122)' && p.back === './' && p.backH >= 44, `legal pages: ${file} looks wrong ${JSON.stringify({ ...p, text: undefined })}`)
    assert(p.icons.join(',') === './favicon.svg,./favicon.ico' && p.text.includes(text), `legal pages: ${file} ${JSON.stringify(p.icons)}`)
    if (file === 'datenschutz.html') assert(p.imprint.length === 2 && p.imprint.every((h) => h === './impressum.html'), `legal pages: the privacy page names the imprint at ${p.imprint}`)
    else assert(/Dieses Spiel ist ein Angebot von celox\.io\./.test(p.text) && /Flughafenstraße 24/.test(p.text) && /16\/470\/02351/.test(p.text), 'legal pages: the imprint text is incomplete')
  }
  // the imprint's way back reaches the start menu
  await page.click('a.back')
  await page.waitForSelector('#menu-play', { timeout: 40_000 }).catch(() => {
    throw new Error('legal pages: the way back from the imprint does not reach the start menu')
  })
})

// --- start menu: „Anleitung“ and „Über die App“ (1.5.0) --------------------------------------------------------------
const DE = { locale: 'de-DE' }
/** This version and every released one, newest first: from package.json and CHANGELOG.md, so a release does not break the check. */
const VERSION = JSON.parse(readFileSync('package.json', 'utf8')).version
const RELEASES = [...readFileSync('CHANGELOG.md', 'utf8').matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map((m) => m[1])
/** The start menu's buttons in order, their texts and boxes; whether each lies inside the window. */
const menuButtons = (page) => page.evaluate(() => [...document.querySelectorAll('#modal-root .menu.start :is(.menu-go, .menu-rail) button')].filter((b) => b.getClientRects().length).map((b) => {
  const r = b.getBoundingClientRect()
  return { id: b.id, text: b.textContent.trim(), top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: r.width, h: r.height }
}))
for (const [label, vp, extra] of [['1280', { width: 1280, height: 800 }, DE], ['390×844 touch', PHONE_VP, { ...PHONE_EXTRA[0], ...DE }]]) {
  // broken (--counter): `&noguide=1`, the menu without the two buttons
  await check(`guide+about menu (${label}): „Anleitung“ and „Über die App“ among the doors under „Spielen“, at least 44 px, inside the window`, 'guide menu:', async (ctx) => {
    const { page, errors } = await open(ctx, COUNTER ? 'noguide=1' : '', null, false)
    await page.waitForSelector('#menu-play')
    const b = await menuButtons(page)
    const ids = b.map((x) => x.id)
    assert(ids.join(',') === 'menu-play,menu-stats,menu-achievements,menu-guide,menu-settings,menu-about', `guide menu: buttons ${ids.join(',')}`)
    const [play, , , guide, , about] = b
    assert(guide.text === 'Anleitung' && about.text === 'Über die App', `guide menu: texts ${guide.text} / ${about.text}`)
    assert(guide.top >= play.bottom && about.top >= play.bottom, 'guide menu: the doors are not under „Spielen“')
    for (const x of b) assert(x.h >= 44 && x.w >= 44 && x.left >= 0 && x.right <= vp.width && x.bottom <= vp.height, `guide menu: ${x.id} ${x.w}×${x.h} at ${x.left}…${x.right}`)
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert(over <= 0, `guide menu: ${over} px sideways overflow`)
    assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
  }, vp, extra)
}

// broken (--counter): the guide's sections removed as they appear
await check('guide+about: the guide opens from the menu, seven sections (the first open, each folds), Escape and „Fertig“ close it and give the focus back', 'guide: sections', async (ctx) => {
  const strip = () => new MutationObserver(() => document.querySelectorAll('.guide-section').forEach((d) => d.remove())).observe(document, { childList: true, subtree: true })
  const { page, errors } = await open(ctx, '', COUNTER ? strip : null, false)
  await page.waitForSelector('#menu-guide')
  await page.click('#menu-guide')
  await page.waitForSelector('#modal-root .guide-dialog')
  const g = await page.evaluate(() => ({
    title: document.querySelector('#modal-root .guide-dialog h2')?.textContent,
    secs: [...document.querySelectorAll('.guide-section')].map((d) => ({ id: d.dataset.section, open: d.open, title: d.querySelector('summary')?.textContent, n: d.querySelectorAll('li').length })),
    focus: document.activeElement?.id,
    scroll: (() => { const p = document.querySelector('#modal-root .guide-dialog'); return p.scrollHeight > p.clientHeight })(),
  }))
  assert(g.title === 'Anleitung', `guide: title ${g.title}`)
  assert(g.secs.map((s) => s.id).join(',') === 'about,stroke,camera,eight,snooker,modes,tips', `guide: sections ${JSON.stringify(g.secs)}`)
  assert(g.secs[0].open && g.secs.slice(1).every((s) => !s.open), `guide: sections open ${g.secs.map((s) => s.open)}`)
  assert(g.secs[0].title === 'Worum es geht' && g.secs[3].title === '8-Ball' && g.secs.every((s) => s.title), 'guide: sections titled wrong')
  assert(g.focus === 'guide-tour', `guide: focus on ${g.focus}`)
  // the stroke section folds open by a click and shows the controller's glyphs (Xbox before any pad)
  await page.click('.guide-section[data-section="stroke"] summary')
  const stroke = await page.evaluate(() => { const d = document.querySelector('.guide-section[data-section="stroke"]'); return { open: d.open, text: d.textContent } })
  assert(stroke.open && /LS ← →: zielen/.test(stroke.text) && !/\{\w+\}/.test(stroke.text), 'guide: sections — „So stößt du“ did not open with its controller glyphs')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('#modal-root .guide-dialog'))
  assert(await page.evaluate(() => document.activeElement?.id === 'menu-guide' && !!document.querySelector('#modal-root .menu.start')), 'guide: Escape did not give the focus back to „Anleitung“')
  await page.click('#menu-guide')
  await page.click('#guide-done')
  await page.waitForFunction(() => !document.querySelector('#modal-root .guide-dialog'))
  assert(await page.evaluate(() => document.activeElement?.id === 'menu-guide'), 'guide: „Fertig“ did not give the focus back')
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
}, undefined, DE)

// broken (--counter): the source chip's address bent as it appears
await check('guide+about: about shows version and build, made by with celox.io, the four links, the donation; the changelog lists this version first in English', 'about: links', async (ctx) => {
  const bend = () => new MutationObserver(() => { const a = document.getElementById('about-source'); if (a && a.getAttribute('href') !== 'https://example.org') a.setAttribute('href', 'https://example.org') }).observe(document, { childList: true, subtree: true, attributes: true })
  const { page, errors } = await open(ctx, '', COUNTER ? bend : null, false)
  await page.waitForSelector('#menu-about')
  await page.click('#menu-about')
  await page.waitForSelector('#modal-root .about-dialog')
  await page.waitForFunction(() => document.querySelector('.about-icon')?.complete, null, { timeout: 5000 }).catch(() => {})
  const a = await page.evaluate(() => ({
    title: document.querySelector('#modal-root .about-dialog h2')?.textContent,
    version: document.getElementById('about-version')?.textContent,
    build: window.__billard.pwa.state().build,
    by: document.querySelector('.about-by')?.textContent,
    site: document.querySelector('.about-by a')?.getAttribute('href'),
    icon: (() => { const i = document.querySelector('.about-icon'); return i ? { src: i.getAttribute('src'), ok: i.complete && i.naturalWidth > 0 } : null })(),
    chips: [...document.querySelectorAll('.about-chips .chip')].map((c) => ({ id: c.id, text: c.textContent, href: c.getAttribute('href'), target: c.target ?? '', rel: c.rel ?? '', h: c.getBoundingClientRect().height })),
    donate: (() => { const d = document.getElementById('about-donate'); return d ? { href: d.getAttribute('href'), target: d.target, rel: d.rel } : null })(),
    license: document.querySelector('.about-license')?.textContent,
    focus: document.activeElement?.id,
  }))
  assert(a.title === 'Über die App', `about: title ${a.title}`)
  assert(a.build && a.version === `Version ${VERSION} (Build ${a.build})`, `about: version line ${a.version} (build ${a.build})`)
  assert(/^Gemacht von Martin Pfeffer/.test(a.by ?? '') && a.site === 'https://celox.io', `about: made by ${a.by} ${a.site}`)
  assert(a.icon?.src === './favicon.svg' && a.icon.ok, `about: icon ${JSON.stringify(a.icon)}`)
  const want = [
    ['about-source', 'Quelltext', 'https://github.com/pepperonas/billard', true],
    ['about-changelog', 'Änderungen', null, false],
    ['about-privacy', 'Datenschutz', './datenschutz.html', false],
    ['about-imprint', 'Impressum', './impressum.html', false],
  ]
  for (const [i, [id, text, href, ext]] of want.entries()) {
    const c = a.chips[i]
    assert(c && c.id === id && c.text === text && c.href === href && (!ext || (c.target === '_blank' && c.rel.includes('noopener'))) && c.h >= 44, `about: links ${JSON.stringify(a.chips)}`)
  }
  assert(a.donate?.href === 'https://www.paypal.com/donate/?business=martin.pfeffer@celox.io&currency_code=EUR&item_name=Billard' && a.donate.target === '_blank' && a.donate.rel.includes('noopener'), `about: donate ${JSON.stringify(a.donate)}`)
  assert(/MIT-Lizenz/.test(a.license ?? '') && /Poly Haven/.test(a.license ?? '') && /three\.js/.test(a.license ?? '') && /\bws\b/.test(a.license ?? ''), `about: license ${a.license}`)
  assert(a.focus === 'about-source', `about: focus on ${a.focus}`)
  await page.click('#about-changelog')
  await page.waitForSelector('#modal-root .changelog-dialog')
  await page.waitForTimeout(300)
  const top = await page.evaluate(() => ({ scroll: document.querySelector('#modal-root .changelog-dialog')?.scrollTop, focus: document.activeElement?.className, h: document.querySelector('#modal-root .changelog-dialog')?.scrollHeight, ch: document.querySelector('#modal-root .changelog-dialog')?.clientHeight }))
  assert(top.scroll === 0 && top.focus === 'changelog' && top.h > top.ch, `about: changelog not opened at its top ${JSON.stringify(top)}`)
  const cl = await page.evaluate(() => ({ title: document.querySelector('#modal-root .changelog-dialog h2')?.textContent, versions: [...document.querySelectorAll('.release')].map((r) => r.dataset.version), first: document.querySelector('.release h3')?.textContent, lang: document.querySelector('.changelog')?.lang, h4: document.querySelector('.release h4')?.textContent }))
  assert(cl.title === 'Changelog' && cl.lang === 'en' && ['Added', 'Changed', 'Fixed'].includes(cl.h4), `about: changelog ${JSON.stringify(cl)}`)
  assert(cl.versions[0] === VERSION && /\d{4}-\d{2}-\d{2}/.test(cl.first) && cl.versions.at(-1) === '1.0.0' && cl.versions.join(',') === RELEASES.join(','), `about: changelog versions ${cl.versions}`)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('#modal-root .changelog-dialog') && !!document.querySelector('#modal-root .about-dialog'))
  await page.click('#about-done')
  await page.waitForFunction(() => !document.querySelector('#modal-root .about-dialog'))
  assert(await page.evaluate(() => document.activeElement?.id === 'menu-about'), 'about: „Fertig“ did not give the focus back')
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
}, undefined, DE)

// broken (--counter): `&nopadfocus=1`, the pad moves and activates no focus
await check('guide+about controller: the guide and about open by D-pad + A, ↓ reads the guide, B closes both and the changelog', 'pad guide:', async (ctx) => {
  const { page, errors } = await open(ctx, COUNTER ? 'nopadfocus=1' : '', [padStub(PS_ID)], false)
  await page.waitForSelector('#menu-guide')
  assert(await padSeek(page, 'down', (f) => f?.id === 'menu-settings', 16) && await padSeek(page, 'left', (f) => f?.id === 'menu-guide', 4), `pad guide: „Anleitung“ not reached (${JSON.stringify(await focusInfo(page))})`)
  await padTap(page, 'a')
  await page.waitForSelector('#modal-root .guide-dialog', { timeout: 3000 }).catch(() => { throw new Error('pad guide: A did not open the guide') })
  // ↓ reads on: the panel scrolls or the next section head takes the focus; A on a head folds it open
  const pos = () => page.evaluate(() => ({ top: document.querySelector('#modal-root .guide-dialog').scrollTop, sec: document.activeElement?.closest?.('.guide-section')?.dataset.section ?? null }))
  const p0 = await pos()
  await padTap(page, 'down')
  const p1 = await pos()
  assert(p1.top > p0.top || p1.sec !== p0.sec, `pad guide: ↓ moved nothing ${JSON.stringify([p0, p1])}`)
  assert(await padSeek(page, 'down', (f) => f?.text === 'So stößt du', 12), `pad guide: the section heads not reached (${JSON.stringify(await focusInfo(page))})`)
  await padTap(page, 'a')
  const opened = await page.evaluate(() => document.querySelector('.guide-section[data-section="stroke"]').open && document.querySelector('.guide-section[data-section="stroke"]').textContent)
  assert(opened && /L-Stick ← →: zielen/.test(opened) && /✕ antippen/.test(opened), 'pad guide: A did not fold „So stößt du“ open with PlayStation glyphs')
  await padTap(page, 'b')
  await page.waitForFunction(() => !document.querySelector('#modal-root .guide-dialog') && document.activeElement?.id === 'menu-guide', null, { timeout: 3000 }).catch(() => { throw new Error('pad guide: B did not close the guide back to its button') })
  assert(await padSeek(page, 'right', (f) => f?.id === 'menu-about', 4), `pad guide: „Über die App“ not reached (${JSON.stringify(await focusInfo(page))})`)
  await padTap(page, 'a')
  await page.waitForSelector('#modal-root .about-dialog', { timeout: 3000 }).catch(() => { throw new Error('pad guide: A did not open about') })
  assert(await padSeek(page, 'right', (f) => f?.id === 'about-changelog', 4), `pad guide: the changelog chip not reached (${JSON.stringify(await focusInfo(page))})`)
  await padTap(page, 'a')
  await page.waitForSelector('#modal-root .changelog-dialog', { timeout: 3000 }).catch(() => { throw new Error('pad guide: A did not open the changelog') })
  await padTap(page, 'b')
  await page.waitForFunction(() => !document.querySelector('#modal-root .changelog-dialog') && !!document.querySelector('#modal-root .about-dialog'), null, { timeout: 3000 }).catch(() => { throw new Error('pad guide: B did not close the changelog') })
  await padTap(page, 'b')
  await page.waitForFunction(() => !document.querySelector('#modal-root .about-dialog') && document.activeElement?.id === 'menu-about', null, { timeout: 3000 }).catch(() => { throw new Error('pad guide: B did not close about back to its button') })
  assert(await page.evaluate(() => !!document.querySelector('#modal-root .menu.start')), 'pad guide: the start menu is gone')
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
}, undefined, DE)

// --- achievements (1.10.0): a first stroke unlocks „Angestoßen“ for the player on turn, the toast says it (visibility,
// never display), the profile is kept in localStorage, and the pause menu's „Erfolge“ lists it as earned with its date.
// Counter: the toast element removed before the page starts (no toast).
for (const [label, vp, extra] of [['1280', undefined, {}], ['390', PHONE_VP, PHONE_EXTRA[0]]]) {
  await check(`achievements (${label}): a first stroke unlocks „Angestoßen“, the toast shows it inside the window, the profile is kept, „Erfolge“ lists it as earned`, 'achievements:', async (ctx) => {
    const init = COUNTER ? () => document.addEventListener('DOMContentLoaded', () => document.getElementById('ach-toast')?.remove()) : null
    const { page, errors } = await open(ctx, 'table=pool&lang=de', init)
    await page.evaluate(() => localStorage.removeItem('billard-profiles'))
    assert(await page.evaluate(() => window.__billard.shoot(0.12)), 'achievements: the break was refused')
    await page.waitForFunction(() => window.__billard.state().shots >= 1 && !window.__billard.state().playing, null, { timeout: 20_000 })
    await page.waitForFunction(() => document.querySelector('#ach-toast.show'), null, { timeout: 4000 }).catch(() => { throw new Error('achievements: no toast after the first stroke') })
    await page.waitForTimeout(450) // the slide-in settles
    const t = await page.evaluate(() => {
      const el = document.getElementById('ach-toast')
      const r = el.getBoundingClientRect()
      return { text: el.textContent, vis: getComputedStyle(el).visibility, r: [r.left, r.top, r.right, r.bottom], w: innerWidth, h: innerHeight, display: getComputedStyle(el).display }
    })
    assert(/Angestoßen|Cue up/.test(t.text) && t.vis === 'visible', `achievements: toast ${JSON.stringify(t)}`)
    assert(t.r[0] >= 0 && t.r[1] >= 0 && t.r[2] <= t.w && t.r[3] <= t.h, `achievements: toast outside the window ${JSON.stringify(t)}`)
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('billard-profiles') ?? '[]'))
    assert(stored.length >= 1 && stored[0].unlocked?.firstStroke, `achievements: profile not stored ${JSON.stringify(stored).slice(0, 200)}`)
    // a soft break can be a foul: its decision dialog is answered first
    if (await page.$('#modal-root .decide button')) await page.click('#modal-root .decide button')
    await page.waitForFunction(() => !document.querySelector('#modal-root .modal-back'), null, { timeout: 5000 })
    await page.click('#menu-btn')
    await page.waitForSelector('#pause-achievements')
    await page.click('#pause-achievements')
    await page.waitForSelector('#modal-root .ach-dialog')
    const d = await page.evaluate(() => ({ count: document.getElementById('ach-count')?.textContent, on: !!document.querySelector('.ach.on[data-key="firstStroke"] .ach-meta')?.textContent, over: document.documentElement.scrollWidth > innerWidth }))
    assert(/^1 von 100|^1 of 100/.test(d.count ?? '') || /von 100|of 100/.test(d.count ?? ''), `achievements: count ${d.count}`)
    assert(d.on && !d.over, `achievements: list ${JSON.stringify(d)}`)
    assert(errors.length === 0, `achievements: console errors ${errors.join(' | ')}`)
  }, vp, extra)
}

// --- the start menu as a whole and the statistics --------------------------------------------------------------------
/** Settings and one profile with 24 finished games (12 won), as the game stores them. */
const seedPlayer = () => {
  if (sessionStorage.getItem('seeded')) return
  sessionStorage.setItem('seeded', '1')
  const last = { kind: 'snooker', mode: 'match', level: 1, eightRules: 'wpa', location: 'dive' }
  localStorage.setItem('billard-settings', JSON.stringify({ lang: 'de', mode: 'ai', aiLevel: 2, names: ['Ada', 'Bo'], last }))
  const t = Math.floor(Date.now() / 1000)
  const history = Array.from({ length: 24 }, (_, i) => [`game-${i}`, t - i * 7200, i % 3 ? 0 : 1, i % 2 ? 2 : 4, i % 2, 6, 15, 1, 5, 400])
  const stats = { strokes: 360, pots: 144, fouls: 24, frames: 24, wins: 12, poolFrames: 16, poolWins: 8, snookerFrames: 8, snookerWins: 4, winStreak: 0, bestWinStreak: 1, bestPoolVisit: 5, aiPlayed2: 12, aiBeat2: 12, aiWin2: 12, duelFrames: 12, poolStrokes: 240, poolPots: 96, snookerStrokes: 120, snookerPots: 48, wholeFrames: 24, wholeFouls: 24, playSeconds: 9600 }
  const base = { created: '2026-12-01T00:00:00.000Z', updated: 5, unlocked: {}, cams: [], lastDay: '' }
  localStorage.setItem('billard-profiles', JSON.stringify([{ ...base, name: 'Ada', stats, history, since: { at: '2026-12-01T00:00:00.000Z', v: '1.32.0' } }, { ...base, name: 'Bo', stats: { strokes: 40, pots: 10, frames: 3, wins: 1, poolFrames: 3, poolWins: 1 } }]))
}
const touchDe = (width, height) => [{ width, height }, { ...PHONE_EXTRA[0], ...DE }]
for (const [label, vp, extra] of [['1280', { width: 1280, height: 800 }, DE], ['390', ...touchDe(390, 844)], ['844×390', ...touchDe(844, 390)]]) {
  // broken (--counter): a style gives the rooms a fixed height that no window has
  await check(`start menu (${label}): fits the window in every mode, targets ≥ 44 px, a room is chosen by its picture, „Wie zuletzt“ starts the last game`, 'start menu: does not fit', async (ctx) => {
    const tall = () => document.addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), { textContent: '.cards-room .cards-row { min-height: 900px !important }' })))
    const { page, errors } = await open(ctx, '', COUNTER ? [seedPlayer, tall] : seedPlayer, false)
    await page.waitForSelector('#menu-play')
    for (const [game, mode] of [['8ball', 'ai'], ['8ball', 'match'], ['snooker', 'training'], ['8ball', 'online']]) {
      await page.click(`label:has(#menu-game-${game})`)
      await page.click(`label:has(#menu-mode-${mode})`)
      await page.waitForTimeout(150)
      const m = await page.evaluate(() => {
        const p = document.querySelector('.menu.start')
        const small = [...p.querySelectorAll('button, a, input[type=text], label:has(input[type=radio])')].filter((e) => e.getClientRects().length).map((e) => [e.id || e.textContent.trim(), e.getBoundingClientRect()]).filter(([, r]) => r.height < 43.5 || r.width < 43.5)
        return { h: p.scrollHeight, vis: p.clientHeight, over: document.documentElement.scrollWidth - innerWidth, inner: p.scrollWidth - p.clientWidth, small: matchMedia('(pointer: coarse)').matches ? small.map(([n, r]) => `${n} ${Math.round(r.width)}×${Math.round(r.height)}`) : [] }
      })
      assert(m.h <= m.vis + 1 && m.over <= 0 && m.inner <= 0, `start menu: does not fit (${game}, ${mode}) ${JSON.stringify(m)}`)
      assert(m.small.length === 0, `start menu: targets under 44 px (${game}, ${mode}): ${m.small.join(', ')}`)
    }
    // a room by its picture: the page follows at once, the picture is there
    await page.click('label:has(#menu-location-miami)')
    await page.waitForFunction(() => document.documentElement.dataset.location === 'miami' && [...document.querySelectorAll('.cards-room img')].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 5000 })
    await page.click('label:has(#menu-mode-ai)')
    const say = await page.evaluate(() => ({ play: document.querySelector('#menu-play .go-what').textContent, again: document.querySelector('#menu-again .go-what').textContent, shown: document.getElementById('menu-again').getClientRects().length > 0 }))
    assert(say.play === '8-Ball gegen KI, Stark' && say.shown && say.again === 'Snooker zu zweit', `start menu: the buttons say ${JSON.stringify(say)}`)
    await page.click('#menu-again')
    await page.waitForFunction(() => !window.__billard.game().menu && window.__billard.game().kind === 'snooker', null, { timeout: 30_000 })
    const g = await game(page)
    assert(g.mode === 'match' && g.hud.players.map((p) => p.name).join() === 'Ada,Bo' && (await page.evaluate(() => document.documentElement.dataset.location)) === 'dive', `start menu: „Wie zuletzt“ started ${JSON.stringify([g.kind, g.mode, g.hud?.players?.map((p) => p.name)])}`)
    assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
  }, vp, extra)
}
for (const [label, vp, extra] of [['1280', { width: 1280, height: 800 }, DE], ['390', ...touchDe(390, 844)]]) {
  // broken (--counter): the stored games are gone (an older version's profile), so there is no form and no line
  await check(`statistics (${label}): figures, form, the chart walked by keys, the other game, the player kept on the way to the achievements and back, an old profile is honest`, 'statistics: form', async (ctx) => {
    const strip = () => localStorage.setItem('billard-profiles', localStorage.getItem('billard-profiles').replace(/"history":\[\[.*?\]\]/, '"history":[]'))
    const { page, errors } = await open(ctx, '', COUNTER ? [seedPlayer, strip] : seedPlayer, false)
    await page.click('#menu-stats')
    await page.waitForSelector('.stats-dialog')
    await page.waitForTimeout(700)
    const v = await page.evaluate(() => {
      const p = document.querySelector('.stats-dialog')
      return { figs: Object.fromEntries([...p.querySelectorAll('[data-fig]')].map((f) => [f.dataset.fig, f.querySelector('dd').textContent.replace(/\s/g, ' ')])), won: p.querySelectorAll('div.st-form .won').length, form: p.querySelectorAll('div.st-form .st-ball').length, line: p.querySelector('.st-line')?.getAttribute('d')?.split('L').length ?? 0, ai: p.querySelector('[data-opponent=ai2] b').textContent.replace(/\s/g, ' '), over: Math.max(p.scrollWidth - p.clientWidth, document.documentElement.scrollWidth - innerWidth), plot: p.querySelector('.st-plot svg')?.getBoundingClientRect().right ?? 0, right: p.getBoundingClientRect().right, foot: !!document.getElementById('stats-since') }
    })
    assert(v.form === 20 && v.won === 10 && v.line === 24, `statistics: form ${v.won}/${v.form}, line of ${v.line} games`)
    assert(v.figs.wins === '50 %' && v.figs.pots === '40 %' && v.figs.fouls === '1' && /^2 h 40 min$/.test(v.figs.time) && v.ai === '100 %' && !v.foot, `statistics: figures ${JSON.stringify(v)}`)
    assert(v.over <= 0 && v.plot <= v.right, `statistics: runs out of the window ${JSON.stringify(v)}`)
    const read = () => page.evaluate(() => document.querySelector('.st-read').textContent)
    const r0 = await read()
    await page.focus('#stats-walk')
    await page.keyboard.press('ArrowLeft')
    const r1 = await read()
    await page.keyboard.press('ArrowLeft')
    assert(r1 !== r0 && (await read()) !== r1, `statistics: ← does not walk the games (${r0} / ${r1})`)
    await page.click('label:has(#stats-kind-snooker)')
    assert((await page.evaluate(() => document.querySelector('.st-line').getAttribute('d').split('L').length)) === 8, 'statistics: „Snooker“ does not filter the line')
    // the other player (an older version's profile): its missing figures are said, and the choice goes along
    await page.click('#ach-player-select')
    await page.click('.dd-item:has-text("Bo")')
    const bo = await page.evaluate(() => ({ since: document.getElementById('stats-since')?.textContent, time: document.querySelector('[data-fig=time] dd').textContent, wins: document.querySelector('[data-fig=wins] dd').textContent.replace(/\s/g, ' '), form: !!document.querySelector('div.st-form') }))
    assert(bo.since && bo.time === '–' && bo.wins === '33 %' && !bo.form, `statistics: an old profile shows ${JSON.stringify(bo)}`)
    await page.click('#stats-achievements')
    await page.waitForSelector('.ach-dialog')
    const name = () => page.evaluate(() => document.querySelector('#ach-player-select').textContent.trim())
    assert(/^Bo/.test(await name()), `statistics: the achievements show ${await name()}`)
    await page.click('#ach-stats')
    await page.waitForSelector('.stats-dialog #stats-since')
    assert(/^Bo/.test(await name()), `statistics: back with ${await name()}`)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.stats-dialog') && !document.querySelector('.ach-dialog') && document.querySelector('.menu.start'))
    assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
  }, vp, extra)
}

// --- Datenschutz and Impressum as dialogs (branch rechtliches) --------------------------------------------------------
/** The open legal dialog: its title, text, where the focus is, its box, the „Fertig“ button's box. */
const legalState = (page, doc) => page.evaluate((doc) => {
  const p = document.querySelector(`#modal-root .legal-${doc}`)
  if (!p) return null
  const r = p.getBoundingClientRect()
  const done = document.getElementById('legal-done')?.getBoundingClientRect()
  const top = [...document.querySelectorAll('#modal-root .modal')].pop()
  return {
    title: p.querySelector('h2')?.textContent,
    text: p.querySelector('.legal-body')?.textContent ?? '',
    top: top === p,
    focus: document.activeElement?.className ?? '',
    inBody: !!document.activeElement?.closest?.('.legal-body'),
    scroll: p.scrollHeight > p.clientHeight,
    box: { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
    done: done ? { w: done.width, h: done.height, bottom: done.bottom } : null,
    back: !!p.querySelector('.page-only, a.back'),
    over: document.documentElement.scrollWidth - innerWidth,
    url: location.pathname,
  }
}, doc)
const LEGAL = {
  privacy: { title: 'Datenschutzerklärung für Billard', texts: ['1. Verantwortlicher', 'Berliner Beauftragte für Datenschutz'] },
  imprint: { title: 'Impressum', texts: ['Angaben gemäß § 5 DDG', 'Flughafenstraße 24', 'Dieses Spiel ist ein Angebot von celox.io.'] },
}
function legalOk(s, doc, vp, where) {
  assert(s, `legal dialogs: ${doc} did not open as a dialog ${where}`)
  const w = LEGAL[doc]
  assert(s.top && s.title === w.title && w.texts.every((x) => s.text.includes(x)) && !s.back && s.url === '/', `legal dialogs: ${doc} ${where} ${JSON.stringify({ ...s, text: s.text.slice(0, 80) })}`)
  assert(s.done && s.done.h >= 44 && s.done.w >= 44 && s.done.bottom <= vp.height + 0.5 && s.box.left >= 0 && s.box.right <= vp.width && s.over <= 0, `legal dialogs: ${doc} ${where} box ${JSON.stringify({ box: s.box, done: s.done, over: s.over })}`)
}
for (const [label, vp, extra] of [['1280', { width: 1280, height: 800 }, DE], ['390×844 touch', PHONE_VP, { ...PHONE_EXTRA[0], ...DE }]]) {
  // broken (--counter): `&nolegal=1`, the links navigate to their pages
  await check(`legal dialogs (${label}): the start menu's Datenschutz and Impressum open as dialogs (title, text, „Fertig“ ≥ 44 px), the privacy text opens the imprint on top, Escape and „Fertig“ give the focus back`, 'legal dialogs:', async (ctx) => {
    const { page, errors } = await open(ctx, COUNTER ? 'nolegal=1' : '', null, false)
    const touch = !!extra.hasTouch
    const hit = (sel) => (touch ? page.tap(sel) : page.click(sel))
    await page.waitForSelector('#menu-privacy')
    const foot = await page.evaluate(() => ['menu-privacy', 'menu-imprint'].map((id) => { const r = document.getElementById(id).getBoundingClientRect(); return { id, w: r.width, h: r.height, bottom: r.bottom } }))
    for (const f of foot) assert(f.h >= 44 && f.w >= 44, `legal dialogs: footer link ${JSON.stringify(f)}`)
    await hit('#menu-privacy')
    await page.waitForSelector('#modal-root .legal-privacy', { timeout: 3000 }).catch(() => {})
    const s = await legalState(page, 'privacy')
    legalOk(s, 'privacy', vp, 'from the start menu')
    const scrolled = await page.evaluate(() => document.querySelector('#modal-root .legal-privacy').scrollTop)
    assert(s.focus === 'legal-body' && scrolled === 0, `legal dialogs: privacy focus on ${s.focus}, scrolled ${scrolled}`)
    // the imprint named in the privacy text opens on top; Escape goes back to the privacy text
    await hit('#modal-root .legal-privacy .legal-body a[href="./impressum.html"]')
    await page.waitForSelector('#modal-root .legal-imprint', { timeout: 3000 }).catch(() => {})
    legalOk(await legalState(page, 'imprint'), 'imprint', vp, 'from the privacy text')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('#modal-root .legal-imprint'), null, { timeout: 3000 })
    assert((await legalState(page, 'privacy'))?.top, 'legal dialogs: Escape on the imprint did not go back to the privacy text')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('#modal-root .legal-dialog'), null, { timeout: 3000 })
    assert(await page.evaluate(() => document.activeElement?.id === 'menu-privacy' && !!document.querySelector('#modal-root .menu.start')), 'legal dialogs: Escape did not give the focus back to „Datenschutz“')
    await hit('#menu-imprint')
    await page.waitForSelector('#modal-root .legal-imprint', { timeout: 3000 }).catch(() => {})
    legalOk(await legalState(page, 'imprint'), 'imprint', vp, 'from the start menu')
    await hit('#legal-done')
    await page.waitForFunction(() => !document.querySelector('#modal-root .legal-dialog'), null, { timeout: 3000 })
    assert(await page.evaluate(() => document.activeElement?.id === 'menu-imprint'), 'legal dialogs: „Fertig“ did not give the focus back to „Impressum“')
    assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
  }, vp, extra)
}

// broken (--counter): `&nolegal=1`, the chips navigate to their pages
await check('legal dialogs (about): the about chips open Datenschutz and Impressum as dialogs over about and give the focus back', 'legal dialogs:', async (ctx) => {
  const vp = { width: 1280, height: 800 }
  const { page, errors } = await open(ctx, COUNTER ? 'nolegal=1' : '', null, false)
  await page.waitForSelector('#menu-about')
  await page.click('#menu-about')
  await page.waitForSelector('#modal-root .about-dialog')
  for (const [chip, doc, close] of [['about-privacy', 'privacy', 'Escape'], ['about-imprint', 'imprint', 'done']]) {
    await page.click('#' + chip)
    await page.waitForSelector(`#modal-root .legal-${doc}`, { timeout: 3000 }).catch(() => {})
    legalOk(await legalState(page, doc), doc, vp, 'from the about chip')
    if (close === 'Escape') await page.keyboard.press('Escape')
    else await page.click('#legal-done')
    await page.waitForFunction(() => !document.querySelector('#modal-root .legal-dialog'), null, { timeout: 3000 })
    assert(await page.evaluate((chip) => document.activeElement?.id === chip && !!document.querySelector('#modal-root .about-dialog'), chip), `legal dialogs: closing ${doc} did not give the focus back to its chip`)
  }
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
}, undefined, DE)

// broken (--counter): `&nopadfocus=1`, the pad moves and activates no focus
await check('legal controller: Datenschutz and Impressum open by D-pad + A from the start menu and the about chips, ↓ scrolls, B closes them back to their link', 'pad legal:', async (ctx) => {
  const { page, errors } = await open(ctx, COUNTER ? 'nopadfocus=1' : '', [padStub(PS_ID)], false)
  await page.waitForSelector('#menu-privacy')
  const opened = async (doc, where) => {
    await padTap(page, 'a')
    await page.waitForSelector(`#modal-root .legal-${doc}`, { timeout: 3000 }).catch(() => { throw new Error(`pad legal: A did not open ${doc} ${where}`) })
  }
  const closed = async (id, where) => {
    await padTap(page, 'b')
    await page.waitForFunction((id) => !document.querySelector('#modal-root .legal-dialog') && document.activeElement?.id === id, id, { timeout: 3000 }).catch(() => { throw new Error(`pad legal: B did not close the dialog back to ${id} ${where}`) })
  }
  assert(await padSeek(page, 'down', (f) => f?.id === 'menu-imprint', 16) && await padSeek(page, 'left', (f) => f?.id === 'menu-privacy', 3), `pad legal: „Datenschutz“ not reached (${JSON.stringify(await focusInfo(page))})`)
  await opened('privacy', 'from the start menu')
  // ↓ reads on: through the links in sight, then the long text scrolls (it opened at its top)
  const top = () => page.evaluate(() => document.querySelector('#modal-root .legal-privacy').scrollTop)
  const t0 = await top()
  for (let i = 0; i < 4 && (await top()) <= t0; i++) await padTap(page, 'down')
  assert(t0 === 0 && (await top()) > t0, `pad legal: ↓ did not scroll the privacy text (${t0} → ${await top()})`)
  await closed('menu-privacy', 'from the start menu')
  assert(await padSeek(page, 'right', (f) => f?.id === 'menu-imprint', 3), `pad legal: „Impressum“ not reached (${JSON.stringify(await focusInfo(page))})`)
  await opened('imprint', 'from the start menu')
  await closed('menu-imprint', 'from the start menu')
  assert(await padSeek(page, 'up', (f) => f?.id === 'menu-guide' || f?.id === 'menu-settings', 3) && await padSeek(page, 'right', (f) => f?.id === 'menu-about', 4), `pad legal: „Über die App“ not reached (${JSON.stringify(await focusInfo(page))})`)
  await padTap(page, 'a')
  await page.waitForSelector('#modal-root .about-dialog', { timeout: 3000 }).catch(() => { throw new Error('pad legal: A did not open about') })
  for (const [chip, doc] of [['about-privacy', 'privacy'], ['about-imprint', 'imprint']]) {
    assert(await padSeek(page, 'right', (f) => f?.id === chip, 5), `pad legal: ${chip} not reached (${JSON.stringify(await focusInfo(page))})`)
    await opened(doc, 'from the about chip')
    await closed(chip, 'from the about chip')
  }
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
}, undefined, DE)

// a phone in portrait with a notch (47 px) and a home bar (34 px): Chromium cannot emulate env(safe-area-inset-*),
// so the check sets the page's --inset-* properties that stand for them. No HUD button, the scoreboard, the spin panel
// or the update toast lies under the insets, and the toast is clear of the cue ball and of the HUD buttons.
// Broken (--counter): the safe-area padding removed (--safe-t/--safe-b back to a flat 12 px).
await check('phone portrait with safe areas (47 px top, 34 px bottom): no HUD button or toast under the insets, the toast clear of the cue ball', 'safe area:', async (ctx) => {
  const insets = (broken) => document.addEventListener('DOMContentLoaded', () => {
    const r = document.documentElement.style
    r.setProperty('--inset-t', '47px')
    r.setProperty('--inset-b', '34px')
    if (broken) {
      r.setProperty('--safe-t', '12px')
      r.setProperty('--safe-b', '12px')
    }
  })
  const { page } = await open(ctx, 'table=pool', `(${insets.toString()})(${COUNTER})`)
  await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 10_000 })
  await page.evaluate(() => window.__billard.pwa.show())
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const { boxes, cue, h } = await page.evaluate(() => {
    const vis = (el) => el && getComputedStyle(el).visibility === 'visible' && el.getClientRects().length > 0
    const els = [...document.querySelectorAll('.hud-btn, #scoreboard, #spin-ui, #update-toast')].filter(vis)
    return {
      boxes: els.map((el) => { const r = el.getBoundingClientRect(); return { id: el.id || el.className, top: r.top, bottom: r.bottom, left: r.left, right: r.right } }),
      cue: window.__billard.state().cue,
      h: innerHeight,
    }
  })
  assert(boxes.some((b) => b.id === 'update-toast') && boxes.length >= 4, `safe area: too few elements measured ${JSON.stringify(boxes)}`)
  const under = boxes.filter((b) => b.top < 47 || b.bottom > h - 34)
  assert(under.length === 0, `safe area: under the insets ${JSON.stringify(under)}`)
  const toast = boxes.find((b) => b.id === 'update-toast')
  const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  const hit = boxes.filter((b) => b !== toast && overlap(b, toast))
  assert(hit.length === 0, `safe area: the toast covers ${JSON.stringify(hit)}`)
  // the cue ball's area: 60 px round the cue ball on screen
  assert(cue && !overlap(toast, { left: cue.x - 60, right: cue.x + 60, top: cue.y - 60, bottom: cue.y + 60 }), `safe area: the toast covers the cue ball ${JSON.stringify({ toast, cue })}`)
}, { width: 390, height: 844 }, { deviceScaleFactor: 3, hasTouch: true, isMobile: true })

// --- the tray of potted balls and the 8-ball break note (polish task 5) --------------------------------------------------
/**
 * A full-power 8-ball break on seed 1, aimed a little below the rack's axis: it pots a stripe and keeps the breaker at
 * the table (WPA: the table stays open). Returns once the balls rest; `window.__banners` lists every banner text shown.
 */
async function pottingBreak(ctx, init = null) {
  const { page, errors } = await open(ctx, 'table=pool', init)
  await page.evaluate(() => {
    window.__banners = []
    const poll = () => {
      const b = document.getElementById('banner')
      if (b.classList.contains('show') && window.__banners.at(-1) !== b.textContent) window.__banners.push(b.textContent)
      requestAnimationFrame(poll)
    }
    poll()
  })
  await page.waitForFunction(() => window.__billard.state().settled)
  const sb = await page.evaluate(() => document.getElementById('scoreboard').getBoundingClientRect().height)
  assert(await page.evaluate(() => window.__billard.aim({ dir: { x: 1, y: -0.033 } }) && window.__billard.shoot(0.35)), 'the break was refused')
  await page.waitForFunction(() => window.__billard.state().shots === 1 && !window.__billard.state().playing, null, { timeout: 30_000 })
  await page.waitForFunction(() => window.__banners.length > 0, null, { timeout: 5000 }).catch(() => {})
  return { page, errors, sbBefore: sb }
}
/** The tray icons of both players: id (from the colour's ball number), dimmed, visible, their boxes. */
const trays = (page) => page.evaluate(() => [0, 1].map((p) => [...document.querySelectorAll(`#scoreboard .sb-player.p${p} .sb-tray .ball-icon`)].map((el) => {
  const r = el.getBoundingClientRect()
  const cs = getComputedStyle(el)
  return { n: el.dataset.n ?? null, dim: el.classList.contains('dim'), visible: cs.visibility === 'visible' && Number(cs.opacity) > 0.9 && r.width >= 10, left: r.left, right: r.right, top: r.top, bottom: r.bottom }
})))

// Broken (--counter): a style hides the tray.
await check('tray: after an 8-ball break that pots a stripe, the breaker\'s tray shows that ball, filled', 'tray does not show', async (ctx) => {
  const hide = () => document.addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), { textContent: '.sb-tray { visibility: hidden !important }' })))
  const { page, errors } = await pottingBreak(ctx, COUNTER ? hide : null)
  const g = await page.evaluate(() => window.__billard.game())
  const [a, b] = await trays(page)
  console.log(`  tray model ${JSON.stringify(g.hud.players.map((p) => p.tray))}; icons ${JSON.stringify([a.map((x) => x.n), b.map((x) => x.n)])}`)
  assert(g.hud.players[0].tray.length >= 1 && g.hud.players[0].tray.every((x) => x.on), `the break potted nothing for the breaker: ${JSON.stringify(g.hud.players[0].tray)}`)
  assert(a.length === g.hud.players[0].tray.length && b.length === 0, `tray does not match the model: ${a.length} / ${b.length} icons`)
  assert(a.every((x) => x.visible && !x.dim), `tray does not show the potted ball: ${JSON.stringify(a)}`)
  assert(a.every((x, i) => x.n === String(g.hud.players[0].tray[i].id)), `tray shows other balls: ${JSON.stringify(a.map((x) => x.n))}`)
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
}, { width: 1440, height: 900 })

// Broken (--counter): the banner's text is put back to the bare rule note („Legal break“) whenever it shows.
await check('break note: after an 8-ball break that pots a stripe, one banner says so in plain words, the table open, the breaker on', 'break note missing', async (ctx) => {
  const old = () => document.addEventListener('DOMContentLoaded', () => {
    const b = document.getElementById('banner')
    new MutationObserver(() => {
      if (b.textContent !== 'Legal break') b.textContent = 'Legal break'
    }).observe(b, { childList: true, characterData: true, subtree: true })
  })
  const { page } = await pottingBreak(ctx, COUNTER ? old : null)
  const banners = await page.evaluate(() => window.__banners)
  console.log(`  banners ${JSON.stringify(banners)}`)
  const want = /^(Stripes? potted – table stays open, your turn again|Halbe versenkt – Tisch bleibt offen, du bist weiter am Zug)$/
  assert(banners.length === 1, `break note missing: ${banners.length} banners ${JSON.stringify(banners)}`)
  assert(want.test(banners[0]), `break note missing: the banner said ${JSON.stringify(banners[0])}`)
  // and the breaker is really still at the table, the table open
  const g = await page.evaluate(() => window.__billard.game())
  assert(g.hud.players[0].active && g.hud.eight.open, `the breaker is not on / the table not open: ${JSON.stringify(g.hud)}`)
}, { width: 1440, height: 900 })

// Broken (--counter): the tray's balls drawn 30 px wide.
// --- round 2, task 7: the aiming hint gets out of the way on a phone ----------------------------------------------------
// A phone shows the one-line hint until the person has struck twice (counted per device in localStorage), then it hides
// by visibility and the camera's safe area stops counting it; a reload keeps it hidden; the pause menu's „Bedienung“
// card says what it said. Broken (--counter, debug &hintstay=1): strokes are not counted, the hint stays.
await check('hint 390: the touch hint hides after two own strokes (also after a reload), the safe area drops it, the pause menu has the controls help', 'hint stays', async (ctx) => {
  const q = `table=pool${COUNTER ? '&hintstay=1' : ''}`
  const { page, errors } = await open(ctx, q)
  const hintBox = () => page.evaluate(() => {
    const el = document.getElementById('hint')
    const r = el.getBoundingClientRect()
    return { vis: getComputedStyle(el).visibility, off: el.classList.contains('off') || el.hidden, top: r.top, bottom: r.bottom, w: r.width, h: r.height, text: el.textContent, state: window.__billard.state().hint }
  })
  await page.waitForFunction(() => window.__billard.state().hint.on, null, { timeout: 10_000 }).catch(() => {})
  const first = await hintBox()
  console.log(`  first visit: ${JSON.stringify(first)}`)
  assert(first.state.coarse, 'the phone context is not a coarse pointer')
  assert(first.state.on && first.vis === 'visible' && !first.off, `hint: not shown on the first visit ${JSON.stringify(first)}`)
  assert(first.h <= 30 && first.w <= 390 * 0.9, `hint: not one compact line (${first.w.toFixed(0)}×${first.h.toFixed(0)} px)`)
  // at the break the placed cue ball can still be moved, but nothing says so there: no prompt box, no pill
  const pr = await page.evaluate(() => ({ prompt: document.getElementById('prompt').classList.contains('off') ? '' : document.getElementById('prompt').textContent, pill: (() => { const el = document.getElementById('repick-hint'); return el.hidden || el.getBoundingClientRect().height === 0 ? 'hidden' : getComputedStyle(el).visibility })() }))
  assert(!/Long-press|Lang drücken|Hold the cue|lang drücken/.test(pr.prompt) && pr.pill !== 'visible', `a move-the-cue-ball prompt at the break: ${JSON.stringify(pr)}`)
  for (let i = 0; i < 2; i++) {
    const n = (await state(page)).shots
    if ((await state(page)).phase === 'place') await page.evaluate(() => window.__billard.aim({ place: 'auto' }))
    // the second stroke soft: a full one may scratch, and the move-the-cue-ball pill then sits where the hint was
    assert(await page.evaluate((pull) => window.__billard.aim({ dir: { x: 1, y: -0.033 } }) && window.__billard.shoot(pull), i === 0 ? 0.35 : 0.12), `stroke ${i + 1} was refused`)
    await page.waitForFunction((k) => window.__billard.state().shots > k && !window.__billard.state().playing, n, { timeout: 30_000 })
    await page.waitForTimeout(600)
    if ((await state(page)).phase === 'decide') await page.click('.modal-buttons button')
  }
  if ((await state(page)).phase === 'place') await page.evaluate(() => window.__billard.aim({ place: 'auto' }))
  await page.waitForFunction(() => window.__billard.state().settled && window.__billard.state().phase === 'aim', null, { timeout: 15_000 })
  await page.waitForTimeout(400)
  const after = await hintBox()
  const s = await state(page)
  console.log(`  after two strokes: ${JSON.stringify(after)}, safe ${JSON.stringify(s.safe)}`)
  assert(!after.state.on && after.vis === 'hidden', `hint stays after two strokes (counted ${after.state.strokes}, visibility ${after.vis})`)
  const stored = await page.evaluate(() => localStorage.getItem('billard-hint-seen'))
  assert(stored === '2', `the count is not stored: ${stored}`)
  // the hint's place (still laid out, only invisible) lies below the top the camera keeps free
  assert(s.safe && s.safe.top * 844 < after.bottom - 4, `safe area still counts the hint (top ${(s.safe?.top * 844).toFixed(0)} px, hint bottom ${after.bottom.toFixed(0)} px)`)
  await page.reload()
  await page.waitForFunction(() => window.__billard?.state().ready, null, { timeout: 40_000 })
  if ((await state(page)).phase === 'place') await page.evaluate(() => window.__billard.aim({ place: 'auto' }))
  await page.waitForTimeout(800)
  const later = await hintBox()
  // never shown on this visit: still [hidden] from the page (or hidden by visibility)
  assert(!later.state.on && (later.vis === 'hidden' || later.h === 0), `hint back after a reload (${JSON.stringify(later.state)})`)
  // „Bedienung“: a finger-sized button in the pause menu opens the controls tour on its touch tab, keyboard-operable
  await page.click('#menu-btn')
  await page.waitForSelector('#pause-controls', { timeout: 5000 })
  const btn = await page.evaluate(() => { const r = document.getElementById('pause-controls').getBoundingClientRect(); return { w: r.width, h: r.height } })
  assert(btn.w >= 44 && btn.h >= 44, `controls button too small: ${JSON.stringify(btn)}`)
  await page.click('#pause-controls')
  await page.waitForSelector('.tour-dialog .tour-text', { timeout: 5000 })
  const help = await page.evaluate(() => { const p = document.querySelector('.tour-dialog'), b = p.getBoundingClientRect(); return { text: p.querySelector('.tour-text').textContent, touch: document.getElementById('tour-device-touch').checked, focus: document.activeElement?.id, inside: b.left >= 0 && b.right <= innerWidth && b.bottom <= innerHeight } })
  assert(help.text.length > 20 && help.touch && help.inside, `controls tour incomplete: ${JSON.stringify(help)}`)
  assert(help.focus === 'tour-next', `the controls tour does not take the focus: ${help.focus}`)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('.tour-dialog') && document.getElementById('pause-resume'), null, { timeout: 5000 })
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
}, PHONE_VP, ...PHONE_EXTRA)

// --- the scoreboard turns see-through where it covers a pocket -------------------------------------------------------
// In the pool views (aim, top, tv) a pocket often lies under the scoreboard. There the scoreboard carries a radial mask
// (a window round the pocket) and the picture shows the table, not the panel: the screenshot at a point inside the pocket
// equals the same screenshot with the scoreboard hidden, while a point on the panel away from every pocket still differs.
// Broken (--counter, debug &nosbmask=1): no mask, the panel covers the pocket.
async function sbWindowCheck(ctx, label) {
  const { page, errors } = await open(ctx, `table=pool&hud=1&nosafe=1${COUNTER ? '&nosbmask=1' : ''}`)
  const measure = () => page.evaluate(() => {
    const b = document.getElementById('scoreboard').getBoundingClientRect()
    const s = window.__billard
    // each pocket on the cloth: its centre and the largest distance to four rim points (±x, ±y)
    const pk = s.pockets().map((p) => {
      const c = s.clothOnScreen(p.x, p.y)
      let r = 0
      for (const [dx, dy] of [[p.r, 0], [-p.r, 0], [0, p.r], [0, -p.r]]) { const e = s.clothOnScreen(p.x + dx, p.y + dy); r = Math.max(r, Math.hypot(e.x - c.x, e.y - c.y)) }
      return { x: c.x, y: c.y, r }
    })
    return { box: { l: b.left, t: b.top, r: b.right, b: b.bottom }, pk, mask: getComputedStyle(document.getElementById('scoreboard')).maskImage, holes: s.state().sbHoles, w: innerWidth, h: innerHeight }
  })
  const under = (info) => info.pk.map((p, k) => {
    const x = Math.min(Math.max(p.x, info.box.l), info.box.r)
    const y = Math.min(Math.max(p.y, info.box.t), info.box.b)
    return { k, p, x, y, d: Math.hypot(x - p.x, y - p.y) }
  }).filter((q) => q.d < q.p.r * 0.6)
  const verify = async (tag, info, hit) => {
    assert(info.holes.length > 0, `${tag}: no window in the scoreboard (the panel covers the pocket)`)
    assert(/radial-gradient/.test(info.mask), `${tag}: the scoreboard's mask is "${info.mask}", not a window (the panel covers the pocket)`)
    // every pocket under the panel has a window centred on it (within 4 px) and 1.6 × its screen radius (within 15 %)
    for (const q of hit) {
      const w = info.holes.find((h) => Math.hypot(h.x + info.box.l - q.p.x, h.y + info.box.t - q.p.y) <= 4)
      assert(w, `${tag}: no window within 4 px of the pocket at ${q.p.x.toFixed(0)}, ${q.p.y.toFixed(0)} (windows ${JSON.stringify(info.holes)})`)
      assert(Math.abs(w.r / (q.p.r * 1.6) - 1) <= 0.15, `${tag}: the window radius ${w.r.toFixed(1)} is not 1.6 × the pocket's ${q.p.r.toFixed(1)}`)
    }
    const q = hit[0]
    const pts = [[q.x / info.w, q.y / info.h]]
    const withBoard = await pixels(page, pts)
    await page.evaluate(() => (document.getElementById('scoreboard').style.visibility = 'hidden'))
    const without = await pixels(page, pts)
    await page.evaluate(() => (document.getElementById('scoreboard').style.visibility = ''))
    const diff = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])))
    console.log(`  ${tag}: ${hit.length} pocket(s) under the panel, window(s) ${JSON.stringify(info.holes.map((h) => [Math.round(h.x), Math.round(h.y), Math.round(h.r)]))}, pocket point ${JSON.stringify(withBoard[0])} vs ${JSON.stringify(without[0])}`)
    assert(diff(withBoard[0], without[0]) <= 12, `${tag}: the panel still covers the pocket (${JSON.stringify(withBoard[0])} vs ${JSON.stringify(without[0])})`)
    // the windows are local: together they leave most of the panel's width alone
    assert(info.holes.reduce((n, h) => n + 2 * h.r, 0) < (info.box.r - info.box.l) * 0.8, `${tag}: the windows eat the panel (${JSON.stringify(info.holes)})`)
    await page.screenshot({ path: `temp/sbmask/${tag.replace(/[ /]/g, '-')}.png` })
  }
  const settle = async (cam) => {
    await page.waitForTimeout(250) // the rig still reports the old pose as settled for a few frames after a change
    await page.waitForFunction((c) => window.__billard.state().settledMode === c, cam, { timeout: 15_000 })
    await page.waitForTimeout(600)
  }
  // The HUD-aware rig often keeps every pocket free of the panel. Force one real overlap so the mask is exercised.
  for (const cam of ['aim', 'top', 'tv']) {
    for (let i = 0; i < 8 && (await page.evaluate(() => window.__billard.mode())) !== cam; i++) {
      await page.keyboard.press('c')
      await page.waitForTimeout(300)
    }
    await settle(cam)
    const visiblePocket = ({ box, pk, w, h }) => pk.filter((p) =>
      p.x > 12 && p.y > 12 && p.x < w - 12 && p.y < h - 12 && p.r < (box.r - box.l) * .23
    ).sort((a, b) => a.r - b.r)[0]
    let infoBefore = await measure()
    if (!visiblePocket(infoBefore)) {
      // A tight portrait aim can crop all pockets. Reframe the same mode for this rendering test.
      await page.evaluate(() => window.__billard.lookFrom({ x: -3.8, y: .1, z: 3.3 }, { x: 0, y: 0, z: 0 }, 47))
      await settle(cam)
      infoBefore = await measure()
    }
    const width = infoBefore.box.r - infoBefore.box.l
    const height = infoBefore.box.b - infoBefore.box.t
    const pocket = visiblePocket(infoBefore)
    assert(pocket !== undefined, `${label} ${cam}: no visible pocket to cover`)
    await page.evaluate(({ pocket, width, height }) => {
      Object.assign(document.getElementById('scoreboard').style, {
        position: 'fixed', inset: 'auto', transform: 'none',
        width: `${width}px`, height: `${height}px`,
        left: `${Math.min(innerWidth - width, Math.max(0, pocket.x - width / 2))}px`,
        top: `${Math.min(innerHeight - height, Math.max(0, pocket.y - height / 2))}px`,
      })
    }, { pocket, width, height })
    await page.waitForTimeout(300)
    const info = await measure()
    const hit = under(info)
    assert(hit.length > 0, `${label} ${cam}: the fixture did not cover a pocket`)
    await verify(`${label} ${cam}`, info, hit)
    await page.evaluate(() => window.__billard.lookFrom(null))
  }
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
}
await check('scoreboard window 1440: a pocket under the scoreboard shows through it', 'covers the pocket', (ctx) => sbWindowCheck(ctx, 'w1440'), { width: 1440, height: 900 })
await check('scoreboard window 390: a pocket under the scoreboard shows through it', 'covers the pocket', (ctx) => sbWindowCheck(ctx, 'w390'), PHONE_VP, ...PHONE_EXTRA)


await check('tray 390: after the potting break and with both groups (8 balls each) the trays stay inside the window, above the prompt line', 'tray layout', async (ctx) => {
  const big = () => document.addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), { textContent: '.sb-tray .ball-icon { width: 30px !important; height: 30px !important }' })))
  const { page, sbBefore } = await pottingBreak(ctx, COUNTER ? big : null)
  const measure = () => page.evaluate(() => {
    const sb = document.getElementById('scoreboard').getBoundingClientRect()
    return { w: innerWidth, sw: document.documentElement.scrollWidth, sbBottom: sb.bottom, sbH: sb.height, sbLeft: sb.left, sbRight: sb.right, safeT: parseFloat(getComputedStyle(document.getElementById('hud')).top) }
  })
  const check1 = async (label) => {
    const m = await measure()
    const t = (await trays(page)).flat()
    // the prompt and the hint sit at safe-top + 128 px on a phone: the scoreboard must end above them
    const line = m.safeT + 128
    console.log(`  ${label}: ${t.length} icons, scoreboard ${m.sbH.toFixed(0)} px high (before the break ${sbBefore.toFixed(0)}), bottom ${m.sbBottom.toFixed(0)} / line ${line}, page ${m.sw}/${m.w}`)
    assert(t.length > 0, `${label}: no tray icons`)
    assert(m.sw <= m.w, `tray layout (${label}): the page overflows sideways (${m.sw} > ${m.w})`)
    assert(t.every((x) => x.left >= m.sbLeft - 0.5 && x.right <= m.sbRight + 0.5 && x.top >= 0), `tray layout (${label}): an icon outside the scoreboard`)
    assert(m.sbBottom <= line, `tray layout (${label}): the scoreboard runs down to ${m.sbBottom.toFixed(0)} px, over the prompt line at ${line}`)
    return m
  }
  const open1 = await check1('open table')
  // on a phone the row of balls takes no room while both trays are empty: with the first ball it adds one row, no more
  assert(open1.sbH <= sbBefore + 14, `tray layout (open table): the scoreboard grew from ${sbBefore.toFixed(0)} to ${open1.sbH.toFixed(0)} px`)
  await page.evaluate(() => window.__billard.flow.rules({ phase: 'groups', groups: ['stripes', 'solids'] }, [1, 3, 9, 10, 11]))
  await page.waitForFunction(() => document.querySelectorAll('#scoreboard .sb-tray .ball-icon').length === 16, null, { timeout: 5000 }).catch(() => {})
  await check1('groups')
}, PHONE_VP, ...PHONE_EXTRA)

// --- the 8-ball rule variant „Offiziell (WPA) / Kneipe“ (polish task 6) ------------------------------------------------
/** A click on the „Kneipe“ radio's label swallowed (the counter variant: the choice never reaches the menu). */
const swallowPub = () => document.addEventListener('click', (e) => {
  if (e.target instanceof Element && e.target.closest('label:has(#menu-rules-pub)')) {
    e.preventDefault()
    e.stopImmediatePropagation()
  }
}, true)

// The phone sees the segment only for 8-ball, with finger-sized targets; „Kneipe“ and „Play“ start a pub game whose
// scoreboard and pause menu name the rules, and the choice is kept. Broken (--counter): the click on „Kneipe“ is swallowed.
await check('rules: „Kneipe“ from the start menu reaches the game; scoreboard and pause menu name it, the choice is kept (390×844)', 'pub rules did not reach the game', async (ctx) => {
  const { page, errors } = await open(ctx, '', COUNTER ? swallowPub : null, false)
  await page.click('label:has(#menu-game-8ball)')
  await page.click('label:has(#menu-mode-match)')
  const seg = () => page.evaluate(() => [...document.querySelectorAll('label:has(input[name=menu-rules])')].map((l) => {
    const r = l.getBoundingClientRect()
    return { shown: l.getClientRects().length > 0, w: r.width, h: r.height, right: r.right }
  }))
  const s8 = await seg()
  assert(s8.length === 2 && s8.every((x) => x.shown && x.w >= 44 && x.h >= 44 && x.right <= 390), `rules segment not shown or too small for a finger: ${JSON.stringify(s8)}`)
  await page.click('label:has(#menu-game-snooker)')
  assert((await seg()).every((x) => !x.shown), 'the rules segment shows for snooker')
  await page.click('label:has(#menu-game-8ball)')
  await page.click('label:has(#menu-rules-pub)')
  await page.click('#menu-play')
  await page.waitForFunction(() => !window.__billard.game().menu && window.__billard.game().hud, null, { timeout: 10_000 })
  const g = await game(page)
  assert(g.hud?.eight?.rules === 'pub', `pub rules did not reach the game: ${JSON.stringify(g.hud?.eight)}`)
  const sb = await page.evaluate(() => document.querySelector('#scoreboard .sb-rules')?.textContent ?? null)
  assert(sb === 'Pub rules' || sb === 'Kneipenregeln', `the scoreboard does not name the pub rules: ${sb}`)
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('billard-settings') ?? '{}').eightRules)
  assert(stored === 'pub', `the choice is not kept: ${stored}`)
  await page.keyboard.press('Escape')
  await page.waitForSelector('#pause-resume', { timeout: 5000 })
  const pauseText = await page.evaluate(() => document.querySelector('.menu.pause .modal-text')?.textContent ?? '')
  assert(/Pub|Kneipe/.test(pauseText), `the pause menu does not name the rules: ${JSON.stringify(pauseText)}`)
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
}, PHONE_VP, ...PHONE_EXTRA)

// A scripted break through the debug hook (the same full-power break as the tray checks) in a pub game: it pots one
// group, so the breaker gets it and stays on, and the note says so. Broken (--counter): the game is started with WPA.
await check('rules: a pub break that pots one group gives the breaker that group, the note says so', 'pub break gave no group', async (ctx) => {
  const { page, errors } = await open(ctx, 'table=pool')
  await page.evaluate((r) => window.__billard.setGame('8ball', 'match', undefined, r), COUNTER ? 'wpa' : 'pub')
  await page.waitForFunction(() => window.__billard.state().phase === 'place', null, { timeout: 10_000 })
  await page.evaluate(() => {
    window.__banners = []
    const poll = () => {
      const b = document.getElementById('banner')
      if (b.classList.contains('show') && window.__banners.at(-1) !== b.textContent) window.__banners.push(b.textContent)
      requestAnimationFrame(poll)
    }
    poll()
    window.__billard.aim({ place: 'auto' })
  })
  await page.waitForFunction(() => window.__billard.state().settled && window.__billard.state().phase === 'aim', null, { timeout: 10_000 })
  assert(await page.evaluate(() => window.__billard.aim({ dir: { x: 1, y: -0.033 } }) && window.__billard.shoot(0.35)), 'the break was refused')
  await page.waitForFunction(() => window.__billard.state().shots === 1 && !window.__billard.state().playing, null, { timeout: 30_000 })
  await page.waitForFunction(() => window.__banners.length > 0, null, { timeout: 5000 }).catch(() => {})
  const g = await game(page)
  const banners = await page.evaluate(() => window.__banners)
  console.log(`  after the break: groups ${JSON.stringify(g.hud.players.map((p) => p.group))}, banners ${JSON.stringify(banners)}`)
  assert(g.hud.players[0].group && g.hud.players[0].active && !g.hud.eight.open, `pub break gave no group: ${JSON.stringify(g.hud)}`)
  assert(banners.length === 1 && /(you play |du spielst die )/.test(banners[0]), `the break note does not name the group: ${JSON.stringify(banners)}`)
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
}, { width: 1440, height: 900 })

// Online: A creates a pub room from the menu; the lobby names the rules, the create carries them, B (joining by the
// link, without a choice of its own) is told them by the server and sees them; A's break is checked against the server's
// hash on both pages. Broken (--counter): A's click on „Kneipe“ is swallowed (the room is WPA).
await check('online rules: A creates a pub room; lobby, server and B all play pub, both on the server\'s hash after the break', 'the room is not pub', async (ctx) => {
  const base = await gameServer()
  const ctxB = await browser.newContext(ONLINE_CTX)
  try {
    const { page: a, errors } = await open(ctx, '', COUNTER ? [wsTap, swallowPub] : wsTap, false, base)
    await a.click('label:has(#menu-game-8ball)')
    await a.click('label:has(#menu-mode-online)')
    await a.click('label:has(#menu-room-create)')
    await a.click('label:has(#menu-rules-pub)')
    await a.click('#menu-play')
    await a.waitForSelector('#lobby-link', { timeout: 10_000 })
    const sent = await a.evaluate(() => window.__wsOut.find((m) => m.t === 'create'))
    assert(sent?.eightRules === 'pub', `the room is not pub: create sent ${JSON.stringify(sent)}`)
    const lobby = await a.textContent('#lobby-rules')
    assert(/Pub|Kneipe/.test(lobby ?? ''), `the lobby does not name the rules: ${lobby}`)
    const code = (await online(a)).code
    const { page: b, errors: eb } = await open(ctxB, `room=${code}`, wsTap, false, base)
    // the joiner has no rules choice (the creator picked)
    assert(!(await b.isVisible('#menu-rules-pub')), 'the joiner is offered a rules choice')
    await b.click('#menu-play')
    await Promise.all([seated(a), seated(b)])
    const startB = await b.evaluate(() => window.__wsIn.find((m) => m.t === 'start'))
    // the scoreboard follows on the next frame after the start
    const pubHud = () => window.__billard.game().hud?.eight?.rules === 'pub'
    await Promise.all([a.waitForFunction(pubHud, null, { timeout: 5000 }), b.waitForFunction(pubHud, null, { timeout: 5000 })]).catch(() => {})
    const [ga, gb] = [await game(a), await game(b)]
    assert(startB?.eightRules === 'pub' && startB.game.rules.variant === 'pub', `the server did not start a pub game: ${JSON.stringify(startB?.game?.rules)}`)
    assert(ga.hud?.eight?.rules === 'pub' && gb.hud?.eight?.rules === 'pub', `the pages do not play pub: ${ga.hud?.eight?.rules} / ${gb.hud?.eight?.rules}`)
    const bannerB = await b.evaluate(() => window.__billard.game().banner)
    assert(/Pub|Kneipe/.test(bannerB), `B is not told the rules: ${JSON.stringify(bannerB)}`)
    await a.evaluate(() => window.__billard.aim({ place: 'auto' }))
    await a.waitForFunction(() => window.__billard.state().settled && window.__billard.state().phase === 'aim', null, { timeout: 10_000 })
    assert(await a.evaluate(() => window.__billard.aim({ dir: { x: 1, y: -0.033 } }) && window.__billard.shoot(0.35)), 'the break was refused')
    await bothAtRest(a, b, 1)
    const [fa, fb, sa, sb] = [await online(a), await online(b), await serverHash(a), await serverHash(b)]
    assert(sa && fa.hash === sa && fb.hash === sb && fa.mismatches === 0 && fb.mismatches === 0, `the pages split from the server: ${JSON.stringify([fa.hash === sa, fb.hash === sb, fa.mismatches, fb.mismatches])}`)
    assert(sa.includes('"variant":"pub"'), 'the server hash has no pub variant')
    assert([...errors, ...eb].length === 0, `console errors: ${[...errors, ...eb].join(' | ')}`)
  } finally {
    await ctxB.close()
  }
})

// trays after a reload (round 2 / task 2, Review Focus 2): A breaks an 8-ball frame (the break pots a ball on every
// seed: the table stays open after it, so A's tray comes from the stroke history, not from a group). A reloads and
// resumes the room: the server's pots list (`state.pots`) fills the tray again, the same as before; B's page, which
// played the whole frame, shows the same. Broken (--counter): `&noseed=1`, the page ignores the server's list.
await check('online trays: after a reload the open table\'s tray is complete again (the server\'s pots list)', 'the tray is not complete after the reload', async (ctx) => {
  const base = await gameServer()
  const ctxB = await browser.newContext(ONLINE_CTX)
  try {
    const { a, b, errors } = await room(base, ctx, ctxB, { qa: COUNTER ? '&noseed=1' : '' })
    await a.evaluate(() => window.__billard.aim({ place: 'auto' }))
    await a.waitForFunction(() => window.__billard.state().settled && window.__billard.state().phase !== 'place', null, { timeout: 10_000 })
    assert(await a.evaluate(() => window.__billard.aim({ dir: { x: 1, y: -0.033 } }) && window.__billard.shoot(0.35)), 'the break was refused')
    await bothAtRest(a, b, 1)
    const tray = async (page, seat) => (await game(page)).hud.players[seat].tray.map((x) => x.id)
    const before = await tray(a, 0)
    const pots = await b.evaluate(() => window.__wsIn.filter((m) => m.t === 'shot').length)
    assert(before.length > 0, `the break potted nothing for A's tray (${pots} strokes): the check needs a pot`)
    assert(JSON.stringify(await tray(b, 0)) === JSON.stringify(before), `B shows another tray for A: ${await tray(b, 0)} vs ${before}`)
    await a.reload()
    await seated(a)
    await a.waitForTimeout(400)
    const st = await a.evaluate(() => window.__wsIn.find((m) => m.t === 'state'))
    assert(st && Array.isArray(st.pots) && st.pots.length === 1 && st.pots[0].shooter === 0, `the resumed state carries no pots list: ${JSON.stringify(st?.pots)}`)
    const after = await tray(a, 0)
    assert(JSON.stringify(after) === JSON.stringify(before), `the tray is not complete after the reload: ${JSON.stringify(after)} instead of ${JSON.stringify(before)}`)
    assert([...errors].length === 0, `console errors: ${errors.join(' | ')}`)
  } finally {
    await ctxB.close()
  }
})

// Ball return task 3 (online, Review Focus 3): A breaks an 8-ball frame (every seed pots a ball on the break), both
// pages show the potted balls in their returns; A reloads and resumes the room: its return shows
// them again (which lies where is each page's own solver's doing). Broken (--counter): `&noreturn=1` on A, nothing comes back in its return.
await check('online return: after a reload the ball return shows the break\'s balls on both pages', 'A\'s return differs from B\'s', async (ctx) => {
  const base = await gameServer()
  const ctxB = await browser.newContext(ONLINE_CTX)
  try {
    const { a, b, errors } = await room(base, ctx, ctxB, { qa: COUNTER ? '&noreturn=1' : '' })
    await a.evaluate(() => window.__billard.aim({ place: 'auto' }))
    await a.waitForFunction(() => window.__billard.state().settled && window.__billard.state().phase !== 'place', null, { timeout: 10_000 })
    assert(await a.evaluate(() => window.__billard.aim({ dir: { x: 1, y: -0.033 } }) && window.__billard.shoot(0.35)), 'the break was refused')
    await bothAtRest(a, b, 1)
    // the potted object balls (the cue ball can come back to the table): what the game says
    const potted = (await state(b)).balls.filter((x) => x.potted && x.id !== 0).map((x) => x.id)
    assert(potted.length > 0, 'the break potted nothing: the check needs a pot')
    await b.waitForFunction((n) => window.__billard.state().returned.length >= n, potted.length, { timeout: 15_000 }).catch(() => {})
    const rb = (await state(b)).returned.filter((id) => id !== 0) // object balls: after a reload the cue ball's place comes from the server's list, which has none
    assert(rb.length === potted.length && potted.every((id) => rb.includes(id)), `B's return does not show the potted balls: ${JSON.stringify(rb)} vs ${JSON.stringify(potted)}`)
    await a.reload()
    await seated(a)
    await a.waitForFunction((n) => window.__billard.state().returned.length >= n, potted.length, { timeout: 15_000 }).catch(() => {})
    const ra = (await state(a)).returned.filter((id) => id !== 0)
    assert(JSON.stringify([...ra].sort()) === JSON.stringify([...rb].sort()), `after the reload A's return differs from B's: ${JSON.stringify(ra)} vs ${JSON.stringify(rb)}`)
    assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
  } finally {
    await ctxB.close()
  }
})

// version (round 2 / task 2, Review Focus 1): a page of another build (`&fakev=old`, debug) asks for a room; the server
// answers `error version`, no room is made, the page shows „Neue Version – bitte neu laden“ with a reload button and
// plays nothing. Broken (--counter): the notice is hidden (a style), as if the page played on silently.
await check('online version: a page of another build gets the reload notice, no room, nothing played', 'no reload notice', async (ctx) => {
  const base = await gameServer()
  const hide = () => document.addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), { textContent: '.modal.message { visibility: hidden !important }' })))
  const { page, errors } = await open(ctx, 'online=create&table=pool&fakev=old', COUNTER ? [wsTap, hide] : wsTap, false, base)
  await page.waitForFunction(() => window.__wsIn.some((m) => m.t === 'error'), null, { timeout: 15_000 })
  const seen = await page.evaluate(() => ({ out: window.__wsOut.map((m) => ({ t: m.t, v: m.v })), in: window.__wsIn.map((m) => m.reason ?? m.t), o: window.__billard.online() }))
  assert(seen.out[0]?.t === 'create' && seen.out[0].v === 'old', `the page did not send its version: ${JSON.stringify(seen.out)}`)
  assert(seen.in.includes('version') && !seen.in.includes('room') && !seen.in.includes('start'), `the server did not refuse the version: ${JSON.stringify(seen.in)}`)
  const notice = () => page.evaluate(() => {
    const btn = document.getElementById('online-reload')
    const box = btn?.closest('.modal')
    return { visible: !!btn && getComputedStyle(btn).visibility === 'visible' && btn.getClientRects().length > 0 && !!box && getComputedStyle(box).visibility === 'visible', text: box?.textContent ?? '', button: btn?.textContent ?? '' }
  })
  await page.waitForFunction(() => !!document.getElementById('online-reload'), null, { timeout: 5000 }).catch(() => {})
  const n = await notice()
  assert(n.visible && /Neue Version – bitte neu laden|New version – please reload/.test(n.text) && /Neu laden|Reload/.test(n.button), `no reload notice: ${JSON.stringify(n)}`)
  assert(seen.o?.started === false, `the page started a frame: ${JSON.stringify(seen.o)}`)
  // the button loads the page again (the new version)
  await Promise.all([page.waitForEvent('load', { timeout: 15_000 }), page.click('#online-reload')])
  assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
})

// --- the phone preset (plan ruling „Phone targets“; the full measurement is `npm run perf -- --mobile`) ----------------
const PHONE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const PHONE = [{ width: 390, height: 844 }, { deviceScaleFactor: 3, hasTouch: true, isMobile: true, userAgent: PHONE_UA }]
await check('phone preset: automatic quality picks medium, without ambient occlusion and depth of field', 'phone: level', async (ctx) => {
  const { page } = await open(ctx, `table=pool${COUNTER ? '&q=ultra' : ''}`)
  const q = await page.evaluate(() => ({ level: window.__quality.level(), passes: window.__quality.passes() }))
  assert(q.level === 'medium', `phone: level ${q.level}, not medium`)
  assert(!q.passes.includes('gtao') && !q.passes.includes('bokeh'), `phone: passes ${q.passes.join(' ')}`)
}, ...PHONE)
// iPadOS 13+ reports a Mac user agent; only Mac platform + more than one touch point gives an iPad away. Emulated like
// Playwright's "iPad Pro 11" (834×1194, DPR 2, touch) with the Mac UA, platform MacIntel and 5 touch points. The tablet
// starts at medium (not the M1's high) and its ceiling is high. Counter: the detection forced to desktop (one touch point).
const IPAD_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
const IPAD = [{ width: 834, height: 1194 }, { deviceScaleFactor: 2, hasTouch: true, isMobile: true, userAgent: IPAD_UA }]

// The loading screen (client/src/loading): the game's own code is held back for a moment, as on a slow line.
for (const [name, viewport, extra] of [['1280', { width: 1280, height: 800 }, {}], ['390, touch', { width: 390, height: 844 }, { hasTouch: true, isMobile: true, deviceScaleFactor: 3, userAgent: PHONE_UA }]])
  await check(`loading (${name}): the chalk drawing and the filling bar while the game is on its way, then a complete picture at once`, 'loading: ', async (ctx) => {
    const page = await ctx.newPage()
    let go = () => {}
    const held = new Promise((ok) => (go = ok))
    await page.route(/assets\/main-.*\.js$/, async (r) => { await held; await r.continue() })
    if (COUNTER) await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { document.querySelector('.ld-board').style.visibility = 'hidden' }))
    await page.goto(`${BASE}?debug=1`, { waitUntil: 'commit' })
    await page.waitForSelector('#loading .ld-fill')
    await page.waitForTimeout(3200)
    const box = await page.evaluate(() => {
      const at = (c) => { const r = document.querySelector(`#loading ${c}`).getBoundingClientRect(); return { x: r.x, y: r.y, r: r.right, b: r.bottom } }
      return { foot: at('.ld-foot'), fill: at('.ld-fill'), share: document.querySelector('.ld-share').textContent, now: Number(document.getElementById('loading').getAttribute('aria-valuenow')), status: document.querySelector('.ld-status').textContent, caption: document.querySelector('.ld-caption').textContent, w: innerWidth, h: innerHeight, wide: document.documentElement.scrollWidth }
    })
    assert(box.now > 5 && box.now < 30 && box.fill.r > box.foot.x + 5 && box.fill.r < box.foot.r - 5 && box.share === `${box.now} %`, `loading: the bar does not fill ${JSON.stringify(box)}`)
    assert(box.status && /km\/h/.test(box.caption), `loading: no words ${JSON.stringify(box)}`)
    assert(box.foot.x >= 0 && box.foot.r <= box.w && box.foot.b <= box.h && box.wide <= box.w, `loading: outside the window ${JSON.stringify(box)}`)
    // chalk on the slate: bright pixels in the upper part
    const grid = Array.from({ length: 24_000 }, (_, i) => [((i % 200) + 0.5) / 200, ((Math.floor(i / 200) + 0.5) / 120) * 0.6])
    const bright = (await pixels(page, grid)).filter(([r, g, b]) => r > 140 && g > 140 && b > 115).length
    assert(bright > 120, `loading: nothing drawn (${bright} bright pixels)`)
    await page.evaluate(() => {
      const el = document.getElementById('loading')
      new MutationObserver(() => {
        if (el.classList.contains('done') && !window.__shown) window.__shown = { warmed: window.__billard.state().warmed, frames: window.__billard.state().frames, programs: window.__quality.programsList().length }
      }).observe(el, { attributes: true })
    })
    go()
    await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 60_000 })
    const shown = await page.evaluate(() => window.__shown)
    assert(shown?.warmed && shown.frames <= 2, `loading: gone before the picture was complete ${JSON.stringify(shown)}`)
    await page.waitForTimeout(700)
    const after = await page.evaluate(() => window.__quality.programsList().length)
    assert(after <= shown.programs, `loading: ${after - shown.programs} shader programs built after the picture was shown`)
  }, viewport, extra)

await check('loading: a download that fails says so instead of rolling on', 'loading: no message', async (ctx) => {
  const page = await ctx.newPage()
  if (!COUNTER) await page.route(/assets\/main-.*\.js$/, (r) => r.abort())
  await page.goto(`${BASE}?debug=1`)
  await page.waitForFunction(() => document.getElementById('loading').classList.contains('error') && document.querySelector('.ld-message').getClientRects().length > 0, null, { timeout: 15_000 }).catch(() => { throw new Error('loading: no message') })
})
await check('iPad (Mac user agent, 5 touch points): automatic quality starts at medium with a ceiling of high, the touch hint applies', 'ipad:', async (ctx) => {
  const touch = COUNTER ? 1 : 5
  const { page } = await open(ctx, 'table=pool', `Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel' }); Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => ${touch} })`)
  const q = await page.evaluate(() => ({ level: window.__quality.level(), ceiling: window.__quality.ceiling(), coarse: window.__billard.state().hint.coarse }))
  assert(q.level === 'medium', `ipad: starts at ${q.level}, not medium (taken for a desktop)`)
  assert(q.ceiling === 'high', `ipad: ceiling ${q.ceiling}, not high`)
  assert(q.coarse, 'ipad: the touch hint does not apply (not a coarse pointer)')
}, ...IPAD)
await check('phone preset: median frame ≤ 33.4 ms while aiming at medium (4× CPU)', 'phone: aiming median', async (ctx) => {
  // q=ultra at DPR 3 does NOT miss on this machine's GPU (median 16.7 ms, the CPU throttle does not slow the GPU), so
  // the broken variant is a slow page instead: 40 ms of main-thread work in every animation frame
  const busy = COUNTER ? () => {
    const raf = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (cb) => raf((t) => {
      const end = performance.now() + 40
      while (performance.now() < end);
      cb(t)
    })
  } : null
  const { page } = await open(ctx, 'table=pool&cam=aim', busy)
  await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 30_000 })
  await page.waitForTimeout(2500) // automatic quality judges a two-second window
  const r = await page.evaluate(() => new Promise((done) => {
    const times = []
    let last = performance.now()
    const end = last + 3000
    const tick = (now) => {
      times.push(now - last)
      last = now
      if (now < end) requestAnimationFrame(tick)
      else done({ times, level: window.__quality.level() })
    }
    requestAnimationFrame(tick)
  }))
  const med = median(r.times)
  console.log(`  phone aiming: median ${med.toFixed(1)} ms over ${r.times.length} frames at ${r.level}`)
  // the median first: a slow page also makes automatic quality step down (the counter variant ends at low)
  assert(med <= 33.4, `phone: aiming median ${med.toFixed(1)} ms over 33.4 ms`)
  assert(r.level === 'medium', `phone: level ${r.level} while aiming, not medium`)
}, ...PHONE)

await browser.close()
if (!REMOTE) server.close()
killGameServers()
let wrong = 0
let skipped = 0
for (const [name, ok, msg, ms, caught] of results) {
  if (ok === null) {
    skipped++
    console.log(`– ${name} — skipped: ${msg}`)
    continue
  }
  const good = COUNTER ? !ok && msg.includes(caught) : ok
  if (!good) wrong++
  const tag = COUNTER ? (ok ? 'PASSED (should fail)' : good ? 'failed as expected' : `failed for another reason (expected "${caught}")`) : ok ? 'ok' : 'FAIL'
  console.log(`${good ? '✓' : '✗'} ${name} — ${tag}${msg ? `: ${msg}` : ''} (${(ms / 1000).toFixed(1)} s)`)
}
const ran = results.length - skipped
console.log(`${ran - wrong}/${ran} ${COUNTER ? 'checks caught their broken variant' : 'checks passed'}${skipped ? `, ${skipped} skipped` : ''}${REMOTE ? ` against ${REMOTE}` : ''}`)
process.exit(wrong || ran === 0 ? 1 : 0)
