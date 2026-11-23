import type { World } from '../../../shared/game/index.ts'
import type { SimEvent } from '../../../shared/sim/simulate.ts'
import type { Playback, Snapshot } from '../playback.ts'

/**
 * Slow motion and the replay of the last stroke (pure: no DOM, no clock of its own — time comes in as `dt`).
 *
 * A stroke has a close moment (`isClose`) when a ball drops after a jaw and either rattled (two jaw touches) or hung
 * on the lip (slow at capture), or an object ball comes to rest just short of a pocket's capture circle. Around that
 * moment the playback runs slower (`PlayClock` over the stroke's `slowWindow`): 0.35× from 0.6 s before the moment
 * until every ball is under 0.05 m/s (at least 0.3 s after it), eased in and out, never with reduced motion. The clock
 * never eases back up while a ball still rolls out — that would make it speed up on screen while it slows down. The
 * worker's result is never changed — slow motion only remaps the playback time. A `Replay` plays the last stroke's
 * snapshots again (with the same slow motion) and never touches the game.
 */
export type Moment = { t: number; kind: 'jaw' | 'rest'; ball: number }

/** A jaw touched at most this long (s) before the pocket event makes the pot a close one. */
export const JAW_BEFORE_POT = 0.5
/** Jaw touches (in that time) that make a rattle: a pot after one jaw touch is close only when it hung on the lip. */
export const JAW_RATTLE = 2
/** A ball captured slower than this (m/s) hung on the lip. */
export const LIP_SPEED = 0.3
/** An object ball resting within this many radii of a capture circle (its rim) is a close one. */
export const REST_NEAR = 1.5

/**
 * The first close moment of a stroke, or null. `events` = the stroke's simulation events, `world` = the position after
 * it, `stop(id)` = when ball `id` came to rest (from the snapshots, see `stopTime`); without it the ball's last event.
 */
export function isClose(events: readonly SimEvent[], world: World, stop?: (id: number) => number | undefined): Moment | null {
  const t = world.table
  const found: Moment[] = []
  const jaws = new Map<number, number[]>()
  const lastEvent = new Map<number, number>()
  for (const e of events) {
    for (const id of e.type === 'ball' && e.b !== undefined ? [e.a, e.b] : [e.a]) lastEvent.set(id, e.t)
    if (e.type === 'cushion' && e.seg !== undefined && t.cushions[e.seg]?.kind === 'jaw') jaws.set(e.a, [...(jaws.get(e.a) ?? []), e.t])
    if (e.type === 'pocket') {
      // a clean drop is not close: a rattle, or a ball that hung on the lip after a jaw
      const n = (jaws.get(e.a) ?? []).filter((j) => e.t - j <= JAW_BEFORE_POT).length
      if (n >= JAW_RATTLE || (n >= 1 && e.speed < LIP_SPEED)) found.push({ t: e.t, kind: 'jaw', ball: e.a })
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
/** Real seconds slow motion may add to a playback at most (`slowWindow` plans within it). */
export const SLOW_EXTRA_CAP = 2.2
/** The clock eases back to 1× only once every ball is under this speed (m/s) or at rest. */
export const CALM_SPEED = 0.05
/** Longest real step per frame (a frame after the tab was in the background must not skip the moment). */
const MAX_DT = 0.1
/** Snapshot pairs closer than this (s) are not used for a speed (an event time a rounding error off a kept time). */
const MIN_GAP = 1e-6

const smooth = (x: number) => x * x * (3 - 2 * x)

/** Playback times [from, to] of full slow motion (eased in before `from`, out after `to`). */
export type SlowWindow = { from: number; to: number }

/**
 * The first playback time ≥ `from` from which no ball on the table moves at `CALM_SPEED` or more (speeds from
 * consecutive snapshots; pocketed or fallen balls do not count).
 */
export function calmTime(snaps: readonly Snapshot[], from: number): number {
  let calm = from
  for (let i = 1; i < snaps.length; i++) {
    const a = snaps[i - 1]!
    const b = snaps[i]!
    const dt = b.t - a.t
    if (b.t <= calm || dt < MIN_GAP) continue
    for (let j = 0; j < b.balls.length; j++) {
      const p = a.balls[j]!
      const q = b.balls[j]!
      if (p.potted || q.potted) continue
      if (Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) / dt >= CALM_SPEED) {
        calm = b.t
        break
      }
    }
  }
  return calm
}

/** Extra real time (s) of one ease between 1× and the slow rate (midpoint rule, fine enough for a plan). */
const EASE_EXTRA = (() => {
  const n = 1000
  let s = 0
  for (let i = 0; i < n; i++) s += 1 / (1 + (SLOW.rate - 1) * smooth((i + 0.5) / n)) - 1
  return (s * SLOW.ease) / n
})()
/** Margin for the clock's frame stepping against the plan (s). */
const EXTRA_MARGIN = 0.02
/** The longest window of full slow motion that fits the cap with both eases. */
const LONGEST = (SLOW_EXTRA_CAP - EXTRA_MARGIN - 2 * EASE_EXTRA) / (1 / SLOW.rate - 1)

/**
 * The stroke's slow motion: from 0.6 s before the close moment until every ball is under `CALM_SPEED` (at least 0.3 s
 * after the moment), so the clock never eases back up under a ball that still rolls out. If that would add more than
 * `SLOW_EXTRA_CAP` of real time, the slow motion starts later; if it would then start after the moment itself, the
 * stroke gets none (null). Null without a moment.
 */
export function slowWindow(m: Moment | null, playback: Playback): SlowWindow | null {
  if (!m) return null
  const to = Math.max(m.t + SLOW.after, calmTime(playback.snapshots, m.t + SLOW.after))
  const from = Math.max(m.t - SLOW.before, to - LONGEST)
  return from <= m.t ? { from, to } : null
}

/**
 * The playback rate at playback time `t` for a slow window (a number `m`: the fixed window round a moment at `m`;
 * null: none, rate 1). Continuous in t.
 */
export function slowRate(t: number, w: SlowWindow | number | null): number {
  if (w === null) return 1
  const a = typeof w === 'number' ? w - SLOW.before : w.from
  const b = typeof w === 'number' ? w + SLOW.after : w.to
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
  readonly moment: SlowWindow | number | null
  /** `moment` = the stroke's slow window (or a moment's time for the fixed window round it), null: none. */
  constructor(moment: SlowWindow | number | null, reduced: boolean) {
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
 * The replay of a stroke: its snapshots played again from the start, with the slow motion of `moment` (the stroke's
 * slow window; pass null for none, e.g. with reduced motion). Reads only the playback; the game is never touched.
 */
export class Replay {
  t = 0
  private readonly clock: PlayClock
  private skipped = false
  constructor(
    readonly playback: Playback,
    moment: SlowWindow | number | null,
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
