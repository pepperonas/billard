import * as THREE from 'three'
import type { GameKind } from '../../../shared/game/index.ts'
import type { Table, Vec2 } from '../../../shared/sim/index.ts'
import type { BallSnap, Snapshot } from '../playback.ts'
import { ballTexture, type BallLook } from './balltex.ts'
import { toThree } from './coords.ts'
import type { Quality } from './quality.ts'
import { detail } from './table.ts'
import { ENTRY_SPEED, RETURN_TIME, returnPose, troughFor, type Trough } from './ball-return.ts'
import { HOLE_SIGHT, LINING_TOP, dropHole, insidePolygon, pocketBag, oldPocketsOn, pocketClear, pocketRadius, pocketRest, tableDims, tableSides, type P3 } from './table-geom.ts'

const G = 9.81

// ---------------------------------------------------------------------------------------------------------------
// Pure logic (no WebGL): spin, looks, pocket drop, off-table flight, shadow fade
// ---------------------------------------------------------------------------------------------------------------

/**
 * Angular velocity from simulation space into Three.js space. The coordinate mapping (sim (x, y, z) → three
 * (x, z, −y), see coords.ts) is a proper rotation (determinant +1), so the pseudovector ω maps exactly like a position.
 */
export function simOmegaToThree(w: { x: number; y: number; z: number }): THREE.Vector3 {
  return new THREE.Vector3(w.x, w.z, -w.y)
}

const tmpAxis = new THREE.Vector3()
const tmpQ = new THREE.Quaternion()

/**
 * Advances an orientation by the world-frame angular velocity `w` (three space, rad/s) over `dt`:
 * q ← exp(½·ω·dt) · q. ω is the spin of the simulation, measured in the table's frame, so the step rotation is
 * applied on the WORLD side (premultiplied); the body-frame form q · exp(½·ω·dt) would only agree for spin about
 * the current body axes. Within a step ω is constant, and the exponential of a constant ω is exact, so the frame
 * step needs no further subdivision.
 */
export function integrateSpin(q: THREE.Quaternion, w: THREE.Vector3, dt: number): void {
  const speed = w.length()
  const angle = speed * dt
  if (!(angle > 1e-12)) return
  tmpAxis.copy(w).divideScalar(speed)
  tmpQ.setFromAxisAngle(tmpAxis, angle)
  q.premultiply(tmpQ).normalize()
}

const POOL_COLOURS = ['#f2b705', '#1f45b0', '#c8161d', '#4e2a84', '#f26a12', '#0f6b3c', '#7b1e22']
/** WPBSA order: 16 yellow, 17 green, 18 brown, 19 blue, 20 pink, 21 black. */
const SNOOKER_COLOURS = ['#f3c400', '#0d6b33', '#6e3b1c', '#1a47ad', '#e06a92', '#121212']
const CUE_WHITE = '#f7f4ec'

/** Colour, stripe and number of a ball id (pool: 1–7 solids, 8, 9–15 stripes; snooker: 1–15 reds, 16–21 colours). */
export function ballLook(kind: GameKind, id: number): BallLook {
  if (id === 0) return { color: CUE_WHITE, stripe: false, number: null }
  if (kind === 'snooker') return id <= 15 ? { color: '#b3121b', stripe: false, number: null } : { color: SNOOKER_COLOURS[id - 16]!, stripe: false, number: null }
  if (id === 8) return { color: '#141414', stripe: false, number: 8 }
  return { color: POOL_COLOURS[(id - 1) % 8]!, stripe: id > 8, number: id }
}

/**
 * Darkens a ball's material to the light `k` (0–1) it gets: colour (`base` × k), specular, environment and clearcoat —
 * a ball deep in a dark hole shows neither colour nor highlights. Values only: clearcoat stays above 0, which three.js
 * keys its program on, so this never rebuilds a shader.
 */
export function shadeMaterial(mat: THREE.MeshPhysicalMaterial, base: THREE.Color, k: number): void {
  mat.color.copy(base).multiplyScalar(k)
  mat.specularIntensity = k
  mat.envMapIntensity = k
  mat.clearcoat = Math.max(1e-3, k)
}

/** A ball creeping into the pocket still gets there (m/s): slow enough that it drops over the front edge. */
const MIN_POT_SPEED = 0.2

/**
 * The drop's constants: `e` restitution of the back of the pocket (leather on wood, a dull knock: it takes most of the
 * ball's forward speed), `hitMin` the slowest contact that counts as a hit (m/s, a slower touch is a graze, no knock),
 * `dt` the step of the precomputed path (s), `settle` how long the path runs on after landing (s): the bag's narrowing
 * walls carry the ball to its lowest point, the slot's axis, in that time.
 */
export const DROP = { e: 0.3, hitMin: 0.35, dt: 0.001, settle: 0.15 } as const

/** Sphere heights sampled for the wall test (17 rows from its bottom to its top). */
const ROWS = 16

/**
 * The way of a potted ball. `radius(z)` = inner radius of the pocket at height z (pocketRadius), `rest` = the height
 * of its bottom when it lies in the bag (pocketRest). The horizontal motion along the line `dir` through the pocket
 * centre is precomputed (`s`: its place from the centre, every `DROP.dt` s from `tEdge`); its height is ballistic.
 * `lip` = the front edge of the hole on that line (from the centre, < 0), `rTop` = the pocket's radius at the lining's
 * top, `rBack` = the back of the hole on the line (above the lining the back of the pocket is a wall there, up to the
 * rail), `funnel` = where the leather below the front edge has widened to `rTop` (it slopes from the lip down to it).
 * `wallHit` = its first hit on the back of the pocket, `land` = when it reaches the bottom of the bag (both for the
 * sound). `dark`: pool, the material darkens with depth (`shade`).
 */
export type DropPath = {
  p0: Vec2
  z0: number
  dir: Vec2
  dist: number
  speed: number
  tEdge: number
  /** How far it rolls before its centre is over the hole (m; then it waits `wait` s at the edge, see `dropPath`). */
  edge: number
  R: number
  radius: (z: number) => number
  rest: number
  lip: number
  rTop: number
  rBack: number
  funnel: number
  dark: boolean
  /** Signed sideways speed at capture, used while the ball still has cloth under it. */
  entrySide: number
  lateral: Float64Array
  s: Float64Array
  wallHit?: { t: number; speed: number }
  land?: { t: number; speed: number }
  /** Snooker: the slot in the net it falls to and the balls lying there already (see `NetFall`). */
  net?: NetFall
  /**
   * Pool: after landing on the chute's floor the ball rolls out along `dir` under the rail: from `s0` at `t0` (s after
   * the edge) at `v0`, speeding up at `a` down the chute; it is out of sight once past `out` (behind the lining).
   */
  roll?: { t0: number; s0: number; v0: number; a: number; out: number }
}

/** Pool: the chute under the hole — the slowest a landed ball rolls out (m/s) and how it speeds up (m/s², a ~6° slope). */
export const CHUTE = { vMin: 0.2, keep: 0.3, a: 0.8 } as const

/**
 * A ball falling into a snooker net onto the balls already in it. Its path (`DropPath`) runs down the pocket's axis
 * to the slot's height; `dropPose` moves it out to the slot's side as it falls (`slot.s` along `slot.u`, eased in
 * over the fall, never further than the net leaves at its height: `netFit`), and lifts it onto any ball in `below`
 * it would cut into (their resting centres), so it never passes through one.
 */
export type NetFall = { slot: NetSlot; r: number; below: P3[] }

type Walls = { lip: number; R: number; radius: (z: number) => number; rTop: number; rBack: number; funnel: number }

/**
 * The pocket's wall on the far side (`far`) or the near side at height z, as a distance from the axis: above the lining
 * the back of the hole is a wall and the front is open (the lip holds it there); below it the leather slopes from the
 * front edge to the throat, then the lining and the bag.
 */
function wallAt(p: Walls, z: number, far: boolean): number {
  if (z >= LINING_TOP) return far ? p.rBack : Infinity
  if (!far && z >= p.funnel) return Math.min(p.radius(z), -p.lip + ((p.rTop + p.lip) * (LINING_TOP - z)) / (LINING_TOP - p.funnel))
  return p.radius(z)
}

/** How far from the axis (≥ 0) a ball with its bottom at `z` may be, on the far or the near side (17 rows of the sphere). */
function wallLimit(p: Walls, z: number, far: boolean): number {
  let lim = Infinity
  for (let k = 0; k <= ROWS; k++) {
    const h = (2 * p.R * k) / ROWS
    const half = Math.sqrt(Math.max(0, p.R * p.R - (h - p.R) * (h - p.R)))
    lim = Math.min(lim, wallAt(p, z + h, far) - half)
  }
  return Math.max(0, lim)
}

/**
 * The front edge of the hole: a vertical face from the cloth (z = 0) down to the lining's top at `lip`. A ball whose
 * centre is past it may not cut into it: its centre keeps the distance R from that face. Returns the least place along
 * the line for a ball with its bottom at `z` (−Infinity when the face does not reach it).
 */
function lipLimit(p: { lip: number; R: number }, z: number): number {
  const zc = z + p.R
  const dz = zc > 0 ? zc : zc < LINING_TOP ? LINING_TOP - zc : 0
  if (dz >= p.R) return -Infinity
  return p.lip + Math.sqrt(p.R * p.R - dz * dz)
}

/** How far from `c` along `dir` the hole ends (0.5 mm steps, then bisected to 1 µm; `max` if it does not). */
function exitAlong(c: Vec2, dir: Vec2, hole: Vec2[], max: number): number {
  const at = (d: number) => insidePolygon({ x: c.x + dir.x * d, y: c.y + dir.y * d }, hole)
  if (!at(0)) return 0
  let d = 0
  while (d < max && at(d + 0.0005)) d += 0.0005
  if (d >= max) return max
  let lo = d
  let hi = d + 0.0005
  while (hi - lo > 1e-6) {
    const m = (lo + hi) / 2
    if (at(m)) lo = m
    else hi = m
  }
  return lo
}

/** Holds a place along the line inside the pocket at height z: the lip, then the near and the far wall. */
function hold(p: Walls, s: number, z: number): number {
  s = Math.max(s, lipLimit(p, z))
  const near = wallLimit(p, z, false)
  const far = wallLimit(p, z, true)
  return Math.min(Math.max(s, -near), far)
}

/**
 * The way of a potted ball: from the capture point along the line through the pocket centre `c`, at its entry speed
 * (at least MIN_POT_SPEED). It rolls on at its height until its centre is over the drop hole (`tEdge`, see the capture
 * contract in table-geom.ts: on middle pockets capture happens up to ~4 cm before the hole), then falls freely: its
 * height is ½·g·τ² below, its forward speed is kept. It rolls over the front edge (the lip pushes a slow ball forward
 * as it sinks), a fast one flies on and hits the back of the pocket (restitution `DROP.e`, a little rebound) and falls
 * on; the walls and the bag hold it, a slow one never reaches the back. It comes to rest in the bag at `rest`, at the
 * slot's axis (within `DROP.settle` after landing). `opts.dark`: pool, the ball darkens with depth (`dropPose`'s `shade`);
 * `opts.leather`: the height where the leather lining ends in its throat (`pocketBag(kind).bottom`; default: no slope);
 * `opts.wait`: seconds it stays on the edge before it tips in (another ball is still falling in the hole below it).
 */
export function dropPath(p0: Vec2, z0: number, speed: number, c: Vec2, hole: Vec2[], R: number, radius: (z: number) => number, rest: number, opts: { dark?: boolean; leather?: number; wait?: number; net?: NetFall; incoming?: Vec2 } = {}): DropPath {
  const dx = c.x - p0.x
  const dy = c.y - p0.y
  const dist = Math.hypot(dx, dy)
  const dir = dist > 0 ? { x: dx / dist, y: dy / dist } : { x: 0, y: 0 }
  const forward = opts.incoming ? dir.x * opts.incoming.x + dir.y * opts.incoming.y : speed
  const v = Math.max(forward, MIN_POT_SPEED)
  const entrySide = opts.incoming ? dir.x * opts.incoming.y - dir.y * opts.incoming.x : 0
  let edge = dist
  const step = 0.0005
  for (let d = 0; d < dist; d += step)
    if (insidePolygon({ x: p0.x + dir.x * d, y: p0.y + dir.y * d }, hole)) {
      edge = d
      break
    }
  // the front edge and the back of the hole on the line, from the centre
  const lip = -exitAlong(c, { x: -dir.x, y: -dir.y }, hole, dist + 2 * R)
  const back = exitAlong(c, dir, hole, dist + 4 * R)
  const tEdge = edge / v + Math.max(0, opts.wait ?? 0)
  const zRest = Math.min(rest, z0)
  const rTop = radius(LINING_TOP - 1e-9)
  const geo: Walls = { lip, R, radius, rTop, rBack: Math.min(rTop, back), funnel: Math.min(LINING_TOP - 1e-6, opts.leather ?? LINING_TOP - 1e-6) }
  const fall = Math.sqrt((2 * (z0 - zRest)) / G)
  const n = Math.ceil((fall + DROP.settle) / DROP.dt) + 1
  const s = new Float64Array(n)
  // Carry sideways momentum into the throat. Dissipate it at the lining,
  // then guide the ball onto the centre line of the chute.
  const lateral = new Float64Array(n)
  let sideways = opts.net ? 0 : entrySide
  let offset = 0
  let x = edge - dist
  let vs = v
  let wallHit: DropPath['wallHit']
  for (let i = 0; i < n; i++) {
    const tau = i * DROP.dt
    if (i > 0) x += vs * DROP.dt
    const z = Math.max(zRest, z0 - 0.5 * G * tau * tau)
    x = Math.max(x, lipLimit(geo, z))
    const near = wallLimit(geo, z, false)
    const far = wallLimit(geo, z, true)
    if (x > far) {
      x = far
      if (vs > 0) {
        if (!wallHit && vs >= DROP.hitMin && tau <= fall) wallHit = { t: tEdge + tau, speed: vs }
        vs = -DROP.e * vs
      }
    }
    if (x < -near) {
      x = -near
      if (vs < 0) vs = -DROP.e * vs
    }
    if (sideways || offset) {
      const limit = x >= 0 ? far : near
      const clearance = Math.sqrt(Math.max(0, limit * limit - x * x))
      offset += sideways * DROP.dt
      if (Math.abs(offset) > clearance) {
        if (offset * sideways > 0) sideways *= -DROP.e
        offset = Math.sign(offset) * clearance
      }
      const guide = Math.max(0, Math.min(1, (fall - tau) / 0.075))
      lateral[i] = offset * guide * guide * (3 - 2 * guide)
    }
    s[i] = x
  }
  // at rest at the bag's lowest point (the bag's own walls have already brought it there, within rounding)
  s[n - 1] = 0
  // pool: it does not stay: from the landing it rolls out along the chute, under the rail, out of sight
  let roll: DropPath['roll']
  if (opts.dark && !opts.net) {
    const iLand = Math.min(n - 1, Math.ceil(fall / DROP.dt))
    const s0 = s[iLand]!
    // forward speed at landing (a rebound off the back is turned back outward by the chute's slope)
    let vl = 0
    for (let i = 1; i <= iLand; i++) vl = (s[i]! - s[i - 1]!) / DROP.dt
    roll = { t0: iLand * DROP.dt, s0, v0: Math.max(CHUTE.vMin, CHUTE.keep * Math.abs(vl)), a: CHUTE.a, out: geo.rTop + R + 0.004 }
  }
  return {
    p0, z0, dir, dist, speed: v, tEdge, edge, R, radius, rest: zRest, lip, rTop, rBack: geo.rBack, funnel: geo.funnel, dark: opts.dark === true, entrySide, lateral, s,
    ...(wallHit ? { wallHit } : {}),
    ...(fall > 0 ? { land: { t: tEdge + fall, speed: G * fall } } : {}),
    ...(opts.net ? { net: opts.net } : {}),
    ...(roll ? { roll } : {}),
  }
}

/** Pool: seconds after the edge at which a rolling-out ball is at `s` along its line (`roll.t0` before it starts). */
function rollTime(r: NonNullable<DropPath['roll']>, s: number): number {
  const d = Math.max(0, s - r.s0)
  return r.t0 + (-r.v0 + Math.sqrt(r.v0 * r.v0 + 2 * r.a * d)) / r.a
}

/** Time of the free fall from the hole edge to the bag: √(2·depth/g) (pool ~0.21 s, snooker ~0.19 s). */
export function fallTime(p: DropPath): number {
  return Math.sqrt((2 * (p.z0 - p.rest)) / G)
}

/** Seconds after capture from which the ball lies still in the bag (snooker: at its slot). */
export function dropEnd(p: DropPath): number {
  return p.tEdge + (p.s.length - 1) * DROP.dt
}

/**
 * The pose of a ball: sim centre x, y, bottom height z, `opacity` (a flight off the table fades at its end), `shade`
 * (0–1, the light it gets: a potted pool ball darkens as it sinks into the hole — material, not transparency).
 */
export type Pose = { x: number; y: number; z: number; opacity: number; visible: boolean; shade: number }

/**
 * Pose `t` seconds after capture: rolling to the hole, then the precomputed fall (see `dropPath`), held inside the
 * pocket at every height of the ball (its distance from the axis never exceeds what the lining or the bag leaves; it
 * never pokes through). Always fully opaque; pool: `shade` = `holeSight` of its height (dark at HOLE_SIGHT).
 */
export function dropPose(p: DropPath, t: number): Pose {
  const tau = t - p.tEdge
  let s: number
  let z: number
  let side = 0
  if (p.roll && tau >= p.roll.t0) {
    // pool: rolling out along the chute's floor, under the rail
    const r = p.roll
    const u = tau - r.t0
    s = r.s0 + r.v0 * u + 0.5 * r.a * u * u
    // A small, damped hop off the return lining, below the leather throat.
    const impact = p.land?.speed ?? 0
    const visibleDuration = rollTime(r, r.out) - r.t0
    const rebound = Math.min(impact * 0.14, 0.28, 0.5 * G * visibleDuration)
    z = p.rest + Math.max(0, rebound * u - 0.5 * G * u * u)
    const c = { x: p.p0.x + p.dir.x * p.dist, y: p.p0.y + p.dir.y * p.dist }
    return { x: c.x + p.dir.x * s, y: c.y + p.dir.y * s, z, opacity: 1, visible: true, shade: holeSight(p.rest, p.R) * chuteLight(r, s, p.R) }
  }
  if (tau <= 0) {
    s = Math.min(p.speed * Math.max(0, t), p.edge) - p.dist
    z = p.z0
  } else {
    const f = tau / DROP.dt
    const i = Math.floor(f)
    const last = p.s.length - 1
    s = i >= last ? p.s[last]! : p.s[i]! + (p.s[i + 1]! - p.s[i]!) * (f - i)
    z = Math.max(p.rest, p.z0 - 0.5 * G * tau * tau)
    if (i < last) {
      s = hold(p, s, z)
      side = p.lateral[i]! + (p.lateral[i + 1]! - p.lateral[i]!) * (f - i)
    }
  }
  const c = { x: p.p0.x + p.dir.x * p.dist, y: p.p0.y + p.dir.y * p.dist }
  // Follow the incoming tangent at capture, then converge on the opening before tipping over its edge.
  const approach = p.edge / p.speed
  const u = approach > 0 ? Math.min(1, Math.max(0, t / approach)) : 1
  if (tau <= 0) side = THREE.MathUtils.clamp(p.entrySide * approach, -p.R, p.R) * u * (1 - u) * (p.net ? 1 - u : 1 - 2 * u)
  if (p.net && tau > 0) return netPose(p, p.net, c, s, z, tau)
  return { x: c.x + p.dir.x * s - p.dir.y * side, y: c.y + p.dir.y * s + p.dir.x * side, z, opacity: 1, visible: true, shade: p.dark ? holeSight(z, p.R) : 1 }
}

/**
 * `dropPose` of a ball falling into a snooker net (see `NetFall`): at `s` along the path's line from the pocket axis
 * `c`, its bottom at `z`, `tau` s after it left the edge. At the end of its path: exactly its slot.
 */
function netPose(p: DropPath, n: NetFall, c: Vec2, s: number, z: number, tau: number): Pose {
  const pose = { x: 0, y: 0, z, opacity: 1, visible: true, shade: 1 }
  const end = (p.s.length - 1) * DROP.dt
  if (tau >= end) {
    pose.x = n.slot.c.x
    pose.y = n.slot.c.y
    pose.z = n.slot.rest
    return pose
  }
  const R = p.R
  const D = 2 * R + NET_GAP
  // eased out to the side over the fall (smoothstep over the time to the slot's height), nothing before it drops
  const f = Math.max(0, Math.min(1, tau / Math.max(1e-6, fallTime(p))))
  const want = n.slot.s * f * f * (3 - 2 * f)
  const side = n.slot.side
  const u = n.slot.u
  for (let it = 0; it < 4; it++) {
    // the path's own walls hold it on the cloth and in the lining's top; below, the net
    const fit = z < LINING_TOP ? netFit(n.r, R, z) : Infinity
    const a = Math.sign(s) * Math.min(Math.abs(s), fit)
    const lat = Math.min(want, Math.sqrt(Math.max(0, fit * fit - a * a)))
    pose.x = c.x + p.dir.x * a + u.x * side * lat
    pose.y = c.y + p.dir.y * a + u.y * side * lat
    // onto a ball below it would cut into: lifted until they touch
    let lift = z
    for (const b of n.below) {
      const h = Math.hypot(pose.x - b.x, pose.y - b.y)
      if (h < D) lift = Math.max(lift, b.z - R + Math.sqrt(D * D - h * h))
    }
    if (lift === z) break
    z = lift
  }
  pose.z = z
  return pose
}

/**
 * Lanes in a shallow cup (no longer used by the ball set: pool balls leave the hole for the ball return, snooker balls
 * pile up in the net, see `netSlot`): balls potted into one pocket in one stroke lie side by side, along the rail: the
 * first `s` to one side of the axis, the second `s` to the other, s = min(R, r − R − STACK_MARGIN) (it must still pass
 * the throat of radius r on its shifted axis; the first to the side away from the table's long axis). Where the throat
 * is wide enough (r ≥ 2R) they touch; a narrower one makes them overlap. From the third on they share the second's place.
 */
const STACK_MARGIN = 0.0005
const STACK_MAX = 1

/**
 * Where the n-th ball (0 = the first) potted into pocket `pk` in one stroke comes to rest: its axis `c` (shifted along
 * the rail), its rest height, and the pocket's inner radius less the shift (the wall clamp in `dropPose` measures from
 * `c`, so the ball stays inside the real bag).
 */
export function stackSlot(kind: GameKind | 'pool' | 'snooker', pk: { c: Vec2; r: number }, R: number, n: number): { c: Vec2; rest: number; radius: (z: number) => number } {
  const table = kind === 'snooker' ? 'snooker' : 'pool'
  const l = Math.hypot(pk.c.x, pk.c.y) || 1
  const shift = Math.max(0, Math.min(R, pk.r - R - STACK_MARGIN))
  // along the rail: perpendicular to the direction from the table centre to the pocket
  const u = { x: -pk.c.y / l, y: pk.c.x / l }
  // the first ball to the side away from the long axis (a corner: towards the long rail; measured: the tv camera sees a
  // ball in a far corner on 42 % / 36 % of its disc there, 24 % / 21 % on the other side), the second to the other
  const away = Math.sign(u.y * pk.c.y) || 1
  const side = Math.min(n, STACK_MAX) === 0 ? away : -away
  return {
    c: { x: pk.c.x + u.x * side * shift, y: pk.c.y + u.y * side * shift },
    rest: pocketRest(table, pk.r, R, shift),
    radius: (z) => pocketRadius(table, pk.r, z) - shift,
  }
}

/** Least gap between two balls resting in one snooker net (m): they touch, never intersect. */
export const NET_GAP = 0.0002

/**
 * How far (m, ≥ 0) from the axis of a snooker pocket of capture radius `r` the centre of a ball with its bottom at `z`
 * may be: its whole sphere inside the lining and the net (`pocketClear`; 0.5 mm steps, bisected to 10 µm).
 */
export function netFit(r: number, R: number, z: number): number {
  const zc = z + R
  if (!pocketClear('snooker', r, R, 0, zc)) return 0
  // walk out from the axis to the first contact with the wall (clear also holds outside the bag), then bisect
  let lo = 0
  while (lo < 2 * r && pocketClear('snooker', r, R, lo + 0.0005, zc)) lo += 0.0005
  let hi = lo + 0.0005
  while (hi - lo > 1e-5) {
    const m = (lo + hi) / 2
    if (pocketClear('snooker', r, R, m, zc)) lo = m
    else hi = m
  }
  return lo
}

/**
 * Where the n-th ball (0 = the bottom) lying in a snooker net comes to rest: the first at the bottom on the axis, the
 * next ones pile up on it, alternately to either side in the net's sag against its wall (pairs side by side, along
 * the rail: across the line into the pocket, so the pile shows from the side through the net), as low as the net and
 * every ball below let it: each centre at least 2R + NET_GAP from every other. `centre` = its centre (sim, z the centre
 * height), `rest` = the height of its bottom, `side` = +1 / −1 / 0 along `u` (the rail direction), `s` = its distance
 * from the axis. Null once the net is full (the ball's top would reach NET_TOP): such a ball is not shown. Cached per
 * pocket and count.
 */
export type NetSlot = { c: Vec2; centre: P3; rest: number; s: number; side: number; u: Vec2 }
const netCache = new Map<string, (NetSlot | null)[]>()
/** The highest a ball's top may lie in a net (m): below the lining's top, so it never sticks out of the throat. */
const NET_TOP = LINING_TOP - 0.002
export function netSlot(pk: { c: Vec2; r: number }, R: number, n: number): NetSlot | null {
  const key = `${pk.c.x},${pk.c.y},${pk.r},${R},${oldPocketsOn() ? 1 : 0}`
  let list = netCache.get(key)
  if (!list) netCache.set(key, (list = []))
  const l = Math.hypot(pk.c.x, pk.c.y) || 1
  const u = { x: -pk.c.y / l, y: pk.c.x / l }
  const away = Math.sign(u.y * pk.c.y) || 1
  while (list.length <= n) {
    const i = list.length
    if (i === 0) {
      const rest = pocketRest('snooker', pk.r, R, 0)
      list.push({ c: { ...pk.c }, centre: { x: pk.c.x, y: pk.c.y, z: rest + R }, rest, s: 0, side: 0, u })
      continue
    }
    const side = i % 2 === 1 ? away : -away
    const below = list as NetSlot[]
    if (list[i - 1] === null) {
      list.push(null)
      continue
    }
    let z = list[0]!.rest
    let slot: NetSlot | null = null
    for (; z + 2 * R <= NET_TOP; z += 0.0001) {
      const s = Math.min(netFit(pk.r, R, z), 2 * R)
      const c = { x: pk.c.x + u.x * side * s, y: pk.c.y + u.y * side * s }
      let ok = true
      for (const b of below) if (Math.hypot(c.x - b.centre.x, c.y - b.centre.y, z + R - b.centre.z) < 2 * R + NET_GAP) ok = false
      if (ok) {
        slot = { c, centre: { x: c.x, y: c.y, z: z + R }, rest: z, s, side, u }
        break
      }
    }
    list.push(slot!)
  }
  return list[n]!
}

/**
 * Pool: how much of a falling ball is still seen in the dark hole, from the height of its bottom `z`: 1 while its top
 * is above the leather's end, fading to 0 at `HOLE_SIGHT` (it sinks into the dark tube), 0 below.
 */
export function holeSight(z: number, R: number): number {
  const top = z + 2 * R
  const from = pocketBag('pool').bottom
  return Math.max(0, Math.min(1, (top - HOLE_SIGHT) / (from - HOLE_SIGHT)))
}

/** Pool: seconds after capture at which a ball on `p` drops out of sight (its top below `HOLE_SIGHT`). */
export function hideTime(p: DropPath): number {
  if (p.roll) return p.tEdge + rollTime(p.roll, p.roll.out)
  const z = HOLE_SIGHT - 2 * p.R
  return p.tEdge + Math.sqrt((2 * Math.max(0, p.z0 - z)) / G)
}

/** Pool: the light a ball rolling out on the chute still gets: 1 over the floor, 0 once it is behind the lining. */
export function chuteLight(r: NonNullable<DropPath['roll']>, s: number, R: number): number {
  const from = r.out - 2 * R
  return Math.max(0, Math.min(1, (r.out - s) / (r.out - from)))
}

/** A ball in the trough that has to move to another slot (one before it left the trough) rolls there in this time (s). */
export const SLIDE_TIME = 0.4

let noReturn = false
/** Debug only (`&noreturn=1`): potted pool balls stay hidden after the drop (the e2e check's broken variant). */
export function useNoReturn(on: boolean): void {
  noReturn = on
}

let flatNet = false
/** Debug only (`&flatnet=1`): every ball in a snooker net goes to its bottom slot (the e2e check's broken variant: they intersect). */
export function useFlatNet(on: boolean): void {
  flatNet = on
}

let oldFade = false
/** Debug only (`&oldfade=1`): a potted pool ball fades out in the hole as before sicht task 2 (the e2e check's broken variant). */
export function useOldFade(on: boolean): void {
  oldFade = on
}

/** A dull knock of a potted ball (the sound): against the back of the pocket or landing at the bottom; `soft` = in a net. */
export type Thud = { speed: number; soft: boolean }

/** A gap in snapshot time longer than this (s) is a jump (a skipped replay), not a frame (a frame steps at most MAX_DT 0.1 s). */
const JUMP = 0.25

const NO_THUDS: Thud[] = []
/** A ball tips into a pocket only once one still falling there has dropped this far below it (m). */
const CLEAR = 0.003

/** Longest time a ball that left the table stays in view (s), and the fade at the end of its flight. */
export const FLY_MAX = 1.5
export const FLY_FADE = 0.3
export type Flight = { x: number; y: number; z: number; vx: number; vy: number; vz: number }
/** A precomputed flight: positions every FLY_STEP seconds until it ends (`end`, s after leaving the table). */
export type FlightPath = { pts: Float64Array; end: number }
const FLY_STEP = 1 / 240

/**
 * The flight of a ball that left the table, from its last position and velocity: ballistic (exact per step under
 * constant gravity). `surface(x, y)` = height of whatever solid lies under the ball (cloth inside the cushion lines,
 * rail top over the rail, −Infinity elsewhere); the ball bounces on it (e 0.35) only if it came from above it in the
 * previous step — a low ball crossing the cushion line is not lifted onto the rail, it drops past it. The flight ends
 * when the ball's bottom is below `floor` or after FLY_MAX.
 */
export function flight(f: Flight, surface: (x: number, y: number) => number, floor: number): FlightPath {
  const out: number[] = [f.x, f.y, f.z]
  let { x, y, z, vx, vy, vz } = f
  let t = 0
  while (t < FLY_MAX && z >= floor) {
    const h = FLY_STEP
    const zPrev = z
    const sPrev = surface(x, y)
    x += vx * h
    y += vy * h
    z += vz * h - 0.5 * G * h * h
    vz -= G * h
    const s = surface(x, y)
    if (z < s && zPrev >= Math.max(s, sPrev) - 1e-9) {
      z = s
      vz = vz < -0.3 ? -vz * 0.35 : 0
      vx *= 0.85
      vy *= 0.85
    }
    t += h
    out.push(x, y, z)
  }
  return { pts: Float64Array.from(out), end: t }
}

/** Pose on a flight `t` seconds after leaving the table: interpolated, fading over the last FLY_FADE, then hidden. */
export function flyPose(p: FlightPath, t: number): Pose {
  const n = p.pts.length / 3 - 1
  const u = Math.min(Math.max(t, 0) / FLY_STEP, n)
  const i = Math.min(Math.floor(u), Math.max(0, n - 1))
  const k = n > 0 ? u - i : 0
  const at = (j: number, c: number) => p.pts[3 * j + c]!
  const lerp = (c: number) => at(i, c) + (at(Math.min(i + 1, n), c) - at(i, c)) * k
  const left = p.end - t
  return { x: lerp(0), y: lerp(1), z: lerp(2), opacity: Math.max(0, Math.min(1, left / FLY_FADE)), visible: t < p.end, shade: 1 }
}

/**
 * Opacity of the soft contact shadow under a resting ball. Alone (low: no shadow map) it carries the grounding; with
 * a shadow map the key light's own shadow lies under the ball too and the quad only adds the occlusion at the contact.
 */
export function contactStrength(q: Quality): number {
  return q === 'low' ? 0.85 : 0.55
}

/** Strength of the contact shadow for a ball whose bottom is `z` above the cloth: 1 on it, fading as it rises. */
export function shadowFade(z: number, R: number): number {
  if (z < -1e-6) return 0
  if (z <= 0) return 1
  return Math.exp(-z / (1.6 * R))
}

// ---------------------------------------------------------------------------------------------------------------
// The ball set
// ---------------------------------------------------------------------------------------------------------------

const SEGMENTS: Record<Quality, [number, number]> = { low: [24, 16], medium: [40, 28], high: [56, 40], ultra: [72, 48] }

type Phase = 'table' | 'drop' | 'fly' | 'ret' | 'gone'
/**
 * A ball in the pool ball return: `t` s since it set off, toward slot `slot`; `from` null = it came out of the hole (it
 * runs the trough from its entry, `returnPose`), else it rolls from `from` (a slot it held before) in SLIDE_TIME.
 */
type Ret = { t: number; slot: number; from: P3 | null; land?: { t: number; speed: number } }
type State = {
  id: number
  /** The return's list version (`BallSet.ver`) at which this potted ball had nothing left to do: settled in its slot, or hidden and unlisted. */
  idle: number
  mesh: THREE.Mesh
  mat: THREE.MeshPhysicalMaterial
  phase: Phase
  /** Last position seen on the table (sim space) and its snapshot time, for the entry velocity. */
  prev: { x: number; y: number; z: number; t: number } | null
  vel: { x: number; y: number; z: number }
  w: THREE.Vector3
  anim: number
  drop: DropPath | null
  /** The pocket of the running drop (pool: a second ball into it takes the lane beside it). */
  pocket: number
  fly: FlightPath | null
  ret: Ret | null
  look: BallLook
  /** The material's own colour (before the shade): the ball's colour, white once its numbered texture is painted. */
  base: THREE.Color
  /** The light the ball gets now (0–1): `Pose.shade`, applied to colour, specular and clearcoat. */
  shade: number
}

const SHADOW_VERT = /* glsl */ `
attribute float aFade;
varying vec2 vUv;
varying float vFade;
void main() {
  vUv = uv * 2.0 - 1.0;
  vFade = aFade;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}`
// a dark core where the ball touches plus a wide soft penumbra (ambient occlusion of a sphere on a plane)
const SHADOW_FRAG = /* glsl */ `
varying vec2 vUv;
varying float vFade;
uniform float uStrength;
void main() {
  float r2 = dot(vUv, vUv);
  float a = min(0.95, 0.8 * exp(-r2 * 3.3) + 0.3 * exp(-r2 * 25.0));
  a *= 1.0 - smoothstep(0.8, 1.0, sqrt(r2));
  gl_FragColor = vec4(0.0, 0.0, 0.0, a * vFade * uStrength);
}`

/**
 * Paint one texture per idle period (or animation frame where there is no idle callback) until none is waiting.
 * Outside a browser (tests) nothing is scheduled; call `paintNext` directly.
 */
function defaultSchedule(paint: () => boolean): void {
  const g = globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; requestAnimationFrame?: (cb: () => void) => number }
  // with a timeout: a busy main thread (a slow device, an uncapped frame rate) has no idle periods, and a level change
  // waits for the numbers
  const next = g.requestIdleCallback ? (cb: () => void) => g.requestIdleCallback!(cb, { timeout: 250 }) : g.requestAnimationFrame ? (cb: () => void) => g.requestAnimationFrame!(cb) : null
  if (!next) return
  const run = () => {
    if (paint()) next(run)
  }
  next(run)
}

/** Deterministic start orientation per id, so the numbers face different ways (and the screenshots repeat). */
function startOrientation(id: number): THREE.Quaternion {
  let s = (id * 2654435761 + 12345) >>> 0
  const r = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * Math.PI * 2, r() * Math.PI * 2, r() * Math.PI * 2))
}

/**
 * All balls of a table: one mesh per ball (shared sphere geometry, own physically based material with clearcoat:
 * phenolic resin under lacquer), one instanced mesh of soft contact shadows on the cloth. `update` places the balls
 * from a snapshot, integrates their orientation from the interpolated spin and animates potting (rolling into the
 * pocket and sinking) and balls leaving the table (flying on, bouncing off the rail, gone below the floor).
 *
 * Materials are created `transparent` from the start (never switched later: that would need a program rebuild, a
 * flip without it is a silent no-op), so `opacity` alone drives the fades. Numbered textures are painted lazily, one
 * per call of `paintNext` (scheduled per idle callback / animation frame in the browser): until then a ball shows its
 * plain colour through a shared 1×1 white placeholder map, so swapping in the real map needs no shader rebuild.
 */
export class BallSet {
  readonly group = new THREE.Group()
  private readonly states = new Map<number, State>()
  private readonly order: number[] = []
  private readonly geometry: THREE.SphereGeometry
  private readonly shadows: THREE.InstancedMesh
  private readonly fade: THREE.InstancedBufferAttribute
  private readonly holes = new Map<number, Vec2[]>()
  /**
   * Snooker: the balls lying in each pocket's net, bottom first (`netSlot` order). Kept across strokes and replays: a
   * reset only marks it for `reconcile` with the next snapshot (balls no longer potted leave, the others keep their order).
   */
  private nets: number[][] = []
  /** The next snapshot is the first after a reset: the nets are reconciled with it. */
  private fresh = true
  /** Pool: the ball return at the head end (null on snooker). */
  private readonly trough: Trough | null
  /** The ids `setReturn` was given (the balls in the return when the playback started, or now at rest). */
  private given: number[] = []
  /** `given` less the balls that fell again since (they go to the end): the first slots. */
  private base: number[] = []
  /** Balls that came out of a hole since the last reset and are not in `base`: the slots after it. */
  private appended: number[] = []
  /** Per ball id: potted in the snapshot being shown (the slots count only these). */
  private potted: boolean[] = []
  /** Bumped whenever a ball's slot may change (the list, a ball falling again or coming out, a potted flag): a resting ball whose `idle` equals it is skipped. */
  private ver = 0
  /** Balls that set off into the trough since `takeStarts` (the sound's roll). */
  private starts = 0
  /** Knocks of potted balls since `takeThuds` (the sound's drop thud). */
  private thuds: Thud[] = []
  /** `prefers-reduced-motion`: a ball is in its slot at once. */
  reduced = false
  private lastT = -Infinity
  private readonly m = new THREE.Matrix4()
  private readonly placeholder: THREE.DataTexture
  private readonly pending: number[] = []
  private readonly painted: THREE.Texture[] = []
  private disposed = false
  /** Main-thread time spent painting textures so far (ms), for measurements. */
  paintMs = 0

  constructor(
    kind: GameKind,
    private readonly R: number,
    private readonly q: Quality,
    private readonly table: Table,
    private readonly makeTexture: (look: BallLook, q: Quality) => THREE.Texture | null = ballTexture,
    schedule: ((paint: () => boolean) => void) | null = defaultSchedule,
  ) {
    this.placeholder = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat)
    this.placeholder.colorSpace = THREE.SRGBColorSpace
    this.placeholder.needsUpdate = true
    this.trough = table.kind === 'pool' ? troughFor(table, R) : null
    const [ws, hs] = SEGMENTS[q]
    this.geometry = new THREE.SphereGeometry(R, ws, hs)
    const n = kind === 'snooker' ? 22 : 16
    for (let id = 0; id < n; id++) {
      const look = ballLook(kind, id)
      const numbered = look.number !== null
      if (numbered) this.pending.push(id)
      const mat = new THREE.MeshPhysicalMaterial({
        color: look.color,
        map: numbered ? this.placeholder : null,
        transparent: true,
        opacity: 1,
        roughness: 0.12,
        metalness: 0,
        clearcoat: 1,
        clearcoatRoughness: 0.043,
        ior: 1.55,
        envMapIntensity: 0.8,
        specularIntensity: 1,
      })
      const mesh = new THREE.Mesh(this.geometry, mat)
      mesh.name = `ball-${id}`
      mesh.castShadow = q !== 'low'
      mesh.receiveShadow = q !== 'low'
      mesh.quaternion.copy(startOrientation(id))
      mesh.visible = false
      mesh.userData.shade = 1
      this.group.add(mesh)
      this.order.push(id)
      this.states.set(id, { id, idle: -1, mesh, mat, phase: 'gone', prev: null, vel: { x: 0, y: 0, z: 0 }, w: new THREE.Vector3(), anim: 0, drop: null, pocket: -1, fly: null, ret: null, look, base: new THREE.Color(look.color), shade: 1 })
    }
    const quad = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
    this.fade = new THREE.InstancedBufferAttribute(new Float32Array(n), 1)
    quad.setAttribute('aFade', this.fade)
    const smat = new THREE.ShaderMaterial({
      vertexShader: SHADOW_VERT,
      fragmentShader: SHADOW_FRAG,
      uniforms: { uStrength: { value: contactStrength(q) } },
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    })
    this.shadows = new THREE.InstancedMesh(quad, smat, n)
    this.shadows.name = 'ball-shadows'
    this.shadows.frustumCulled = false
    this.shadows.renderOrder = 1
    for (let i = 0; i < n; i++) this.shadows.setMatrixAt(i, this.m.makeScale(0, 0, 0))
    this.group.add(this.shadows)
    if (schedule && this.pending.length) schedule(() => this.paintNext())
  }

  /**
   * Paints the next waiting ball texture and puts it on the ball; returns whether more are waiting. Does nothing
   * after `dispose`.
   */
  paintNext(): boolean {
    if (this.disposed) return false
    const id = this.pending.shift()
    if (id === undefined) return false
    const st = this.states.get(id)!
    const t0 = performance.now()
    const tex = this.makeTexture(st.look, this.q)
    this.paintMs += performance.now() - t0
    if (tex) {
      this.painted.push(tex)
      st.mat.map = tex
      st.base.set(0xfffdf8)
      this.applyShade(st, st.shade)
    }
    return this.pending.length > 0
  }

  /** Number of numbered balls still showing their placeholder. */
  get unpainted(): number {
    return this.pending.length
  }

  /** The mesh of ball `id` (tests and debugging). */
  mesh(id: number): THREE.Mesh | undefined {
    return this.states.get(id)?.mesh
  }

  /**
   * Takes over the state of the set it replaces (a level swap, a rebuild after a lost context): every ball's
   * orientation, pose and running animation (drop into a pocket, flight off the table), so the numbers do not jump
   * back to their start orientation and a falling ball goes on falling. Reads only plain data, so `from` may already
   * be disposed. The drop and flight paths are immutable and shared.
   */
  carry(from: BallSet): void {
    this.lastT = from.lastT
    this.nets = from.nets.map((n) => [...n])
    this.fresh = from.fresh
    this.given = [...from.given]
    this.base = [...from.base]
    this.appended = [...from.appended]
    this.potted = [...from.potted]
    this.reduced = from.reduced
    for (const [id, st] of this.states) {
      const o = from.states.get(id)
      if (!o) continue
      st.mesh.quaternion.copy(o.mesh.quaternion)
      st.mesh.position.copy(o.mesh.position)
      st.mesh.visible = o.mesh.visible
      st.mat.opacity = o.mat.opacity
      this.applyShade(st, o.shade)
      st.phase = o.phase
      st.prev = o.prev && { ...o.prev }
      st.vel = { ...o.vel }
      st.w.copy(o.w)
      st.anim = o.anim
      st.drop = o.drop
      st.pocket = o.pocket
      st.fly = o.fly
      st.ret = o.ret && { ...o.ret }
      st.idle = -1
    }
  }

  /**
   * Pool: the balls lying in the ball return (slots 0..n−1 in this order) while their snapshot says potted — at the
   * start of a playback the list before the stroke, at rest the list now. A ball potted during the playback and not in
   * it gets the next free slot when it drops out of sight. Setting the same list again changes nothing. Snooker: no-op.
   */
  setReturn(ids: readonly number[]): void {
    if (!this.trough || noReturn) return
    if (ids.length === this.given.length) {
      let same = true
      for (let i = 0; i < ids.length && same; i++) same = ids[i] === this.given[i]
      if (same) return
    }
    this.given = [...ids]
    this.base = [...ids]
    this.appended = []
    this.ver++
  }

  /** The ids shown in the ball return, in slot order (debug). */
  get returned(): number[] {
    const out: number[] = []
    // base and appended never share an id (a ball falling again leaves both; one coming out joins appended only if
    // neither lists it; setReturn empties appended), so no duplicate check is needed
    const add = (id: number) => {
      const st = this.states.get(id)
      if (st && st.phase === 'ret' && st.mesh.visible) out.push(id)
    }
    for (const id of this.base) add(id)
    for (const id of this.appended) add(id)
    return out
  }

  /** How many balls set off into the trough since the last call (each gets a quiet roll). */
  takeStarts(): number {
    const n = this.starts
    this.starts = 0
    return n
  }

  /** The drop knocks (a wall hit, a landing) reached since the last call, on the playback's clock (empty: none). */
  takeThuds(): Thud[] {
    if (!this.thuds.length) return NO_THUDS
    const t = this.thuds
    this.thuds = []
    return t
  }

  /** Slot of ball `id` in the return: its place among the listed balls potted now; -1 if it is not listed. */
  private slotOf(id: number): number {
    let k = 0
    for (const x of this.base) {
      if (x === id) return k
      if (this.potted[x]) k++
    }
    for (const x of this.appended) {
      if (x === id) return k
      if (this.potted[x]) k++
    }
    return -1
  }

  /** Forget all animation state: the next snapshot is shown as it is (a potted ball is simply hidden). */
  reset(): void {
    this.lastT = -Infinity
    this.fresh = true
    this.base = [...this.given]
    this.appended = []
    this.ver++
    for (const s of this.states.values()) {
      s.phase = 'gone'
      s.prev = null
      s.drop = null
      s.fly = null
      s.ret = null
      s.w.set(0, 0, 0)
    }
  }

  /** Shows snapshot `s`; `dt` = time since the last frame (s), drives spin and the pot/off-table animations. */
  update(s: Snapshot, dt: number): void {
    // time moved back: a new shot or a looped playback, nothing carries over
    if (s.t < this.lastT - 1e-9) this.reset()
    for (const b of s.balls)
      if (this.potted[b.id] !== b.potted) {
        this.potted[b.id] = b.potted
        this.ver++
      }
    if (this.fresh) {
      this.fresh = false
      if (!this.trough) this.reconcile(s)
    }
    for (const b of s.balls) {
      const st = this.states.get(b.id)
      if (st) this.updateBall(st, b, s.t, dt)
    }
    if (!this.trough) this.holdBack()
    this.lastT = s.t
    for (let i = 0; i < this.order.length; i++) {
      const st = this.states.get(this.order[i]!)!
      const p = st.mesh.position
      const z = p.y - this.R // ball bottom above the cloth
      const tray = st.phase === 'ret' && st.mesh.visible && this.trough
      const f = tray ? 1 : st.mesh.visible ? shadowFade(z, this.R) : 0
      this.fade.setX(i, f)
      const size = 4 * this.R * (1 + Math.max(0, z) / (2 * this.R))
      this.m.makeScale(f > 0 ? size : 0, 1, f > 0 ? size : 0).setPosition(p.x, 0.0006, p.z)
      if (tray) {
        // Fit the patch between the boards and follow the grade in Three's +Z direction.
        const span = 2.55 * this.R
        const end = tray.slots[0]!
        const grade = (tray.entry.z - end.z) / (end.y - tray.entry.y)
        this.m.makeScale(span, 1, span).setPosition(p.x, z + 0.0006, p.z)
        this.m.elements[9] = grade * span
      }
      this.shadows.setMatrixAt(i, this.m)
    }
    this.fade.needsUpdate = true
    this.shadows.instanceMatrix.needsUpdate = true
  }

  private updateBall(st: State, b: BallSnap, t: number, dt: number): void {
    if (!b.potted) {
      if (!this.trough && st.phase === 'drop') this.leaveNet(st.id)
      if (st.prev && t - st.prev.t > 1e-6) {
        const h = t - st.prev.t
        st.vel = { x: (b.x - st.prev.x) / h, y: (b.y - st.prev.y) / h, z: (b.z - st.prev.z) / h }
      }
      st.prev = { x: b.x, y: b.y, z: b.z, t }
      st.phase = 'table'
      st.w.copy(simOmegaToThree({ x: b.wx, y: b.wy, z: b.wz }))
      integrateSpin(st.mesh.quaternion, st.w, dt)
      this.show(st, { x: b.x, y: b.y, z: b.z, opacity: 1, visible: true, shade: 1 })
      return
    }
    // potted and nothing changed since it came to rest in its slot (or was hidden, unlisted): nothing to do
    if ((st.phase === 'ret' || st.phase === 'gone') && st.idle === this.ver) return
    if (st.phase === 'table') {
      // potted since the last frame: from its capture position, with the velocity it came in with
      if (st.prev && t - st.prev.t > 1e-6) {
        const h = t - st.prev.t
        st.vel = { x: (b.x - st.prev.x) / h, y: (b.y - st.prev.y) / h, z: (b.z - st.prev.z) / h }
      }
      // seen potted with no time passed since it was on the table: a ball-in-hand preview withdrawn at rest — the ball
      // is in the hand, not in a pocket: hidden. After a jump in time (a replay skipped to the rest): no animation, the
      // ball is where it ended (in the bag, or gone)
      const gap = st.prev ? t - st.prev.t : 0
      if (gap < 1e-6) {
        // (pool: back in the hand = back in the ball return, where a listed ball lies)
        st.phase = 'gone'
        this.toReturn(st, b, dt)
        return
      }
      st.anim = gap > JUMP ? Infinity : 0
      if (b.out) {
        st.phase = 'fly'
        st.fly = flight({ x: b.x, y: b.y, z: b.z, vx: st.vel.x, vy: st.vel.y, vz: st.vel.z }, this.surface, tableDims(this.table).floor)
      } else if (this.trough) {
        // pool: into the deep hole on its axis; a ball that falls again (the cue ball placed and potted once more)
        // gives up its old slot, it goes to the end when it comes out
        st.phase = 'drop'
        const k = this.nearestPocket(b)
        const pk = this.table.pockets[k]!
        this.base = this.base.filter((x) => x !== b.id)
        this.appended = this.appended.filter((x) => x !== b.id)
        this.ver++
        st.drop = this.dropFor(st, b, k, pk.c, (z) => pocketRadius('pool', pk.r, z), pocketRest('pool', pk.r, this.R), true)
      } else {
        st.phase = 'drop'
        const k = this.nearestPocket(b)
        const pk = this.table.pockets[k]!
        // onto the pile in this pocket's net (balls from earlier strokes included): the next slot (netSlot)
        const net = (this.nets[k] ??= [])
        this.leaveNet(b.id)
        net.push(b.id)
        st.drop = this.netDrop(st, b, k, net.length - 1)
        if (!st.drop) {
          // the net is full: not shown
          st.phase = 'gone'
          this.show(st, { x: b.x, y: b.y, z: b.z, opacity: 0, visible: false, shade: 1 })
          return
        }
      }
    } else {
      const a0 = st.anim
      st.anim += dt
      // the knocks the drop passed this frame (a jump in time has none: anim is Infinity from the start)
      const d = st.phase === 'drop' ? st.drop : null
      if (d && Number.isFinite(st.anim)) {
        if (d.wallHit && a0 < d.wallHit.t && st.anim >= d.wallHit.t) this.thuds.push({ speed: d.wallHit.speed, soft: false })
        if (d.land && !this.trough && a0 < d.land.t && st.anim >= d.land.t) this.thuds.push({ speed: d.land.speed, soft: true })
      }
    }
    if (st.phase === 'drop' && st.drop && this.trough) {
      const tHide = hideTime(st.drop)
      if (st.anim >= tHide) {
        // out of sight in the hole: it comes back in the ball return (unless `&noreturn=1`)
        st.phase = 'gone'
        const drop = st.drop
        st.drop = null
        if (!noReturn) {
          if (!this.base.includes(b.id) && !this.appended.includes(b.id)) {
            this.appended.push(b.id)
            this.ver++
          }
          const slot = this.slotOf(b.id)
          st.phase = 'ret'
          // Meter closely spaced pots through the hood one diameter apart.
          let start = st.anim - tHide
          if (!this.reduced && Number.isFinite(start)) {
            for (const other of this.states.values()) {
              if (other.phase === 'ret' && other.ret && other !== st && other.ret.from === null)
                start = Math.min(start, other.ret.t - (2 * this.R + 0.004) / ENTRY_SPEED)
            }
          }
          st.ret = { t: start, slot, from: null }
          // it lands at the bottom of the hole out of sight (heard, on the playback's clock)
          const land = drop.land
          if (land && Number.isFinite(st.anim) && !this.reduced) st.ret.land = { t: land.t - tHide, speed: land.speed }
          if (!this.reduced && st.ret.t < RETURN_TIME) this.starts++
          st.w.set(0, 0, 0)
          this.showReturn(st, 0)
        } else this.show(st, { x: b.x, y: b.y, z: b.z, opacity: 0, visible: false, shade: 1 })
        return
      }
      const pose = dropPose(st.drop, st.anim)
      if (oldFade) {
        pose.opacity = pose.shade
        pose.shade = 1
      }
      st.w.multiplyScalar(Math.exp(-3 * dt))
      integrateSpin(st.mesh.quaternion, st.w, dt)
      this.show(st, pose)
    } else if (st.phase === 'drop' && st.drop) {
      const pose = dropPose(st.drop, st.anim)
      st.w.multiplyScalar(Math.exp(-3 * dt))
      integrateSpin(st.mesh.quaternion, st.w, dt)
      this.show(st, pose)
    } else if (st.phase === 'fly' && st.fly) {
      const pose = flyPose(st.fly, st.anim)
      integrateSpin(st.mesh.quaternion, st.w, dt)
      this.show(st, pose)
      if (!pose.visible) st.phase = 'gone'
    } else if (st.phase === 'ret') this.showReturn(st, dt, b)
    else this.toReturn(st, b, dt)
  }

  /** A potted ball with nothing running: in its slot if the return lists it (a reload, a re-rack, at rest), else hidden. */
  private toReturn(st: State, b: BallSnap, dt: number): void {
    if (this.trough && this.slotOf(b.id) >= 0) {
      st.phase = 'ret'
      st.ret = { t: Infinity, slot: this.slotOf(b.id), from: null }
      this.showReturn(st, dt, b)
    } else {
      this.show(st, { x: b.x, y: b.y, z: b.z, opacity: 0, visible: false, shade: 1 })
      st.idle = this.ver
    }
  }

  /**
   * A ball in the ball return, moved on by `dt`: from the trough's entry to its slot (`returnPose`), or from a slot it
   * held to a new one when a ball before it left the trough. It rolls (spins with its way). Not listed any more: hidden.
   */
  private showReturn(st: State, dt: number, b?: BallSnap): void {
    const tr = this.trough!
    const slot = this.slotOf(st.id)
    const r = st.ret!
    if (slot < 0) {
      st.phase = 'gone'
      st.ret = null
      if (b) this.show(st, { x: b.x, y: b.y, z: b.z, opacity: 0, visible: false, shade: 1 })
      else st.mesh.visible = false
      st.idle = this.ver
      return
    }
    const at = Math.min(slot, tr.slots.length - 1)
    r.t += dt
    if (r.t < 0 && !this.reduced) {
      st.mesh.visible = false
      return
    }
    if (r.land && r.t >= r.land.t) {
      this.thuds.push({ speed: r.land.speed, soft: false })
      r.land = undefined
    }
    if (slot !== r.slot) {
      // a ball before it left the trough (or the order changed): it rolls on from where it is
      r.from = r.t === Infinity || !st.mesh.visible ? null : this.simPos(st)
      if (r.from) r.t = 0
      r.slot = slot
    }
    let x: number, y: number, z: number
    let settled: boolean
    let spinDistance: number | undefined
    if (r.from === null) {
      const p = returnPose(tr, at, r.t, this.reduced)
      x = p.x
      y = p.y
      z = p.z
      settled = p.done
      if (dt > 0 && !this.reduced && Number.isFinite(r.t)) {
        const before = r.t - dt
        if (before < p.hit && r.t >= p.hit) this.thuds.push({ speed: p.impact, soft: false })
        // During the short sliding rebound the ball still has forward spin.
        const travel = (time: number) => {
          if (time <= p.hit) return returnPose(tr, at, time, false).roll
          const u = Math.min(0.08, time - p.hit)
          return Math.hypot(s.y - tr.entry.y, s.z - tr.entry.z) + p.impact * u * (1 - u / 0.16)
        }
        const s = tr.slots[at]!
        spinDistance = travel(r.t) - travel(before)
      }
    } else {
      const s = tr.slots[at]!
      const u = this.reduced ? 1 : Math.min(1, r.t / SLIDE_TIME)
      settled = u >= 1
      const f = 1 - (1 - u) * (1 - u)
      x = r.from.x + (s.x - r.from.x) * f
      y = r.from.y + (s.y - r.from.y) * f
      z = r.from.z + (s.z - r.from.z) * f
    }
    // rolling without slipping on the trough floor: ω = ẑ × v / R (three: (−v_y, 0, −v_x) / R)
    if (dt > 0 && st.mesh.visible) {
      const p = this.simPos(st)
      const vx = (x - p.x) / dt
      const vy = (spinDistance ?? (y - p.y)) / dt
      st.w.set(-vy / this.R, 0, -vx / this.R)
      integrateSpin(st.mesh.quaternion, st.w, dt)
    }
    // The hood shades the emerging ball over roughly one diameter.
    const light = THREE.MathUtils.smoothstep(y - tr.entry.y, 0, 2 * this.R)
    this.show(st, { x, y, z, opacity: 1, visible: true, shade: oldFade ? 1 : 0.36 + 0.64 * light })
    if (settled) st.idle = this.ver
  }

  /** Where ball mesh `st` is now, in sim space (centre x, y; bottom z). */
  private simPos(st: State): P3 {
    const p = st.mesh.position
    return { x: p.x, y: -p.z, z: p.y - this.R }
  }

  private show(st: State, p: Pose): void {
    st.mesh.visible = p.visible
    if (!p.visible) return
    st.mesh.position.copy(toThree({ x: p.x, y: p.y }, p.z, this.R))
    st.mat.opacity = p.opacity
    if (p.shade !== st.shade) this.applyShade(st, p.shade)
  }

  /**
   * The light ball `st` gets (0–1): its colour, specular and clearcoat scaled — a ball deep in a dark hole shows
   * neither colour nor highlights. Values only, never a switch that rebuilds the program (clearcoat stays above 0).
   */
  private applyShade(st: State, k: number): void {
    st.shade = k
    st.mesh.userData.shade = k
    shadeMaterial(st.mat, st.base, k)
  }

  /**
   * Snooker: a ball still on the cloth or at the lip of a pocket (its bottom above the lining's top) is held back
   * towards the table by a ball before it in the same pocket that is still in its way (a fast one bouncing back off the
   * back of the pocket under the lip): moved back along its path's line until the two touch (centres 2R + NET_GAP).
   * As the other falls away it rolls on, continuously.
   */
  private holdBack(): void {
    const D = 2 * this.R + NET_GAP
    for (const net of this.nets) {
      if (!net || net.length < 2) continue
      for (let j = 1; j < net.length; j++) {
        const a = this.states.get(net[j]!)
        if (!a || a.phase !== 'drop' || !a.drop || !a.mesh.visible) continue
        const p = this.simPos(a)
        if (p.z < LINING_TOP) continue
        const d = a.drop.dir
        let moved = false
        for (let i = 0; i < j; i++) {
          const o = this.states.get(net[i]!)
          if (!o || o.phase !== 'drop' || !o.mesh.visible) continue
          const q = this.simPos(o)
          const wx = p.x - q.x
          const wy = p.y - q.y
          const wz = p.z - q.z
          const w2 = wx * wx + wy * wy + wz * wz
          if (w2 >= D * D) continue
          const wd = wx * d.x + wy * d.y
          const x = wd + Math.sqrt(Math.max(0, wd * wd - w2 + D * D))
          p.x -= x * d.x
          p.y -= x * d.y
          moved = true
        }
        if (moved) a.mesh.position.copy(toThree({ x: p.x, y: p.y }, p.z, this.R))
      }
    }
  }

  /**
   * Snooker: the drop of ball `st` (captured at `b`) into the net of pocket `k`, to slot `n` (null: the net is full),
   * falling onto the balls in the slots below it.
   */
  private netDrop(st: State, b: Pick<BallSnap, 'x' | 'y' | 'z'>, k: number, n: number): DropPath | null {
    const pk = this.table.pockets[k]!
    if (flatNet) n = 0
    const slot = netSlot(pk, this.R, n)
    if (!slot) return null
    const below: P3[] = []
    for (let i = 0; i < n; i++) below.push(netSlot(pk, this.R, i)!.centre)
    return this.dropFor(st, b, k, pk.c, (z) => pocketRadius('snooker', pk.r, z), slot.rest, false, { slot, r: pk.r, below })
  }

  /** Snooker: ball `id` leaves its net (respotted, in the hand, a replay before its pot); the balls above it sink. */
  private leaveNet(id: number): void {
    for (let k = 0; k < this.nets.length; k++) {
      const net = this.nets[k]
      const i = net ? net.indexOf(id) : -1
      if (!net || i < 0) continue
      net.splice(i, 1)
      for (let j = i; j < net.length; j++) this.settleInNet(net[j]!, k, j)
    }
  }

  /** Snooker: ball `id` lies still in slot `n` of pocket `k`'s net (no animation: a reconcile, a ball below it left). */
  private settleInNet(id: number, k: number, n: number, at?: Vec2): void {
    const st = this.states.get(id)
    if (!st) return
    const p = at ?? st.drop?.p0 ?? this.table.pockets[k]!.c
    const drop = this.netDrop(st, { x: p.x, y: p.y, z: 0 }, k, n)
    st.prev = null
    if (!drop) {
      st.phase = 'gone'
      st.drop = null
      st.mesh.visible = false
      return
    }
    st.phase = 'drop'
    st.drop = drop
    st.anim = Infinity
    this.show(st, dropPose(drop, Infinity))
  }

  /**
   * Snooker, the first snapshot after a reset (a new stroke's playback, a replay, a reload, a new game): the nets hold
   * the balls potted in it — each lying in a pocket's capture circle, not the cue ball (in the hand) — in the order they
   * had (new ones after them, by id); every one shown at rest in its slot.
   */
  private reconcile(s: Snapshot): void {
    const where = new Map<number, number>()
    const at = new Map<number, Vec2>()
    for (const b of s.balls) {
      if (!b.potted || b.out || b.id === 0) continue
      const k = this.table.pockets.findIndex((p) => Math.hypot(b.x - p.c.x, b.y - p.c.y) < p.r + 1e-6)
      if (k >= 0) {
        where.set(b.id, k)
        at.set(b.id, b)
      }
    }
    this.nets = this.table.pockets.map((_, k) => (this.nets[k] ?? []).filter((id) => where.get(id) === k))
    const known = new Set(this.nets.flat())
    for (const id of [...where.keys()].sort((a, b) => a - b)) if (!known.has(id)) this.nets[where.get(id)!]!.push(id)
    this.nets.forEach((net, k) => net.forEach((id, n) => this.settleInNet(id, k, n, at.get(id))))
  }

  /**
   * The drop of ball `st` (captured at `b`) into pocket `k`, along the line to `c`. Another ball still falling in that
   * pocket: this one waits on the edge until the other's top is `CLEAR` below its own bottom, so the two never pass
   * through each other — the second ball is held back by the first, as on a real table. Into a snooker net (`net`) it
   * also waits until the other lies still in its slot when it comes down to that ball's top. (A ball resting in the net
   * already: no wait.)
   */
  private dropFor(st: State, b: Pick<BallSnap, 'x' | 'y' | 'z'>, k: number, c: Vec2, radius: (z: number) => number, rest: number, dark: boolean, net?: NetFall): DropPath {
    const opts = { dark, incoming: st.vel, leather: pocketBag(this.table.kind).bottom, ...(net ? { net } : {}) }
    const v = Math.hypot(st.vel.x, st.vel.y)
    const z0 = Math.max(0, b.z)
    const free = dropPath({ x: b.x, y: b.y }, z0, v, c, this.hole(k), this.R, radius, rest, opts)
    st.pocket = k
    let clear = 0
    for (const o of this.states.values()) {
      const d = o.drop
      if (o === st || o.phase !== 'drop' || !d || o.pocket !== k || !Number.isFinite(o.anim)) continue
      // when the other ball's top is CLEAR below this one's bottom (its own clock, then from now)
      const below = d.z0 - (z0 - 2 * this.R - CLEAR)
      clear = Math.max(clear, d.tEdge + Math.sqrt((2 * Math.max(0, below)) / G) - o.anim)
      // a snooker net: the other ball lies still in its slot before this one comes down to its top (it falls onto a
      // ball at rest, never onto one still rolling to its place in the sag)
      if (net && d.net) clear = Math.max(clear, dropEnd(d) - o.anim - Math.sqrt((2 * Math.max(0, z0 - (d.rest + 2 * this.R))) / G))
      // pool: the other ball has rolled out of the hole (under the rail) before this one lands on the chute's floor
      if (d.roll) clear = Math.max(clear, hideTime(d) - o.anim - Math.sqrt((2 * Math.max(0, z0 - rest)) / G))
    }
    return clear > free.tEdge ? dropPath({ x: b.x, y: b.y }, z0, v, c, this.hole(k), this.R, radius, rest, { ...opts, wait: clear - free.tEdge }) : free
  }

  private nearestPocket(p: Vec2): number {
    let best = 0
    let bd = Infinity
    this.table.pockets.forEach((k, i) => {
      const d = Math.hypot(k.c.x - p.x, k.c.y - p.y)
      if (d < bd) {
        bd = d
        best = i
      }
    })
    return best
  }

  private hole(k: number): Vec2[] {
    let h = this.holes.get(k)
    if (!h) {
      h = dropHole(this.table, tableSides(this.table), k, detail(this.q).arc)
      this.holes.set(k, h)
    }
    return h
  }

  /** Solid surface below an off-table ball's bottom: cloth inside the cushion lines, rail top over the rail, else none. */
  private readonly surface = (x: number, y: number): number => {
    const hx = this.table.length / 2
    const hy = this.table.width / 2
    const rail = tableDims(this.table).rail
    if (Math.abs(x) < hx && Math.abs(y) < hy) return 0
    if (Math.abs(x) < hx + rail && Math.abs(y) < hy + rail) return this.table.railH
    return -Infinity
  }

  /** Frees the shared geometry, every material and texture, and the shadow mesh. */
  dispose(): void {
    this.disposed = true
    this.geometry.dispose()
    for (const s of this.states.values()) s.mat.dispose()
    for (const t of this.painted) t.dispose()
    this.placeholder.dispose()
    this.shadows.geometry.dispose()
    ;(this.shadows.material as THREE.Material).dispose()
    this.shadows.dispose()
  }
}
