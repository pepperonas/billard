// Records the short gameplay clips of the in-game help („So spielst du“): the real game in a GPU Chrome, driven by real
// mouse / touch / keyboard / (scripted) controller input, with an input overlay drawn on top (a mouse pointer, a finger,
// the pressed keys, a mini controller) so the clip shows what is pressed and what the table does. No text in the clips:
// the dialog explains each step under the clip, in the player's language. Cheats never appear (no cheat mode, the
// trajectory preview and the verdict pill are hidden).
//
// Usage: node tools/help-clips.mjs [--no-build] [--only=mouse-aim,keys-strike]
// Output: client/public/help/<device>-<step>.mp4 (H.264, faststart, no audio) and <device>-<step>.jpg (poster).
import { spawnSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { chromium } from 'playwright-core'

const arg = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
const LOCALE = arg('locale', 'en-US')
const ONLY = arg('only', '').split(',').filter(Boolean)
const ROOT = process.cwd()
const DIST = join(ROOT, 'dist')
const OUT = join(ROOT, 'client/public/help')
const RAW = join(tmpdir(), 'billard-help-raw')

function browserPath() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM
  const cache = join(homedir(), 'Library/Caches/ms-playwright')
  const dirs = existsSync(cache) ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1])) : []
  for (const d of dirs) {
    const app = join(cache, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')
    if (existsSync(app)) return app
  }
  return undefined
}

if (!process.argv.includes('--no-build')) {
  const b = spawnSync('npm', ['run', 'build'], { stdio: 'inherit' })
  if (b.status !== 0) process.exit(b.status ?? 1)
}
mkdirSync(OUT, { recursive: true })
rmSync(RAW, { recursive: true, force: true })
mkdirSync(RAW, { recursive: true })

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.mp3': 'audio/mpeg' }
const server = createServer((req, res) => {
  let file = join(DIST, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, ''))
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
  if (!file.startsWith(DIST) || !existsSync(file)) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
  createReadStream(file).pipe(res)
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const BASE = `http://127.0.0.1:${server.address().port}/`
const browser = await chromium.launch({ executablePath: browserPath(), args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] })

// --- the page: overlay, fake pad, hidden text -------------------------------------------------------------------------

const INIT = `(() => {
  try { localStorage.setItem('billard-tour-seen', '1'); localStorage.setItem('billard-hint-seen', '9'); localStorage.setItem('billard-repick-seen', '9') } catch {}
  window.__pad = { id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', buttons: new Array(17).fill(0), axes: [0, 0, 0, 0] }
  const snap = () => ({ id: window.__pad.id, index: 0, connected: true, mapping: 'standard', timestamp: performance.now(),
    axes: [...window.__pad.axes], buttons: window.__pad.buttons.map((v) => ({ pressed: v > 0.5, touched: v > 0, value: v })) })
  window.__padOn = false
  Object.defineProperty(Navigator.prototype, 'getGamepads', { configurable: true, value: () => (window.__padOn ? [snap(), null, null, null] : [null, null, null, null]) })
  const css = document.createElement('style')
  css.textContent = \`
    #hint, #repick-hint, #note, #banner, #prompt, #ach-toast, #scoreboard, #play-badges, #traj-overlay, #traj-verdict,
    #update-toast, #online-line, #shot-clock, #pad-power, #actions, #menu-btn .label, #cam-btn .label, #cam-btn .cam-prefix,
    #replay-btn .label, #help-btn .label, #loading { visibility: hidden !important; }
    #tour-ov { position: fixed; inset: 0; z-index: 9999; pointer-events: none; font: 700 15px/1 system-ui, sans-serif; }
    #tour-ov .cursor { position: absolute; left: 0; top: 0; width: 46px; height: 46px; transform: translate(-5px, -3px); transition: scale .12s; filter: drop-shadow(0 3px 6px rgba(0,0,0,.6)); }
    #tour-ov .cursor.down { scale: .86; }
    #tour-ov .click { position: absolute; width: 64px; height: 64px; margin: -32px 0 0 -32px; border-radius: 50%; border: 4px solid #f0c27a; opacity: 0; }
    #tour-ov .click.on { animation: ov-click .5s ease-out; }
    @keyframes ov-click { 0% { opacity: .95; transform: scale(.4); } 100% { opacity: 0; transform: scale(1.5); } }
    #tour-ov .finger { position: absolute; width: 58px; height: 58px; margin: -29px 0 0 -29px; border-radius: 50%; background: radial-gradient(circle, rgba(255,255,255,.75) 0 35%, rgba(255,255,255,.28) 36% 70%, transparent 71%); box-shadow: 0 0 0 3px rgba(240,194,122,.85); opacity: 0; transition: opacity .12s; }
    #tour-ov .finger.on { opacity: 1; }
    #tour-ov .keys { position: absolute; left: 18px; bottom: 18px; display: flex; gap: 10px; align-items: flex-end; }
    #tour-ov .key { min-width: 66px; height: 66px; padding: 0 14px; box-sizing: border-box; display: grid; place-items: center; border-radius: 13px; color: #f4ebd8; font-size: 28px;
      background: linear-gradient(180deg, rgba(40,36,32,.94), rgba(18,16,14,.94)); border: 1.5px solid rgba(255,255,255,.28); box-shadow: inset 0 -4px 0 rgba(0,0,0,.5), 0 6px 18px rgba(0,0,0,.55); transition: transform .08s, background .08s, color .08s, box-shadow .08s; }
    #tour-ov .key.wide { min-width: 260px; }
    #tour-ov .key.on { transform: translateY(3px); color: #181108; background: linear-gradient(180deg, #f6d08f, #d99f4c); box-shadow: inset 0 -1px 0 rgba(0,0,0,.35), 0 0 22px rgba(240,194,122,.85); }
    #tour-ov .pad { position: absolute; left: 0; bottom: 0; width: 280px; height: 177px; }
  \`
  const ready = () => {
    document.head.append(css)
    const ov = document.createElement('div')
    ov.id = 'tour-ov'
    ov.innerHTML = '<svg class="cursor" viewBox="0 0 24 24"><path d="M3 2l7.5 19 2.6-7.7L21 10.6z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg><div class="click"></div><div class="finger"></div><div class="finger f2"></div><div class="keys"></div>'
    document.body.append(ov)
    const cur = ov.querySelector('.cursor'), click = ov.querySelector('.click'), fingers = [...ov.querySelectorAll('.finger')], keys = ov.querySelector('.keys')
    let mode = 'none'
    cur.style.display = 'none'
    const touches = new Map()
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse' && mode === 'mouse') { cur.style.left = e.clientX + 'px'; cur.style.top = e.clientY + 'px' }
    }, true)
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && mode === 'mouse') {
        cur.classList.add('down')
        click.style.left = e.clientX + 'px'; click.style.top = e.clientY + 'px'
        click.classList.remove('on'); void click.offsetWidth; click.classList.add('on')
      }
    }, true)
    window.addEventListener('pointerup', (e) => { if (e.pointerType === 'mouse') cur.classList.remove('down') }, true)
    const drawTouches = (e) => {
      if (mode !== 'touch') return
      touches.clear()
      for (const t of e.touches) touches.set(t.identifier, t)
      const list = [...touches.values()]
      fingers.forEach((f, i) => {
        const t = list[i]
        f.classList.toggle('on', !!t)
        if (t) { f.style.left = t.clientX + 'px'; f.style.top = t.clientY + 'px' }
      })
    }
    for (const n of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) window.addEventListener(n, drawTouches, { capture: true, passive: true })
    // keys: the caps shown for this clip; a pressed one lights up
    const caps = new Map()
    window.addEventListener('keydown', (e) => { caps.get(e.code)?.classList.add('on') }, true)
    window.addEventListener('keyup', (e) => { caps.get(e.code)?.classList.remove('on') }, true)
    // the mini controller: sticks, bumpers, triggers, face buttons, D-pad, read from the scripted pad each frame
    const padSvg = '<svg class="pad" viewBox="0 0 300 190">' +
      '<path d="M70 40 h160 c40 0 62 40 66 90 c4 46-24 60-46 46 l-34-28 h-132 l-34 28 c-22 14-50 0-46-46 c4-50 26-90 66-90z" fill="rgba(24,22,20,.92)" stroke="rgba(255,255,255,.3)" stroke-width="2"/>' +
      '<rect id="p-lt" x="52" y="2" width="44" height="22" rx="8" fill="#2a2724" stroke="#666"/><rect id="p-rt" x="204" y="2" width="44" height="22" rx="8" fill="#2a2724" stroke="#666"/>' +
      '<rect id="p-lb" x="46" y="26" width="58" height="12" rx="6" fill="#2a2724" stroke="#666"/><rect id="p-rb" x="196" y="26" width="58" height="12" rx="6" fill="#2a2724" stroke="#666"/>' +
      '<circle cx="88" cy="88" r="24" fill="#111" stroke="#555"/><circle id="p-ls" cx="88" cy="88" r="15" fill="#3b3833" stroke="#888"/>' +
      '<circle cx="184" cy="128" r="24" fill="#111" stroke="#555"/><circle id="p-rs" cx="184" cy="128" r="15" fill="#3b3833" stroke="#888"/>' +
      '<g fill="#2a2724" stroke="#666"><rect id="p-up" x="108" y="112" width="16" height="16" rx="3"/><rect id="p-down" x="108" y="144" width="16" height="16" rx="3"/><rect id="p-left" x="92" y="128" width="16" height="16" rx="3"/><rect id="p-right" x="124" y="128" width="16" height="16" rx="3"/></g>' +
      '<circle id="p-a" cx="222" cy="104" r="11" fill="#2a2724" stroke="#58dc70" stroke-width="2"/><circle id="p-b" cx="244" cy="82" r="11" fill="#2a2724" stroke="#ff5c54" stroke-width="2"/>' +
      '<circle id="p-x" cx="200" cy="82" r="11" fill="#2a2724" stroke="#54a8ff" stroke-width="2"/><circle id="p-y" cx="222" cy="60" r="11" fill="#2a2724" stroke="#f8cc4c" stroke-width="2"/>' +
      '<rect id="p-back" x="128" y="66" width="16" height="10" rx="5" fill="#2a2724" stroke="#666"/><rect id="p-start" x="156" y="66" width="16" height="10" rx="5" fill="#2a2724" stroke="#666"/>' +
      '</svg>'
    const lit = '#f0c27a'
    const tickPad = () => {
      const svg = ov.querySelector('.pad')
      if (svg) {
        const p = window.__pad
        const set = (id, on) => { const el = svg.querySelector('#' + id); if (el) el.setAttribute('fill', on ? lit : (id === 'p-ls' || id === 'p-rs' ? '#3b3833' : '#2a2724')) }
        const ls = svg.querySelector('#p-ls'), rs = svg.querySelector('#p-rs')
        ls.setAttribute('cx', 88 + p.axes[0] * 12); ls.setAttribute('cy', 88 + p.axes[1] * 12)
        rs.setAttribute('cx', 184 + p.axes[2] * 12); rs.setAttribute('cy', 128 + p.axes[3] * 12)
        set('p-ls', Math.hypot(p.axes[0], p.axes[1]) > 0.2); set('p-rs', Math.hypot(p.axes[2], p.axes[3]) > 0.2)
        const B = { 'p-a': 0, 'p-b': 1, 'p-x': 2, 'p-y': 3, 'p-lb': 4, 'p-rb': 5, 'p-lt': 6, 'p-rt': 7, 'p-back': 8, 'p-start': 9, 'p-up': 12, 'p-down': 13, 'p-left': 14, 'p-right': 15 }
        for (const [id, i] of Object.entries(B)) set(id, p.buttons[i] > 0.5)
      }
      requestAnimationFrame(tickPad)
    }
    requestAnimationFrame(tickPad)
    window.__ov = {
      mode(m) { mode = m; cur.style.display = m === 'mouse' ? '' : 'none'; if (m === 'pad') keys.innerHTML = padSvg },
      cursor(x, y) { cur.style.left = x + 'px'; cur.style.top = y + 'px' },
      keys(list) {
        keys.innerHTML = ''; caps.clear()
        for (const [code, label, wide] of list) { const k = document.createElement('div'); k.className = 'key' + (wide ? ' wide' : ''); k.textContent = label; keys.append(k); caps.set(code, k) }
      },
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready); else ready()
})()`

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const state = (page) => page.evaluate(() => window.__billard.state())
async function smooth(page, from, to, ms, steps = Math.max(8, Math.round(ms / 16))) {
  for (let i = 1; i <= steps; i++) {
    const k = i / steps
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2
    await page.mouse.move(from.x + (to.x - from.x) * e, from.y + (to.y - from.y) * e)
    await sleep(ms / steps)
  }
}
async function touch(cdp, type, points) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, i) => ({ x: Math.round(p.x), y: Math.round(p.y), id: p.id ?? i, radiusX: 8, radiusY: 8, force: 1 })) })
}
async function touchMovePath(cdp, from, to, ms) {
  const steps = Math.max(8, Math.round(ms / 16))
  for (let i = 1; i <= steps; i++) {
    const k = i / steps
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2
    await touch(cdp, 'touchMove', [{ x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e }])
    await sleep(ms / steps)
  }
}
async function touchPath(cdp, from, to, ms, hold = 120) {
  await touch(cdp, 'touchStart', [from])
  await sleep(hold)
  await touchMovePath(cdp, from, to, ms)
  await sleep(140)
  await touch(cdp, 'touchEnd', [])
}
async function hold(page, code, ms) {
  await page.keyboard.down(code)
  await sleep(ms)
  await page.keyboard.up(code)
}
const pad = (page, f) => page.evaluate(f)
const rectOf = (page, sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 } }, sel)

/** A cloth point a little in front of the cue ball (along the aim) and to the side, for dragging the aim. */
async function aimDragPoints(page) {
  const s = await state(page)
  const c = s.cue
  return { a: { x: c.x + 170, y: c.y - 120 }, b: { x: c.x - 170, y: c.y - 120 }, cue: c }
}

// --- the clips --------------------------------------------------------------------------------------------------------

const DESK = { width: 960, height: 600 }
const PHONE = { width: 390, height: 760 }

/** Each clip: device, step, viewport, whether ball in hand stays (`place`), the overlay mode, and the actions. */
const CLIPS = [
  // mouse
  { id: 'mouse-aim', vp: DESK, ov: 'mouse', run: async ({ page }) => {
    const { a, b } = await aimDragPoints(page)
    await page.mouse.move(a.x, a.y); await sleep(500)
    await page.mouse.down(); await smooth(page, a, b, 1600); await smooth(page, b, { x: (a.x + b.x) / 2 + 40, y: a.y }, 900); await page.mouse.up()
    await sleep(700)
  } },
  { id: 'mouse-strike', vp: DESK, ov: 'mouse', run: async ({ page }) => {
    const { cue } = await aimDragPoints(page)
    const start = { x: cue.x + 90, y: cue.y + 60 }
    await page.mouse.move(start.x, start.y); await sleep(300)
    await smooth(page, start, cue, 500); await sleep(250)
    await page.mouse.down(); await smooth(page, cue, { x: cue.x, y: cue.y + 120 }, 1100); await sleep(250); await page.mouse.up()
    await sleep(2600)
  } },
  { id: 'mouse-spin', vp: DESK, ov: 'mouse', run: async ({ page }) => {
    const d = await rectOf(page, '#spin-disc')
    const e = await rectOf(page, '#elev')
    const from = { x: d.cx - 140, y: d.cy - 120 }
    await page.mouse.move(from.x, from.y); await sleep(300)
    await smooth(page, from, { x: d.cx, y: d.cy }, 600)
    await page.mouse.down(); await smooth(page, { x: d.cx, y: d.cy }, { x: d.cx, y: d.cy + d.h * 0.3 }, 700); await smooth(page, { x: d.cx, y: d.cy + d.h * 0.3 }, { x: d.cx - d.w * 0.22, y: d.cy + d.h * 0.18 }, 600); await page.mouse.up()
    await sleep(300)
    await smooth(page, { x: d.cx - d.w * 0.22, y: d.cy + d.h * 0.18 }, { x: e.cx, y: e.y + e.h - 6 }, 600)
    await page.mouse.down(); await smooth(page, { x: e.cx, y: e.y + e.h - 6 }, { x: e.cx, y: e.y + e.h * 0.45 }, 800); await page.mouse.up()
    await sleep(800)
  } },
  { id: 'mouse-camera', vp: DESK, ov: 'mouse', run: async ({ page }) => {
    const cam = await rectOf(page, '#cam-btn')
    const from = { x: cam.cx - 220, y: cam.cy + 160 }
    await page.mouse.move(from.x, from.y); await sleep(200)
    await smooth(page, from, { x: cam.cx, y: cam.cy }, 600); await page.mouse.click(cam.cx, cam.cy); await sleep(1300)
    await page.mouse.click(cam.cx, cam.cy); await sleep(1300)
    const mid = { x: DESK.width / 2, y: DESK.height / 2 + 40 }
    await smooth(page, { x: cam.cx, y: cam.cy }, mid, 600)
    for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, -120); await sleep(90) }
    await sleep(500)
    for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, 120); await sleep(90) }
    await sleep(500)
  } },
  { id: 'mouse-place', vp: DESK, ov: 'mouse', place: true, run: async ({ page }) => {
    const c = (await state(page)).cue
    const from = { x: c.x + 160, y: c.y - 90 }
    await page.mouse.move(from.x, from.y); await sleep(300)
    await smooth(page, from, c, 600); await sleep(200)
    await page.mouse.down(); await smooth(page, c, { x: c.x - 70, y: c.y + 6 }, 900); await smooth(page, { x: c.x - 70, y: c.y + 6 }, { x: c.x + 40, y: c.y }, 800); await page.mouse.up()
    await sleep(1000)
  } },
  // touch (a phone held upright)
  { id: 'touch-aim', vp: PHONE, touch: true, ov: 'touch', run: async ({ page, cdp }) => {
    const c = (await state(page)).cue
    const fine = await rectOf(page, '#touch-power .tp-fine')
    await sleep(300)
    // Coarse single-finger aim swipe
    await touchPath(cdp, { x: PHONE.width * 0.82, y: c.y - 200 }, { x: PHONE.width * 0.25, y: c.y - 200 }, 1100)
    await sleep(280)
    // Tap crosshair button on left to activate 0.1x fine aim
    await touch(cdp, 'touchStart', [{ x: fine.cx, y: fine.cy }]); await sleep(140); await touch(cdp, 'touchEnd', [])
    await sleep(320)
    // Fine single-finger micro-adjustment
    await touchPath(cdp, { x: PHONE.width * 0.3, y: c.y - 200 }, { x: PHONE.width * 0.72, y: c.y - 200 }, 1000)
    await sleep(550)
  } },
  { id: 'touch-strike', vp: PHONE, touch: true, ov: 'touch', run: async ({ page, cdp }) => {
    const r = await rectOf(page, '#touch-power .tp-track')
    const lock = await rectOf(page, '#touch-power .tp-hold')
    const held = { x: lock.cx, y: lock.cy, id: 0 }
    const start = { x: r.cx, y: r.y + 8, id: 1 }
    const drag = async (keep) => {
      await touch(cdp, 'touchStart', [held])
      await sleep(350)
      await touch(cdp, 'touchStart', [held, start])
      for (let i = 1; i <= 25; i++) {
        const fine = Math.max(0, i - 16) / 9
        await touch(cdp, 'touchMove', [held, {
          ...start, x: start.x + fine * 58, y: start.y + r.h * i / 37,
        }])
        await sleep(25)
      }
      await touch(cdp, 'touchEnd', [start])
      await sleep(450)
      if (!keep) {
        await touch(cdp, 'touchEnd', [held])
        await sleep(600)
      }
    }
    const strike = page.locator('#touch-power .tp-fire')
    await sleep(350)
    await drag(false)
    if (!(await strike.isDisabled()) || (await state(page)).phase !== 'aim') throw new Error('Lifting both fingers must cancel')
    await drag(true)
    if (!(await strike.isEnabled()) || (await state(page)).phase !== 'aim') throw new Error('Slider release must only retain power')
    const f = await rectOf(page, '#touch-power .tp-fire')
    const tap = { x: f.cx, y: f.cy, id: 1 }
    await touch(cdp, 'touchStart', [held, tap])
    await sleep(160)
    await touch(cdp, 'touchEnd', [tap])
    await touch(cdp, 'touchEnd', [held])
    await page.waitForFunction(() => window.__billard.state().phase === 'running')
    await sleep(1800)
  } },
  { id: 'touch-spin', vp: PHONE, touch: true, ov: 'touch', run: async ({ page, cdp }) => {
    const d = await rectOf(page, '#spin-disc')
    const e = await rectOf(page, '#elev')
    await sleep(300)
    await touchPath(cdp, { x: d.cx, y: d.cy }, { x: d.cx, y: d.cy + d.h * 0.3 }, 800, 150)
    await sleep(300)
    await touchPath(cdp, { x: e.cx, y: e.y + e.h - 4 }, { x: e.cx, y: e.y + e.h * 0.4 }, 800, 150)
    await sleep(800)
  } },
  { id: 'touch-camera', vp: PHONE, touch: true, ov: 'touch', run: async ({ page, cdp }) => {
    const cam = await rectOf(page, '#cam-btn')
    await sleep(300)
    await touch(cdp, 'touchStart', [{ x: cam.cx, y: cam.cy }]); await sleep(140); await touch(cdp, 'touchEnd', []); await sleep(1300)
    await touch(cdp, 'touchStart', [{ x: cam.cx, y: cam.cy }]); await sleep(140); await touch(cdp, 'touchEnd', []); await sleep(1300)
    // two fingers spread: zoom in, then pinch back
    const m = { x: PHONE.width / 2, y: PHONE.height * 0.5 }
    await touch(cdp, 'touchStart', [{ x: m.x - 30, y: m.y - 30 }, { x: m.x + 30, y: m.y + 30 }])
    for (let i = 1; i <= 30; i++) { const k = 30 + i * 3; await touch(cdp, 'touchMove', [{ x: m.x - k, y: m.y - k }, { x: m.x + k, y: m.y + k }]); await sleep(22) }
    await touch(cdp, 'touchEnd', []); await sleep(500)
    await touch(cdp, 'touchStart', [{ x: m.x - 120, y: m.y - 120 }, { x: m.x + 120, y: m.y + 120 }])
    for (let i = 1; i <= 30; i++) { const k = 120 - i * 3; await touch(cdp, 'touchMove', [{ x: m.x - k, y: m.y - k }, { x: m.x + k, y: m.y + k }]); await sleep(22) }
    await touch(cdp, 'touchEnd', []); await sleep(600)
  } },
  { id: 'touch-place', vp: PHONE, touch: true, ov: 'touch', place: true, run: async ({ page, cdp }) => {
    const c = (await state(page)).cue
    await sleep(300)
    await touchPath(cdp, c, { x: c.x - 60, y: c.y }, 900, 160)
    await sleep(300)
    await touch(cdp, 'touchStart', [{ x: c.x + 40, y: c.y }]); await sleep(140); await touch(cdp, 'touchEnd', [])
    await sleep(1100)
  } },
  // keyboard
  { id: 'keys-aim', vp: DESK, ov: 'keys', keys: [['ArrowLeft', '←'], ['ArrowRight', '→'], ['ShiftLeft', '⇧']], run: async ({ page }) => {
    await sleep(400); await hold(page, 'ArrowLeft', 1300); await sleep(300); await hold(page, 'ArrowRight', 800); await sleep(250)
    await page.keyboard.down('Shift'); await hold(page, 'ArrowLeft', 900); await page.keyboard.up('Shift'); await sleep(500)
  } },
  { id: 'keys-strike', vp: DESK, ov: 'keys', keys: [['Space', '', true]], run: async ({ page }) => {
    await sleep(500); await hold(page, 'Space', 1100); await sleep(2700)
  } },
  { id: 'keys-spin', vp: DESK, ov: 'keys', keys: [['KeyW', 'W'], ['KeyA', 'A'], ['KeyS', 'S'], ['KeyD', 'D'], ['ArrowUp', '↑'], ['ArrowDown', '↓']], run: async ({ page }) => {
    await sleep(300); await hold(page, 'KeyS', 700); await sleep(150); await hold(page, 'KeyA', 600); await sleep(150); await hold(page, 'KeyW', 500)
    await sleep(200); await hold(page, 'ArrowUp', 900); await sleep(200); await hold(page, 'ArrowDown', 500); await sleep(500)
  } },
  { id: 'keys-camera', vp: DESK, ov: 'keys', keys: [['KeyC', 'C'], ['Equal', '+'], ['Minus', '−']], run: async ({ page }) => {
    await sleep(300); await hold(page, 'KeyC', 160); await sleep(1300); await hold(page, 'KeyC', 160); await sleep(1300)
    await hold(page, 'Equal', 900); await sleep(200); await hold(page, 'Minus', 900); await sleep(400)
  } },
  { id: 'keys-place', vp: DESK, ov: 'keys', place: true, keys: [['ArrowLeft', '←'], ['ArrowUp', '↑'], ['ArrowRight', '→'], ['ArrowDown', '↓'], ['Enter', '⏎']], run: async ({ page }) => {
    await sleep(300)
    for (const k of ['ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowUp', 'ArrowUp', 'ArrowRight', 'ArrowDown']) { await hold(page, k, 140); await sleep(160) }
    await sleep(250); await hold(page, 'Enter', 180); await sleep(1000)
  } },
  // controller (Xbox layout; the dialog names the PlayStation buttons too)
  { id: 'pad-aim', vp: DESK, ov: 'pad', run: async ({ page }) => {
    await sleep(400)
    await pad(page, () => { window.__pad.axes[0] = -0.85 }); await sleep(1300)
    await pad(page, () => { window.__pad.axes[0] = 0 }); await sleep(300)
    await pad(page, () => { window.__pad.axes[0] = 0.7 }); await sleep(800)
    await pad(page, () => { window.__pad.axes[0] = 0 }); await sleep(500)
  } },
  { id: 'pad-strike', vp: DESK, ov: 'pad', run: async ({ page }) => {
    await sleep(400)
    await pad(page, () => { window.__pad.axes[3] = 0.9 }); await sleep(1000)
    await pad(page, () => { window.__pad.axes[3] = 0 }); await sleep(400)
    await pad(page, () => { window.__pad.buttons[0] = 1 }); await sleep(160)
    await pad(page, () => { window.__pad.buttons[0] = 0 }); await sleep(2600)
  } },
  { id: 'pad-spin', vp: DESK, ov: 'pad', run: async ({ page }) => {
    await sleep(400)
    await pad(page, () => { window.__pad.buttons[5] = 1 }); await sleep(200)
    await pad(page, () => { window.__pad.axes[3] = 0.8 }); await sleep(700)
    await pad(page, () => { window.__pad.axes[2] = -0.7; window.__pad.axes[3] = 0.5 }); await sleep(600)
    await pad(page, () => { window.__pad.axes[2] = 0; window.__pad.axes[3] = 0; window.__pad.buttons[5] = 0 }); await sleep(300)
    await pad(page, () => { window.__pad.buttons[7] = 1 }); await sleep(900)
    await pad(page, () => { window.__pad.buttons[7] = 0 }); await sleep(600)
  } },
  { id: 'pad-camera', vp: DESK, ov: 'pad', run: async ({ page }) => {
    await sleep(400)
    for (let n = 0; n < 2; n++) { await pad(page, () => { window.__pad.buttons[8] = 1 }); await sleep(160); await pad(page, () => { window.__pad.buttons[8] = 0 }); await sleep(1300) }
    await pad(page, () => { window.__pad.buttons[12] = 1 }); await sleep(900)
    await pad(page, () => { window.__pad.buttons[12] = 0; window.__pad.buttons[13] = 1 }); await sleep(900)
    await pad(page, () => { window.__pad.buttons[13] = 0 }); await sleep(400)
  } },
  { id: 'pad-place', vp: DESK, ov: 'pad', place: true, run: async ({ page }) => {
    await sleep(400)
    await pad(page, () => { window.__pad.axes[0] = -0.7 }); await sleep(800)
    await pad(page, () => { window.__pad.axes[0] = 0; window.__pad.axes[1] = -0.7 }); await sleep(500)
    await pad(page, () => { window.__pad.axes[1] = 0 }); await sleep(300)
    await pad(page, () => { window.__pad.buttons[0] = 1 }); await sleep(160)
    await pad(page, () => { window.__pad.buttons[0] = 0 }); await sleep(1100)
  } },
]

// Hidden feedback menu demo clips (recorded only with --stealth or explicit --only=fb-...)
const STEALTH_CLIPS = [
  { id: 'fb-traj', vp: DESK, ov: 'keys', keys: [['KeyX', 'X'], ['KeyC', 'C'], ['ArrowLeft', '←'], ['ArrowRight', '→']], showTraj: true, run: async ({ page }) => {
    await sleep(300)
    await page.keyboard.down('KeyX'); await sleep(180)
    await page.keyboard.down('KeyC'); await sleep(180); await page.keyboard.up('KeyC')
    await sleep(160); await page.keyboard.up('KeyX')
    await sleep(450)
    await hold(page, 'ArrowLeft', 900); await sleep(260)
    await hold(page, 'ArrowRight', 1300); await sleep(500)
  } },
  { id: 'fb-lens', vp: PHONE, touch: true, ov: 'touch', run: async ({ page, cdp }) => {
    const cam = await rectOf(page, '#cam-btn')
    const c = (await state(page)).cue
    await sleep(250)
    // Hold Camera button 3 s to toggle stealth lens
    await touch(cdp, 'touchStart', [{ x: cam.cx, y: cam.cy }])
    await sleep(3200)
    await touch(cdp, 'touchEnd', [])
    await sleep(450)
    // Swipe gently across balls so the tiny camera lens dot reacts
    await touchPath(cdp, { x: PHONE.width * 0.72, y: c.y - 200 }, { x: PHONE.width * 0.28, y: c.y - 200 }, 1500)
    await sleep(450)
  } },
  { id: 'fb-pad', vp: DESK, ov: 'pad', run: async ({ page }) => {
    await sleep(300)
    // 3x simultaneous LT + RT activates stealth rumble & lens
    for (let i = 0; i < 3; i++) {
      await pad(page, () => { window.__pad.buttons[6] = 1; window.__pad.buttons[7] = 1 }); await sleep(160)
      await pad(page, () => { window.__pad.buttons[6] = 0; window.__pad.buttons[7] = 0 }); await sleep(220)
    }
    await sleep(400)
    await pad(page, () => { window.__pad.axes[0] = -0.55 }); await sleep(900)
    await pad(page, () => { window.__pad.axes[0] = 0.55 }); await sleep(900)
    await pad(page, () => { window.__pad.axes[0] = 0 }); await sleep(400)
  } },
]

function ffmpeg(args) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' })
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${args.join(' ')}`)
}

const results = []
const POOL = process.argv.includes('--stealth') || ONLY.some((id) => id.startsWith('fb-')) ? [...CLIPS, ...STEALTH_CLIPS] : CLIPS
for (const clip of POOL) {
  if (ONLY.length && !ONLY.includes(clip.id)) continue
  if (!ONLY.length && process.argv.includes('--stealth') && !clip.id.startsWith('fb-')) continue
  const dir = join(RAW, clip.id)
  mkdirSync(dir, { recursive: true })
  const ctx = await browser.newContext({
    locale: LOCALE,
    viewport: clip.vp,
    deviceScaleFactor: 1,
    ...(clip.touch ? { hasTouch: true, isMobile: true } : {}),
    recordVideo: { dir, size: clip.vp },
  })
  await ctx.addInitScript(INIT)
  const page = await ctx.newPage()
  const opened = Date.now()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`${BASE}?table=pool&debug=1&nolegal=1&q=medium`, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => window.__billard?.state().ready && window.__billard.state().phase === 'place', null, { timeout: 30_000 })
  const cdp = clip.touch ? await ctx.newCDPSession(page) : null
  if (clip.ov === 'pad') await page.evaluate(() => { window.__padOn = true })
  if (!clip.place) {
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => window.__billard.state().phase === 'aim', null, { timeout: 10_000 })
  }
  await page.evaluate(([m, keys, showTraj]) => {
    window.__ov.mode(m)
    if (keys) window.__ov.keys(keys)
    if (showTraj) {
      const s = document.createElement('style')
      s.textContent = '#traj-overlay, #traj-verdict { visibility: visible !important; }'
      document.head.append(s)
    }
  }, [clip.ov, clip.keys ?? null, !!clip.showTraj])
  if (clip.ov === 'mouse') await page.mouse.move(clip.vp.width * 0.62, clip.vp.height * 0.7)
  // let the camera settle on the aim pose before the clip starts
  await sleep(1500)
  const t0 = Date.now()
  await clip.run({ page, cdp })
  const t1 = Date.now()
  await page.close()
  await ctx.close()
  const raw = readdirSync(dir).find((f) => f.endsWith('.webm'))
  const start = Math.max(0, (t0 - opened) / 1000 - 0.15)
  const dur = (t1 - t0) / 1000 + 0.2
  const name = clip.id === 'touch-strike' && LOCALE.startsWith('de') ? `${clip.id}-de` : clip.id
  const out = join(OUT, `${name}.mp4`)
  const scale = clip.touch ? 'scale=360:-2' : 'scale=640:-2'
  ffmpeg(['-ss', start.toFixed(2), '-i', join(dir, raw), '-t', dur.toFixed(2), '-vf', `${scale},fps=30`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '27', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', out])
  ffmpeg(['-ss', (dur * 0.55).toFixed(2), '-i', out, '-frames:v', '1', '-q:v', '5', join(OUT, `${name}.jpg`)])
  const kb = Math.round(statSync(out).size / 1024)
  results.push(`${clip.id}: ${dur.toFixed(1)} s, ${kb} KB${errors.length ? ` (page errors: ${errors.join('; ')})` : ''}`)
  console.log(results[results.length - 1])
}
await browser.close()
server.close()
console.log(`help-clips: ${results.length} clips in ${OUT}`)
