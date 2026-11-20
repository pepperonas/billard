import { describe, expect, it } from 'vitest'
import { newGame, play } from '../../shared/game/index.ts'
import { markOut, Playback, recordShot, type Snapshot } from '../../client/src/playback.ts'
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
  it('a shot that really jumps a ball off the table flags out from its snapshot on', () => {
    // Pinned: seed 1, power 8, elev 0.6 on the break produces an offTable event.
    const g = newGame('8ball', 1, 0)
    const L = g.world.table.length
    const { result, playback } = recordShot(g, { shot: { dir: { x: 1, y: 0 }, power: 8, a: 0, b: 0, elev: 0.6 }, place: { x: -L / 4 - 0.1, y: 0 } })
    if (!result.ok) throw new Error('rejected')
    const offs = result.events.filter((e) => e.type === 'offTable')
    expect(offs.length).toBeGreaterThan(0)
    const e = offs[0]!
    const pb = playback!
    const at = (t: number) => pb.sample(t).balls.find((b) => b.id === e.a)!
    expect(at(0).out).toBe(false)
    expect(at(pb.duration).out).toBe(true)
    expect(at(pb.duration).potted).toBe(true)
  })
})

describe('markOut', () => {
  const mk = (t: number): Snapshot => ({ t, balls: [ball(0, 0), ball(1, 0)] })
  it('flips at/after the first offTable event, never before, first event wins', () => {
    const snaps = [mk(0), mk(1), mk(2), mk(3)]
    markOut(snaps, [
      { t: 2, type: 'offTable', a: 1, speed: 1 },
      { t: 1, type: 'ball', a: 0, b: 1, speed: 1 },
      { t: 2.5, type: 'offTable', a: 1, speed: 1 },
    ])
    expect(snaps.map((s) => s.balls[1]!.out)).toEqual([false, false, true, true])
    expect(snaps.every((s) => !s.balls[0]!.out)).toBe(true)
  })
  it('an event between snapshots flags the next one only', () => {
    const snaps = [mk(0), mk(1), mk(2)]
    markOut(snaps, [{ t: 1.2, type: 'offTable', a: 0, speed: 1 }])
    expect(snaps.map((s) => s.balls[0]!.out)).toEqual([false, false, true])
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

describe('Playback.events', () => {
  const evs = [
    { t: 0.5, type: 'ball' as const, a: 0, b: 1, speed: 1 },
    { t: 1, type: 'cushion' as const, a: 1, seg: 2, speed: 1 },
    { t: 1, type: 'ball' as const, a: 1, b: 2, speed: 1 },
    { t: 1.5, type: 'pocket' as const, a: 2, pocket: 0, speed: 1 },
  ]
  it('returns the events in the half-open interval (t0, t1]', () => {
    const p = new Playback(snaps, evs)
    expect(p.events(0, 0.5).map((e) => e.t)).toEqual([0.5])
    expect(p.events(0.5, 1).map((e) => e.t)).toEqual([1, 1])
    expect(p.events(1, 1.4)).toEqual([])
    expect(p.events(1.4, 1.5).map((e) => e.type)).toEqual(['pocket'])
    expect(p.events(2, 3)).toEqual([])
  })
  it('consecutive windows give every event exactly once, also with uneven steps and time going back', () => {
    const p = new Playback(snaps, evs)
    const seen: number[] = []
    let t = -1
    for (const dt of [0.3, 0.2, 0.17, 0.33, 0.5, 0.4, 0.2, 0.6]) {
      seen.push(...p.events(t, t + dt).map((e) => evs.indexOf(e as (typeof evs)[number])))
      t += dt
    }
    expect(seen.sort()).toEqual([0, 1, 2, 3])
    // a window back in time (a replay from the start) finds them again
    expect(p.events(-1, 2)).toHaveLength(4)
  })
  it('without events the list is empty', () => {
    expect(new Playback(snaps).events(-1, 99)).toEqual([])
  })
})

describe('recordShot: a snapshot at every event time', () => {
  it('pool break: every ball/cushion/pocket/land/offTable event has a snapshot with exactly its t, times strictly rise', () => {
    const g = newGame('8ball', 1, 0)
    const L = g.world.table.length
    // the demo break (pinned: pockets balls)
    const place = { x: -L / 4 - 0.05, y: -0.2 }
    const { result, playback } = recordShot(g, { shot: { dir: { x: L / 4 - place.x, y: -place.y }, power: 8, a: 0, b: 0, elev: 0.087 }, place })
    if (!result.ok) throw new Error('rejected')
    const times = playback!.snapshots.map((s) => s.t)
    for (let i = 1; i < times.length; i++) expect(times[i]!).toBeGreaterThan(times[i - 1]!)
    const set = new Set(times)
    const kinds = new Set(result.events.map((e) => e.type))
    expect(kinds.has('ball') && kinds.has('cushion') && kinds.has('pocket')).toBe(true)
    for (const e of result.events) expect(set.has(e.t), `${e.type} at ${e.t}`).toBe(true)
    // the regular ~60 Hz cadence is still there
    expect(set.has(16 / 1000)).toBe(true)
    expect(playback!.events(-1, playback!.duration)).toHaveLength(result.events.length)
  })
  it('an event snapshot lies between its neighbours (no corner cut at a contact)', () => {
    const g = newGame('8ball', 1, 0)
    const L = g.world.table.length
    const { result, playback } = recordShot(g, { shot: { dir: { x: 1, y: 0 }, power: 8, a: 0, b: 0, elev: 0.087 }, place: { x: -L / 4 - 0.05, y: 0 } })
    if (!result.ok) throw new Error('rejected')
    const first = result.events.find((e) => e.type === 'ball')!
    const s = playback!.snapshots
    const i = s.findIndex((x) => x.t === first.t)
    const cue = (k: number) => s[k]!.balls.find((b) => b.id === 0)!
    // the cue ball moves along +x towards the rack: monotone through the contact snapshot
    expect(cue(i).x).toBeGreaterThanOrEqual(cue(i - 1).x)
    expect(cue(i + 1).x).toBeGreaterThanOrEqual(cue(i).x - 1e-6)
    // at the first contact the cue ball touches ball 1 (the apex): centre distance ≈ 2R within a millimetre
    const other = s[i]!.balls.find((b) => b.id === first.b)!
    expect(Math.abs(Math.hypot(cue(i).x - other.x, cue(i).y - other.y) - 2 * g.world.table.R)).toBeLessThan(1e-3)
  })
})

describe('recordShot: the regular snapshots are the old ones', () => {
  it('at every 16-step point (and the end) value-identical to a plain play(…, onFrame) recording', () => {
    for (const kind of ['8ball', 'snooker'] as const) {
      const mk = () => newGame(kind, 1, 0)
      const g0 = mk()
      const L = g0.world.table.length
      const place = kind === '8ball' ? { x: -L / 4 - 0.05, y: -0.2 } : { x: -L / 2 + 0.6, y: 0.06 }
      const input = { shot: { dir: { x: L / 4 - place.x, y: -place.y }, power: 8, a: 0.2, b: -0.1, elev: 0.087 }, place }
      const old: Snapshot[] = []
      const r = play(g0, input, (t, w) => {
        old.push({ t, balls: w.balls.map((b) => ({ id: b.id, x: b.p.x, y: b.p.y, z: b.z, wx: b.w.x, wy: b.w.y, wz: b.w.z, potted: b.potted, out: false })) })
      })
      if (!r.ok) throw new Error('rejected')
      markOut(old, r.events)
      const { playback } = recordShot(mk(), input)
      const byT = new Map(playback!.snapshots.map((s) => [s.t, s]))
      expect(old.length).toBeGreaterThan(100)
      for (const o of old) expect(byT.get(o.t), `${kind} t=${o.t}`).toEqual(o)
      expect(playback!.duration).toBe(old[old.length - 1]!.t)
    }
  })
})
