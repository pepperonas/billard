// How long the game takes to load, step by step, on the production server with a cold cache. Alternates between builds.
// node e2e/load.mjs [--dist=dist,<other dist>] [--net=fast4g|cable|none] [--phone] [--rounds=3] [--warm] [--room=club]
//                   [--native] [--film=<dir>] [--profile=<file>]
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { homedir, loadavg } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright-core'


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

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d
const has = (n) => process.argv.includes(`--${n}`)
const DISTS = arg('dist', 'dist').split(',')
const NET = { fast4g: [9e6 / 8, 60], cable: [50e6 / 8, 20], none: [Infinity, 0] }[arg('net', 'none')]
const ROUNDS = Number(arg('rounds', '3'))
const FILM = arg('film', '')
const PROFILE = arg('profile', '')
const GZIP = /javascript|css|json|html|svg|octet-stream/

async function start(root) {
  const child = spawn(process.execPath, ['dist-server/index.js'], { env: { ...process.env, PORT: '0', HOST: '127.0.0.1', ROOT: root }, stdio: ['ignore', 'pipe', 'inherit'] })
  const port = await new Promise((ok, fail) => {
    let out = ''
    child.stdout.on('data', (d) => { const m = /http:\/\/[\d.]+:(\d+)/.exec((out += d)); if (m) ok(Number(m[1])) })
    child.once('exit', (c) => fail(new Error(`server exited (${c})`)))
  })
  const s = { child, bytes: 0, requests: [], free: 0, t0: 0 }
  // one link shared by page and service worker; text goes gzipped as nginx sends it
  s.relay = createServer((req, res) => {
    const at = performance.now() - s.t0
    const up = request({ host: '127.0.0.1', port, method: req.method, path: req.url, headers: { ...req.headers, 'accept-encoding': 'identity' } }, (r) => {
      const parts = []
      r.on('data', (d) => parts.push(d))
      r.on('end', async () => {
        let body = Buffer.concat(parts)
        const headers = { ...r.headers }
        if (GZIP.test(String(headers['content-type'])) && body.length > 1000) { body = gzipSync(body, { level: 5 }); headers['content-encoding'] = 'gzip' }
        headers['content-length'] = body.length
        await new Promise((ok) => setTimeout(ok, NET[1]))
        res.writeHead(r.statusCode, headers)
        s.bytes += body.length
        for (let i = 0; i < body.length; i += 16384) {
          const c = body.subarray(i, i + 16384)
          s.free = Math.max(s.free, performance.now()) + (c.length / NET[0]) * 1000
          const wait = s.free - performance.now()
          if (wait > 1) await new Promise((ok) => setTimeout(ok, wait))
          res.write(c)
        }
        res.end()
        s.requests.push([Math.round(at), Math.round(performance.now() - s.t0), body.length, req.url])
      })
    })
    up.on('error', () => res.writeHead(502).end())
    req.pipe(up)
  })
  await new Promise((ok) => s.relay.listen(0, '127.0.0.1', ok))
  s.port = s.relay.address().port
  return s
}

process.on('exit', () => servers?.forEach((s) => s.child.kill()))
let servers
servers = await Promise.all(DISTS.map(start))
const browser = await chromium.launch({ executablePath: browserPath(), args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] })
const rows = []
for (let round = 0; round < ROUNDS; round++) {
  for (const [i, s] of servers.entries()) {
    const ctx = await browser.newContext(has('phone')
      ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true, userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36' }
      : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
    await ctx.addInitScript((room) => {
      localStorage.setItem('billard-settings', JSON.stringify({ location: room }))
      const T = (window.__T = { long: [], gap: 0 })
      new PerformanceObserver((l) => { for (const e of l.getEntries()) T.long.push([Math.round(e.startTime), Math.round(e.duration)]) }).observe({ type: 'longtask', buffered: true })
      const mark = (k) => { T[k] ??= Math.round(performance.now()) }
      let last = performance.now()
      const look = (now) => {
        if (T.first && !T.warmed) T.gap = Math.max(T.gap, now - last)
        last = now
        const st = window.__billard?.state()
        if (st) {
          mark('script')
          if (st.ready) mark('first')
          const el = document.getElementById('loading')
          if (el && (el.hidden || el.classList.contains('done'))) mark('shown')
          let env = false
          window.__scene?.traverse((o) => { if (o.userData?.env) env = true })
          if (env) mark('room')
          if (st.warmed) mark('warmed')
        }
        requestAnimationFrame(look)
      }
      requestAnimationFrame(look)
    }, arg('room', 'club'))
    if (has('warm')) {
      const p = await ctx.newPage()
      await p.goto(`http://127.0.0.1:${s.port}/?debug=1${has('native') ? '&native=1' : ''}`)
      await p.waitForFunction(() => window.__T.warmed, null, { timeout: 120000 })
      await p.waitForTimeout(3000)
      await p.close()
    }
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    const cdp = await ctx.newCDPSession(page)
    if (has('phone')) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    if (PROFILE && round === 0) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 }); await cdp.send('Profiler.start') }
    Object.assign(s, { bytes: 0, requests: [], free: 0, t0: performance.now() })
    const filming = !!FILM && round === 0
    if (filming) mkdirSync(FILM, { recursive: true })
    // the browser's own screencast: a screenshot would wait for the busy page
    if (filming) {
      cdp.on('Page.screencastFrame', (f) => {
        writeFileSync(`${FILM}/${i}-${String(Math.round(performance.now() - s.t0)).padStart(6, '0')}.jpg`, Buffer.from(f.data, 'base64'))
        void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
      })
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: 1000, maxHeight: 1000 })
    }
    await page.goto(`http://127.0.0.1:${s.port}/?debug=1${has('native') ? '&native=1' : ''}`, { waitUntil: 'commit' })
    await page.waitForFunction(() => window.__T?.warmed, null, { timeout: 120000, polling: 100 }).catch(() => errors.push('never warmed'))
    const mb = s.bytes / 1e6
    if (filming) await page.waitForTimeout(900)
    if (PROFILE && round === 0) writeFileSync(`${PROFILE}-${i}.cpuprofile`, JSON.stringify((await cdp.send('Profiler.stop')).profile))
    const t = await page.evaluate(() => ({ ...window.__T, level: window.__quality?.level?.() ?? '', paint: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0) }))
    if (round === 0) writeFileSync(`temp/load/requests-${i}.json`, JSON.stringify({ t, requests: s.requests }, null, 0))
    rows.push({ dist: DISTS[i], script: t.script, first: t.first, shown: t.shown, room: t.room, warmed: t.warmed, paint: t.paint, 'max gap': Math.round(t.gap), 'long sum': t.long.filter((l) => l[0] < t.warmed).reduce((a, l) => a + l[1], 0), 'long max': Math.max(0, ...t.long.map((l) => l[1])), MB: +mb.toFixed(2), requests: s.requests.length, errors: errors.join('; ').slice(0, 80) })
    await ctx.close()
  }
}
await browser.close()
for (const s of servers) { s.relay.close(); s.child.kill() }
console.log(process.argv.slice(2).join(' '), '| load', loadavg()[0].toFixed(0))
const med = (l) => [...l].sort((a, b) => a - b)[l.length >> 1]
console.table(ROUNDS > 1 ? DISTS.map((d) => { const r = rows.filter((x) => x.dist === d); return Object.fromEntries(Object.keys(r[0]).map((k) => [k, typeof r[0][k] === 'number' ? med(r.map((x) => x[k])) : r.map((x) => x[k]).find(Boolean) ?? ''])) }) : rows)
