// The sound can't be listened to headless: a break is played in the real client, then its sound is rendered offline
// through the same synth, mixer and limiter (OfflineAudioContext) and written as a WAV to temp/audio/, with the peak
// measured. Run with `npm run audio` [-- --no-build]. Fails if a peak is above −1 dBFS or any sample clips.
import { spawnSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { chromium } from 'playwright-core'

const DIST = join(process.cwd(), 'dist')
const OUT = join(process.cwd(), 'temp/audio')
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
  const b = spawnSync('npm', ['run', 'build'], { stdio: 'inherit' })
  if (b.status !== 0) process.exit(b.status ?? 1)
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.hdr': 'application/octet-stream' }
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
mkdirSync(OUT, { recursive: true })
let bad = 0
for (const table of ['pool', 'snooker']) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.goto(`${BASE}?debug=1&table=${table}&q=low`)
  await page.waitForFunction(() => window.__billard?.state().ready, null, { timeout: 40_000 })
  await page.evaluate(() => window.__billard.state().phase !== 'place' || window.__billard.aim({ place: 'auto' }))
  await page.waitForTimeout(300)
  // the hardest break the pull allows, a little off straight (pool: into the rack; snooker: the break-off into the reds)
  await page.evaluate((t) => window.__billard.aim(t === 'pool' ? { dir: { x: 1, y: 0.004 } } : { dir: { x: 1, y: 0.07 }, a: 0.3 }), table)
  const ok = await page.evaluate(() => window.__billard.shoot(0.35))
  if (!ok) throw new Error(`${table}: the break was not struck`)
  await page.waitForFunction(() => window.__billard.state().shots === 1, null, { timeout: 30_000 })
  await page.waitForFunction(() => !window.__billard.state().playing, null, { timeout: 60_000 })
  const r = await page.evaluate(() => window.__billard.audio.renderLast())
  if (!r) throw new Error(`${table}: no stroke to render`)
  const file = join(OUT, `break-${table}.wav`)
  writeFileSync(file, Buffer.from(r.wav, 'base64'))
  const db = 20 * Math.log10(r.peak)
  const good = db <= -1 && r.clipped === 0 && r.peak > 0.05
  if (!good) bad++
  console.log(`${good ? '✓' : '✗'} ${table}: ${file} — ${r.seconds.toFixed(2)} s, peak ${r.peak.toFixed(4)} (${db.toFixed(2)} dBFS), clipped samples ${r.clipped}`)
  await page.close()
}
await browser.close()
server.close()
process.exit(bad ? 1 : 0)
