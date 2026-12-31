// The game as a photo studio for the landing page (tools/site-shots.mjs): opens the built game (dist/) in Chromium with
// the real GPU, sets the room, clears the interface away, places balls and the camera, and can stop the clock so every
// frame of a stroke is drawn at an exact time.
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { chromium } from 'playwright-core'

export function browserPath() {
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

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4' }

/** A static file server for `root` on a free port of 127.0.0.1. */
export async function serve(root) {
  const server = createServer((req, res) => {
    let file = join(root, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, ''))
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
    if (!file.startsWith(root) || !existsSync(file)) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
    createReadStream(file).pipe(res)
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() }
}

export const launch = () => chromium.launch({ executablePath: browserPath(), args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] })

/** Runs in the page before the game: settings, and a clock that can be stopped (`__hold()`) and moved on (`__step(ms)`). */
const STUDIO = `(() => {
  const real = { now: performance.now.bind(performance), raf: window.requestAnimationFrame.bind(window) }
  let held = false, t = 0, queue = [], id = 1e6
  performance.now = () => (held ? t : real.now())
  window.requestAnimationFrame = (f) => { if (!held) return real.raf(f); queue.push(f); return ++id }
  window.__hold = () => { t = real.now(); held = true }
  window.__step = (ms) => { t += ms; const q = queue; queue = []; for (const f of q) f(t) }
})()`

/**
 * One scene: `room` club | miami | dive, `table` pool | snooker, css size and pixel ratio. `ui: true` keeps the
 * interface (phone pictures). Waits until the furniture is there and the picture has settled.
 */
export async function scene(browser, base, { room, table = 'pool', width = 1280, height = 720, dpr = 2, q = 'ultra', ui = false, mode = 'training', guides = 'off', touch = false, lang = 'de', extra = '' }) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr, hasTouch: touch, isMobile: touch, locale: lang === 'de' ? 'de-DE' : 'en-US' })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => console.log('page error', String(e).slice(0, 300)))
  await page.addInitScript(STUDIO)
  await page.addInitScript(([location, lang]) => {
    localStorage.setItem('billard-settings', JSON.stringify({ location, sound: false, lang }))
    for (const k of ['billard-tour-seen', 'billard-hint-seen', 'billard-repick-seen']) localStorage.setItem(k, '9')
  }, [room, lang])
  let last = Date.now()
  page.on('requestfinished', () => (last = Date.now()))
  await page.goto(`${base}/?table=${table}&debug=1&q=${q}&cam=aim&nosw=1&guides=${guides}${ui ? '' : '&hud=0'}${extra}`)
  await page.waitForFunction(() => window.__billard?.state && document.getElementById('loading')?.hidden && window.__balls?.unpainted() === 0, null, { timeout: 90_000 })
  while (Date.now() - last < 3000) await page.waitForTimeout(300)
  if (mode) {
    await page.evaluate(([k, m]) => window.__billard.setGame(k, m), [table === 'snooker' ? 'snooker' : '8ball', mode])
    await page.waitForTimeout(800)
    await page.evaluate(() => window.__billard.aim({ place: 'auto' }))
  }
  await page.waitForTimeout(3500)
  const api = {
    page,
    /** Names of objects to hide (applied until `show`). */
    hide: (names) => page.evaluate((n) => window.__scene.traverse((o) => { if (n.some((x) => o.name === x || (x.endsWith('*') && o.name.startsWith(x.slice(0, -1))))) o.visible = false }), names),
    look: (pos, at, fov) => page.evaluate(([p, l, f]) => window.__billard.lookFrom({ x: p[0], y: p[1], z: p[2] }, { x: l[0], y: l[1], z: l[2] }, f), [pos, at, fov]),
    move: async (balls) => { for (const [id, x, y] of balls) await page.evaluate(([i, x, y]) => window.__billard.move(i, { x, y }), [id, x, y]) },
    wait: (ms) => page.waitForTimeout(ms),
    png: (path) => page.screenshot(path ? { path, type: 'png' } : { type: 'png' }),
    close: () => ctx.close(),
  }
  return api
}
