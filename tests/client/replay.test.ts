import { beforeAll, describe, expect, it } from 'vitest'
import { gameHash, newGame, poolSpots, type Game, type World } from '../../shared/game/index.ts'
import type { SimEvent } from '../../shared/sim/simulate.ts'
import { makeTable } from '../../shared/sim/index.ts'
import { lastShotOf, ShotController, SyncRunner } from '../../client/src/game/controller.ts'
import { TrainingController, SyncTrainer } from '../../client/src/game/training.ts'
import { CALM_SPEED, calmTime, isClose, LIP_SPEED, PlayClock, Replay, SLOW, slowMoment, slowRate, slowWindow, stopTime, SLOW_EXTRA_CAP } from '../../client/src/game/replay.ts'
import { recordSnaps } from '../../client/src/playback.ts'
import { seededStrokes } from '../helpers/strokes.ts'
import { Playback, type Snapshot } from '../../client/src/playback.ts'

const pool = makeTable('pool')
const R = pool.R
const jawSeg = pool.cushions.findIndex((s) => s.kind === 'jaw')
const railSeg = pool.cushions.findIndex((s) => s.kind === 'cushion')

/** A world with balls at the given positions (ids 0…), nothing potted unless said. */
function world(pos: [number, number, boolean?][]): World {
  const g = newGame('8ball', 1, 0)
  const w = g.world
  w.balls = w.balls.slice(0, pos.length).map((b, i) => ({ ...b, p: { x: pos[i]![0], y: pos[i]![1] }, potted: pos[i]![2] ?? false }))
  return w
}
const ev = (e: Partial<SimEvent> & Pick<SimEvent, 't' | 'type' | 'a'>): SimEvent => ({ speed: 1, ...e })

describe('isClose', () => {
  const corner = pool.pockets[0]!
  it('a ball that hung on the lip (under 0.3 m/s at capture) after a jaw: the pocket time', () => {
    const w = world([[-0.5, 0], [0, 0, true]])
    const events = [ev({ t: 0.1, type: 'ball', a: 0, b: 1 }), ev({ t: 0.9, type: 'cushion', a: 1, seg: jawSeg }), ev({ t: 1.02, type: 'pocket', a: 1, pocket: 0, speed: 0.25 })]
    expect(LIP_SPEED).toBe(0.3)
    expect(isClose(events, w)).toEqual({ t: 1.02, kind: 'jaw', ball: 1 })
  })
  it('a ball that rattled (two jaw touches) before it dropped: the pocket time, at any capture speed', () => {
    const w = world([[-0.5, 0], [0, 0, true]])
    const events = [ev({ t: 0.1, type: 'ball', a: 0, b: 1 }), ev({ t: 0.8, type: 'cushion', a: 1, seg: jawSeg }), ev({ t: 0.9, type: 'cushion', a: 1, seg: jawSeg }), ev({ t: 1.02, type: 'pocket', a: 1, pocket: 0, speed: 1.4 })]
    expect(isClose(events, w)).toEqual({ t: 1.02, kind: 'jaw', ball: 1 })
  })
  it('a clean drop is not close: one jaw touch and 0.3 m/s or more at capture; a rattle long before does not count', () => {
    const w = world([[-0.5, 0], [0, 0, true]])
    const jaw = (t: number) => ev({ t, type: 'cushion', a: 1, seg: jawSeg })
    const pot = (speed: number) => ev({ t: 1.02, type: 'pocket', a: 1, pocket: 0, speed })
    expect(isClose([jaw(0.9), pot(1.2)], w)).toBeNull()
    expect(isClose([jaw(0.9), pot(0.3)], w)).toBeNull()
    // the first of the two jaw touches is more than 0.5 s before the pot
    expect(isClose([jaw(0.4), jaw(0.9), pot(1.2)], w)).toBeNull()
    // two jaw touches of another ball
    expect(isClose([ev({ t: 0.8, type: 'cushion', a: 2, seg: jawSeg }), jaw(0.9), pot(1.2)], w)).toBeNull()
  })
  it('an object ball that stops within 1.5 R of a capture circle: the time it stopped', () => {
    const c = corner.c
    const n = Math.hypot(c.x, c.y)
    // on the line to the corner pocket's centre, 1.2 R short of its capture circle
    const d = corner.r + 1.2 * R
    const p: [number, number] = [c.x - (c.x / n) * d, c.y - (c.y / n) * d]
    const w = world([[-0.5, 0], p])
    const events = [ev({ t: 0.1, type: 'ball', a: 0, b: 1 }), ev({ t: 0.5, type: 'cushion', a: 1, seg: railSeg })]
    expect(isClose(events, w, (id) => (id === 1 ? 2.4 : undefined))).toEqual({ t: 2.4, kind: 'rest', ball: 1 })
    // without stop times: the ball's last event
    expect(isClose(events, w)?.t).toBe(0.5)
  })
  it('counter cases: a plain pot, a ball stopping farther than 1.5 R, a ball that never moved, the cue ball', () => {
    const c = corner.c
    const n = Math.hypot(c.x, c.y)
    const far = corner.r + 1.8 * R
    const at = (d: number): [number, number] => [c.x - (c.x / n) * d, c.y - (c.y / n) * d]
    // pocketed without touching a jaw (a rail long before does not count)
    expect(isClose([ev({ t: 0.1, type: 'ball', a: 0, b: 1 }), ev({ t: 0.2, type: 'cushion', a: 1, seg: jawSeg }), ev({ t: 1.5, type: 'pocket', a: 1, pocket: 0 })], world([[-0.5, 0], [0, 0, true]]))).toBeNull()
    expect(isClose([ev({ t: 0.1, type: 'ball', a: 0, b: 1 }), ev({ t: 1.4, type: 'cushion', a: 1, seg: railSeg }), ev({ t: 1.5, type: 'pocket', a: 1, pocket: 0 })], world([[-0.5, 0], [0, 0, true]]))).toBeNull()
    // stops 1.8 R short
    expect(isClose([ev({ t: 0.1, type: 'ball', a: 0, b: 1 })], world([[-0.5, 0], at(far)]))).toBeNull()
    // near a pocket but untouched by this stroke
    expect(isClose([ev({ t: 0.1, type: 'cushion', a: 0, seg: railSeg })], world([[-0.5, 0], at(corner.r + R)]))).toBeNull()
    // the cue ball near a pocket is no object ball
    expect(isClose([ev({ t: 0.1, type: 'cushion', a: 0, seg: railSeg })], world([at(corner.r + R)]))).toBeNull()
  })
  it('of several close moments the first one', () => {
    const c = corner.c
    const n = Math.hypot(c.x, c.y)
    const p: [number, number] = [c.x - (c.x / n) * (corner.r + R), c.y - (c.y / n) * (corner.r + R)]
    const w = world([[-0.5, 0], p, [0, 0, true]])
    const events = [ev({ t: 0.1, type: 'ball', a: 0, b: 1 }), ev({ t: 0.2, type: 'ball', a: 0, b: 2 }), ev({ t: 0.8, type: 'cushion', a: 2, seg: jawSeg }), ev({ t: 0.85, type: 'pocket', a: 2, pocket: 1, speed: 0.1 })]
    expect(isClose(events, w, () => 3)).toEqual({ t: 0.85, kind: 'jaw', ball: 2 })
  })
})

describe('stopTime', () => {
  it('the first snapshot from which a ball stays where it ends', () => {
    const snap = (t: number, x: number): Snapshot => ({ t, balls: [{ id: 3, x, y: 0, z: 0, wx: 0, wy: 0, wz: 0, potted: false, out: false }] })
    const snaps = [snap(0, 0), snap(0.5, 0.2), snap(1, 0.3), snap(1.5, 0.3), snap(2, 0.3)]
    expect(stopTime(snaps, 3)).toBe(1)
    expect(stopTime(snaps, 9)).toBeUndefined()
  })
})

describe('slow motion', () => {
  it('runs at 0.35x in [t − 0.6 s, t + 0.3 s] and at full speed well outside, easing in between', () => {
    const m = 2
    expect(SLOW).toMatchObject({ rate: 0.35, before: 0.6, after: 0.3 })
    expect(slowRate(m, m)).toBeCloseTo(0.35, 9)
    expect(slowRate(m - 0.6, m)).toBeCloseTo(0.35, 9)
    expect(slowRate(m + 0.3, m)).toBeCloseTo(0.35, 9)
    expect(slowRate(0.5, m)).toBe(1)
    expect(slowRate(m + 1, m)).toBe(1)
    expect(slowRate(5, null)).toBe(1)
    // the ease: strictly between the two rates, no jump
    const r = slowRate(m - 0.6 - SLOW.ease / 2, m)
    expect(r).toBeGreaterThan(0.35)
    expect(r).toBeLessThan(1)
    for (let t = 0; t < 4; t += 0.001) expect(Math.abs(slowRate(t + 0.001, m) - slowRate(t, m))).toBeLessThan(0.02)
  })
  it('the clock spends at most the fixed cap of extra real time, and hits every playback time', () => {
    const c = new PlayClock(2, false)
    let t = 0
    let real = 0
    while (t < 4) {
      t = c.advance(t, 1 / 60)
      real += 1 / 60
    }
    const extra = real - 4
    expect(extra).toBeGreaterThan(1) // it really slows down (~1.7 s)
    expect(extra).toBeLessThanOrEqual(SLOW_EXTRA_CAP)
    expect(SLOW_EXTRA_CAP).toBeLessThanOrEqual(2.5)
  })
  it('off with reduced motion (and without a close moment): playback time = real time', () => {
    expect(slowMoment({ t: 1.2, kind: 'jaw', ball: 1 }, true)).toBeNull()
    expect(slowMoment({ t: 1.2, kind: 'jaw', ball: 1 }, false)).toBe(1.2)
    expect(slowMoment(null, false)).toBeNull()
    const c = new PlayClock(slowMoment({ t: 1.2, kind: 'jaw', ball: 1 }, true), true)
    let t = 0
    for (let i = 0; i < 120; i++) t = c.advance(t, 1 / 60)
    expect(t).toBeCloseTo(2, 9)
    expect(c.slow(1.2)).toBe(false)
  })
  it('a long frame advances by at most 0.1 s of real time', () => {
    const c = new PlayClock(null, false)
    expect(c.advance(0, 5)).toBeCloseTo(0.1, 9)
  })
})

/** Snapshots of one ball (id 3) moving along x: `xs[i]` at `i * 0.016` s. */
const line = (xs: number[], potted: (i: number) => boolean = () => false): Snapshot[] =>
  xs.map((x, i) => ({ t: i * 0.016, balls: [{ id: 3, x, y: 0, z: 0, wx: 0, wy: 0, wz: 0, potted: potted(i), out: false }] }))

describe('calmTime', () => {
  it('the first time from which no ball moves at 0.05 m/s or more', () => {
    expect(CALM_SPEED).toBe(0.05)
    // 0.1 m/s (1.6 mm per 16 ms) up to 0.32 s, then 0.03 m/s, then still
    const xs: number[] = []
    let x = 0
    for (let i = 0; i <= 60; i++) {
      xs.push(x)
      x += i < 20 ? 0.0016 : i < 40 ? 0.00048 : 0
    }
    const snaps = line(xs)
    expect(calmTime(snaps, 0)).toBeCloseTo(20 * 0.016, 9)
    // never before the time asked for
    expect(calmTime(snaps, 0.5)).toBe(0.5)
  })
  it('a pocketed ball does not count, nor a pair of snapshots a rounding error apart', () => {
    const snaps = line([0, 0.01, 0.02, 5, 5], (i) => i >= 3)
    expect(calmTime(snaps, 0)).toBeCloseTo(2 * 0.016, 9)
    const close: Snapshot[] = [
      { t: 0, balls: [{ id: 3, x: 0, y: 0, z: 0, wx: 0, wy: 0, wz: 0, potted: false, out: false }] },
      { t: 0.016, balls: [{ id: 3, x: 0, y: 0, z: 0, wx: 0, wy: 0, wz: 0, potted: false, out: false }] },
      { t: 0.016 + 2e-16, balls: [{ id: 3, x: 1e-15, y: 0, z: 0, wx: 0, wy: 0, wz: 0, potted: false, out: false }] },
    ]
    expect(calmTime(close, 0)).toBe(0)
  })
})

describe('slowWindow', () => {
  const pbOf = (xs: number[]) => new Playback(line(xs))
  /** A ball rolling out at `v0` m/s, slowing by 0.1 m/s² (rolling), for `n` snapshots. */
  const rolling = (v0: number, n: number) => {
    const xs = [0]
    for (let i = 1; i < n; i++) xs.push(xs[i - 1]! + Math.max(0, v0 - 0.1 * i * 0.016) * 0.016)
    return xs
  }
  const moment = (t: number) => ({ t, kind: 'jaw' as const, ball: 1 })
  it('none without a close moment', () => {
    expect(slowWindow(null, pbOf([0, 0]))).toBeNull()
  })
  it('stays slow until every ball is under 0.05 m/s, never shorter than the fixed window', () => {
    // a ball at 0.15 m/s, under 0.05 m/s after 1 s
    const w = slowWindow(moment(0.6), pbOf(rolling(0.15, 200)))!
    expect(w.from).toBeCloseTo(0, 9)
    expect(w.to).toBeGreaterThan(0.95)
    expect(w.to).toBeLessThan(1.05)
    // everything still: the fixed window
    expect(slowWindow(moment(1), pbOf(new Array(200).fill(0)))).toEqual({ from: 1 - SLOW.before, to: 1 + SLOW.after })
  })
  it('the planned extra real time stays within the cap: a long roll-out starts the slow motion later', () => {
    // under 0.05 m/s only after 2.5 s: slowing from 1.2 s on would cost too much
    const w = slowWindow(moment(1.8), pbOf(rolling(0.3, 300)))!
    expect(w.to).toBeGreaterThan(2.4)
    expect(w.from).toBeGreaterThan(1.8 - SLOW.before)
    expect(w.from).toBeLessThanOrEqual(1.8)
    const c = new PlayClock(w, false)
    let t = 0
    let real = 0
    while (t < 5) {
      t = c.advance(t, 1 / 60)
      real += 1 / 60
    }
    expect(real - 5).toBeLessThanOrEqual(SLOW_EXTRA_CAP)
    expect(real - 5).toBeGreaterThan(SLOW_EXTRA_CAP - 0.2)
  })
  it('no slow motion when the roll-out is too long to slow the moment itself within the cap', () => {
    expect(slowWindow(moment(0.6), pbOf(rolling(0.5, 400)))).toBeNull()
  })
  it('the clock is at 0.35x from the window start to its end and eases back only after it', () => {
    const w = { from: 1, to: 3 }
    expect(slowRate(1, w)).toBeCloseTo(0.35, 9)
    expect(slowRate(2.9, w)).toBeCloseTo(0.35, 9)
    expect(slowRate(3, w)).toBeCloseTo(0.35, 9)
    expect(slowRate(3 + SLOW.ease, w)).toBe(1)
    expect(slowRate(1 - SLOW.ease, w)).toBe(1)
  })
})

/**
 * On-screen speeds of every ball, frame by frame at 60 Hz, through the clock the session uses: for each 50 ms
 * window (3 frames) in which a ball's simulated speed falls (and stays at 0.05 m/s or more) and no event of that ball
 * happens, its on-screen speed must not rise by more than 5 %. Returns the worst rise (1 = none) and where.
 */
function worstRise(pb: Playback, clock: PlayClock): { rise: number; at: string } {
  const h = 1 / 60
  const frames: { t: number; snap: Snapshot }[] = [{ t: 0, snap: pb.sample(0) }]
  let t = 0
  while (t < pb.duration) {
    t = clock.advance(t, h)
    frames.push({ t, snap: pb.sample(Math.min(t, pb.duration)) })
  }
  const evs = pb.events(-1, pb.duration + 1)
  let rise = 1
  let at = ''
  const speed = (k: number, j: number) => {
    const a = frames[k - 1]!.snap.balls[j]!
    const b = frames[k]!.snap.balls[j]!
    if (a.potted || b.potted) return null
    const d = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
    const dt = Math.min(frames[k]!.t, pb.duration) - Math.min(frames[k - 1]!.t, pb.duration)
    return dt > 1e-9 ? { screen: d / h, sim: d / dt } : null
  }
  const W = 3
  for (let k = W + 1; k < frames.length; k++) {
    const t0 = frames[k - W - 1]!.t
    const t1 = frames[k]!.t
    for (let j = 0; j < frames[k]!.snap.balls.length; j++) {
      const id = frames[k]!.snap.balls[j]!.id
      const a = speed(k - W, j)
      const b = speed(k, j)
      if (!a || !b || b.sim > a.sim || b.sim < CALM_SPEED) continue
      if (evs.some((e) => e.t > t0 && e.t <= t1 && (e.a === id || e.b === id))) continue
      const r = b.screen / a.screen
      if (r > rise) (rise = r), (at = `ball ${id} play t ${t1.toFixed(3)}: sim ${a.sim.toFixed(3)} -> ${b.sim.toFixed(3)}, screen ${a.screen.toFixed(3)} -> ${b.screen.toFixed(3)}`)
    }
  }
  return { rise, at }
}

describe('slow motion never speeds a rolling ball up on screen (seeded strokes)', () => {
  // whole seeded games of random strokes, every stroke recorded as the worker does; ≥ 500 strokes
  // built in beforeAll, not at collection time: a run filtered to other tests does not pay for 500 strokes
  let strokes: ReturnType<typeof seededStrokes> = []
  beforeAll(() => {
    strokes = seededStrokes(500)
  }, 120_000)
  it('on ≥ 500 strokes the on-screen speed never rises more than 5 % over 50 ms while the simulated speed falls', () => {
    expect(strokes.length).toBeGreaterThanOrEqual(500)
    let slowed = 0
    let worst = { rise: 1, at: '' }
    for (const s of strokes) {
      const close = isClose(s.events, s.world, (id) => stopTime(s.pb.snapshots, id))
      const w = slowWindow(close, s.pb)
      if (w) slowed++
      const r = worstRise(s.pb, new PlayClock(w, false))
      if (r.rise > worst.rise) worst = { rise: r.rise, at: `${s.tag} ${r.at}` }
    }
    expect(slowed).toBeGreaterThan(0) // the set really has slow motion in it
    expect(worst.rise, worst.at).toBeLessThanOrEqual(1.05)
  }, 120_000)
})

describe('Replay', () => {
  const placedController = () => {
    const c = new ShotController('8ball', 1, new SyncRunner())
    c.placeCue({ x: poolSpots(c.game.world.table).headX - 0.1, y: 0 })
    return c
  }
  it('replays the last stroke and never changes the game (gameHash unchanged)', async () => {
    const c = placedController()
    const r = await c.strike(c.inputFor({ dir: { x: 1, y: 0.01 }, power: 6, a: 0, b: 0, elev: 0.087 }))
    expect(r.ok).toBe(true)
    c.finish()
    const last = c.lastShot!
    expect(last).not.toBeNull()
    const hash = gameHash(c.game as Game)
    const rest = c.snapshot(0).balls.map((b) => [b.id, b.x, b.y, b.potted])
    const rp = new Replay(last.playback, null)
    expect(rp.done).toBe(false)
    const first = rp.snapshot()
    expect(first.t).toBe(0)
    let n = 0
    while (!rp.done && n++ < 10_000) rp.advance(1 / 60)
    expect(rp.done).toBe(true)
    // the end of the replay is the end of the stroke
    const end = rp.snapshot().balls.map((b) => [b.id, b.x, b.y])
    expect(end).toEqual(last.playback.snapshots[last.playback.snapshots.length - 1]!.balls.map((b) => [b.id, b.x, b.y]))
    expect(gameHash(c.game as Game)).toBe(hash)
    expect(c.snapshot(0).balls.map((b) => [b.id, b.x, b.y, b.potted])).toEqual(rest)
    expect(c.phase).not.toBe('running')
  })
  it('skip ends it at once; the slow-motion moment slows it down', async () => {
    const c = placedController()
    await c.strike(c.inputFor({ dir: { x: 1, y: 0.01 }, power: 6, a: 0, b: 0, elev: 0.087 }))
    c.finish()
    const pb = c.lastShot!.playback
    const plain = new Replay(pb, null)
    const slow = new Replay(pb, 1)
    let a = 0
    let b = 0
    while (!plain.done) (plain.advance(1 / 60), a++)
    while (!slow.done) (slow.advance(1 / 60), b++)
    expect(b - a).toBeGreaterThan(60) // more than a second longer
    const s = new Replay(pb, null)
    s.advance(0.1)
    s.skip()
    expect(s.done).toBe(true)
  })
  it('the last shot is kept until the next stroke or a reset; training keeps one too', async () => {
    const c = placedController()
    expect(c.lastShot).toBeNull()
    await c.strike(c.inputFor({ dir: { x: 1, y: 0 }, power: 3, a: 0, b: 0, elev: 0.087 }))
    expect(c.lastShot).not.toBeNull()
    c.finish()
    expect(c.lastShot).not.toBeNull()
    c.reset(2)
    expect(c.lastShot).toBeNull()
    const tr = new TrainingController('8ball', 1, new SyncTrainer())
    tr.placeCue({ x: -0.6, y: 0 })
    await tr.strike(tr.inputFor({ dir: { x: 1, y: 0 }, power: 3, a: 0, b: 0, elev: 0.087 }))
    tr.finish()
    expect(tr.lastShot?.playback).toBeInstanceOf(Playback)
  })
  it('replays the close moment slowly, from the stroke\'s slow window', () => {
    const snaps: Snapshot[] = []
    for (let i = 0; i <= 200; i++) snaps.push({ t: i * 0.016, balls: [{ id: 3, x: 0, y: 0, z: 0, wx: 0, wy: 0, wz: 0, potted: false, out: false }] })
    const rp = new Replay(new Playback(snaps), { from: 1, to: 2 })
    while (rp.t < 1.5) rp.advance(1 / 60)
    expect(rp.slow).toBe(true)
    const step = rp.t
    rp.advance(1 / 60)
    expect((rp.t - step) * 60).toBeCloseTo(0.35, 6)
  })
  it('the last shot carries the slow window planned from its playback', () => {
    const snaps: Snapshot[] = []
    for (let i = 0; i <= 150; i++) snaps.push({ t: i * 0.016, balls: [{ id: 1, x: 0, y: 0, z: 0, wx: 0, wy: 0, wz: 0, potted: i > 70, out: false }] })
    const events = [ev({ t: 0.1, type: 'ball', a: 0, b: 1 }), ev({ t: 0.9, type: 'cushion', a: 1, seg: jawSeg }), ev({ t: 1, type: 'pocket', a: 1, pocket: 0, speed: 0.1 })]
    const l = lastShotOf(new Playback(snaps, events), events, world([[-0.5, 0], [0, 0, true]]))
    expect(l.close).toEqual({ t: 1, kind: 'jaw', ball: 1 })
    expect(l.slow).toEqual({ from: 1 - SLOW.before, to: 1 + SLOW.after })
  })
  it('the controller decides when a playback has ended (the hold after the last snapshot included)', async () => {
    const c = placedController()
    await c.strike(c.inputFor({ dir: { x: 1, y: 0 }, power: 3, a: 0, b: 0, elev: 0.087 }))
    const d = c.playback!.duration
    expect(c.ended(d)).toBe(false)
    expect(c.ended(d + 1)).toBe(true)
  })
})
