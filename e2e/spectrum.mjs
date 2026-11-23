// Spectrum and decay of hits in a 16-bit mono PCM WAV (the offline renders of `npm run audio`). Used by audio.mjs for
// the demo printout, and runnable on its own: `node e2e/spectrum.mjs <file.wav> <t1> [t2 …]` (onset times in s).
// Per hit: the spectral centroid (Hz) and the energy share above 4 kHz over the first 2048 samples from the onset
// (≈ 43 ms at 48 kHz, rectangular — the whole clack, not a slice of it), and the −20/−40 dB decay of the 1 ms frame
// peaks after the loudest frame (the same measure audio.mjs always printed).
import { readFileSync } from 'node:fs'

export function readWav(buf) {
  // find the 'data' chunk (the renders write a plain 44-byte header, but do not rely on it)
  let p = 12
  let sr = 48000
  while (p + 8 <= buf.length) {
    const id = buf.toString('ascii', p, p + 4)
    const len = buf.readUInt32LE(p + 4)
    if (id === 'fmt ') sr = buf.readUInt32LE(p + 12)
    if (id === 'data') {
      const pcm = new Float64Array(len / 2)
      for (let i = 0; i < pcm.length; i++) pcm[i] = buf.readInt16LE(p + 8 + 2 * i) / 32768
      return { pcm, sr }
    }
    p += 8 + len + (len & 1)
  }
  throw new Error('no data chunk')
}

function fft(re, im) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const c = Math.cos(a * k)
        const s = Math.sin(a * k)
        const xr = re[i + k + len / 2] * c - im[i + k + len / 2] * s
        const xi = re[i + k + len / 2] * s + im[i + k + len / 2] * c
        re[i + k + len / 2] = re[i + k] - xr
        im[i + k + len / 2] = im[i + k] - xi
        re[i + k] += xr
        im[i + k] += xi
      }
    }
  }
}

/** Centroid (Hz), share of energy above 4 kHz, and the −20/−40 dB decay (ms) of the hit starting near `at` (s). */
export function analyseHit(pcm, sr, at, N = 2048) {
  const start = Math.round(at * sr)
  const frame = Math.round(sr / 1000)
  const peaks = []
  for (let k = 0; k < 300; k++) {
    let m = 0
    for (let i = 0; i < frame; i++) m = Math.max(m, Math.abs(pcm[start + k * frame + i] ?? 0))
    peaks.push(m)
  }
  const top = Math.max(...peaks)
  const k0 = peaks.indexOf(top)
  const below = (dB) => peaks.findIndex((p, k) => k > k0 && p < top * 10 ** (dB / 20))
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  for (let i = 0; i < N; i++) re[i] = pcm[start + i] ?? 0
  fft(re, im)
  let sum = 0
  let wsum = 0
  let hi = 0
  const pw = new Float64Array(N / 2 + 1)
  for (let k = 1; k <= N / 2; k++) {
    const f = (k * sr) / N
    pw[k] = re[k] * re[k] + im[k] * im[k]
    sum += pw[k]
    wsum += f * pw[k]
    if (f > 4000) hi += pw[k]
  }
  // tone share: the energy within ± 100 Hz of the strongest bin above 1 kHz (a sustained pure tone = a high share)
  let kp = Math.ceil((1000 * N) / sr)
  for (let k = kp; k <= N / 2; k++) if (pw[k] > pw[kp]) kp = k
  const w = Math.round((100 * N) / sr)
  let tone = 0
  for (let k = Math.max(1, kp - w); k <= Math.min(N / 2, kp + w); k++) tone += pw[k]
  return { top, d20: below(-20) - k0, d40: below(-40) - k0, centroid: wsum / sum, above4k: hi / sum, tone: tone / sum, toneHz: (kp * sr) / N }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [file, ...ts] = process.argv.slice(2)
  const { pcm, sr } = readWav(readFileSync(file))
  for (const t of ts) {
    const x = analyseHit(pcm, sr, Number(t))
    console.log(`t ${t} s: centroid ${x.centroid.toFixed(0)} Hz, above 4 kHz ${(100 * x.above4k).toFixed(1)} %, −20 dB ${x.d20} ms, −40 dB ${x.d40} ms, tone share ${(100 * x.tone).toFixed(1)} % at ${x.toneHz.toFixed(0)} Hz`)
  }
}
