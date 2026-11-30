// The sound can't be listened to headless: a break is played in the real client, then its sound is rendered offline
// through the same synth, mixer and limiter (OfflineAudioContext) and written as a WAV to temp/audio/, with the peak
// measured. Run with `npm run audio` [-- --no-build]. Fails if a peak is above −1 dBFS or any sample clips, or if fewer
// than 20 ball-ball contacts of the pool break play within 30 dB of the loudest contact, or if any ball-ball contact got
// no voice of its own or the voice limit dropped or evicted any voice. Also writes a listening demo
// (temp/audio/demo-hits.wav: a soft kiss, a medium and a hard hit, a cushion, a jaw and a pocket drop, 0.6 s apart)
// and prints the decay of each of its hits and the spectrum of its three ball hits (e2e/spectrum.mjs), and 90 s of the
// recorded room's random mix (temp/audio/ambience.wav, stereo, through the real player).
import { spawnSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { chromium } from 'playwright-core'
import { analyseHit, readWav } from './spectrum.mjs'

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
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.hdr': 'application/octet-stream', '.mp3': 'audio/mpeg', '.json': 'application/json' }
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
  const audible = table !== 'pool' || r.within30 >= 20
  // every ball-ball contact got its own voice, the voice limit never refused or cut one
  const voiced = r.ballVoices === r.contacts && r.dropped === 0 && r.evicted === 0
  const good = db <= -1 && r.clipped === 0 && r.peak > 0.05 && audible && voiced
  if (!good) bad++
  console.log(`${good ? '✓' : '✗'} ${table}: ${file} — ${r.seconds.toFixed(2)} s, peak ${r.peak.toFixed(4)} (${db.toFixed(2)} dBFS), clipped samples ${r.clipped}`)
  console.log(`    ball-ball contacts ${r.contacts}, with a voice ${r.ballVoices}${voiced ? '' : ' ✗'}, played within 30 dB of the loudest ${r.within30}${table === 'pool' ? ' (need ≥ 20)' : ''}; voices played ${r.played}, dropped ${r.dropped} (need 0), evicted ${r.evicted} (need 0)`)
  console.log(`    contact shares (dB rel. loudest, by time): ${r.sharesDb.join(' ')}`)
  if (table === 'pool') {
    // the listening demo, rendered in the same page
    const d = await page.evaluate(() => window.__billard.audio.renderDemo())
    const dfile = join(OUT, 'demo-hits.wav')
    const buf = Buffer.from(d.wav, 'base64')
    writeFileSync(dfile, buf)
    const pcm = new Int16Array(buf.buffer.slice(buf.byteOffset + 44, buf.byteOffset + buf.length))
    const sr = 48000
    // the envelope in 1 ms frames after each hit: the frame peak, then when it first falls 20 and 40 dB below it
    const decay = (at) => {
      const frame = sr / 1000
      const peaks = []
      for (let k = 0; k < 300; k++) {
        let m = 0
        for (let i = 0; i < frame; i++) m = Math.max(m, Math.abs(pcm[Math.round(at * sr) + k * frame + i] ?? 0))
        peaks.push(m / 32767)
      }
      const top = Math.max(...peaks)
      const k0 = peaks.indexOf(top)
      const below = (dB) => peaks.findIndex((p, k) => k > k0 && p < top * 10 ** (dB / 20))
      return { top, d20: below(-20) - k0, d40: below(-40) - k0 }
    }
    const play0 = 0.19
    const ref = decay(play0 + 1.4).top
    for (const [name, t] of [['kiss 0.25 m/s', 0.2], ['medium 1.5 m/s', 0.8], ['hard 6 m/s', 1.4], ['cushion 2.5 m/s', 2.0], ['jaw + pocket', 2.6]]) {
      const x = decay(play0 + t)
      console.log(`    demo ${name}: peak ${(20 * Math.log10(x.top / ref)).toFixed(1)} dB rel. hard hit, −20 dB after ${x.d20} ms, −40 dB after ${x.d40} ms`)
    }
    // the ball hits' spectrum (see spectrum.mjs): a clack has its centroid near 1.5–3 kHz and no dominant tone
    const w = readWav(buf)
    for (const [name, t] of [['kiss', 0.2], ['medium', 0.8], ['hard', 1.4]]) {
      const x = analyseHit(w.pcm, w.sr, play0 + t)
      console.log(`    spectrum ${name}: centroid ${x.centroid.toFixed(0)} Hz, above 4 kHz ${(100 * x.above4k).toFixed(1)} %, strongest ±100 Hz band ${(100 * x.tone).toFixed(1)} % at ${x.toneHz.toFixed(0)} Hz`)
    }
    const ddb = 20 * Math.log10(d.peak)
    const dgood = ddb <= -1 && d.clipped === 0
    if (!dgood) bad++
    console.log(`${dgood ? '✓' : '✗'} demo: ${dfile} — peak ${ddb.toFixed(2)} dBFS, clipped ${d.clipped}`)
  }
  await page.close()
}
// the recorded room: 90 s of the random mix through the real player (seeded), written as a stereo WAV for listening
{
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.goto(`${BASE}?debug=1&table=pool&q=low`)
  await page.waitForFunction(() => window.__billard?.state().ready, null, { timeout: 40_000 })
  const a = await page.evaluate(() => window.__billard.audio.renderAmbience(90, 7))
  if (!a) {
    bad++
    console.log('✗ ambience: the recorded room did not load')
  } else {
    const file = join(OUT, 'ambience.wav')
    writeFileSync(file, Buffer.from(a.wav, 'base64'))
    const db = 20 * Math.log10(a.peak)
    const ok = db <= -1
    if (!ok) bad++
    console.log(`${ok ? '✓' : '✗'} ambience: ${file} — ${a.seconds} s, peak ${db.toFixed(2)} dBFS`)
  }
  await page.close()
}
await browser.close()
server.close()
process.exit(bad ? 1 : 0)
