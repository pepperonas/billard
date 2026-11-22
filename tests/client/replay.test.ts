import { describe, expect, it } from 'vitest'
import { gameHash, newGame, poolSpots, type Game, type World } from '../../shared/game/index.ts'
import type { SimEvent } from '../../shared/sim/simulate.ts'
import { makeTable } from '../../shared/sim/index.ts'
import { ShotController, SyncRunner } from '../../client/src/game/controller.ts'
import { TrainingController, SyncTrainer } from '../../client/src/game/training.ts'
import { isClose, PlayClock, Replay, SLOW, slowMoment, slowRate, stopTime, SLOW_EXTRA_CAP } from '../../client/src/game/replay.ts'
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
  it('a ball pocketed at a jaw after a cushion event of that ball: the pocket time', () => {
    const w = world([[-0.5, 0], [0, 0, true]])
    const events = [ev({ t: 0.1, type: 'ball', a: 0, b: 1 }), ev({ t: 0.9, type: 'cushion', a: 1, seg: jawSeg }), ev({ t: 1.02, type: 'pocket', a: 1, pocket: 0 })]
    expect(isClose(events, w)).toEqual({ t: 1.02, kind: 'jaw', ball: 1 })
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
    const events = [ev({ t: 0.1, type: 'ball', a: 0, b: 1 }), ev({ t: 0.2, type: 'ball', a: 0, b: 2 }), ev({ t: 0.8, type: 'cushion', a: 2, seg: jawSeg }), ev({ t: 0.85, type: 'pocket', a: 2, pocket: 1 })]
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
  it('the controller decides when a playback has ended (the hold after the last snapshot included)', async () => {
    const c = placedController()
    await c.strike(c.inputFor({ dir: { x: 1, y: 0 }, power: 3, a: 0, b: 0, elev: 0.087 }))
    const d = c.playback!.duration
    expect(c.ended(d)).toBe(false)
    expect(c.ended(d + 1)).toBe(true)
  })
})
