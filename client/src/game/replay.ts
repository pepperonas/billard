import type { World } from '../../../shared/game/index.ts'
import type { SimEvent } from '../../../shared/sim/simulate.ts'
import type { Playback, Snapshot } from '../playback.ts'

/**
 * Slow motion and the replay of the last stroke (pure: no DOM, no clock of its own — time comes in as `dt`).
 *
 * A stroke has a close moment (`isClose`) when a ball is pocketed at a jaw just after touching it, or an object ball
 * comes to rest just short of a pocket's capture circle. Around that moment the playback runs slower (`PlayClock`):
 * 0.35× in [t − 0.6 s, t + 0.3 s], eased in and out, never with reduced motion. The worker's result is never changed —
 * slow motion only remaps the playback time. A `Replay` plays the last stroke's snapshots again (with the same slow
 * motion) and never touches the game.
 */
export type Moment = { t: number; kind: 'jaw' | 'rest'; ball: number }

/** A jaw touched at most this long (s) before the pocket event makes the pot a close one. */
export const JAW_BEFORE_POT = 0.5
/** An object ball resting within this many radii of a capture circle (its rim) is a close one. */
export const REST_NEAR = 1.5

/**
 * The first close moment of a stroke, or null. `events` = the stroke's simulation events, `world` = the position after
 * it, `stop(id)` = when ball `id` came to rest (from the snapshots, see `stopTime`); without it the ball's last event.
 */
export function isClose(events: readonly SimEvent[], world: World, stop?: (id: number) => number | undefined): Moment | null {
  const t = world.table
  const found: Moment[] = []
  const lastJaw = new Map<number, number>()
  const lastEvent = new Map<number, number>()
  for (const e of events) {
    for (const id of e.type === 'ball' && e.b !== undefined ? [e.a, e.b] : [e.a]) lastEvent.set(id, e.t)
    if (e.type === 'cushion' && e.seg !== undefined && t.cushions[e.seg]?.kind === 'jaw') lastJaw.set(e.a, e.t)
    if (e.type === 'pocket') {
      const j = lastJaw.get(e.a)
      if (j !== undefined && e.t - j <= JAW_BEFORE_POT) found.push({ t: e.t, kind: 'jaw', ball: e.a })
    }
  }
  for (const b of world.balls) {
    if (b.id === 0 || b.potted || !lastEvent.has(b.id)) continue
    const near = t.pockets.some((p) => Math.hypot(b.p.x - p.c.x, b.p.y - p.c.y) - p.r <= REST_NEAR * t.R)
    if (near) found.push({ t: stop?.(b.id) ?? lastEvent.get(b.id)!, kind: 'rest', ball: b.id })
  }
  if (!found.length) return null
  return found.reduce((a, b) => (b.t < a.t ? b : a))
}

/** The time of the first snapshot from which ball `id` stays where it ends (undefined: no such ball). */
export function stopTime(snaps: readonly Snapshot[], id: number): number | undefined {
  const last = snaps[snaps.length - 1]?.balls.find((b) => b.id === id)
  if (!last) return undefined
  let i = snaps.length - 1
  while (i > 0) {
    const b = snaps[i - 1]!.balls.find((q) => q.id === id)!
    if (Math.abs(b.x - last.x) > 1e-6 || Math.abs(b.y - last.y) > 1e-6 || Math.abs(b.z - last.z) > 1e-6) break
    i--
  }
  return snaps[i]!.t
}

/** Slow motion: the rate, the window round the moment (playback seconds) and the ease at both ends. */
export const SLOW = { rate: 0.35, before: 0.6, after: 0.3, ease: 0.15 }
/** Real seconds slow motion may add to a playback at most (the window is fixed, so this bounds it by construction). */
export const SLOW_EXTRA_CAP = 2.2
/** Longest real step per frame (a frame after the tab was in the background must not skip the moment). */
const MAX_DT = 0.1

const smooth = (x: number) => x * x * (3 - 2 * x)

/** The playback rate at playback time `t` for a close moment at `m` (null: none, rate 1). Continuous in t. */
export function slowRate(t: number, m: number | null): number {
  if (m === null) return 1
  const a = m - SLOW.before
  const b = m + SLOW.after
  let k: number // 1 = full slow motion
  if (t >= a && t <= b) k = 1
  else if (t < a) k = t <= a - SLOW.ease ? 0 : smooth((t - (a - SLOW.ease)) / SLOW.ease)
  else k = t >= b + SLOW.ease ? 0 : smooth(1 - (t - b) / SLOW.ease)
  return 1 + (SLOW.rate - 1) * k
}

/** The moment slow motion is used for: none with reduced motion. */
export function slowMoment(m: Moment | null, reduced: boolean): number | null {
  return m && !reduced ? m.t : null
}

/** Moves a playback's time on by real time, slowing down round the close moment (none with reduced motion). */
export class PlayClock {
  readonly moment: number | null
  constructor(moment: number | null, reduced: boolean) {
    this.moment = reduced ? null : moment
  }

  /** The playback time after `dt` real seconds from `t` (`dt` capped at 0.1 s). */
  advance(t: number, dt: number): number {
    let h = Math.min(Math.max(dt, 0), MAX_DT)
    // the rate changes within a frame near the window's edges: four sub-steps follow it closely enough
    const n = 4
    h /= n
    for (let i = 0; i < n; i++) t += h * slowRate(t, this.moment)
    return t
  }

  /** Slow motion is on at playback time `t` (the badge shows it). */
  slow(t: number): boolean {
    return slowRate(t, this.moment) < 0.99
  }
}

/** After the last snapshot the replay holds the final picture this long (s) before it ends. */
export const REPLAY_HOLD = 0.6

/**
 * The replay of a stroke: its snapshots played again from the start, with the slow motion of `moment` (pass null for
 * none, e.g. with reduced motion). Reads only the playback; the game is never touched.
 */
export class Replay {
  t = 0
  private readonly clock: PlayClock
  private skipped = false
  constructor(
    readonly playback: Playback,
    moment: number | null,
  ) {
    this.clock = new PlayClock(moment, false)
  }

  get done(): boolean {
    return this.skipped || this.t >= this.playback.duration + REPLAY_HOLD
  }

  /** Slow motion is on now. */
  get slow(): boolean {
    return !this.done && this.clock.slow(this.t)
  }

  advance(dt: number): Snapshot {
    if (!this.done) this.t = this.clock.advance(this.t, dt)
    return this.snapshot()
  }

  snapshot(): Snapshot {
    return this.playback.sample(Math.min(this.t, this.playback.duration))
  }

  /** Ends the replay at once (a key or a tap). */
  skip(): void {
    this.skipped = true
  }
}
