// Builds the background sounds from the CC0 recordings in sources.json (freesound previews, checked against pinned
// SHA-256 sums): client/public/assets/amb/room-<n>.mp3 (calm stretches of bar murmur, 40 s each, same loudness and the
// same band so pieces of different rooms cross-fade without a jump) and clink-<n>.mp3 (single glass clinks).
// The page plays random pieces with long cross-fades (client/src/audio/ambience.ts). Needs ffmpeg with libmp3lame.
// Usage: node tools/ambience/build.mjs [--pin]
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = new URL('../..', import.meta.url).pathname
const SRC = join(ROOT, 'temp/ambience-src')
const OUT = join(ROOT, 'client/public/assets/amb')
const CFG_FILE = join(ROOT, 'tools/ambience/sources.json')
const cfg = JSON.parse(readFileSync(CFG_FILE, 'utf8'))
mkdirSync(SRC, { recursive: true })
mkdirSync(OUT, { recursive: true })
for (const f of readdirSync(OUT)) rmSync(join(OUT, f), { recursive: true, force: true })

const RATE = 44100
const PIECE_S = 40 // length of a room piece
const FRAME_S = 0.4 // analysis frame (momentary loudness window)
const MAX_BURST_DB = 9 // a piece is calm when no frame is more than this above its median
const ROOM_LUFS = -24
const CLINK_S = 1.1
const BAND = 'highpass=f=90,lowpass=f=9000'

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

/** Decodes to interleaved float stereo at RATE, band-limited; `mono: 'left'` takes the left channel to both sides. */
function decode(file, mono, band = BAND) {
  const pan = mono === 'left' ? 'pan=stereo|c0=c0|c1=c0,' : ''
  const buf = ff(['-i', file, '-af', pan + band, '-ac', '2', '-ar', String(RATE), '-f', 'f32le', '-'])
  return new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4)
}
/** Level per frame in dB (RMS over both channels). */
function frames(pcm, frameS) {
  const n = Math.round(frameS * RATE) * 2
  const out = []
  for (let i = 0; i + n <= pcm.length; i += n) {
    let s = 0
    for (let j = i; j < i + n; j++) s += pcm[j] * pcm[j]
    out.push(10 * Math.log10(s / n + 1e-20))
  }
  return out
}
const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1]
function integrated(pcmFile) {
  const r = execFileSync('sh', ['-c', `ffmpeg -hide_banner -nostats -f f32le -ar ${RATE} -ac 2 -i '${pcmFile}' -af ebur128 -f null - 2>&1 | grep -E '^ +I:' | tail -1`]).toString()
  return Number(/(-?[\d.]+) LUFS/.exec(r)[1])
}

/** The calmest non-overlapping stretches of PIECE_S: lowest (loudest frame − median frame). */
function calmPieces(pcm, count, maxBurst = MAX_BURST_DB) {
  const lv = frames(pcm, FRAME_S)
  const win = Math.round(PIECE_S / FRAME_S)
  const step = Math.round(2 / FRAME_S)
  const cands = []
  for (let i = 0; i + win <= lv.length; i += step) {
    const w = lv.slice(i, i + win)
    cands.push({ i, burst: Math.max(...w) - median(w) })
  }
  cands.sort((a, b) => a.burst - b.burst)
  const chosen = []
  for (const c of cands) {
    if (chosen.length >= count || c.burst > maxBurst) break
    if (chosen.every((o) => Math.abs(o.i - c.i) >= win)) chosen.push(c)
  }
  return chosen.sort((a, b) => a.i - b.i).map((c) => ({ start: c.i * FRAME_S, burst: c.burst }))
}

const tmp = join(SRC, 'piece.f32')
const credits = []
let room = 0
const rooms = [] // the recording of each room piece (the page mixes recordings, not just files)
for (const s of cfg.ambience) {
  const pcm = decode(await fetchFile(s.preview), s.mono)
  const pieces = calmPieces(pcm, s.pieces)
  for (const p of pieces) {
    const a = Math.round(p.start * RATE) * 2
    const seg = pcm.slice(a, a + Math.round(PIECE_S * RATE) * 2)
    writeFileSync(tmp, Buffer.from(seg.buffer))
    const gain = ROOM_LUFS - integrated(tmp)
    const name = `room-${++room}.mp3`
    ff(['-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', tmp, '-af', `volume=${gain.toFixed(2)}dB,alimiter=limit=0.35:attack=5:release=200:level=false`, '-c:a', 'libmp3lame', '-b:a', '96k', join(OUT, name)])
    console.log(`${name}: ${s.key} ${s.id} from ${p.start.toFixed(1)} s, burst ${p.burst.toFixed(1)} dB, gain ${gain.toFixed(1)} dB`)
    rooms.push(s.key)
    credits.push({ file: name, ...s, from: p.start })
  }
  if (pieces.length < s.pieces) console.warn(`${s.key}: only ${pieces.length} calm pieces`)
}

let clink = 0
for (const s of cfg.clinks) {
  const pcm = decode(await fetchFile(s.preview), 'left')
  const lv = frames(pcm, 0.01)
  const hits = []
  for (let i = 10; i < lv.length - Math.ceil(CLINK_S / 0.01); i++) {
    const before = Math.max(...lv.slice(i - 10, i))
    if (lv[i] > -30 && lv[i] - before > 15 && (!hits.length || i - hits[hits.length - 1].i > 80)) hits.push({ i, rise: lv[i] - before, peak: lv[i] })
  }
  // the cleanest attacks (most rise over the silence before), spread over the recording
  const chosen = [...hits].sort((a, b) => b.rise - a.rise).slice(0, s.pieces).sort((a, b) => a.i - b.i)
  for (const h of chosen) {
    const a = Math.max(0, (h.i - 2) * Math.round(0.01 * RATE) * 2)
    const seg = pcm.slice(a, a + Math.round(CLINK_S * RATE) * 2)
    writeFileSync(tmp, Buffer.from(seg.buffer))
    const name = `clink-${++clink}.mp3`
    ff(['-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', tmp, '-af', `highpass=f=300,afade=t=out:st=${CLINK_S - 0.35}:d=0.35,loudnorm=I=-20:TP=-3:LRA=20`, '-ac', '1', '-ar', String(RATE), '-c:a', 'libmp3lame', '-b:a', '96k', join(OUT, name)])
    console.log(`${name}: ${s.id} at ${(h.i * 0.01).toFixed(2)} s, rise ${h.rise.toFixed(1)} dB`)
    credits.push({ file: name, ...s, from: h.i * 0.01 })
  }
}
rmSync(tmp, { force: true })

writeFileSync(join(OUT, 'files.json'), JSON.stringify({ rooms, clinks: clink }) + '\n')

// Optional per-location ambience subdirectories (e.g. miami, dive), sharing the root clink files.
for (const [loc, list] of Object.entries(cfg.locations ?? {})) {
  const dir = join(OUT, loc)
  mkdirSync(dir, { recursive: true })
  let locRoom = 0
  const locRooms = []
  for (const s of list) {
    const pcm = decode(await fetchFile(s.preview), s.mono, s.band ?? BAND)
    const underPcm = s.underlay ? decode(await fetchFile(s.underlay), undefined, BAND) : null
    const pieces = calmPieces(pcm, s.pieces, s.maxBurst ?? MAX_BURST_DB)
    for (let pi = 0; pi < pieces.length; pi++) {
      const p = pieces[pi]
      const len = Math.round(PIECE_S * RATE) * 2
      const a = Math.round(p.start * RATE) * 2
      const seg = new Float32Array(pcm.slice(a, a + len))
      if (underPcm && underPcm.length >= len) {
        const uStart = Math.round(((pi * 31) % Math.max(1, Math.floor(underPcm.length / (RATE * 2) - PIECE_S))) * RATE) * 2
        const uGain = Math.pow(10, (s.underlayDb ?? -6) / 20)
        for (let j = 0; j < seg.length; j++) seg[j] += underPcm[uStart + j] * uGain
      }
      writeFileSync(tmp, Buffer.from(seg.buffer))
      const gain = ROOM_LUFS - integrated(tmp)
      const name = `room-${++locRoom}.mp3`
      ff(['-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', tmp, '-af', `volume=${gain.toFixed(2)}dB,alimiter=limit=0.35:attack=5:release=200:level=false`, '-c:a', 'libmp3lame', '-b:a', '96k', join(dir, name)])
      console.log(`${loc}/${name}: ${s.key} ${s.id} from ${p.start.toFixed(1)} s, burst ${p.burst.toFixed(1)} dB, gain ${gain.toFixed(1)} dB`)
      locRooms.push(s.key)
      credits.push({ file: `${loc}/${name}`, ...s, from: p.start })
    }
    if (pieces.length < s.pieces) console.warn(`${loc}/${s.key}: only ${pieces.length} calm pieces`)
  }
  rmSync(tmp, { force: true })
  const meta = { rooms: locRooms, clinks: clink, ...(loc === 'miami' ? { mode: 'music' } : {}) }
  writeFileSync(join(dir, 'files.json'), JSON.stringify(meta) + '\n')
}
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
console.log(JSON.stringify(credits.map((c) => `${c.file} ← ${c.id} ${c.author} @${c.from.toFixed(1)}s`), null, 1))
