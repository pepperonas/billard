import { clampSpin, ELEV_MAX, PULL_MAX, type Game } from '../../../shared/game/index.ts'
import type { Shot, Vec2 } from '../../../shared/sim/index.ts'

/**
 * The cue controls as pure logic (no DOM, no Three.js): the aim state, the pull-back power, the spin disc, fine aim,
 * and the lowest cue elevation at which the cue clears the rails and the other balls. The input sources (pointer,
 * keys, gamepad) and the spin/elevation UI only change an `Aim`; the session turns it into a `Shot`.
 */

// the cue's reach (lowest elevation that clears rails and balls), its dimensions and the spin disc: shared with the
// computer's search since step 6 (ruling R10), re-exported here so the client keeps one import path
export {
  BUTT_D, CLEARANCE, clampSpin, CUE_LENGTH, cueClears, ELEV_MAX, ELEV_MAX_DEG, minElevation, PULL_MAX, REST_GAP, SPIN_MAX, TIP_D,
} from '../../../shared/game/index.ts'

/** Cue tip speed at full pull (m/s; the simulation caps a stroke there). */
export const POWER_MAX = 8
/** Power curve exponent: below linear at the low end, so soft strokes are easy to dose. */
export const POWER_EXP = 1.4
/** Default elevation (sine, ≈ 5°). */
export const DEFAULT_ELEV = 0.087
/** A pull pushed back under this (or never longer) when released is no stroke. */
export const CANCEL_PULL = 0.01
/** Fine aim turns by this fraction of the normal rotation. */
export const FINE = 0.1
export type AimState = { dir: Vec2; pull: number /* m, 0..PULL_MAX */; a: number; b: number; elev: number; fine: boolean }

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

/** Cue tip speed for a pull (m): POWER_MAX · (pull / PULL_MAX)^1.4. */
export function power(pull: number): number {
  return POWER_MAX * clamp(pull / PULL_MAX, 0, 1) ** POWER_EXP
}

/** The pull (m) whose `power` is `p`: the inverse of the pull curve, clamped to 0…PULL_MAX (the computer's stroke). */
export function pullFor(p: number): number {
  if (!(p > 0)) return 0
  return Math.min(PULL_MAX, PULL_MAX * Math.min(1, p / POWER_MAX) ** (1 / POWER_EXP))
}

/**
 * The stroke for an aim state. Only the pull LENGTH counts: `pullSpeed` (the speed of the forward motion) is accepted
 * and ignored on purpose — a gesture's speed is too noisy on touch screens to dose a stroke by.
 */
export function aimToShot(s: AimState, _pullSpeed?: number): Shot {
  const l = Math.hypot(s.dir.x, s.dir.y) || 1
  const { a, b } = clampSpin(s.a, s.b)
  return { dir: { x: s.dir.x / l, y: s.dir.y / l }, power: power(s.pull), a, b, elev: clamp(s.elev, 0, ELEV_MAX) }
}

/** `dir` turned by `angle` (rad, counter-clockwise in sim space); fine aim turns a tenth of it. */
export function rotate(dir: Vec2, angle: number, fine: boolean): Vec2 {
  const t = angle * (fine ? FINE : 1)
  const c = Math.cos(t)
  const s = Math.sin(t)
  return { x: dir.x * c - dir.y * s, y: dir.x * s + dir.y * c }
}

/**
 * The pull of a drag: its component along the backward cue axis (`back`, a unit vector in the same space as `delta`,
 * e.g. screen pixels), divided by `perMetre` (that space's units per metre of pull), clamped to 0…PULL_MAX. The
 * sideways part of the drag does not count, a forward drag gives 0.
 */
export function pullOf(delta: Vec2, back: Vec2, perMetre: number): number {
  return clamp((delta.x * back.x + delta.y * back.y) / perMetre, 0, PULL_MAX)
}

/**
 * One pull-back: follows the pull (`now`, the cue shows it), remembers the largest; the release strikes with that.
 * `min` = the smallest pull that counts (and the cancel threshold): CANCEL_PULL, and for a pointer at least 10 px of
 * screen movement (`tapGuard`), so the drift of a tap on a phone is no soft stroke.
 */
export class PullGesture {
  now = 0
  max = 0
  constructor(readonly min = CANCEL_PULL) {}
  move(pull: number): void {
    this.now = clamp(pull, 0, PULL_MAX)
    this.max = Math.max(this.max, this.now)
  }
  /** The pull to strike with, or null (pushed back under `min` before the release, or never pulled further). */
  release(): number | null {
    return this.now < this.min || this.max < this.min ? null : this.max
  }
}

/** Screen movement a pointer pull must exceed to count (px): a tap drifts a few pixels. */
export const TAP_PX = 10
/** The smallest pull of a pointer gesture: max(1 cm, TAP_PX on screen at `pxPerM` pixels per metre). */
export function tapGuard(pxPerM: number): number {
  return Math.max(CANCEL_PULL, pxPerM > 0 ? TAP_PX / pxPerM : CANCEL_PULL)
}

/**
 * The default stroke direction: towards the nearest object ball on the table (snooker with a red on: the nearest red,
 * not the baulk colours beside the D), else along +x.
 */
export function defaultAim(g: Game, cue: Vec2): Vec2 {
  let best: Vec2 = { x: 1, y: 0 }
  let bestD = Infinity
  const r = g.rules
  const redOn = r.kind === 'snooker' && r.on === 'red' && g.world.balls.some((b) => b.id >= 1 && b.id <= 15 && !b.potted)
  for (const b of g.world.balls) {
    if (b.id === 0 || b.potted || (redOn && b.id > 15)) continue
    const d = Math.hypot(b.p.x - cue.x, b.p.y - cue.y)
    if (d > 1e-9 && d < bestD) {
      bestD = d
      best = { x: (b.p.x - cue.x) / d, y: (b.p.y - cue.y) / d }
    }
  }
  return best
}

/**
 * The aim being set up: direction, spin, elevation and the pull. The elevation the player asks for (`setElev`) is
 * kept as a wish; the state shows max(wish, minimum), so a minimum that rises with the aim lifts the cue and a falling
 * one gives the wish back.
 */
export class Aim {
  readonly state: AimState
  /** The lowest elevation the cue may have now (sine). */
  min = 0
  /** No elevation up to ELEV_MAX clears the rails and balls in this direction: no stroke (the minimum shows ELEV_MAX). */
  blocked = false
  private wish = DEFAULT_ELEV

  constructor(dir: Vec2) {
    this.state = { dir: { ...dir }, pull: 0, a: 0, b: 0, elev: DEFAULT_ELEV, fine: false }
  }
  setDir(d: Vec2): void {
    const l = Math.hypot(d.x, d.y)
    if (!(l > 1e-12)) return
    this.state.dir = { x: d.x / l, y: d.y / l }
  }
  turn(angle: number, fine = this.state.fine): void {
    this.setDir(rotate(this.state.dir, angle, fine))
  }
  setSpin(a: number, b: number): void {
    const c = clampSpin(a, b)
    this.state.a = c.a
    this.state.b = c.b
  }
  /** The wished elevation (sine, 0…ELEV_MAX); shown no lower than the minimum. */
  setElev(e: number): void {
    this.wish = clamp(e, 0, ELEV_MAX)
    this.state.elev = Math.max(this.wish, this.min)
  }
  /** The minimum from `minElevation` (Infinity = blocked). */
  setMin(m: number): void {
    this.blocked = !(m <= ELEV_MAX)
    this.min = clamp(m, 0, ELEV_MAX)
    this.state.elev = Math.max(this.wish, this.min)
  }
  setPull(p: number): void {
    this.state.pull = clamp(p, 0, PULL_MAX)
  }
}
