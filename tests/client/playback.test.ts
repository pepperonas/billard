import { describe, expect, it } from 'vitest'
import { newGame } from '../../shared/game/index.ts'
import { Playback, recordShot, type Snapshot } from '../../client/src/playback.ts'
import { advance, MAX_DT } from '../../client/src/clock.ts'

const ball = (id: number, x: number, o: Partial<{ potted: boolean; out: boolean; wx: number }> = {}) => ({ id, x, y: 0, z: 0, wx: o.wx ?? 0, wy: 0, wz: 0, potted: o.potted ?? false, out: o.out ?? false })
const snaps: Snapshot[] = [
  { t: 0, balls: [ball(0, 0, { wx: 0 })] },
  { t: 1, balls: [ball(0, 2, { wx: 10 })] },
  { t: 2, balls: [ball(0, 2, { potted: true })] },
]

describe('Playback', () => {
  it('interpolates position and spin between neighbours', () => {
    const s = new Playback(snaps).sample(0.5).balls[0]!
    expect(s.x).toBeCloseTo(1)
    expect(s.wx).toBeCloseTo(5)
  })
  it('clamps before the start and after the end', () => {
    const p = new Playback(snaps)
    expect(p.sample(-3).balls[0]!.x).toBe(0)
    expect(p.sample(99).balls[0]!.potted).toBe(true)
  })
  it('duration is the last snapshot time; done after reaching it', () => {
    const p = new Playback(snaps)
    expect(p.duration).toBe(2)
    p.sample(1)
    expect(p.done).toBe(false)
    p.sample(2)
    expect(p.done).toBe(true)
  })
  it('a potted ball stays visible until its snapshot is reached', () => {
    const p = new Playback(snaps)
    expect(p.sample(1.99).balls[0]!.potted).toBe(false)
    expect(p.sample(2).balls[0]!.potted).toBe(true)
  })
  it('sampling backwards works', () => {
    const p = new Playback(snaps)
    p.sample(1.5)
    expect(p.sample(0.5).balls[0]!.x).toBeCloseTo(1)
  })
})

describe('recordShot', () => {
  it('records a real shot: first = before, last = after', () => {
    const g = newGame('8ball', 1, 0)
    const L = g.world.table.length
    const before = g.world.balls.map((b) => ({ id: b.id, x: b.p.x, y: b.p.y }))
    const { result, playback } = recordShot(g, { shot: { dir: { x: 1, y: 0 }, power: 6, a: 0, b: 0, elev: 0 }, place: { x: -L / 4 - 0.1, y: 0 } })
    expect(result.ok).toBe(true)
    expect(playback).not.toBeNull()
    const first = playback!.sample(0)
    const last = playback!.sample(playback!.duration)
    expect(first.t).toBe(0)
    // the cue ball was placed first; every other ball is where it was
    for (const b of before) if (b.id !== 0) {
      const f = first.balls.find((x) => x.id === b.id)!
      expect([f.x, f.y]).toEqual([b.x, b.y])
    }
    expect(playback!.duration).toBeGreaterThan(0.5)
    for (const b of g.world.balls) {
      const l = last.balls.find((x) => x.id === b.id)!
      expect([l.x, l.y, l.potted]).toEqual([b.p.x, b.p.y, b.potted])
    }
    expect(last.balls.some((b, i) => b.x !== first.balls[i]!.x)).toBe(true)
  })
  it('snapshots are copies, not the live world', () => {
    const g = newGame('8ball', 1, 0)
    const L = g.world.table.length
    const { playback } = recordShot(g, { shot: { dir: { x: 1, y: 0 }, power: 6, a: 0, b: 0, elev: 0 }, place: { x: -L / 4 - 0.1, y: 0 } })
    expect(playback!.sample(0).balls[0]!.x).not.toBe(playback!.sample(playback!.duration).balls[0]!.x)
  })
  it('rejected input returns playback null without throwing', () => {
    const g = newGame('8ball', 1, 0)
    const r = recordShot(g, { shot: { dir: { x: 0, y: 0 }, power: 6, a: 0, b: 0, elev: 0 } })
    expect(r.result.ok).toBe(false)
    expect(r.playback).toBeNull()
  })
  it('flags out only from the offTable event on', () => {
    const g = newGame('8ball', 3, 0)
    const L = g.world.table.length
    const { result, playback } = recordShot(g, { shot: { dir: { x: 1, y: 0 }, power: 8, a: 0, b: 0, elev: 0.5 }, place: { x: -L / 4 - 0.1, y: 0 } })
    if (!result.ok) throw new Error('rejected')
    for (const e of result.events.filter((e) => e.type === 'offTable')) {
      expect(playback!.sample(e.t - 0.0001).balls.find((b) => b.id === e.a)!.out).toBe(false)
      expect(playback!.sample(playback!.duration).balls.find((b) => b.id === e.a)!.out).toBe(true)
    }
  })
})

describe('advance (dt cap)', () => {
  it('first call yields 0, normal frames pass, long gaps clamp to 0.1 s', () => {
    const c = { last: null as number | null }
    expect(advance(c, 1000)).toBe(0)
    expect(advance(c, 1016)).toBeCloseTo(0.016)
    expect(advance(c, 61_016)).toBe(MAX_DT)
    expect(MAX_DT).toBe(0.1)
  })
})
