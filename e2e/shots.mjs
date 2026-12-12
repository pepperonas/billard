// Screenshots of the scene for visual review: builds the client, serves dist/ and renders pool and snooker tables
// from a few views into temp/shots/*.png. Usage: npm run shots -- --only=pool-top --q=low --location=miami
import { spawn, spawnSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { extname, join, normalize, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const ROOT = process.cwd()
const DIST = resolve(process.argv.find((arg) => arg.startsWith('--dist='))?.slice(7) ?? 'dist')
const LOCATION = process.argv.find((arg) => arg.startsWith('--location='))?.slice(11) ?? 'club'
const OUT = LOCATION === 'club' ? join(ROOT, 'temp/shots') : join(ROOT, 'temp/shots', LOCATION)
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
  for (const script of ['build', 'build:server']) {
    const b = spawnSync('npm', ['run', script], { stdio: 'inherit' })
    if (b.status !== 0) process.exit(b.status ?? 1)
  }
}
mkdirSync(OUT, { recursive: true })

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.hdr': 'application/octet-stream', '.md': 'text/plain' }
const server = createServer((req, res) => {
  const account = { '/api/google': { enabled: false }, '/api/me': { signedIn: false } }[new URL(req.url, 'http://x').pathname]
  if (account) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(account))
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
  // plain views of the opening position, then the demo break (seed 1) frozen at a playback time (&freeze=<s>):
  // mid-motion, and balls dropping into pockets (pool: ball 1 into pocket 0 at 2.685 s, ball 10 into the middle
  // pocket 4 at 3.438 s; snooker: red 1 into the middle pocket 4 at 4.963 s)
  const BREAK = {
    pool: [['angle', 0.45], ['top', 0.45], ['rack', 0.45], ['pocket', 2.72], ['middle', 3.5], ['middle', 3.62]],
    snooker: [['angle', 0.7], ['top', 0.7], ['rack', 0.7], ['middle', 5.03], ['middle', 5.16]],
  }
  const jobs = []
  for (const table of ['pool', 'snooker']) {
    for (const view of ['top', 'angle', 'pocket', 'middle', 'rail', 'rack', 'wide', 'film']) jobs.push({ table, view, name: `${table}-${view}`, extra: '' })
    for (const [view, f] of BREAK[table])
      jobs.push({ table, view, name: `${table}-break-${view}-${f}`, extra: `&demo=break&freeze=${f}` })
  }
  // a jump shot off the table (pool only; the cue ball leaves over the near long cushion at ~0.2 s)
  for (const [view, f] of [['angle', 0.23], ['angle', 0.36], ['rail', 0.21], ['rail', 0.3]])
    jobs.push({ table: 'pool', view, name: `pool-jump-${view}-${f}`, extra: `&demo=jump&freeze=${f}` })
  // the in-game camera rig (no fixed view): its three modes per table, landscape and a phone held upright
  for (const table of ['pool', 'snooker'])
    for (const cam of ['top', 'aim', 'tv']) {
      jobs.push({ table, view: null, name: `${table}-cam-${cam}`, extra: `&cam=${cam}&hud=0` })
      jobs.push({ table, view: null, name: `${table}-cam-${cam}-portrait`, extra: `&cam=${cam}`, size: { width: 390, height: 844 } })
    }
  // the cue (step 5): at rest in the aim camera, drawn back, raised over the rail (cue ball against the near rail,
  // aimed away from it), and the spin disc + elevation slider at 1440 and on a phone held upright
  const W = { width: 1440, height: 900 }
  const RAIL = { place: { x: -0.85, y: -(1.27 / 2 - 0.028575 - 0.002) }, dir: { x: 0.25, y: 1 } }
  jobs.push({ table: 'pool', view: null, name: 'pool-cue-rest', extra: '&cam=aim&hud=0', size: W, setup: {} })
  jobs.push({ table: 'pool', view: null, name: 'pool-cue-pulled', extra: '&cam=aim&hud=0', size: W, setup: { pull: 0.3 } })
  jobs.push({ table: 'pool', view: null, name: 'pool-cue-rail', extra: '&cam=aim&hud=0', size: W, setup: RAIL })
  jobs.push({ table: 'pool', view: null, name: 'pool-cue-rail-tv', extra: '&cam=tv&hud=0', size: W, setup: { ...RAIL, pull: 0.15 } })
  jobs.push({ table: 'snooker', view: null, name: 'snooker-cue-rest', extra: '&cam=aim&hud=0', size: W, setup: { pull: 0.1 } })
  jobs.push({ table: 'pool', view: null, name: 'pool-cue-ui', extra: '&cam=aim', size: W, setup: { ...RAIL, a: 0.3, b: -0.25 } })
  jobs.push({ table: 'pool', view: null, name: 'pool-cue-ui-portrait', extra: '&cam=aim', size: { width: 390, height: 844 }, dpr: 2, touch: true, setup: { a: -0.2, b: 0.35 } })
  // the aim guides (step 5): a cut onto the rack in all three levels, a bank shot, snooker, a phone held upright
  const CUT = { place: { x: -0.7, y: 0.1 }, dir: { x: 1, y: -0.07 } }
  for (const g of ['ghost', 'line', 'off']) jobs.push({ table: 'pool', view: null, name: `pool-guides-${g}`, extra: `&cam=aim&hud=0&guides=${g}`, size: W, setup: CUT })
  jobs.push({ table: 'pool', view: null, name: 'pool-guides-top', extra: '&cam=top&hud=0', size: W, setup: CUT })
  jobs.push({ table: 'pool', view: null, name: 'pool-guides-bank', extra: '&cam=aim&hud=0', size: W, setup: { place: { x: -0.7, y: -0.2 }, dir: { x: 0.45, y: 1 } } })
  jobs.push({ table: 'pool', view: null, name: 'pool-guides-bank-top', extra: '&cam=top&hud=0', size: W, setup: { place: { x: -0.7, y: -0.2 }, dir: { x: 0.45, y: 1 } } })
  jobs.push({ table: 'snooker', view: null, name: 'snooker-guides', extra: '&cam=aim&hud=0', size: W, setup: { place: { x: -1.2, y: 0.2 }, dir: { x: 1, y: -0.02 } } })
  jobs.push({ table: 'pool', view: null, name: 'pool-guides-portrait', extra: '&cam=aim', size: { width: 390, height: 844 }, dpr: 2, touch: true, setup: CUT })
  // the game's UI (step 5 / task 5): start menu, scoreboards, ball in hand with a refused spot, the 8-ball call, the
  // snooker nomination (free ball), a decision, the end of a game, the settings, the pause menu, training — at 1440
  // and on a phone held upright. `ui` = expressions run in the page in order (the debug flow hooks).
  const F = 'window.__billard.flow'
  const B0 = 'window.__billard'
  const NAMES = `['Ada', 'Bo']`
  const UI = [
    ['menu', null, '', []],
    ['hud-8ball', 'pool', '&cam=aim', [`${F}.start('8ball', 'match', ${NAMES})`, `${F}.rules({ phase: 'groups', groups: ['solids', 'stripes'], ballInHand: 'none', turn: 1 }, [1, 2, 9, 12, 13])`]],
    ['hud-snooker', 'snooker', '&cam=aim', [`${F}.start('snooker', 'match', ${NAMES})`, `${F}.rules({ scores: [34, 12], breakPoints: 9, on: 'colour', ballInHand: 'none', turn: 0 }, [1, 2, 3, 4])`]],
    ['place-invalid', 'pool', '&cam=top', [`${F}.start('8ball', 'match', ${NAMES})`, `${F}.place(0.3, 0.1, 'move')`]],
    ['call', 'pool', '&cam=aim', [`${F}.start('8ball', 'match', ${NAMES})`, `${F}.rules({ phase: 'groups', groups: ['solids', 'stripes'], ballInHand: 'none', turn: 0 }, [1, 2, 3, 4, 5, 6, 7])`]],
    ['call-chosen', 'pool', '&cam=aim', [`${F}.start('8ball', 'match', ${NAMES})`, `${F}.rules({ phase: 'groups', groups: ['solids', 'stripes'], ballInHand: 'none', turn: 0 }, [1, 2, 3, 4, 5, 6, 7])`, `${F}.call(3)`]],
    ['settings-de', 'pool', '&cam=aim', [`${F}.start('8ball', 'match', ${NAMES})`, `${F}.settings()`, `document.querySelector('label:has(input[value=de]) input').click()`]],
    ['nominate', 'snooker', '&cam=aim', [`${F}.start('snooker', 'match', ${NAMES})`, `${F}.rules({ scores: [20, 41], on: 'red', freeBall: true, ballInHand: 'none', turn: 1 }, [1, 2, 3])`]],
    ['decision', 'snooker', '&cam=aim', [`${F}.start('snooker', 'match', ${NAMES})`, `${F}.decision(['playOn', 'putBack', 'replace', 'freeBall'])`]],
    ['over', 'snooker', '&cam=aim', [`${F}.start('snooker', 'match', ${NAMES})`, `${F}.rules({ scores: [72, 45] })`, `${F}.over(0)`]],
    ['settings', 'pool', '&cam=aim', [`${F}.start('8ball', 'match', ${NAMES})`, `${F}.settings()`]],
    ['pause', 'pool', '&cam=aim', [`${F}.start('8ball', 'match', ${NAMES})`, `${F}.pause()`]],
    ['training', 'pool', '&cam=aim', [`${F}.start('8ball', 'training')`]],
    // against the computer (step 6 / task 7): the menu with the strength, and the computer thinking on its turn (its
    // search never answers here, so the picture holds still)
    ['menu-ai', null, '', [`document.querySelector('#menu-mode-ai').click()`, `document.querySelector('#menu-level-3').click()`]],
    ['ai-thinking', 'pool', '&cam=aim', [`${F}.start('8ball', 'ai', ['Ada', ''], 3)`, `${B0}.aim({ place: 'auto', dir: { x: 1, y: 0.01 } })`, `${F}.rules({ turn: 1 })`]],
  ]
  /** Init script for `ai-thinking`: the computer's search requests never reach its worker. */
  const SILENCE_AI = `(() => { const post = Worker.prototype.postMessage; Worker.prototype.postMessage = function (m, ...r) { if (m && typeof m === 'object' && 'level' in m && 'seed' in m) return; return post.call(this, m, ...r) } })()`
  for (const [n, table, extra, ui] of UI)
    for (const [suffix, size, touch] of [['', W, false], ['-portrait', { width: 390, height: 844 }, true]])
      jobs.push({ table, view: null, name: `ui-${n}${suffix}`, extra, size, dpr: touch ? 2 : 1, touch, ui, init: n === 'ai-thinking' ? SILENCE_AI : null })
  // cameras in play (step 5 / task 6): the chosen camera during a stroke (frozen at 0.5 s), zoomed in and out, slow
  // motion near a pocket (a ball that stops just short of a corner pocket, frozen inside the slow window), the replay
  // started after a stroke, and the overview cameras on a phone held upright with the HUD (scoreboard, spin panel)
  const B = 'window.__billard'
  const BREAK_UI = [`${B}.aim({ place: 'auto', dir: { x: 1, y: 0.01 } })`, `${B}.shoot(0.3)`]
  for (const cam of ['aim', 'top', 'tv']) jobs.push({ table: 'pool', view: null, name: `play-stroke-${cam}`, extra: `&cam=${cam}&freeze=0.5`, size: W, ui: BREAK_UI })
  jobs.push({ table: 'pool', view: null, name: 'play-stroke-aim-portrait', extra: '&cam=aim&freeze=0.5', size: { width: 390, height: 844 }, dpr: 2, touch: true, ui: BREAK_UI })
  jobs.push({ table: 'pool', view: null, name: 'play-zoom-in', extra: '&cam=aim', size: W, ui: [`${B}.aim({ place: 'auto', dir: { x: 1, y: 0.01 } })`, `${B}.zoom(0.5)`] })
  jobs.push({ table: 'pool', view: null, name: 'play-zoom-out', extra: '&cam=aim', size: W, ui: [`${B}.aim({ place: 'auto', dir: { x: 1, y: 0.01 } })`, `${B}.zoom(2)`] })
  jobs.push({ table: 'pool', view: null, name: 'play-zoom-tv-in', extra: '&cam=tv', size: W, ui: [`${B}.aim({ place: 'auto', dir: { x: 1, y: 0.01 } })`, `${B}.zoom(0.6)`] })
  const PARK = `(() => { let x = -1.1; for (const id of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]) { ${B}.move(id, { x, y: -0.58 }); x += 0.075 } return ${B}.move(1, { x: 0.95, y: 0.4 }) && ${B}.move(0, { x: 0.45, y: 0.12 }) })()`
  const SLOW_UI = [`${F}.start('8ball', 'training')`, PARK, `${B}.aim({ dir: { x: 0.45418382539358987, y: 0.23983860886270958 } })`, `${B}.shoot(0.055022507127365554)`]
  for (const cam of ['tv', 'aim']) jobs.push({ table: 'pool', view: null, name: `play-slowmo-${cam}`, extra: `&cam=${cam}&freeze=3.0`, size: W, ui: SLOW_UI })
  for (const [suffix, size, touch] of [['', W, false], ['-portrait', { width: 390, height: 844 }, true]])
    jobs.push({ table: 'pool', view: null, name: `play-replay${suffix}`, extra: '&cam=aim', size, dpr: touch ? 2 : 1, touch, ui: BREAK_UI, until: `!${B}.state().playing && ${B}.state().canReplay`, after: [`${B}.replay()`], hold: 900 })
  for (const cam of ['top', 'tv'])
    jobs.push({ table: 'pool', view: null, name: `play-${cam}-portrait`, extra: `&cam=${cam}`, size: { width: 390, height: 844 }, dpr: 2, touch: true, ui: [`${F}.start('8ball', 'match', ${NAMES})`, `${B}.aim({ place: 'auto', dir: { x: 1, y: 0.01 } })`] })
  for (const { table, view, name: base, extra, size, setup, dpr, touch, ui, until, after, hold, init } of jobs) {
      const name = `${base}${Q === 'high' ? '' : `-${Q}`}`
      if (ONLY && !name.includes(ONLY)) continue
      const page = await browser.newPage({ viewport: size ?? { width: 1600, height: 1000 }, deviceScaleFactor: dpr ?? (size && !setup ? 2 : 1), ...(touch ? { hasTouch: true, isMobile: true } : {}) })
      const errors = []
      page.on('pageerror', (e) => errors.push(String(e)))
      page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${new URL(r.url()).pathname}`) })
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
      if (init) await page.addInitScript(init)
      await page.addInitScript((location) => {
        const saved = JSON.parse(localStorage.getItem('billard-settings') ?? '{}')
        localStorage.setItem('billard-settings', JSON.stringify({ ...saved, location }))
      }, LOCATION)
      await page.goto(`http://127.0.0.1:${port}/?debug=1${table ? `&table=${table}` : ''}${view ? `&view=${view}` : ''}&q=${Q}${extra}`)
      await page.waitForFunction(() => window.__table?.ready, null, { timeout: 30000 })
      // ball textures are painted lazily, one per idle period
      await page.waitForFunction(() => window.__balls?.unpainted() === 0, null, { timeout: 30000 })
      if (!view) await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 30000 })
      if (setup) {
        const ok = await page.evaluate((p) => window.__billard.aim(p), setup)
        if (!ok) throw new Error(`${name}: the setup was refused`)
        await page.waitForTimeout(100)
        await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 30000 })
      }
      for (const expr of ui ?? []) {
        await page.evaluate(expr)
        await page.waitForTimeout(150)
      }
      if (until) await page.waitForFunction(until, null, { timeout: 30000 })
      for (const expr of after ?? []) await page.evaluate(expr)
      if (hold) await page.waitForTimeout(hold)
      else if (ui) {
        await page.waitForTimeout(300)
        await page.waitForFunction(() => window.__billard.state().settled, null, { timeout: 30000 })
        await page.waitForTimeout(500)
      }
      if (extra.includes('freeze')) await page.waitForFunction(() => window.__balls?.frozen, null, { timeout: 30000 }).catch((e) => { throw new Error(`${name}: ${e.message} ${errors.join(' | ')}`) })
      if (!hold) await page.waitForTimeout(600)
      const stats = await page.evaluate(() => window.__table.stats)
      const file = join(OUT, `${name}.png`)
      await page.screenshot({ path: file })
      shots.push(file)
      console.log(`${name}: ${stats.triangles} triangles, ${stats.drawCalls} draw calls${errors.length ? `, ERRORS: ${errors.join(' | ')}` : ''}`)
      await page.close()
    }
  // online (step 7 / task 5): the lobby of a fresh room, and a running frame whose opponent has dropped (the away line
  // with its countdown, the shot clock under the scoreboard) — against the built game server, killed by its PID after
  const online = [['ui-online-lobby', W, false], ['ui-online-lobby-portrait', { width: 390, height: 844 }, true], ['ui-online-away', W, false], ['ui-online-away-portrait', { width: 390, height: 844 }, true]]
    .filter(([n]) => !ONLY || `${n}${Q === 'high' ? '' : `-${Q}`}`.includes(ONLY))
  if (online.length) {
    const game = spawn(process.execPath, ['dist-server/index.js'], { env: { ...process.env, PORT: '0', HOST: '127.0.0.1', ROOT: 'dist' }, stdio: ['ignore', 'pipe', 'inherit'] })
    try {
      const gport = await new Promise((ok, fail) => {
        let out = ''
        game.stdout.on('data', (d) => { out += d; const m = /http:\/\/[\d.]+:(\d+)/.exec(out); if (m) ok(m[1]) })
        game.once('exit', (c) => fail(new Error(`game server exited (${c})`)))
        setTimeout(() => fail(new Error('game server did not start within 15 s')), 15_000).unref()
      })
      const named = (name) => `localStorage.setItem('billard-settings', JSON.stringify({ names: [${JSON.stringify(name)}, ''], lang: 'de' }))`
      for (const [name, size, touch] of online) {
        const file = join(OUT, `${name}${Q === 'high' ? '' : `-${Q}`}.png`)
        const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: touch ? 2 : 1, ...(touch ? { hasTouch: true, isMobile: true } : {}) })
        const a = await ctx.newPage()
        await a.addInitScript(named('Ada'))
        await a.goto(`http://127.0.0.1:${gport}/?debug=1&online=create&table=pool&q=${Q}&cam=aim`)
        await a.waitForFunction(() => window.__billard?.state().ready && window.__billard.online()?.code, null, { timeout: 30000 })
        if (name.includes('away')) {
          const code = await a.evaluate(() => window.__billard.online().code)
          const ctxB = await browser.newContext({ viewport: { width: 800, height: 600 } })
          const b = await ctxB.newPage()
          await b.addInitScript(named('Bo'))
          await b.goto(`http://127.0.0.1:${gport}/?debug=1&online=join&room=${code}&q=low`)
          await a.waitForFunction(() => window.__billard.online()?.session, null, { timeout: 30000 })
          await b.waitForFunction(() => window.__billard?.online()?.session, null, { timeout: 30000 })
          await ctxB.close()
          await a.waitForFunction(() => window.__billard.game().online.line, null, { timeout: 10000 })
          await a.waitForTimeout(14000)
        }
        await a.waitForFunction(() => window.__balls?.unpainted() === 0 && window.__billard.state().settled, null, { timeout: 30000 })
        await a.waitForTimeout(800)
        await a.screenshot({ path: file })
        shots.push(file)
        console.log(name)
        await ctx.close()
      }
    } finally {
      game.kill()
    }
  }
} finally {
  await browser.close()
  server.close()
}
for (const s of shots) console.log(s)
