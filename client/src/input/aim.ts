import type { Game } from '../../../shared/game/index.ts'
import type { Shot, Vec2, World } from '../../../shared/sim/index.ts'
import { tableDims } from '../render/table-geom.ts'

/**
 * The cue controls as pure logic (no DOM, no Three.js): the aim state, the pull-back power, the spin disc, fine aim,
 * and the lowest cue elevation at which the cue clears the rails and the other balls. The input sources (pointer,
 * keys, gamepad) and the spin/elevation UI only change an `Aim`; the session turns it into a `Shot`.
 */

/** Cue tip speed at full pull (m/s; the simulation caps a stroke there). */
export const POWER_MAX = 8
/** The longest pull-back of the cue (m). */
export const PULL_MAX = 0.35
/** Power curve exponent: below linear at the low end, so soft strokes are easy to dose. */
export const POWER_EXP = 1.4
/** Radius of the spin disc (tip offset in ball radii; the simulation clamps |a|, |b| to it too). */
export const SPIN_MAX = 0.6
/** Default elevation (sine, ≈ 5°). */
export const DEFAULT_ELEV = 0.087
/**
 * Highest elevation the controls offer (degrees). Deviation from the brief's 80° (ruling, fix round 1): the simulation
 * clamps the sine at 0.95 ≈ 71.8°, so anything above would show an angle that is not the one struck. One constant for
 * the slider, `aimToShot` and the `minElevation` search.
 */
export const ELEV_MAX_DEG = 71
export const CUE_LENGTH = 1.45
/** Diameter of the tip and of the butt (m): the cue is a cone between them. */
export const TIP_D = 0.013
export const BUTT_D = 0.03
/** A pull pushed back under this (or never longer) when released is no stroke. */
export const CANCEL_PULL = 0.01
/** Fine aim turns by this fraction of the normal rotation. */
export const FINE = 0.1
/** Gap between tip and ball while the cue rests (m). */
export const REST_GAP = 0.01
/** Air the cue keeps over a rail or a ball (m). */
export const CLEARANCE = 0.003

export type AimState = { dir: Vec2; pull: number /* m, 0..PULL_MAX */; a: number; b: number; elev: number; fine: boolean }

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
const deg = Math.PI / 180
export const ELEV_MAX = Math.sin(ELEV_MAX_DEG * deg)

/** Cue tip speed for a pull (m): POWER_MAX · (pull / PULL_MAX)^1.4. */
export function power(pull: number): number {
  return POWER_MAX * clamp(pull / PULL_MAX, 0, 1) ** POWER_EXP
}

/** The pull (m) whose `power` is `p`: the inverse of the pull curve, clamped to 0…PULL_MAX (the computer's stroke). */
export function pullFor(p: number): number {
  if (!(p > 0)) return 0
  return Math.min(PULL_MAX, PULL_MAX * Math.min(1, p / POWER_MAX) ** (1 / POWER_EXP))
}

/** A tip offset clamped onto the spin disc (radius SPIN_MAX): points outside move to the rim. */
export function clampSpin(a: number, b: number): { a: number; b: number } {
  const l = Math.hypot(a, b)
  return l > SPIN_MAX ? { a: (a / l) * SPIN_MAX, b: (b / l) * SPIN_MAX } : { a, b }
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

/** Height of the cushion rubber reaching the rail top, measured outward from the nose line (cushionProfile). */
const NOSE_RAMP = 0.0095

/**
 * Whether a cue at elevation `elev` (sine) behind the ball `cueId`, aimed along `dir`, hitting at the tip offset
 * (a, b), clears the rails and the other balls. The cue is a cone (TIP_D at the tip, BUTT_D after `cueLength`) on the
 * stroke axis through the contact point (as `strikeCue`), checked from the contact (the moment of the strike) back to
 * the butt pulled fully back. Rails: beyond a cushion line the rubber rises from the nose height to the rail top
 * `railH` within ~1 cm and stays there across the rail (pockets are treated as rails: conservative); beyond the rail
 * nothing is in the way. Balls: every other ball on the table.
 */
export function cueClears(world: World, cueId: number, dir: Vec2, elev: number, cueLength = CUE_LENGTH, tip: { a: number; b: number } = { a: 0, b: 0 }): boolean {
  const cue = world.balls.find((b) => b.id === cueId)
  if (!cue || cue.potted) return true
  const t = world.table
  const R = t.R
  const l = Math.hypot(dir.x, dir.y) || 1
  const dx = dir.x / l
  const dy = dir.y / l
  const e = clamp(elev, 0, 0.999)
  const cosE = Math.sqrt(1 - e * e)
  // c = cue axis towards the ball (down when raised), rgt = right of the aim, up = rgt × c (as in strikeCue)
  const c = { x: dx * cosE, y: dy * cosE, z: -e }
  const rgt = { x: dy, y: -dx, z: 0 }
  const up = { x: rgt.y * c.z - rgt.z * c.y, y: rgt.z * c.x - rgt.x * c.z, z: rgt.x * c.y - rgt.y * c.x }
  const { a, b } = clampSpin(tip.a, tip.b)
  const s0 = Math.sqrt(Math.max(0, 1 - a * a - b * b))
  const cz = R + cue.z
  // the tip's contact point; the axis runs back from it: P(s) = Q − s·c
  const Q = {
    x: cue.p.x + R * (a * rgt.x + b * up.x - s0 * c.x),
    y: cue.p.y + R * (a * rgt.y + b * up.y - s0 * c.y),
    z: cz + R * (a * rgt.z + b * up.z - s0 * c.z),
  }
  const sMax = cueLength + PULL_MAX + REST_GAP
  const radius = (s: number) => TIP_D / 2 + ((BUTT_D - TIP_D) / 2) * Math.min(1, s / cueLength)
  for (const o of world.balls) {
    if (o.id === cueId || o.potted) continue
    const B = { x: o.p.x, y: o.p.y, z: R + o.z }
    const s = clamp((Q.x - B.x) * c.x + (Q.y - B.y) * c.y + (Q.z - B.z) * c.z, 0, sMax)
    const d = Math.hypot(Q.x - s * c.x - B.x, Q.y - s * c.y - B.y, Q.z - s * c.z - B.z)
    if (d < R + radius(s) + CLEARANCE) return false
  }
  const hx = t.length / 2
  const hy = t.width / 2
  const rail = tableDims(t).rail
  const hn = t.physics.noseH
  // sampled every 2 mm along the cue (the rubber ramp is ~1 cm wide)
  for (let s = 0; s <= sMax; s += 0.002) {
    const x = Q.x - s * c.x
    const y = Q.y - s * c.y
    // the whole cross-section, not only the centre line: its outermost edge reaches `radius` further (conservatively
    // at the bottom's height)
    const u = Math.max(Math.abs(x) - hx, Math.abs(y) - hy) + radius(s)
    if (u <= 0 || u - radius(s) > rail) continue
    const h = u < NOSE_RAMP ? hn + ((t.railH - hn) * u) / NOSE_RAMP : t.railH
    const bottom = Q.z - s * c.z - radius(s) / cosE
    if (bottom < h + CLEARANCE) return false
  }
  return true
}

/**
 * The smallest elevation (sine) at which the cue clears rails and balls (`cueClears`): 0 when a level cue already
 * does, Infinity when not even ELEV_MAX does (no stroke is possible in that direction: `Aim.blocked`). The player
 * cannot set the elevation below it. Bisection on the sine
 * (raising the butt only ever lifts the cue away from what lies behind the ball).
 */
export function minElevation(world: World, cueId: number, dir: Vec2, cueLength = CUE_LENGTH, tip?: { a: number; b: number }): number {
  if (cueClears(world, cueId, dir, 0, cueLength, tip)) return 0
  if (!cueClears(world, cueId, dir, ELEV_MAX, cueLength, tip)) return Infinity
  let lo = 0
  let hi = ELEV_MAX
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2
    if (cueClears(world, cueId, dir, mid, cueLength, tip)) hi = mid
    else lo = mid
  }
  return hi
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
