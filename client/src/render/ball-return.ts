/**
 * Pure geometry of the pool ball return: the trough at the head end (x < headX) outside the rail, where potted balls
 * collect. Sim coordinates; `z` is the height of a ball's BOTTOM relative to the cloth. No Three.js here.
 */
import type { Table, Vec2 } from '../../../shared/sim/index.ts'
import { tableDims, type P3 } from './table-geom.ts'

export interface Trough {
  /** Where a ball appears at the trough's upper end. */
  entry: P3
  /** `slots[0]` = the first ball's place at the far end; each next one a diameter + 1 mm back toward the entry. */
  slots: readonly P3[]
  /** Unit direction of the run, from the entry toward `slots[0]`. */
  dir: Vec2
}

/** Upper bound in seconds for the full run including rebound. */
export const RETURN_TIME = 1.0
/** Slots every trough offers: 15 object balls + the cue ball. */
export const MIN_SLOTS = 16
/** Gap between neighbouring balls (m). */
const GAP = 0.001
/** Fall of the tray floor per metre of run, toward the far end. */
const SLOPE = 0.01
/** A ball's top at the far end lies this far below the rail top: the tray hangs just under the rail. */
const BELOW_RAIL = 0.03

/**
 * The tray's build as an open wooden box hung on the head-end cabinet, as on a coin-op table. Offsets `o` run
 * outward (−x) from the balls' centre line, heights `h` above the floor line (a resting ball's bottom). Inner width
 * 2·`half` = 1.3 ball diameters; the back wall stands against the cabinet face and is higher than the front lip.
 */
export function trayBuild(R: number) {
  return {
    half: 1.3 * R,
    back: 0.016, // back wall thickness (against the cabinet)
    lip: 0.012, // front lip and end board thickness
    floor: 0.014, // floor board thickness, below the floor line
    backTop: 1.45 * R, // back wall top above the floor line
    lipTop: 0.95 * R, // front lip top: the balls show above it
    trim: 0.003, // brass trim on the wall tops
    far: 0.004, // gap between slot 0's ball and the far end board
    hoodTop: 2 * R + 0.01, // the hood over the entry, above the floor line
    hoodIn: 0.006, // the hood's end before the entry ball (its back board is `lip` thick behind that)
  } as const
}

export function troughFor(t: Table, R: number): Trough {
  if (t.kind !== 'pool') throw new Error('ball return: pool only')
  const d = tableDims(t)
  const b = trayBuild(R)
  const pitch = 2 * R + GAP
  // one straight run along the short side (pool: 1.27 m wide, 16 slots take 0.93 m)
  if (MIN_SLOTS * pitch > t.width * 0.9) throw new Error('ball return: the short side cannot hold every slot')
  // the back wall's outer face on the cabinet face (= the rail's outer edge)
  const x0 = -t.length / 2 - d.rail - b.back - b.half
  const zFar = t.railH - BELOW_RAIL - 2 * R
  const slots: P3[] = []
  const farY = ((MIN_SLOTS - 1) * pitch) / 2
  for (let i = 0; i < MIN_SLOTS; i++) slots.push({ x: x0, y: farY - i * pitch, z: zFar + i * pitch * SLOPE })
  const end = slots[MIN_SLOTS - 1]!
  // The entry sits one pitch behind the last slot, on the same floor line (the ball rolls on the floor from the
  // moment it comes out from under the hood, never above it); the balls roll down toward slot 0.
  const entry: P3 = { x: end.x, y: end.y - pitch, z: end.z + pitch * SLOPE }
  return { entry, slots, dir: { x: 0, y: 1 } }
}

/** Height of the trough floor (a ball's bottom resting on it) at `y` along the run. */
export function troughFloor(tr: Trough, y: number): number {
  const a = tr.slots[0]!
  const b = tr.entry
  return a.z + ((b.z - a.z) * (y - a.y)) / (b.y - a.y)
}

/** The tray's extent along the run: the far end board's outer face and the hood's back board's outer face. */
export function trayEnds(tr: Trough, R: number): { far: number; farIn: number; hood: number; back: number; backIn: number } {
  const b = trayBuild(R)
  const farIn = tr.slots[0]!.y + R + b.far
  const backIn = tr.entry.y - R - b.hoodIn
  return { farIn, far: farIn + b.lip, hood: tr.entry.y + R + 0.006, backIn, back: backIn - b.lip }
}

/** The outer corners of the built tray (sim space): its outer top edge at both ends and its foot at both ends. */
export function troughBounds(tr: Trough, R: number): P3[] {
  const b = trayBuild(R)
  const e = trayEnds(tr, R)
  const x = tr.slots[0]!.x - b.half - b.lip
  return [
    { x, y: e.far, z: troughFloor(tr, e.far) + b.backTop + b.trim },
    { x, y: e.back, z: troughFloor(tr, e.back) + b.hoodTop },
    { x, y: e.far, z: troughFloor(tr, e.far) - b.floor },
    { x, y: e.back, z: troughFloor(tr, e.back) - b.floor },
  ]
}

export interface ReturnPose {
  x: number
  y: number
  z: number
  roll: number
  hit: number
  impact: number
  done: boolean
}

// A solid sphere rolls down the 1% grade. The lined channel dissipates
// energy in both directions. Speeds in m/s, effective rolling resistance in m/s².
export const ENTRY_SPEED = 1.06
const DOWN = (5 / 7) * 9.81 * SLOPE / Math.hypot(1, SLOPE)
const DRAG = 0.045

export function returnPose(tr: Trough, n: number, t: number, reduced: boolean): ReturnPose {
  const s = tr.slots[n]
  if (!s) throw new RangeError(`ball return: no slot ${n}`)
  const e = tr.entry
  const dist = Math.hypot(s.x - e.x, s.y - e.y, s.z - e.z)
  const a = DOWN - DRAG
  const impact = Math.sqrt(ENTRY_SPEED ** 2 + 2 * a * dist)
  const hit = 2 * dist / (impact + ENTRY_SPEED)
  const age = Math.max(0, t)
  let roll = ENTRY_SPEED * age + 0.5 * a * age ** 2
  if (age >= hit || reduced) {
    // The impact reverses translation while topspin persists. Sliding
    // friction (mu ~0.18) brings the ball back into damped contact.
    const back = impact * (n === 0 ? 0.09 : 0.065)
    const grip = DOWN + 0.18 * 9.81
    const u = age - hit
    if (reduced || u >= 2 * back / grip) return { ...s, hit, impact, roll: dist, done: true }
    roll = dist - back * u + 0.5 * grip * u * u
  }
  const f = roll / dist
  return { hit, impact, x: e.x + (s.x - e.x) * f, y: e.y + (s.y - e.y) * f, z: e.z + (s.z - e.z) * f, roll, done: false }
}
