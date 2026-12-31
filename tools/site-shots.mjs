// Takes every picture of the landing page from the built game: the bare table and the single balls of the hero, the
// three rooms, their details, the strobe picture of a jump shot, a ball dropping into a pocket, the ball return, the
// break film and the phone pictures. Masters go to temp/site/ as PNG; tools/site-images.mjs turns them into site/img/.
// Usage: npx vite build && node tools/site-shots.mjs [--only=hero,balls,rooms,details,snooker,strobe,drop,return,face,film,phones,foot] [--dpr=2]
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, scene, serve } from './site-stage.mjs'

const arg = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
const ONLY = arg('only', '').split(',').filter(Boolean)
const DPR = Number(arg('dpr', '2'))
const OUT = join(process.cwd(), 'temp/site')
mkdirSync(OUT, { recursive: true })
const want = (n) => !ONLY.length || ONLY.includes(n)
const out = (n) => join(OUT, `${n}.png`)

const site = await serve(join(process.cwd(), 'dist'))
const browser = await launch()
const park = (i) => [i, -1.12 + 0.12 * (i % 8), i > 7 ? 0.52 : -0.52]
const parkAll = (from = 0) => Array.from({ length: 16 - from }, (_, k) => park(k + from))
const CUE = ['cue*']
/** Straight down at the cloth; the far end of the table is up, screen right is −y. `w` = metres across the picture. */
const down = (s, x, y, w, aspect, h = 3.2) => s.look([x, y, h], [x + 0.004, y, 0], (2 * Math.atan(w / aspect / 2 / h) * 180) / Math.PI)

/** Pixel work in a page: a ball with its shadow cut from the cloth, and several exposures laid over each other. */
async function lab(fn, args) {
  const ctx = await browser.newContext()
  const p = await ctx.newPage()
  const url = await p.evaluate(fn, args)
  await ctx.close()
  return Buffer.from(url.split(',')[1], 'base64')
}
const b64 = (buf) => `data:image/png;base64,${buf.toString('base64')}`

/** Ball sprite: pixels inside the circle stay as they are, darker cloth around it becomes black with an alpha. */
const matte = ([base, ball, cx, cy, r]) => (async () => {
  const read = async (u) => {
    const i = await createImageBitmap(await (await fetch(u)).blob())
    const c = new OffscreenCanvas(i.width, i.height).getContext('2d')
    c.drawImage(i, 0, 0)
    return c.getImageData(0, 0, i.width, i.height)
  }
  const A = await read(base), B = await read(ball)
  const { width: W, height: H } = A
  const cv = document.createElement('canvas')
  cv.width = W; cv.height = H
  const c = cv.getContext('2d'), O = c.createImageData(W, H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = (y * W + x) * 4
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy)
    const inside = Math.min(1, Math.max(0, r - d + 0.5))
    const la = A.data[k + 1] + A.data[k] + A.data[k + 2], lb = B.data[k + 1] + B.data[k] + B.data[k + 2]
    let sh = Math.max(0, Math.min(1, 1 - lb / Math.max(1, la)))
    sh = Math.max(0, (sh - 0.12) / 0.88)
    // the picture's edge must be clear
    sh *= Math.min(1, Math.max(0, (Math.min(W, H) / 2 - Math.hypot(x - W / 2, y - H / 2)) / (W * 0.08)))
    const a = inside + (1 - inside) * sh
    for (let j = 0; j < 3; j++) O.data[k + j] = a > 0 ? (B.data[k + j] * inside) / a : 0
    O.data[k + 3] = Math.round(a * 255)
  }
  c.putImageData(O, 0, 0)
  return cv.toDataURL('image/png')
})()

/** Strobe: the median of all frames is the empty scene; wherever a frame differs from it, the moving ball is laid in. */
const strobe = ([frames, keep]) => (async () => {
  let W = 0, H = 0
  const data = []
  for (const u of frames) {
    const i = await createImageBitmap(await (await fetch(u)).blob())
    W = i.width; H = i.height
    const c = new OffscreenCanvas(W, H).getContext('2d')
    c.drawImage(i, 0, 0)
    data.push(c.getImageData(0, 0, W, H).data)
  }
  const cv = document.createElement('canvas')
  cv.width = W; cv.height = H
  const c = cv.getContext('2d'), O = c.createImageData(W, H), n = data.length, v = new Array(n)
  for (let k = 0; k < W * H * 4; k += 4) {
    const m = [0, 0, 0]
    for (let j = 0; j < 3; j++) {
      for (let f = 0; f < n; f++) v[f] = data[f][k + j]
      m[j] = v.slice().sort((a, b) => a - b)[n >> 1]
    }
    let best = 0, from = null, dark = 1
    for (const f of keep) {
      const D = data[f], d = Math.abs(D[k] - m[0]) + Math.abs(D[k + 1] - m[1]) + Math.abs(D[k + 2] - m[2])
      const lum = (D[k] + D[k + 1] + D[k + 2]) / Math.max(1, m[0] + m[1] + m[2])
      if (lum < 1) dark = Math.min(dark, lum)
      else if (d > best) { best = d; from = D }
      if (d > 90 && d > best) { best = d; from = D }
    }
    const w = Math.min(1, Math.max(0, (best - 24) / 40))
    for (let j = 0; j < 3; j++) O.data[k + j] = from && w > 0 ? from[k + j] * w + m[j] * dark * (1 - w) : m[j] * dark
    O.data[k + 3] = 255
  }
  c.putImageData(O, 0, 0)
  return cv.toDataURL('image/png')
})()

/** Strikes and runs the held clock until the stroke plays; then every `frame(i, t)` is one step of `ms`. */
async function stroke(s, aim, pull, ms, n, frame) {
  await s.page.evaluate((a) => window.__billard.aim(a), aim)
  await s.wait(300)
  await s.page.evaluate(() => window.__hold())
  await s.page.evaluate((p) => { window.__billard.shoot(p) }, pull)
  for (let i = 0; i < 400; i++) {
    await s.page.evaluate(() => window.__step(4))
    if (await s.page.evaluate(() => window.__billard.state().playing)) break
    await s.wait(10)
  }
  for (let i = 0; i < n; i++) {
    await s.page.evaluate((ms) => window.__step(ms), ms)
    if (await frame(i, await s.page.evaluate(() => window.__billard.state().playT)) === false) break
  }
}

// --- hero: the head of the table from above, without balls; the foot for the page's end ---------------------------------
if (want('hero')) {
  const s = await scene(browser, site.url, { room: 'club', width: 1440, height: 810, dpr: DPR })
  await s.move(parkAll())
  await s.hide([...CUE, 'rail-bridge', 'rail-chalk'])
  await down(s, 1.27 + 0.126 - 1.5 / (16 / 9) / 2, 0, 1.5, 16 / 9)
  await s.wait(1500)
  await s.png(out('hero-wide'))
  await s.page.setViewportSize({ width: 600, height: 660 })
  await down(s, 1.27 + 0.126 - (0.98 * 1.1) / 2, 0.27, 0.98, 1 / 1.1)
  await s.wait(1500)
  await s.png(out('hero-tall'))
  await s.close()
}

// --- the balls, one by one, numbers turned to the camera ---------------------------------------------------------------
if (want('balls')) {
  const s = await scene(browser, site.url, { room: 'club', width: 240, height: 240, dpr: DPR })
  await s.move(parkAll())
  await s.hide(CUE)
  await down(s, 0.86, 0.2, 0.15, 1)
  await s.wait(2500)
  const base = await s.png()
  for (let i = 0; i <= 15; i++) {
    await s.move([[i, 0.86, 0.2]])
    // the number sits at local ±z, its top towards +y: turned up to the camera, leaning a little, each its own way
    await s.page.evaluate(([i]) => {
      const m = window.__scene.getObjectByName(`ball-${i}`), Q = m.quaternion.constructor, V = m.position.constructor
      const face = new Q().setFromRotationMatrix(m.matrixWorld.clone().makeBasis(new V(0, 0, 1), new V(1, 0, 0), new V(0, 1, 0)))
      const turn = (axis, a) => new Q().setFromAxisAngle(axis, a)
      m.quaternion.copy(turn(new V(1, 0, 0), 0.42 * Math.sin(i * 2.4 + 1)).multiply(turn(new V(0, 0, 1), 0.4 * Math.cos(i * 1.7))).multiply(turn(new V(0, 1, 0), 0.8 * Math.sin(i * 1.3 + 1))).multiply(face))
    }, [i])
    await s.wait(300)
    const shot = await s.png()
    const o = await s.page.evaluate((i) => window.__billard.meshOnScreen(i), i)
    writeFileSync(out(`ball-${i}`), await lab(matte, [b64(base), b64(shot), o.x * DPR, o.y * DPR, o.r * DPR]))
    if (i === 1) writeFileSync(out('ball-debug'), shot)
    await s.move([park(i)])
  }
  await s.close()
}

// --- the rooms -----------------------------------------------------------------------------------------------------------
const SPREAD = [[0, -0.42, 0.12], [1, 0.52, 0.31], [2, 0.9, -0.36], [3, 0.24, -0.24], [4, 1.02, 0.22], [5, -0.12, 0.42], [6, 0.7, 0.02], [7, -0.72, -0.38], [8, 0.36, 0.05], [9, 1.12, -0.1], [10, 0.06, -0.48], [11, -0.95, 0.3], [12, 0.62, -0.22], [13, 0.98, 0.45], [14, 0.4, 0.5], [15, -0.3, -0.12]]
const ROOMS = {
  club: [['wide', [-3.3, -3.0, 0.62], [1.15, 1.5, 0.2], 46]],
  miami: [['wide', [-3.25, -2.9, 0.62], [1.2, 1.5, 0.22], 48]],
  dive: [['wide', [3.3, -3.0, 0.62], [-1.15, 1.45, 0.22], 48]],
}
const DETAILS = {
  club: [['fire', [1.35, -2.1, 0.5], [4, -0.62, 0.22], 44], ['chess', [0.62, -1.62, 0.32], [-0.1, -2.95, -0.32], 34]],
  miami: [['neon', [0.4, 0.4, 0.75], [0.1, -4, 0.8], 40], ['skyline', [-0.6, -0.95, 0.42], [3.4, 0.15, 0.32], 42]],
  dive: [['jukebox', [-1.0, -0.9, 0.35], [-4.0, 0.5, 0.2], 42], ['beer', [0.12, -0.12, 0.2], [-0.52, 0.72, 0.07], 30]],
}
for (const room of ['club', 'miami', 'dive']) {
  if (want('rooms')) {
    const s = await scene(browser, site.url, { room, width: 1280, height: 640, dpr: DPR })
    await s.move(SPREAD)
    await s.hide(CUE)
    for (const [name, pos, at, fov] of ROOMS[room]) {
      await s.look(pos, at, fov)
      await s.wait(2500)
      await s.png(out(`${room}-${name}`))
    }
    await s.close()
  }
  if (want('details')) {
    const s = await scene(browser, site.url, { room, width: 900, height: 720, dpr: DPR })
    await s.move(SPREAD)
    await s.hide(CUE)
    for (const [name, pos, at, fov] of DETAILS[room]) {
      await s.look(pos, at, fov)
      await s.wait(2500)
      await s.png(out(`${room}-${name}`))
    }
    await s.close()
  }
}

// --- snooker ------------------------------------------------------------------------------------------------------------
if (want('snooker')) {
  const s = await scene(browser, site.url, { room: 'club', table: 'snooker', width: 1280, height: 640, dpr: DPR })
  await s.hide(CUE)
  await s.look([0.52, -0.3, 0.17], [1.16, 0.1, 0.03], 38)
  await s.wait(2500)
  await s.png(out('snooker'))
  await s.close()
}

// --- a jump shot in one picture: an exposure every 24 ms ---------------------------------------------------------------
if (want('strobe')) {
  const s = await scene(browser, site.url, { room: 'club', width: 1280, height: 520, dpr: DPR })
  // the other balls wait at the head rail, out of the picture
  await s.move(Array.from({ length: 15 }, (_, k) => k + 1).map((i) => (i === 8 ? [8, -0.12, 0] : [i, -1.238 + 0.0585 * (i % 2), -0.5 + 0.0585 * (i >> 1)])))
  await s.move([[0, -0.85, 0]])
  await s.look([0.08, -2.1, 0.27], [0.08, 0, 0.115], 22)
  await s.wait(2500)
  await s.hide([...CUE, 'rail-bridge', 'rail-chalk'])
  const frames = [], times = []
  await stroke(s, { dir: { x: 1, y: 0 }, a: 0, b: 0, elev: 0.6 }, 0.28, 24, 17, async (i, t) => {
    await s.hide(CUE)
    frames.push(b64(await s.png()))
    times.push(t)
  })
  console.log('strobe', times.map((t) => t.toFixed(3)).join(' '))
  writeFileSync(out('strobe-frame'), Buffer.from(frames[7].split(',')[1], 'base64'))
  writeFileSync(out('strobe'), await lab(strobe, [frames, frames.map((_, i) => i)]))
  await s.close()
}

// --- a ball drops: one frame every 20 ms --------------------------------------------------------------------------------
if (want('drop')) {
  const s = await scene(browser, site.url, { room: 'club', width: 480, height: 480, dpr: DPR })
  await s.move([...parkAll(1).filter(([i]) => i !== 1), [1, 1.02, 0.43], [0, 0.72, 0.18]])
  await s.look([0.9, 0.06, 0.34], [1.262, 0.622, -0.03], 22)
  await s.wait(2500)
  await stroke(s, { dir: { x: 0.3, y: 0.25 }, a: 0, b: 0, elev: 0.087 }, 0.1, 20, 70, async (i, t) => {
    await s.hide(CUE)
    const m = await s.page.evaluate(() => window.__billard.meshSim(1))
    console.log('drop', i, t.toFixed(3), m.x.toFixed(3), m.y.toFixed(3), m.z.toFixed(3), m.visible)
    await s.png(out(`drop-${String(i).padStart(2, '0')}`))
    return m.visible || i < 5
  })
  await s.close()
}

// --- the ball return: six balls potted one after the other --------------------------------------------------------------
if (want('return')) {
  const s = await scene(browser, site.url, { room: 'club', width: 900, height: 720, dpr: DPR })
  for (const id of [3, 11, 6, 1, 14, 5, 10]) {
    await s.move([...parkAll(1).filter(([i]) => i === id), [id, 1.12, 0.5], [0, 0.9, 0.31]])
    await s.page.evaluate(() => { window.__billard.aim({ dir: { x: 0.22, y: 0.19 }, a: 0, b: -0.2, elev: 0.087 }); return window.__billard.shoot(0.1) })
    await s.wait(6500)
  }
  console.log('return', await s.page.evaluate(() => JSON.stringify(window.__billard.state().returned)), await s.page.evaluate(() => JSON.stringify(window.__billard.troughSlots()?.slice(0, 3))))
  await s.hide(CUE)
  await s.look([-2.02, -0.02, 0.2], [-1.4, 0.3, -0.02], 34)
  await s.wait(2500)
  await s.png(out('return'))
  await s.close()
}

// --- the break, filmed: 60 pictures per second of play, shown at 30 ------------------------------------------------------
if (want('film')) {
  const room = arg('room', 'miami')
  const s = await scene(browser, site.url, { room, width: 1280, height: 640, dpr: Number(arg('filmdpr', '1.25')) })
  const dir = join(OUT, 'film')
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const cam = (k) => s.look([-0.3 - 0.1 * k, -0.42, 0.25 + 0.04 * k], [0.72, 0.1, 0.02], 46)
  await cam(0)
  await s.wait(2500)
  await stroke(s, { dir: { x: 1, y: -0.02 }, a: 0, b: 0, elev: 0.087 }, 0.35, 1000 / 60, Number(arg('frames', '210')), async (i) => {
    await cam(i / 210)
    await s.png(join(dir, `f${String(i).padStart(4, '0')}.png`))
  })
  await s.close()
}

// --- the cue ball as the player sees it before the stroke -----------------------------------------------------------------
if (want('face')) {
  const s = await scene(browser, site.url, { room: 'club', width: 640, height: 640, dpr: DPR })
  await s.move([...parkAll(1), [0, -0.3, 0]])
  await s.move([[1, 0.55, 0.1], [2, 0.72, -0.07], [3, 0.9, 0.16], [4, 0.95, -0.2]])
  await s.hide(CUE)
  await s.look([-0.82, 0, 0.075], [-0.3, 0, 0.03], 8.4)
  await s.wait(2500)
  await s.png(out('face'))
  await s.close()
}

// --- phones: the game as it is played, interface and all ----------------------------------------------------------------
if (want('phones')) {
  for (const lang of ['de', 'en']) {
    const s = await scene(browser, site.url, { room: 'miami', width: 390, height: 800, dpr: 3, q: 'high', ui: true, mode: 'match', guides: 'ghost', touch: true, lang })
    await s.wait(1500)
    await s.png(out(`phone-${lang}`))
    await s.close()
  }
}

// --- the foot of the table for the page's end ----------------------------------------------------------------------------
if (want('foot')) {
  const s = await scene(browser, site.url, { room: 'club', width: 1440, height: 420, dpr: DPR })
  await s.move(parkAll().map(([i, x, y]) => [i, -x, y]))
  await s.hide([...CUE, 'rail-bridge', 'rail-chalk'])
  await down(s, -1.27 - 0.126 + 1.5 / (1440 / 420) / 2, 0, 1.5, 1440 / 420)
  await s.wait(1500)
  await s.png(out('foot'))
  await s.close()
}

await browser.close()
site.close()
