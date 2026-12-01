// Builds the recorded hits from the CC0 recordings in sources.json (freesound previews, checked against pinned SHA-256
// sums): client/public/assets/hit/<kind>-<n>.mp3 and files.json ({ kind: [{ file, level }] }, softest first).
// Each clip starts 5 ms before its hit, is `len` seconds long with a smooth fade-out, normalised to −1 dBFS; `level`
// keeps the strength it was recorded at (dB), so the game plays a soft recording for a soft hit
// (client/src/audio/hits.ts). Needs ffmpeg with libmp3lame. Usage: node tools/hits/build.mjs [--pin]
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = new URL('../..', import.meta.url).pathname
const SRC = join(ROOT, 'temp/hits-src')
const OUT = join(ROOT, 'client/public/assets/hit')
const CFG_FILE = join(ROOT, 'tools/hits/sources.json')
const cfg = JSON.parse(readFileSync(CFG_FILE, 'utf8'))
mkdirSync(SRC, { recursive: true })
mkdirSync(OUT, { recursive: true })
for (const f of readdirSync(OUT)) rmSync(join(OUT, f))

const RATE = 48000
const FRAME = 0.005 // onset analysis frame (s)
const PIN = process.argv.includes('--pin')
const unpinned = {}
async function fetchFile(url) {
  const file = join(SRC, url.split('/').pop())
  if (!existsSync(file)) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`${url}: ${res.status}`)
    writeFileSync(file, Buffer.from(await res.arrayBuffer()))
  }
  const name = file.split('/').pop()
  const sum = createHash('sha256').update(readFileSync(file)).digest('hex')
  const pinned = cfg.sha256[name]
  if (!pinned) unpinned[name] = sum
  else if (pinned !== sum) throw new Error(`${name}: checksum changed (${sum}), refusing to use it`)
  return file
}
const ff = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 30 })
/** Mono float at RATE, rumble under 40 Hz removed (nothing else: the hits keep their whole band). */
function decode(file) {
  const buf = ff(['-i', file, '-af', 'highpass=f=40', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'])
  return new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4)
}
const dB = (x) => 20 * Math.log10(x + 1e-12)

/**
 * The isolated hits of a recording: a frame whose peak rises > 12 dB over the 50 ms before it and lies above −50 dBFS,
 * with nothing louder than 12 dB under its own peak in the `len` after it (no second hit inside the clip).
 */
function hits(x, len) {
  const F = Math.round(FRAME * RATE)
  const n = Math.floor(x.length / F)
  const pk = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let m = 0
    for (let j = i * F; j < (i + 1) * F; j++) m = Math.max(m, Math.abs(x[j]))
    pk[i] = dB(m)
  }
  const out = []
  const span = Math.ceil(len / FRAME)
  for (let i = 10; i < n - span; i++) {
    let before = -200
    for (let k = i - 10; k < i; k++) before = Math.max(before, pk[k])
    if (pk[i] - before < 12 || pk[i] < -50) continue
    if (out.length && i - out[out.length - 1].i < span) continue
    let peak = pk[i]
    for (let k = i; k < i + 4; k++) peak = Math.max(peak, pk[k])
    let second = false
    for (let k = i + 8; k < i + span && !second; k++) if (pk[k] - Math.max(...pk.slice(k - 6, k)) > 10 && pk[k] > peak - 12) second = true
    if (!second) out.push({ i, at: i * F, peak })
  }
  return out
}

const files = {}
const credits = []
const tmp = join(SRC, 'clip.f32')
for (const [kind, sources] of Object.entries(cfg.kinds)) {
  const list = []
  for (const s of sources) {
    const x = decode(await fetchFile(s.preview))
    const found = hits(x, s.len).sort((a, b) => a.peak - b.peak)
    const k = Math.min(s.clips, found.length)
    if (k < s.clips) console.warn(`${kind} ${s.id}: only ${found.length} isolated hits`)
    const chosen = k <= 1 ? found.slice(-1) : Array.from({ length: k }, (_, j) => found[Math.round((j * (found.length - 1)) / (k - 1))])
    for (const h of chosen) {
      const a = Math.max(0, h.at - Math.round(0.005 * RATE))
      const seg = x.slice(a, a + Math.round(s.len * RATE))
      let peak = 0
      for (const v of seg) peak = Math.max(peak, Math.abs(v))
      const g = 0.891 / peak // −1 dBFS
      // a fade over the last 40 %: the tail dies away instead of being cut
      const f0 = Math.floor(seg.length * 0.6)
      for (let i = 0; i < seg.length; i++) seg[i] *= g * (i < f0 ? 1 : Math.pow(1 - (i - f0) / (seg.length - f0), 2))
      list.push({ seg, level: Math.round(dB(peak) * 10) / 10, src: s, from: a / RATE })
    }
  }
  list.sort((a, b) => a.level - b.level)
  files[kind] = []
  list.forEach((c, j) => {
    const name = `${kind}-${j + 1}.mp3`
    writeFileSync(tmp, Buffer.from(c.seg.buffer, c.seg.byteOffset, c.seg.byteLength))
    ff(['-f', 'f32le', '-ar', String(RATE), '-ac', '1', '-i', tmp, '-c:a', 'libmp3lame', '-b:a', '128k', join(OUT, name)])
    files[kind].push({ file: name, level: c.level })
    credits.push(`${name} ← ${c.src.id} ${c.src.author} @${c.from.toFixed(2)}s (${c.level} dB)`)
  })
}
rmSync(tmp, { force: true })
writeFileSync(join(OUT, 'files.json'), JSON.stringify(files) + '\n')
if (Object.keys(unpinned).length) {
  if (PIN) {
    Object.assign(cfg.sha256, unpinned)
    writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 2) + '\n')
    console.log('pinned', Object.keys(unpinned))
  } else {
    console.error('unpinned sources (run with --pin after review):', unpinned)
    process.exit(1)
  }
}
console.log(credits.join('\n'))
