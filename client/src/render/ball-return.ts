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

/** Seconds a ball needs from the entry to its slot. */
export const RETURN_TIME = 1.0
/** Slots every trough offers: 15 object balls + the cue ball. */
export const MIN_SLOTS = 16
/** Gap between neighbouring balls (m). */
const GAP = 0.001
/** Fall of the trough floor per metre of run, toward the far end. */
const SLOPE = 0.06
/** Ball bottom at the far end, below the cloth (m): inside the cabinet, above the floor. */
const Z_FAR = -0.1

export function troughFor(t: Table, R: number): Trough {
  if (t.kind !== 'pool') throw new Error('ball return: pool only')
  const d = tableDims(t)
  const pitch = 2 * R + GAP
  // one straight run along the short side (pool: 1.27 m wide, 16 slots take 0.93 m)
  if (MIN_SLOTS * pitch > t.width * 0.9) throw new Error('ball return: the short side cannot hold every slot')
  const x0 = -t.length / 2 - d.rail - 0.03 - R
  const slots: P3[] = []
  const farY = ((MIN_SLOTS - 1) * pitch) / 2
  for (let i = 0; i < MIN_SLOTS; i++) slots.push({ x: x0, y: farY - i * pitch, z: Z_FAR + i * pitch * SLOPE })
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

/**
 * The trough's built size round its balls (table.ts builds it, the overview cameras keep it in the picture): the
 * outer wall `OUT` m from the balls' centre line, the closed far end `FAR` m beyond slot 0's ball, the hood's end
 * `IN` m before the entry's ball, the hood's top `TOP` m above a ball's top.
 */
export const TROUGH_BUILD = { OUT: 0.015, FAR: 0.012, IN: 0.015, TOP: 0.016 } as const

/** The outer corners of the built trough (sim space): its outer top edge at both ends and its foot at both ends. */
export function troughBounds(tr: Trough, R: number): P3[] {
  const x = tr.slots[0]!.x - R - TROUGH_BUILD.OUT
  const yFar = tr.slots[0]!.y + R + TROUGH_BUILD.FAR
  const yIn = tr.entry.y - R - TROUGH_BUILD.IN
  const top = 2 * R + TROUGH_BUILD.TOP
  return [
    { x, y: yFar, z: troughFloor(tr, yFar) + top },
    { x, y: yIn, z: troughFloor(tr, yIn) + top },
    { x, y: yFar, z: troughFloor(tr, yFar) - 0.024 },
    { x, y: yIn, z: troughFloor(tr, yIn) - 0.024 },
  ]
}

export interface ReturnPose {
  x: number
  y: number
  z: number
  roll: number
  done: boolean
}

/** Pose `t` seconds after the ball appeared at `entry`, for slot `n`; speed falls smoothly to 0 at the slot. */
export function returnPose(tr: Trough, n: number, t: number, reduced: boolean): ReturnPose {
  const s = tr.slots[n]
  if (!s) throw new RangeError(`ball return: no slot ${n}`)
  const e = tr.entry
  const dist = Math.hypot(s.x - e.x, s.y - e.y, s.z - e.z)
  const done = reduced || t >= RETURN_TIME
  if (done) return { x: s.x, y: s.y, z: s.z, roll: dist, done: true }
  const u = Math.max(0, t) / RETURN_TIME
  const f = 1 - (1 - u) * (1 - u)
  return { x: e.x + (s.x - e.x) * f, y: e.y + (s.y - e.y) * f, z: e.z + (s.z - e.z) * f, roll: dist * f, done: false }
}
