import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { AMB_LEVEL, Ambience, ambienceBase, type Piece, FIRST_FADE, MIN_LEN, MUSIC_OVERLAP, nextMusicPiece, PIECE_S, XFADE, fadeCurve, nextPiece } from '../../client/src/audio/ambience.ts'

const ROOMS = ['a', 'a', 'a', 'b', 'b', 'b', 'c', 'c']
function lcg(seed = 1) {
  let x = seed >>> 0
  return () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 4294967296)
}

describe('nextPiece', () => {
  it('never plays the same file twice in a row, stays inside the file, MIN_LEN…PIECE_S long', () => {
    const rand = lcg(3)
    let last: number | null = null
    for (let i = 0; i < 2000; i++) {
      const p: Piece = nextPiece(rand, ROOMS, last)!
      expect(p.file).not.toBe(last)
      expect(p.length).toBeGreaterThanOrEqual(MIN_LEN)
      expect(p.length).toBeLessThanOrEqual(PIECE_S)
      expect(p.offset).toBeGreaterThanOrEqual(0)
      expect(p.offset + p.length).toBeLessThanOrEqual(PIECE_S + 1e-9)
      last = p.file
    }
  })

  it('mixes the recordings evenly (one with fewer files plays as often), every file comes up', () => {
    const rand = lcg(9)
    const rec: Record<string, number> = { a: 0, b: 0, c: 0 }
    const files = new Set<number>()
    let last: number | null = null
    for (let i = 0; i < 6000; i++) {
      const p: Piece = nextPiece(rand, ROOMS, last)!
      rec[ROOMS[p.file]!]!++
      files.add(p.file)
      last = p.file
    }
    for (const k of ['a', 'b', 'c']) expect(rec[k]! / 6000).toBeGreaterThan(0.28)
    expect(files.size).toBe(ROOMS.length)
  })

  it('only loaded files; none loaded = null; a single file may repeat', () => {
    expect(nextPiece(lcg(), ROOMS, null, (i) => i === 4)!.file).toBe(4)
    expect(nextPiece(lcg(), ROOMS, 4, (i) => i === 4)).toBeNull()
    expect(nextPiece(lcg(), ROOMS, null, () => false)).toBeNull()
    expect(nextPiece(lcg(), ['a'], 0)!.file).toBe(0)
  })
})

describe('fadeCurve', () => {
  it('equal power: in² + out² = 1 at every point, from 0 to 1', () => {
    const up = fadeCurve(true)
    const down = fadeCurve(false)
    expect(up[0]).toBe(0)
    expect(up[up.length - 1]).toBeCloseTo(1, 12)
    for (let i = 0; i < up.length; i++) expect(up[i]! ** 2 + down[i]! ** 2).toBeCloseTo(1, 6)
  })
})

/** A context that records the sources started and the gain curves set on them. */
function fakeCtx() {
  const started: { at: number; offset: number; length: number; curves: { t: number; d: number; up: boolean }[] }[] = []
  const ctx = {
    currentTime: 0,
    createBufferSource() {
      const s: any = { buffer: null, playbackRate: { value: 1 }, connect: (n: any) => n, disconnect() {}, stop() {}, onended: null }
      s.start = (at: number, offset = 0, length = 0) => {
        s.rec = { at, offset, length, curves: s.g.curves }
        started.push(s.rec)
      }
      return s
    },
    createGain() {
      const curves: { t: number; d: number; up: boolean }[] = []
      return { curves, gain: { value: 1, setValueCurveAtTime: (c: Float32Array, t: number, d: number) => curves.push({ t, d, up: c[0]! < c[c.length - 1]! }) }, connect: (n: any) => n, disconnect() {} }
    },
    decodeAudioData: async () => ({ duration: PIECE_S }),
  }
  // connect(g): the source remembers its gain
  const orig = ctx.createBufferSource
  ctx.createBufferSource = () => {
    const s = orig()
    s.connect = (g: any) => ((s.g = g), g)
    return s
  }
  return { ctx, started }
}

const files = new TextEncoder().encode(JSON.stringify({ rooms: ROOMS, clinks: 2 })).buffer
const load = async (url: string) => (url.endsWith('files.json') ? files : new ArrayBuffer(8))

describe('Ambience', () => {
  it('pieces follow each other without a gap: each next one starts XFADE before the last ends and fades in while it fades out', async () => {
    const { ctx, started } = fakeCtx()
    const amb = new Ambience(ctx as never, {} as never, load, 'x/', lcg(5))
    expect(await amb.start()).toBe(true)
    await amb.loadAll()
    amb.fill(300)
    expect(started.length).toBeGreaterThan(8)
    expect(started[0]!.at).toBeCloseTo(0.05, 9)
    expect(started[0]!.curves[0]).toMatchObject({ d: FIRST_FADE, up: true })
    for (let i = 1; i < started.length; i++) {
      const a = started[i - 1]!
      const b = started[i]!
      expect(b.at).toBeCloseTo(a.at + a.length - XFADE, 9)
      const out = a.curves.find((c) => !c.up)!
      const into = b.curves.find((c) => c.up)!
      expect(out.t).toBeCloseTo(b.at, 9)
      expect(into).toMatchObject({ d: XFADE })
      expect(out.d).toBe(XFADE)
    }
    expect(started.at(-1)!.at + started.at(-1)!.length).toBeGreaterThanOrEqual(300 - XFADE)
  })

  it('nothing before a file is loaded; after a pause (room off, tab asleep) it starts fresh with the first fade', async () => {
    const { ctx, started } = fakeCtx()
    const amb = new Ambience(ctx as never, {} as never, load, 'x/', lcg(2))
    amb.fill(20)
    expect(started.length).toBe(0)
    await amb.start()
    amb.fill(10)
    const n = started.length
    expect(n).toBeGreaterThan(0)
    ctx.currentTime = 500
    await amb.loadAll()
    amb.fill(510)
    const fresh = started[n]!
    expect(fresh.at).toBeCloseTo(500.05, 9)
    expect(fresh.curves[0]).toMatchObject({ d: FIRST_FADE, up: true })
  })

  it('no file list (offline before the first visit): start says so', async () => {
    const { ctx } = fakeCtx()
    const amb = new Ambience(ctx as never, {} as never, () => Promise.reject(new Error('offline')), 'x/', lcg())
    expect(await amb.start()).toBe(false)
    expect(amb.failed).toBe(true)
  })

  it('clinks only once loaded, at a quiet level', async () => {
    const { ctx } = fakeCtx()
    const amb = new Ambience(ctx as never, {} as never, load, 'x/', lcg())
    expect(amb.clink(1)).toBe(false)
    await amb.start()
    await amb.loadAll()
    expect(amb.clink(1)).toBe(true)
    expect(AMB_LEVEL).toBeLessThan(0.5)
  })
})

describe('the built files', () => {
  it('files.json lists the rooms of three recordings and the clinks the build wrote', () => {
    const f = JSON.parse(readFileSync('client/public/assets/amb/files.json', 'utf8'))
    expect(new Set(f.rooms)).toEqual(new Set(['a', 'b', 'c']))
    for (let i = 1; i <= f.rooms.length; i++) expect(readFileSync(`client/public/assets/amb/room-${i}.mp3`).length).toBeGreaterThan(100_000)
    for (let i = 1; i <= f.clinks; i++) expect(readFileSync(`client/public/assets/amb/clink-${i}.mp3`).length).toBeGreaterThan(1000)
    expect(ambienceBase('club')).toBe('assets/amb/')
    expect(ambienceBase('miami')).toBe('assets/amb/miami/')
    expect(ambienceBase('dive')).toBe('assets/amb/dive/')
    for (const loc of ['miami', 'dive'] as const) {
      const lf = JSON.parse(readFileSync(`client/public/assets/amb/${loc}/files.json`, 'utf8'))
      expect(lf.rooms.length).toBeGreaterThanOrEqual(4)
      for (let i = 1; i <= lf.rooms.length; i++) {
        expect(readFileSync(`client/public/assets/amb/${loc}/room-${i}.mp3`).length).toBeGreaterThan(100_000)
      }
    }
    // music mode continues consecutive parts of the same song, then switches cleanly to another song
    const mRooms = ['m1', 'm2', 'm2', 'm3', 'm3']
    expect(nextMusicPiece(() => 0, mRooms, 1)?.file).toBe(2)
    expect(nextMusicPiece(() => 0, mRooms, 2)?.file).not.toBe(1)
    expect(nextMusicPiece(() => 0, mRooms, 2)?.file).not.toBe(2)
    expect(MUSIC_OVERLAP).toBeLessThan(XFADE)
  })
})
