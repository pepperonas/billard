import { copyWorld, play, simulate, strikeCue, type Game, type PlayInput, type PlayResult, type World } from '../../shared/game/index.ts'
import type { SimEvent } from '../../shared/sim/simulate.ts'

/**
 * One ball at one moment. `x,y,z` = position (z = height of the ball's bottom), `wx,wy,wz` =
 * angular velocity (spin). `potted` = the simulation's world flag. `out` = the ball left the
 * table (an `offTable` event at or before the snapshot time); it implies `potted`. Flags are per
 * recorded snapshot, so on playback they flip when the next recorded snapshot is reached, at most one frame after the event.
 */
export type BallSnap = { id: number; x: number; y: number; z: number; wx: number; wy: number; wz: number; potted: boolean; out: boolean }
export type Snapshot = { t: number; balls: BallSnap[] }

/**
 * Interpolates recorded snapshots. Position and spin are linear; `potted`/`out` flip when the snapshot that has them is
 * reached. Carries the shot's simulation events (sorted by time) for sound and effects: `events(t0, t1)`.
 */
export class Playback {
  private cursor = 0
  /** Time of the last `sample` call; `done` once it reached the end. */
  private last = 0
  private readonly evs: SimEvent[]
  constructor(
    private readonly snaps: Snapshot[],
    events: readonly SimEvent[] = [],
  ) {
    if (snaps.length === 0) throw new Error('Playback needs at least one snapshot')
    // stable: events at the same time keep the simulation's order
    this.evs = events.map((e, i) => [e, i] as const).sort((a, b) => a[0].t - b[0].t || a[1] - b[1]).map(([e]) => e)
  }

  /** The recorded snapshots (read-only), times strictly rising. */
  get snapshots(): readonly Snapshot[] {
    return this.snaps
  }

  /**
   * The events with t0 < t <= t1 (half-open), in time order. Consecutive windows (t0, t1], (t1, t2] give every event
   * exactly once; the first window of a shot starts below 0 (an event can never be at t = 0, its time is the end of a
   * substep). Any window may be asked for, also back in time (a replay).
   */
  events(t0: number, t1: number): SimEvent[] {
    const e = this.evs
    // first index with t > t0
    let lo = 0
    let hi = e.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (e[mid]!.t > t0) hi = mid
      else lo = mid + 1
    }
    const out: SimEvent[] = []
    for (let i = lo; i < e.length && e[i]!.t <= t1; i++) out.push(e[i]!)
    return out
  }

  get duration(): number {
    return this.snaps[this.snaps.length - 1]!.t
  }

  get done(): boolean {
    return this.last >= this.duration
  }

  sample(t: number): Snapshot {
    const s = this.snaps
    this.last = t
    if (t <= s[0]!.t) return s[0]!
    const end = s[s.length - 1]!
    if (t >= end.t) return end
    // Time normally moves forward: resume from the last segment, search only if it moved back.
    let i = this.cursor
    if (i >= s.length - 1 || s[i]!.t > t) i = 0
    while (s[i + 1]!.t <= t) i++
    this.cursor = i
    const a = s[i]!
    const b = s[i + 1]!
    const k = (t - a.t) / (b.t - a.t)
    const lerp = (p: number, q: number) => p + (q - p) * k
    return {
      t,
      balls: a.balls.map((p, j) => {
        const q = b.balls[j]!
        // Same ball at the same index in every snapshot (world order is stable). A ball reaching
        // its flag only at b stays unflagged until b is sampled.
        return { id: p.id, x: lerp(p.x, q.x), y: lerp(p.y, q.y), z: lerp(p.z, q.z), wx: lerp(p.wx, q.wx), wy: lerp(p.wy, q.wy), wz: lerp(p.wz, q.wz), potted: p.potted, out: p.out }
      }),
    }
  }
}

/** Sets `out` on every ball of every snapshot: true from the first `offTable` event of that ball (time <= snapshot time). */
export function markOut(snaps: Snapshot[], events: SimEvent[]): void {
  const offAt = new Map<number, number>()
  for (const e of events) if (e.type === 'offTable' && !offAt.has(e.a)) offAt.set(e.a, e.t)
  for (const s of snaps) for (const b of s.balls) b.out = (offAt.get(b.id) ?? Infinity) <= s.t
}

export type Recorded = { result: PlayResult; playback: Playback | null }

/** Steps of 1 ms between two kept regular snapshots (about 60 Hz, as the simulation's default frame cadence). */
export const KEEP_EVERY = 16
/** Values per ball in the 1 ms buffer: x, y, z, wx, wy, wz, potted. */
const PER_BALL = 7

/**
 * Plays the shot on the game (the game state advances) and records its snapshots: the regular ones (every
 * `KEEP_EVERY` ms, the first and the last, copied exactly from the world) plus one at exactly the time of every
 * simulation event, so playback, slow motion and replay pass through each contact instead of cutting its corner.
 *
 * The simulation reports its world after every 1 ms step (`frameEvery` 1); those states go into Float64 blocks of
 * `BLOCK_ROWS` rows, because the event times are only known once the simulation is done (a pool break of ~6 s holds ~6 MB for a
 * moment; recording costs ~1.1–1.2× the bare simulation). An event at t lies in a step (k ms, k+1 ms] (event times are
 * substep ends); its snapshot interpolates the two step states linearly, its `potted` flags are the
 * later state's (the event has happened). `out` comes from the `offTable` events. A rejected input yields no
 * snapshots. Throws what `play` throws (a simulation timeout).
 */
export function recordSnaps(g: Game, input: PlayInput): { result: PlayResult; snaps: Snapshot[] } {
  return record(
    (onFrame) => play(g, input, onFrame, 1),
    (r) => (r.ok ? r.events : null),
  )
}

/**
 * A free stroke without rules (the training mode): the cue ball is put at `input.place` if given, struck with
 * `input.shot` and simulated on a copy of `world`. Returns the new world (at rest; nothing respotted, pocketed balls
 * stay off), the world just before the stroke (cue ball placed, for "undo"), the events and the snapshots, recorded
 * exactly as `recordSnaps` does. Throws on a simulation timeout (the world given is never changed).
 */
export function recordTraining(world: World, input: Pick<PlayInput, 'shot' | 'place'>): { world: World; before: World; events: SimEvent[]; snaps: Snapshot[] } {
  const { dir, power, a, b, elev } = input.shot
  if (![dir.x, dir.y, power, a, b, elev].every(Number.isFinite) || (dir.x === 0 && dir.y === 0)) throw new Error('shot invalid')
  const w = copyWorld(world)
  if (input.place) {
    const cue = w.balls.find((b) => b.id === 0)!
    Object.assign(cue, { p: { x: input.place.x, y: input.place.y }, v: { x: 0, y: 0 }, w: { x: 0, y: 0, z: 0 }, z: 0, vz: 0, potted: false })
  }
  const before = copyWorld(w)
  let timedOut = false
  const { result, snaps } = record(
    (onFrame) => {
      strikeCue(w, input.shot)
      const r = simulate(w, onFrame, 1)
      timedOut = r.timedOut
      return r
    },
    (r) => r.events,
  )
  if (timedOut) throw new Error('simulation timed out')
  return { world: w, before, events: result.events, snaps }
}

/**
 * The recorder behind `recordSnaps` / `recordTraining`: `run(onFrame)` simulates and reports every 1 ms step;
 * `eventsOf(result)` gives the events (null for a rejected input: no snapshots).
 */
function record<R>(run: (onFrame: (t: number, w: World) => void) => R, eventsOf: (r: R) => SimEvent[] | null): { result: R; snaps: Snapshot[] } {
  const kept: Snapshot[] = []
  let ids: number[] = []
  let stride = 0
  /**
   * One row per 1 ms step: t, then PER_BALL values per ball (full precision; the final row becomes the last
   * snapshot), in fixed blocks of BLOCK_ROWS rows: growing never copies, so the peak is the data plus one block.
   */
  const blocks: Float64Array[] = []
  let frame = 0
  const result = run(
    (t, w) => {
      if (frame === 0) {
        ids = w.balls.map((b) => b.id)
        stride = 1 + ids.length * PER_BALL
      }
      const r = frame % BLOCK_ROWS
      if (r === 0) blocks.push(new Float64Array(stride * BLOCK_ROWS))
      const buf = blocks[blocks.length - 1]!
      let o = r * stride
      buf[o++] = t
      const balls = w.balls
      for (let n = 0; n < balls.length; n++) {
        const b = balls[n]!
        buf[o++] = b.p.x
        buf[o++] = b.p.y
        buf[o++] = b.z
        buf[o++] = b.w.x
        buf[o++] = b.w.y
        buf[o++] = b.w.z
        buf[o++] = b.potted ? 1 : 0
      }
      if (frame % KEEP_EVERY === 0) kept.push(fromRows(rowAt(frame), rowAt(frame), ids, 0))
      frame++
    },
  )
  /** Step `i` as (block, offset of its row). */
  function rowAt(i: number): Row {
    return [blocks[Math.floor(i / BLOCK_ROWS)]!, (i % BLOCK_ROWS) * stride]
  }
  const events = eventsOf(result)
  if (events === null) return { result, snaps: [] }
  const T = (i: number) => {
    const [buf, o] = rowAt(i)
    return buf[o]!
  }
  const lastRow = frame - 1
  // the final state is always kept (the simulation's last call, between two regular ones)
  if (kept[kept.length - 1]!.t < T(lastRow)) kept.push(fromRows(rowAt(lastRow), rowAt(lastRow), ids, 0))
  const fromBuffer = (t: number): Snapshot => {
    // largest step index with T(i) <= t
    let lo = 0
    let hi = lastRow
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (T(mid) <= t) lo = mid
      else hi = mid - 1
    }
    const j = Math.min(lo + 1, lastRow)
    const k = j === lo ? 0 : (t - T(lo)) / (T(j) - T(lo))
    const s = fromRows(rowAt(lo), rowAt(j), ids, k)
    s.t = t
    return s
  }
  const eventTimes = [...new Set(events.map((e) => e.t))].sort((a, b) => a - b)
  const snaps: Snapshot[] = []
  let e = 0
  for (const s of kept) {
    while (e < eventTimes.length && eventTimes[e]! < s.t) snaps.push(fromBuffer(eventTimes[e++]!))
    if (e < eventTimes.length && eventTimes[e] === s.t) e++ // exactly a kept time: the exact copy serves
    snaps.push(s)
  }
  // an event a rounding error past the last step (a substep end summed up): its own snapshot, the final state
  while (e < eventTimes.length) snaps.push(fromBuffer(eventTimes[e++]!))
  markOut(snaps, events)
  return { result, snaps }
}

/** Rows per block of the 1 ms step buffer (~0.9 MB per block for a pool table). */
const BLOCK_ROWS = 1024
type Row = readonly [Float64Array, number]

/**
 * A snapshot from the step buffer: row `a` blended by `k` towards row `b` (0: row `a` exactly). The `potted` flags
 * are row `b`'s once `k > 0` (the event between them has happened).
 */
function fromRows([ab, ao]: Row, [bb, bo]: Row, ids: number[], k: number): Snapshot {
  const [fb, fo] = k > 0 ? [bb, bo] : [ab, ao]
  return {
    t: ab[ao]!,
    balls: ids.map((id, n) => {
      const pa = ao + 1 + n * PER_BALL
      const pb = bo + 1 + n * PER_BALL
      const lerp = (q: number) => (k === 0 ? ab[pa + q]! : ab[pa + q]! + (bb[pb + q]! - ab[pa + q]!) * k)
      return { id, x: lerp(0), y: lerp(1), z: lerp(2), wx: lerp(3), wy: lerp(4), wz: lerp(5), potted: fb[fo + 1 + n * PER_BALL + 6] === 1, out: false }
    }),
  }
}

/** `recordSnaps` as a ready playback (null for a rejected input). */
export function recordShot(g: Game, input: PlayInput): Recorded {
  const { result, snaps } = recordSnaps(g, input)
  if (!result.ok) return { result, playback: null }
  return { result, playback: new Playback(snaps, result.events) }
}
