import { describe, expect, it } from 'vitest'
import { readFileSync, statSync } from 'node:fs'
import { DETUNE, HIT_KINDS, LEVEL_SPREAD, detune, onsetOf, pickClip } from '../../client/src/audio/hits.ts'
import { cueVoice, voiceFor } from '../../client/src/audio/voices.ts'

const LEVELS = [-33, -14.3, -8.2, -8.1, -0.5, 1.7, 1.7, 1.9, 2.2]

describe('pickClip: the recording made at the hit’s strength', () => {
  it('a harder hit never gets a softer recording (median over seeds, monotone)', () => {
    let prev = -Infinity
    for (let h = 0.01; h <= 1; h += 0.01) {
      const picks = Array.from({ length: 20 }, (_, i) => LEVELS[pickClip(LEVELS, h, i / 20)]!).sort((a, b) => a - b)
      const med = picks[10]!
      expect(med).toBeGreaterThanOrEqual(prev - 1e-9)
      prev = med
    }
  })
  it('the chosen clip is within LEVEL_SPREAD dB of the best match, so a kiss is never a break', () => {
    for (const h of [0.02, 0.1, 0.3, 0.6, 1])
      for (let s = 0; s < 1; s += 0.05) {
        const want = LEVELS.at(-1)! + 20 * Math.log10(h)
        const best = Math.min(...LEVELS.map((l) => Math.abs(l - want)))
        expect(Math.abs(LEVELS[pickClip(LEVELS, h, s)]! - want)).toBeLessThanOrEqual(best + LEVEL_SPREAD + 1e-9)
      }
  })
  it('alike clips take turns: a full hit is not always the same recording', () => {
    const seen = new Set(Array.from({ length: 40 }, (_, i) => pickClip(LEVELS, 1, i / 40)))
    expect(seen.size).toBeGreaterThanOrEqual(3)
  })
  it('a full hit gets one of the loudest clips, the softest touch the softest', () => {
    expect(pickClip(LEVELS, 1, 0.5)).toBeGreaterThanOrEqual(4)
    expect(pickClip(LEVELS, 0.001, 0.9)).toBe(0)
  })
  it('bad input never throws or leaves the list', () => {
    for (const [h, s] of [[NaN, NaN], [-1, 2], [Infinity, -3]] as [number, number][]) {
      const i = pickClip(LEVELS, h, s)
      expect(i).toBeGreaterThanOrEqual(0)
      expect(i).toBeLessThan(LEVELS.length)
    }
    expect(pickClip([], 0.5, 0.5)).toBe(0)
  })
  it('detune stays within ± DETUNE', () => {
    for (let s = 0; s < 1; s += 0.01) expect(Math.abs(detune(s) - 1)).toBeLessThanOrEqual(DETUNE + 1e-12)
  })
})

describe('onsetOf: the clip starts at its hit', () => {
  it('skips the leading silence and keeps 1.5 ms before the hit', () => {
    const rate = 48000
    const x = new Float32Array(4800)
    x[2400] = 0.9
    expect(onsetOf(x, rate)).toBeCloseTo(2400 / rate - 0.0015, 6)
    expect(onsetOf(new Float32Array([0.5, 0, 0]), rate)).toBe(0)
  })
})

describe('the same event always gets the same seed (offline renders compare two renders of one stroke)', () => {
  it('ball, cushion, pocket and cue voices carry hard and seed, stable per event and different between events', () => {
    const e = { type: 'ball', t: 0.4123, a: 0, b: 5, speed: 2 } as never
    const v1 = voiceFor(e, 'pool')!
    const v2 = voiceFor(e, 'pool')!
    expect(v1.seed).toBe(v2.seed)
    expect(v1.hard).toBeCloseTo(0.5, 9)
    expect(voiceFor({ ...(e as object), t: 0.5 } as never, 'pool')!.seed).not.toBe(v1.seed)
    for (const ev of [{ type: 'cushion', t: 1, a: 3, seg: 2, speed: 1 }, { type: 'pocket', t: 1, a: 3, pocket: 0, speed: 1 }])
      expect(voiceFor(ev as never, 'pool')!.seed).toBeTypeOf('number')
    expect(cueVoice(4)!.hard).toBeCloseTo(0.5, 9)
  })
})

describe('the built hits', () => {
  it('files.json lists clips for every kind it names, softest first, and every clip exists', () => {
    const f = JSON.parse(readFileSync('client/public/assets/hit/files.json', 'utf8')) as Record<string, { file: string; level: number }[]>
    for (const k of ['cue', 'ball', 'cushion', 'pocket', 'pocketSnooker', 'returnRoll', 'smash']) expect(f[k]?.length).toBeGreaterThan(0)
    for (const [k, list] of Object.entries(f)) {
      expect(HIT_KINDS).toContain(k)
      for (let i = 1; i < list.length; i++) expect(list[i]!.level).toBeGreaterThanOrEqual(list[i - 1]!.level)
      for (const c of list) expect(statSync(`client/public/assets/hit/${c.file}`).size).toBeGreaterThan(1000)
    }
  })
})

describe('the ball return plays its recordings in turn', () => {
  it('successive seeds pick every clip of the return roll over a few balls', async () => {
    const { returnVoice } = await import('../../client/src/audio/voices.ts')
    const levels = [-40.6, -29, -24.9, -13.7]
    const seen = new Set<number>()
    let s = 0
    for (let i = 0; i < 8; i++) {
      s = (s + 0.618034) % 1
      seen.add(pickClip(levels, returnVoice(s)!.hard!, s))
    }
    expect(seen.size).toBe(4)
  })
})
