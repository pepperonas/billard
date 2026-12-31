import { clampSpin, ELEV_MAX, ELEV_MAX_DEG, PULL_MAX, type Game } from '../../../shared/game/index.ts'
import type { Shot, Vec2 } from '../../../shared/sim/index.ts'
import { ballsOn } from '../../../shared/ai/candidates.ts'
import { clearPath } from '../../../shared/rules/geometry.ts'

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
/** The controller's power (its pull, set by stick): every turn starts unarmed at 0 % (no accidental A/✕ shots). */
export const PAD_PULL_DEFAULT = 0
/** Minimum armed controller pull (3 % of PULL_MAX, above CANCEL_PULL): pulling the stick arms here, pushing below disarms to 0. */
export const PAD_PULL_MIN = 0.03 * PULL_MAX
/** Full stick deflection takes this long from 0 to PULL_MAX (s); LB (fine) is 10x slower (FINE). */
export const PAD_POWER_TIME = 0.6
/** One D-pad step: this share of PULL_MAX. */
export const PAD_STEP = 0.01
/**
 * The controller's next pull: `rate` (stick, −1…1) for `dt` seconds plus `steps` D-pad steps.
 * From 0 % (unarmed), any positive input arms the cue at least at PAD_PULL_MIN (3 %); pushing below PAD_PULL_MIN
 * disarms cleanly back to 0 %.
 */
export function padPullNext(pull: number, rate: number, steps: number, fine: boolean, dt: number): number {
  const k = fine ? FINE : 1
  const delta = rate * (PULL_MAX / PAD_POWER_TIME) * dt * k + steps * PAD_STEP * PULL_MAX * k
  if (pull < PAD_PULL_MIN) {
    if (delta <= 0) return 0
    return clamp(Math.max(PAD_PULL_MIN, pull + delta), PAD_PULL_MIN, PULL_MAX)
  }
  const next = pull + delta
  if (next < PAD_PULL_MIN) return 0
  return Math.min(PULL_MAX, next)
}
/** The controller's power as shown: whole percent of PULL_MAX. */
export function padPercent(pull: number): number {
  return Math.round((pull / PULL_MAX) * 100)
}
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
  /** The pull the finger is on now, or null under `min` (a finger: what it holds is what strikes). */
  releaseNow(): number | null {
    return this.now < this.min ? null : this.now
  }
}

/** Screen movement a pointer pull must exceed to count (px): a tap drifts a few pixels. */
export const TAP_PX = 10
/** The smallest pull of a pointer gesture: max(1 cm, TAP_PX on screen at `pxPerM` pixels per metre). */
export function tapGuard(pxPerM: number): number {
  return Math.max(CANCEL_PULL, pxPerM > 0 ? TAP_PX / pxPerM : CANCEL_PULL)
}

/** Finger travel (px) for a full pull: under it a pixel is too much power for a fingertip. */
export const TOUCH_PULL_PX = 140
/** Even next to the screen's edge a full pull takes this much (px); a finger slides on past where it started. */
const TOUCH_PULL_MIN_PX = 60
/**
 * Pixels per metre of a finger's pull. `pxPerM` = the scale of the cue on screen, `room` = the way (px) from the finger to
 * the screen's edge along the pull: at least TOUCH_PULL_PX for the full pull, but no further than the screen reaches.
 */
export function touchPull(pxPerM: number, room: number): number {
  return Math.min(Math.max(pxPerM * PULL_MAX, TOUCH_PULL_PX), Math.max(TOUCH_PULL_MIN_PX, room)) / PULL_MAX
}

/**
 * The default stroke direction for the player on turn: towards the nearest ball they may hit first and see directly,
 * else the nearest such ball behind others, else the nearest ball at all, else along +x.
 */
export function defaultAim(g: Game, cue: Vec2): Vec2 {
  // the balls the player on turn may hit first (8-ball: their group, the 8 when it is on, any but the 8 on the break or
  // an open table; snooker: a red, a colour, the colour on, plus a free ball) — never the opponent's group or a red
  // when a colour is on. Of those the nearest one the cue ball sees directly, else the nearest one, else any ball.
  const on = new Set(ballsOn(g))
  const w = { table: g.world.table, balls: g.world.balls.map((b) => (b.id === 0 ? { ...b, p: { x: cue.x, y: cue.y }, potted: false } : b)) }
  let best: Vec2 | null = null
  let bestRank = Infinity
  for (const b of g.world.balls) {
    if (b.id === 0 || b.potted) continue
    const d = Math.hypot(b.p.x - cue.x, b.p.y - cue.y)
    if (!(d > 1e-9)) continue
    // rank: legal and in sight < legal but hidden < not legal, nearer first inside each
    const tier = !on.has(b.id) ? 2 : clearPath(w, cue, b.p, [0, b.id]) ? 0 : 1
    const rank = tier * 100 + d
    if (rank < bestRank) {
      bestRank = rank
      best = { x: (b.p.x - cue.x) / d, y: (b.p.y - cue.y) / d }
    }
  }
  return best ?? { x: 1, y: 0 }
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
  /** The controller's set pull (m): drawn back while a pad is used, an A tap strikes with it. */
  padPull = PAD_PULL_DEFAULT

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
  /** The controller's set pull: 0 (unarmed) or clamped to PAD_PULL_MIN…PULL_MAX. */
  setPadPull(p: number): void {
    this.padPull = p < PAD_PULL_MIN ? 0 : Math.min(PULL_MAX, p)
  }
  /** True when the controller has power set (≥ 3 %) and A / ✕ may strike. */
  get padArmed(): boolean {
    return this.padPull >= PAD_PULL_MIN
  }
  /** Resets the controller's power to 0 % (unarmed) at the start of a turn. */
  resetPadPull(): void {
    this.padPull = 0
  }
  /** The wished elevation (sine): what the player asked for, before the minimum lifts it. */
  get wished(): number {
    return this.wish
  }
  /** The person-owned part of the aim: spin, the wished elevation and the controller's power (not the direction, not the pull). */
  values(): AimValues {
    return { a: this.state.a, b: this.state.b, wish: this.wish, pull: this.padPull }
  }
  /** Takes over a person's (or the defaults') values; the shown elevation keeps the minimum. */
  load(v: AimValues): void {
    this.setSpin(v.a, v.b)
    this.setElev(v.wish)
    this.setPadPull(v.pull)
  }
  /** Spin to the centre, the wish back to DEFAULT_ELEV (the reset button, key 0, the right stick pressed); the power stays. */
  reset(): void {
    this.load({ ...DEFAULT_VALUES, pull: this.padPull })
  }
}

/** Spin, the wished elevation and the controller's power (`pull`, m): what each person keeps between turns. */
export type AimValues = { a: number; b: number; wish: number; pull: number }
export const DEFAULT_VALUES: Readonly<AimValues> = Object.freeze({ a: 0, b: 0, wish: DEFAULT_ELEV, pull: PAD_PULL_DEFAULT })
/** The key of the computer's (or the online opponent's) turn: its values are never kept, never given to a person. */
export const COMPUTER = 'computer'

/**
 * Own spin, elevation and controller power per person (hot seat: player 0 and player 1 each keep theirs; training: one set). `use(key,
 * aim)` hands the aim to `key`: the values of whoever used it are kept (unless it was the computer), then `key`'s own
 * values (or the defaults) are loaded. The computer always starts from the defaults and leaves nothing behind.
 */
export class PlayerAims {
  private readonly kept = new Map<string, AimValues>()
  private current: string | null = null
  /** Whose values the aim holds now. */
  get owner(): string | null {
    return this.current
  }
  /** Switches the aim to `key`'s values; false (nothing changed) when `key` already uses it. */
  use(key: string, aim: Aim): boolean {
    if (key === this.current) return false
    if (this.current !== null && this.current !== COMPUTER) this.kept.set(this.current, aim.values())
    aim.load(this.kept.get(key) ?? DEFAULT_VALUES) // the computer's are never kept: it starts from the defaults
    this.current = key
    return true
  }
}

const toDeg = (sine: number) => Math.round(Math.asin(clamp(sine, 0, 1)) / (Math.PI / 180))
/** The lift worth marking: a minimum above the default 5°. */
const RAISED_ABOVE_DEG = 5
/**
 * The elevation display: `deg` is the shown elevation in whole degrees — the slider thumb AND the label show it (the
 * stroke uses it too); `minDeg` the minimum; `raised` when the minimum lifts the cue above the wish and lies above 5°.
 */
/**
 * The elevation slider's key step, taken from the WISH (sine), not from the thumb: while a ball or the rail lifts the
 * cue the thumb shows the minimum, and the browser's own step from there would store (minimum − 1°) as the wish.
 * Arrow up/right +1°, down/left −1°, Page Up/Down ±10°, Home 0°, End the cap; the result is a sine in [0, sin(cap)].
 * Null for any other key.
 */
export function elevStep(key: string, wish: number): number | null {
  const d: Record<string, number> = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }
  const from = toDeg(wish)
  const to = key === 'Home' ? 0 : key === 'End' ? ELEV_MAX_DEG : key in d ? from + d[key]! : null
  if (to === null) return null
  return Math.sin(clamp(to, 0, ELEV_MAX_DEG) * (Math.PI / 180))
}

export function elevView(elev: number, wish: number, min: number): { deg: number; minDeg: number; raised: boolean } {
  const minDeg = toDeg(min)
  return { deg: toDeg(elev), minDeg, raised: min > wish + 1e-9 && minDeg > RAISED_ABOVE_DEG }
}
