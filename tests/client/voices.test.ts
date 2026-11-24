import { describe, expect, it } from 'vitest'
import { newGame, poolSpots } from '../../shared/game/index.ts'
import type { SimEvent } from '../../shared/sim/simulate.ts'
import { recordSnaps, Playback, type Snapshot } from '../../client/src/playback.ts'
import { PlayClock, Replay } from '../../client/src/game/replay.ts'
import { CLACK, clackFor, cueVoice, CUT_HARD, CUT_SOFT, EventCursor, gainFor, HEAR, MAX_VOICES, pairResonances, returnVoice, rollGain, rollSpeed, thudVoice, transientCut, voiceFor, VOICE, VoicePool, type TableKind } from '../../client/src/audio/voices.ts'
import { makeTable } from '../../shared/sim/table.ts'
import { RETURN_TIME } from '../../client/src/render/ball-return.ts'

const ev = (type: SimEvent['type'], speed: number, t = 0.1): SimEvent => ({ t, type, a: 0, b: type === 'ball' ? 1 : undefined, speed })
const SPEEDS = [0.06, 0.1, 0.2, 0.5, 1, 2, 3, 5, 8, 12, 30]

describe('voice loudness', () => {
  it('is monotone in speed and capped, for every event kind and the cue', () => {
    for (const table of ['pool', 'snooker'] as TableKind[]) {
      for (const type of ['ball', 'cushion', 'land', 'offTable', 'pocket'] as const) {
        const g = SPEEDS.map((s) => voiceFor(ev(type, s), table)?.gain ?? 0)
        for (let i = 1; i < g.length; i++) expect(g[i]!, `${type} ${SPEEDS[i]}`).toBeGreaterThanOrEqual(g[i - 1]!)
        for (const x of g) expect(x).toBeLessThanOrEqual(0.5)
        // the loudest two are the cap: harder never gets louder past it
        expect(g[g.length - 1]).toBe(g[g.length - 2])
      }
    }
    const c = SPEEDS.map((p) => cueVoice(p)?.gain ?? 0)
    for (let i = 1; i < c.length; i++) expect(c[i]!).toBeGreaterThanOrEqual(c[i - 1]!)
    expect(Math.max(...c)).toBe(VOICE.cue.cap)
  })
  it('gainFor: 0 for no, negative or non-finite speed', () => {
    expect(gainFor(0, 1, 1, 1)).toBe(0)
    expect(gainFor(-2, 1, 1, 1)).toBe(0)
    expect(gainFor(NaN, 1, 1, 1)).toBe(0)
    expect(gainFor(Infinity, 1, 1, 1)).toBe(0)
  })
  it('a ball-ball touch at 0.05 m/s is below the hearing threshold: no voice', () => {
    expect(voiceFor(ev('ball', 0.05), 'pool')).toBeNull()
    expect(voiceFor(ev('ball', 0.05), 'snooker')).toBeNull()
    expect(voiceFor(ev('ball', 1), 'pool')!.gain).toBeGreaterThanOrEqual(HEAR)
  })
  it('pitch: the ball clack resonances stay the same however hard the hit (only the pair sets them); the pocket differs by table', () => {
    const pair = (s: number) => voiceFor({ t: 0, type: 'ball', a: 3, b: 7, speed: s }, 'pool')!.clack!
    const c = pair(0.3)
    for (const s of [0.1, 0.5, 1, 2, 4, 8, 12]) {
      expect(pair(s).hi, `${s} m/s`).toBe(c.hi)
      expect(pair(s).lo, `${s} m/s`).toBe(c.lo)
    }
    expect(c.hi).toBe(pairResonances(3, 7).hi)
    expect(c.lo).toBe(pairResonances(3, 7).lo)
    expect(voiceFor(ev('pocket', 1), 'pool')!.kind).toBe('pocketNet')
    expect(voiceFor(ev('pocket', 1), 'snooker')!.kind).toBe('pocketLeather')
  })
  it('the pair resonances: deterministic, either way round, 2.1 kHz and 900 Hz ± 5 %, spread over the pairs', () => {
    expect(CLACK.hi).toBe(2100)
    expect(CLACK.lo).toBe(900)
    expect(CLACK.spread).toBe(0.05)
    const seenHi = new Set<number>()
    const seenLo = new Set<number>()
    for (let a = 0; a < 22; a++) {
      for (let b = a + 1; b < 22; b++) {
        const r = pairResonances(a, b)
        expect(pairResonances(b, a)).toEqual(r)
        // the knock band 1.8–2.4 kHz, the body 700–1100 Hz (the brief's ranges), each ± 5 % around its centre
        expect(r.hi).toBeGreaterThanOrEqual(2100 * 0.95)
        expect(r.hi).toBeLessThanOrEqual(2100 * 1.05)
        expect(r.lo).toBeGreaterThanOrEqual(900 * 0.95)
        expect(r.lo).toBeLessThanOrEqual(900 * 1.05)
        seenHi.add(Math.round(r.hi))
        seenLo.add(Math.round(r.lo))
      }
    }
    // 231 pairs over a 210 Hz (90 Hz) band, rounded to whole Hz: most land on their own value
    expect(seenHi.size).toBeGreaterThan(100)
    expect(seenLo.size).toBeGreaterThan(60)
    expect(Math.max(...seenHi) - Math.min(...seenHi)).toBeGreaterThan(2100 * 0.08)
  })
  it('the clack is filtered noise with short bodies: low Q, τ 4–7 ms, silent (−40 dB) by 40 ms', () => {
    for (const s of SPEEDS) {
      const c = clackFor(s, 2, 9)
      expect(c.qHi).toBeGreaterThanOrEqual(1.5)
      expect(c.qHi).toBeLessThanOrEqual(3)
      expect(c.qLo).toBeGreaterThanOrEqual(1.5)
      expect(c.qLo).toBeLessThanOrEqual(3)
      for (const tau of [c.tauHi, c.tauLo]) {
        expect(tau).toBeGreaterThanOrEqual(0.004)
        expect(tau).toBeLessThanOrEqual(0.007)
      }
      // −40 dB after 4.6 τ (plus the attack): nothing rings past 40 ms
      expect(c.attack + 4.6 * Math.max(c.tauHi, c.tauLo, c.tauSnap, c.tauTone)).toBeLessThanOrEqual(0.04)
    }
  })
  it('a tonal component, if any, is inharmonic 2.2–2.8 kHz, ≥ 18 dB down and gone (−40 dB) in 20 ms', () => {
    for (let a = 0; a < 22; a++) for (let b = a + 1; b < 22; b++) for (const s of [0.2, 1, 6]) {
      const c = clackFor(s, a, b)
      if (c.tone === 0) continue
      expect(c.toneHz).toBeGreaterThanOrEqual(2200)
      expect(c.toneHz).toBeLessThanOrEqual(2800)
      // not a whole multiple of either resonance (inharmonic)
      for (const f of [c.hi, c.lo]) {
        const r = c.toneHz / f
        expect(Math.abs(r - Math.round(r)), `${c.toneHz} / ${f}`).toBeGreaterThan(0.08)
      }
      expect(20 * Math.log10(c.tone / Math.max(c.hiLevel, c.loLevel))).toBeLessThanOrEqual(-18)
      expect(c.attack + 4.6 * c.tauTone).toBeLessThanOrEqual(0.02)
    }
  })
  it('intensity: a soft touch is a dull tock, a hard hit a sharp clack — continuous and monotone in speed', () => {
    expect(CUT_SOFT).toBe(1500)
    expect(CUT_HARD).toBe(7000)
    const c = SPEEDS.map((s) => clackFor(s, 1, 2))
    for (let i = 1; i < c.length; i++) {
      const s = SPEEDS[i]
      expect(c[i]!.cut, `cut ${s}`).toBeGreaterThanOrEqual(c[i - 1]!.cut)
      expect(c[i]!.attack, `attack ${s}`).toBeLessThanOrEqual(c[i - 1]!.attack)
      expect(c[i]!.hiLevel / c[i]!.loLevel, `brightness ${s}`).toBeGreaterThanOrEqual(c[i - 1]!.hiLevel / c[i - 1]!.loLevel)
      expect(c[i]!.snap, `snap ${s}`).toBeGreaterThanOrEqual(c[i - 1]!.snap)
    }
    // soft: low-passed at 1.5 kHz, the knock band well under the body, a slow (≥ 2 ms) onset
    const soft = clackFor(0, 1, 2)
    expect(soft.cut).toBe(1500)
    expect(soft.hiLevel / soft.loLevel).toBeLessThanOrEqual(0.5)
    expect(soft.attack).toBeGreaterThanOrEqual(0.002)
    // hard (from the ball reference speed on): attack under 1 ms, the low-pass open to 6–8 kHz, the knock band on top
    for (const s of [VOICE.ball.ref, 8, 30]) {
      const h = clackFor(s, 1, 2)
      expect(h.attack).toBeLessThan(0.001)
      expect(h.cut).toBeGreaterThanOrEqual(6000)
      expect(h.cut).toBeLessThanOrEqual(8000)
      expect(h.hiLevel).toBeGreaterThanOrEqual(h.loLevel)
    }
    expect(clackFor(NaN, 1, 2)).toEqual(soft)
    // in between: interpolated, strictly between the ends
    const mid = clackFor(1.5, 1, 2)
    expect(mid.cut).toBeGreaterThan(soft.cut)
    expect(mid.cut).toBeLessThan(CUT_HARD)
    expect(mid.attack).toBeLessThan(soft.attack)
    expect(mid.attack).toBeGreaterThan(clackFor(4, 1, 2).attack)
    expect(transientCut(0)).toBe(CUT_SOFT)
    expect(transientCut(VOICE.ball.ref)).toBe(CUT_HARD)
    for (const s of SPEEDS) expect(voiceFor(ev('ball', s), 'pool')?.cut ?? transientCut(s)).toBe(transientCut(s))
    for (const s of SPEEDS) {
      const v = voiceFor(ev('ball', s), 'pool')
      if (v) expect(v.clack).toEqual(clackFor(s, 0, 1))
    }
  })
  it('the ball gain curve: ref 4 m/s, exponent 0.9, cap 0.5; the clack voice lasts 0.06 s', () => {
    expect(VOICE.ball).toEqual({ ref: 4, cap: 0.5, exp: 0.9 })
    expect(voiceFor(ev('ball', 2), 'pool')!.gain).toBeCloseTo(0.5 * 0.5 ** 0.9, 12)
    expect(voiceFor(ev('ball', 0.4), 'pool')!.gain).toBeCloseTo(0.5 * 0.1 ** 0.9, 12)
    expect(voiceFor(ev('ball', 4), 'pool')!.gain).toBe(0.5)
    expect(voiceFor(ev('ball', 1), 'pool')!.dur).toBe(0.06)
    // a soft hit is only ~20 dB under a full one (was ~33 dB): it is heard in a break
    const soft = voiceFor(ev('ball', 0.4), 'pool')!.gain
    expect(20 * Math.log10(soft / 0.5)).toBeGreaterThan(-21)
  })
  it('a ball against a jaw is a jaw clack; against a straight cushion the rubber thump', () => {
    for (const table of ['pool', 'snooker'] as TableKind[]) {
      const t = makeTable(table)
      const jaw = t.cushions.findIndex((c) => c.kind === 'jaw')
      const straight = t.cushions.findIndex((c) => c.kind === 'cushion')
      expect(voiceFor({ t: 0, type: 'cushion', a: 1, seg: jaw, speed: 1 }, table)!.kind).toBe('jaw')
      expect(voiceFor({ t: 0, type: 'cushion', a: 1, seg: straight, speed: 1 }, table)!.kind).toBe('cushion')
      for (let i = 0; i < t.cushions.length; i++) {
        const k = voiceFor({ t: 0, type: 'cushion', a: 1, seg: i, speed: 1 }, table)!.kind
        expect(k).toBe(t.cushions[i]!.kind === 'jaw' ? 'jaw' : 'cushion')
      }
      const g = SPEEDS.map((s) => voiceFor({ t: 0, type: 'cushion', a: 1, seg: jaw, speed: s }, table)?.gain ?? 0)
      for (let i = 1; i < g.length; i++) expect(g[i]!).toBeGreaterThanOrEqual(g[i - 1]!)
      expect(Math.max(...g)).toBeLessThanOrEqual(0.5)
    }
  })
  it('rolling: silent at rest, monotone and capped', () => {
    expect(rollGain(0)).toBe(0)
    const g = [0.1, 0.5, 1, 3, 6, 20].map(rollGain)
    for (let i = 1; i < g.length; i++) expect(g[i]!).toBeGreaterThanOrEqual(g[i - 1]!)
    expect(g[4]).toBe(g[5])
  })
  it('rollSpeed sums the balls on the cloth, skipping pocketed and airborne ones', () => {
    const b = (id: number, x: number, o: { z?: number; potted?: boolean } = {}) => ({ id, x, y: 0, z: o.z ?? 0, wx: 0, wy: 0, wz: 0, potted: o.potted ?? false, out: false })
    const a: Snapshot = { t: 0, balls: [b(0, 0), b(1, 0), b(2, 0), b(3, 0)] }
    const c: Snapshot = { t: 0.1, balls: [b(0, 0.1), b(1, 0.2), b(2, 0.5, { z: 0.01 }), b(3, 0.3, { potted: true })] }
    expect(rollSpeed(a, c, 0.1)).toBeCloseTo(3)
    expect(rollSpeed(null, c, 0.1)).toBe(0)
    expect(rollSpeed(a, c, 0)).toBe(0)
  })
})

describe('ball return roll', () => {
  it('is a quiet low roll lasting as long as a ball takes down the trough', () => {
    const v = returnVoice()!
    expect(v.kind).toBe('returnRoll')
    expect(v.dur).toBe(RETURN_TIME)
    expect(v.gain).toBeGreaterThanOrEqual(HEAR)
    // quieter than the softest pot the table makes, low
    expect(v.gain).toBeLessThan(0.12)
    expect(v.freq).toBeLessThan(400)
  })
})

describe('drop thud', () => {
  it('a low, short, dull knock: louder with speed, never above its cap; soft (the snooker net) quieter and lower; silent below hearing', () => {
    const v = thudVoice(2, false)!
    expect(v.kind).toBe('thud')
    expect(v.freq).toBeLessThan(200)
    expect(v.dur).toBeLessThanOrEqual(0.12)
    expect(v.cut).toBeLessThanOrEqual(600)
    let prev = 0
    for (const s of [0.4, 0.8, 1.5, 2.5]) {
      const g = thudVoice(s, false)!.gain
      expect(g).toBeGreaterThan(prev)
      expect(g).toBeLessThanOrEqual(VOICE.thud.cap)
      prev = g
    }
    expect(thudVoice(VOICE.thud.ref, false)!.gain).toBe(VOICE.thud.cap)
    expect(thudVoice(8, false)!.gain).toBe(VOICE.thud.cap)
    const soft = thudVoice(2, true)!
    expect(soft.gain).toBeLessThan(v.gain)
    expect(soft.freq).toBeLessThan(v.freq)
    expect(thudVoice(0.001, false)).toBeNull()
    expect(thudVoice(Number.NaN, false)).toBeNull()
    // quieter than the pot itself (the pocket voice is the pot; this is the ball inside the pocket)
    expect(VOICE.thud.cap).toBeLessThan(VOICE.pocket.cap)
  })
})

describe('VoicePool', () => {
  it('holds at most MAX_VOICES; a louder voice replaces the quietest', () => {
    const p = new VoicePool()
    const ids: number[] = []
    // gains in a shuffled order, the quietest (0.1) in the middle
    const gains = Array.from({ length: MAX_VOICES }, (_, i) => 0.1 + ((i * 7 + 12) % MAX_VOICES) * 0.01)
    for (const g of gains) ids.push(p.admit(g, 0, 1)!.id)
    expect(p.size).toBe(MAX_VOICES)
    const quietest = gains.indexOf(Math.min(...gains))
    expect(quietest).toBeGreaterThan(0)
    const r = p.admit(0.5, 0, 1)!
    expect(r.evict).toBe(ids[quietest])
    expect(p.size).toBe(MAX_VOICES)
    expect(Math.min(...p.gains(0))).toBeCloseTo(0.11)
  })
  it('a voice quieter than all running ones is dropped', () => {
    const p = new VoicePool(3)
    for (const g of [0.3, 0.2, 0.4]) p.admit(g, 0, 1)
    expect(p.admit(0.1, 0, 1)).toBeNull()
    expect(p.gains(0).sort()).toEqual([0.2, 0.3, 0.4])
  })
  it('voices that ended free their place', () => {
    const p = new VoicePool(2)
    p.admit(0.3, 0, 0.05)
    p.admit(0.3, 0, 0.05)
    expect(p.admit(0.01, 0.1, 0.05)!.evict).toBeNull()
  })
})

describe('EventCursor', () => {
  // a real break: many events, some at the same time
  const g = newGame('8ball', 1, 0)
  const { snaps, result } = recordSnaps(g, { shot: { dir: { x: 1, y: 0.01 }, power: 7, a: 0, b: 0, elev: 0.087 }, place: { x: poolSpots(g.world.table).headX - 0.1, y: 0 } })
  const events = result.ok ? result.events : []
  const pb = new Playback(snaps, events)
  const key = (e: SimEvent) => `${e.t}|${e.type}|${e.a}|${e.b}|${e.seg}|${e.speed}`
  const count = (list: SimEvent[]) => {
    const m = new Map<string, number>()
    for (const e of list) m.set(key(e), (m.get(key(e)) ?? 0) + 1)
    return m
  }

  it('gives every event of a pass exactly once, with slow motion stretching the frames, and once more in the replay', () => {
    expect(events.length).toBeGreaterThan(20)
    const cur = new EventCursor()
    const heard: SimEvent[] = []
    // the live pass: slow motion round t = 0.4, uneven frames, then the hold after the end
    const clock = new PlayClock(0.4, false)
    let t = 0
    const frames = [0.016, 0.017, 0.033, 0.008, 0.1]
    for (let i = 0; t < pb.duration + 0.5; i++) {
      t = clock.advance(t, frames[i % frames.length]!)
      heard.push(...cur.take(pb, t).events)
      if (i % 7 === 0) heard.push(...cur.take(pb, t).events) // asked twice in one frame: nothing twice
    }
    expect(count(heard)).toEqual(count(events))
    // the replay of the same playback starts at 0: every event once more
    const rp = new Replay(pb, 0.4)
    const again: SimEvent[] = []
    while (!rp.done) {
      rp.advance(0.016)
      again.push(...cur.take(pb, Math.min(rp.t, pb.duration)).events)
    }
    expect(count(again)).toEqual(count(events))
  })
  it('a new playback starts a new pass', () => {
    const cur = new EventCursor()
    const a = new Playback(snaps, [ev('ball', 1, 0.2)])
    const b = new Playback(snaps, [ev('cushion', 1, 0.1)])
    expect(cur.take(a, 1).events).toHaveLength(1)
    expect(cur.take(b, 0.05).events).toHaveLength(0)
    expect(cur.take(b, 0.5).events.map((e) => e.type)).toEqual(['cushion'])
  })
})

describe('the output ceiling', () => {
  it('is the identity below 0.7, monotone, odd, and never above −1.2 dBFS for any input', async () => {
    const { ceiling } = await import('../../client/src/audio/mixer.ts')
    expect(ceiling(0.5)).toBe(0.5)
    expect(ceiling(-0.3)).toBe(-0.3)
    let prev = -Infinity
    for (let x = -1; x <= 1.0001; x += 0.001) {
      const y = ceiling(x)
      expect(y).toBeGreaterThanOrEqual(prev)
      expect(ceiling(-x)).toBeCloseTo(-y, 12)
      prev = y
    }
    expect(20 * Math.log10(ceiling(1))).toBeLessThan(-1.2)
  })
})

describe('Mixer', () => {
  it('the limiter threshold is −3 dB', async () => {
    const { Mixer, LIMIT_DB } = await import('../../client/src/audio/mixer.ts')
    expect(LIMIT_DB).toBe(-3)
    let threshold = 0
    const ctx = fakeCtx() as unknown as { createDynamicsCompressor: () => { threshold: { value: number } } }
    const make = ctx.createDynamicsCompressor
    ctx.createDynamicsCompressor = () => {
      const c = make()
      queueMicrotask(() => (threshold = c.threshold.value))
      return c
    }
    new Mixer(ctx as unknown as BaseAudioContext)
    await Promise.resolve()
    expect(threshold).toBe(-3)
  })
  /** A stand-in context: just enough of the Web Audio API for the graph and the level. */
  function fakeCtx() {
    const param = (value = 0) => ({ value, cancelScheduledValues() {}, setTargetAtTime(v: number) { this.value = v } })
    const node = <T extends object>(extra: T) => ({ ...extra, connect: (n: unknown) => n })
    return {
      currentTime: 0,
      destination: {},
      createGain: () => node({ gain: param(1) }),
      createDynamicsCompressor: () => node({ threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }),
      createWaveShaper: () => node({ curve: null as Float32Array | null, oversample: 'none' }),
    } as unknown as BaseAudioContext
  }
  it('volume 0 or sound off is silent; on follows the volume', async () => {
    const { Mixer } = await import('../../client/src/audio/mixer.ts')
    const m = new Mixer(fakeCtx())
    expect(m.silent).toBe(true)
    m.setLevel(0.6, true)
    expect(m.silent).toBe(false)
    expect(m.master.gain.value).toBeCloseTo(0.6)
    m.setLevel(0.6, false)
    expect(m.silent).toBe(true)
    expect(m.master.gain.value).toBe(0)
    m.setLevel(0, true)
    expect(m.silent).toBe(true)
    m.setLevel(NaN, true)
    expect(m.master.gain.value).toBe(0)
  })
  it('evicting for a louder voice stops the quietest one; stopAll stops all', async () => {
    const { Mixer } = await import('../../client/src/audio/mixer.ts')
    const m = new Mixer(fakeCtx())
    const stopped: number[] = []
    for (let i = 0; i < MAX_VOICES; i++) m.admit(0.1 + i * 0.01, 0, 1, () => stopped.push(i))
    expect(m.admit(0.05, 0, 1, () => stopped.push(-1))).toBe(false)
    expect(m.admit(0.9, 0, 1, () => stopped.push(99))).toBe(true)
    expect(stopped).toEqual([0])
    m.stopAll()
    expect(stopped.length).toBe(1 + MAX_VOICES)
    expect(m.pool.size).toBe(0)
  })
  it('a hard break: a long voice stays stoppable after 100 short ones; stopAll then leaves nothing sounding', async () => {
    const { Mixer } = await import('../../client/src/audio/mixer.ts')
    const m = new Mixer(fakeCtx())
    // sounding = started, not stopped, not yet ended
    const sounding = new Map<string, number>()
    const voice = (name: string, gain: number, when: number, dur: number) => {
      if (m.admit(gain, when, dur, () => sounding.delete(name))) sounding.set(name, when + dur)
    }
    voice('pocket', 0.3, 0, 0.75)
    for (let i = 1; i <= 100; i++) voice(`click${i}`, 0.5, 0.004 * i, 0.003)
    const now = 0.004 * 100 + 0.001
    const live = () => [...sounding].filter(([, end]) => end > now).map(([n]) => n)
    expect(live()).toContain('pocket')
    m.stopAll(now)
    expect(live()).toEqual([])
  })
  it('a long voice stays evictable after many short ones (the 24-voice cap holds)', async () => {
    const { Mixer } = await import('../../client/src/audio/mixer.ts')
    const m = new Mixer(fakeCtx())
    let pocketStopped = false
    m.admit(0.01, 0, 2, () => (pocketStopped = true))
    for (let i = 1; i <= 100; i++) m.admit(0.5, 0.004 * i, 0.003, () => {})
    // fill the pool at t = 1 with louder long voices: the quiet pocket must be the one evicted (and stopped)
    for (let i = 0; i < MAX_VOICES; i++) m.admit(0.6, 1, 1, () => {})
    expect(pocketStopped).toBe(true)
    expect(m.pool.ids(1).length).toBe(MAX_VOICES)
  })
})
