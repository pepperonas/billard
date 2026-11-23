import * as THREE from 'three'
import type { GameKind } from '../../../shared/game/index.ts'
import type { Table, Vec2 } from '../../../shared/sim/index.ts'
import type { BallSnap, Snapshot } from '../playback.ts'
import { ballTexture, type BallLook } from './balltex.ts'
import { toThree } from './coords.ts'
import type { Quality } from './quality.ts'
import { detail } from './table.ts'
import { RETURN_TIME, returnPose, troughFor, type Trough } from './ball-return.ts'
import { HOLE_SIGHT, dropHole, insidePolygon, pocketBag, pocketRadius, pocketRest, tableDims, tableSides, type P3 } from './table-geom.ts'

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

/** A ball creeping into the pocket still gets there briskly (m/s). */
const MIN_POT_SPEED = 0.6

/**
 * The way of a potted ball. `radius(z)` = inner radius of the pocket at height z (pocketRadius), `rest` = the height
 * of its bottom when it lies in the bag (pocketRest).
 */
export type DropPath = { p0: Vec2; z0: number; dir: Vec2; dist: number; speed: number; tEdge: number; R: number; radius: (z: number) => number; rest: number }

/**
 * The way of a potted ball: from the capture point straight towards the pocket centre `c` (never beyond), at its entry
 * speed (at least MIN_POT_SPEED); it stays at its height until its centre is over the drop hole (`tEdge`), then falls
 * freely (see the capture contract in table-geom.ts: on middle pockets capture happens up to ~4 cm before the hole) and
 * comes to rest in the bag at `rest`.
 */
export function dropPath(p0: Vec2, z0: number, speed: number, c: Vec2, hole: Vec2[], R: number, radius: (z: number) => number, rest: number): DropPath {
  const dx = c.x - p0.x
  const dy = c.y - p0.y
  const dist = Math.hypot(dx, dy)
  const dir = dist > 0 ? { x: dx / dist, y: dy / dist } : { x: 0, y: 0 }
  const v = Math.max(speed, MIN_POT_SPEED)
  let edge = dist
  const step = 0.0005
  for (let d = 0; d < dist; d += step)
    if (insidePolygon({ x: p0.x + dir.x * d, y: p0.y + dir.y * d }, hole)) {
      edge = d
      break
    }
  return { p0, z0, dir, dist, speed: v, tEdge: edge / v, R, radius, rest: Math.min(rest, z0) }
}

/** Time of the free fall from the hole edge to the bag: √(2·depth/g) (pool ~0.11 s, snooker ~0.10 s). */
export function fallTime(p: DropPath): number {
  return Math.sqrt((2 * (p.z0 - p.rest)) / G)
}

export type Pose = { x: number; y: number; z: number; opacity: number; visible: boolean }

/**
 * Pose `t` seconds after capture: rolling to the hole, then falling freely under gravity into the bag, where it stays
 * (visible, no fade). On the way down the ball is held inside the pocket: its distance from the axis never exceeds
 * what the lining or the bag leaves at any height the ball covers (it slides down the wall, it never pokes through).
 */
export function dropPose(p: DropPath, t: number): Pose {
  const d = Math.min(p.speed * t, p.dist)
  let off = p.dist - d
  const tau = t - p.tEdge
  const z = tau <= 0 ? p.z0 : Math.max(p.rest, p.z0 - 0.5 * G * tau * tau)
  if (tau > 0) {
    // the narrowest half-width the sphere needs, over its height: R·√(1 − ((h − R)/R)²) against the pocket's radius
    for (let k = 0; k <= 8; k++) {
      const h = (2 * p.R * k) / 8
      const half = Math.sqrt(Math.max(0, p.R * p.R - (h - p.R) * (h - p.R)))
      off = Math.min(off, Math.max(0, p.radius(z + h) - half))
    }
  }
  const c = { x: p.p0.x + p.dir.x * p.dist, y: p.p0.y + p.dir.y * p.dist }
  return { x: c.x - p.dir.x * off, y: c.y - p.dir.y * off, z, opacity: 1, visible: true }
}

/**
 * Balls potted into one pocket in one stroke lie side by side in its shallow cup, along the rail (across the line
 * from the table into the pocket, so both show from the top and tv cameras): the first `s` to one side of the axis, the
 * second `s` to the other, s = min(R, r − R − STACK_MARGIN) (it must still pass the throat of radius r on its shifted
 * axis; the first to the side away from the table's long axis). Where the throat is wide enough (pool, about the
 * snooker middle pockets: r ≥ 2R) they touch; a snooker corner (r = 1.7 R) has room for only one, the two share it
 * with an overlap. From the third on they share the second's place.
 * No ball rests on another: every ball stays in the cup, its top about level with the cloth.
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
  const z = HOLE_SIGHT - 2 * p.R
  return p.tEdge + Math.sqrt((2 * Math.max(0, p.z0 - z)) / G)
}

/** A ball in the trough that has to move to another slot (one before it left the trough) rolls there in this time (s). */
export const SLIDE_TIME = 0.4

let noReturn = false
/** Debug only (`&noreturn=1`): potted pool balls stay hidden after the drop (the e2e check's broken variant). */
export function useNoReturn(on: boolean): void {
  noReturn = on
}

/** A gap in snapshot time longer than this (s) is a jump (a skipped replay), not a frame (a frame steps at most MAX_DT 0.1 s). */
const JUMP = 0.25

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
  return { x: lerp(0), y: lerp(1), z: lerp(2), opacity: Math.max(0, Math.min(1, left / FLY_FADE)), visible: t < p.end }
}

/**
 * Opacity of the soft contact shadow under a resting ball. Alone (low: no shadow map) it carries the grounding; with
 * a shadow map the key light's own shadow lies under the ball too and the quad only adds the occlusion at the contact.
 */
export function contactStrength(q: Quality): number {
  return q === 'low' ? 0.85 : 0.5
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
type Ret = { t: number; slot: number; from: P3 | null }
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
  fly: FlightPath | null
  ret: Ret | null
  look: BallLook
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
  /** Balls sent into each pocket since the last reset (a stroke's playback): the stacking order (snooker). */
  private inPocket: number[] = []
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
        roughness: 0.08,
        metalness: 0,
        clearcoat: 1,
        clearcoatRoughness: 0.03,
        ior: 1.55,
        specularIntensity: 1,
      })
      const mesh = new THREE.Mesh(this.geometry, mat)
      mesh.name = `ball-${id}`
      mesh.castShadow = q !== 'low'
      mesh.receiveShadow = q !== 'low'
      mesh.quaternion.copy(startOrientation(id))
      mesh.visible = false
      this.group.add(mesh)
      this.order.push(id)
      this.states.set(id, { id, idle: -1, mesh, mat, phase: 'gone', prev: null, vel: { x: 0, y: 0, z: 0 }, w: new THREE.Vector3(), anim: 0, drop: null, fly: null, ret: null, look })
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
      st.mat.color.set(0xfffdf8)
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
    this.inPocket = [...from.inPocket]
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
      st.phase = o.phase
      st.prev = o.prev && { ...o.prev }
      st.vel = { ...o.vel }
      st.w.copy(o.w)
      st.anim = o.anim
      st.drop = o.drop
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
    this.inPocket = []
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
    for (const b of s.balls) {
      const st = this.states.get(b.id)
      if (st) this.updateBall(st, b, s.t, dt)
    }
    this.lastT = s.t
    for (let i = 0; i < this.order.length; i++) {
      const st = this.states.get(this.order[i]!)!
      const p = st.mesh.position
      const z = p.y - this.R // ball bottom above the cloth
      const f = st.mesh.visible ? shadowFade(z, this.R) : 0
      this.fade.setX(i, f)
      const size = 4 * this.R * (1 + Math.max(0, z) / (2 * this.R))
      this.m.makeScale(f > 0 ? size : 0, 1, f > 0 ? size : 0).setPosition(p.x, 0.0006, p.z)
      this.shadows.setMatrixAt(i, this.m)
    }
    this.fade.needsUpdate = true
    this.shadows.instanceMatrix.needsUpdate = true
  }

  private updateBall(st: State, b: BallSnap, t: number, dt: number): void {
    if (!b.potted) {
      if (st.prev && t - st.prev.t > 1e-6) {
        const h = t - st.prev.t
        st.vel = { x: (b.x - st.prev.x) / h, y: (b.y - st.prev.y) / h, z: (b.z - st.prev.z) / h }
      }
      st.prev = { x: b.x, y: b.y, z: b.z, t }
      st.phase = 'table'
      st.w.copy(simOmegaToThree({ x: b.wx, y: b.wy, z: b.wz }))
      integrateSpin(st.mesh.quaternion, st.w, dt)
      this.show(st, { x: b.x, y: b.y, z: b.z, opacity: 1, visible: true })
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
        const pk = this.table.pockets[this.nearestPocket(b)]!
        this.base = this.base.filter((x) => x !== b.id)
        this.appended = this.appended.filter((x) => x !== b.id)
        this.ver++
        st.drop = dropPath({ x: b.x, y: b.y }, Math.max(0, b.z), Math.hypot(st.vel.x, st.vel.y), pk.c, this.hole(this.nearestPocket(b)), this.R, (z) => pocketRadius('pool', pk.r, z), pocketRest('pool', pk.r, this.R))
      } else {
        st.phase = 'drop'
        const k = this.nearestPocket(b)
        const pk = this.table.pockets[k]!
        const kind = this.table.kind
        // the n-th ball in this pocket in this stroke lies beside the one before it in the cup (stackSlot), so both stay
        // visible; its walls are measured from its own, shifted axis
        const n = this.inPocket[k] ?? 0
        this.inPocket[k] = n + 1
        const s = stackSlot(kind, pk, this.R, n)
        st.drop = dropPath({ x: b.x, y: b.y }, Math.max(0, b.z), Math.hypot(st.vel.x, st.vel.y), s.c, this.hole(k), this.R, s.radius, s.rest)
      }
    } else st.anim += dt
    if (st.phase === 'drop' && st.drop && this.trough) {
      const tHide = hideTime(st.drop)
      if (st.anim >= tHide) {
        // out of sight in the hole: it comes back in the ball return (unless `&noreturn=1`)
        st.phase = 'gone'
        st.drop = null
        if (!noReturn) {
          if (!this.base.includes(b.id) && !this.appended.includes(b.id)) {
            this.appended.push(b.id)
            this.ver++
          }
          const slot = this.slotOf(b.id)
          st.phase = 'ret'
          st.ret = { t: st.anim - tHide, slot, from: null }
          if (!this.reduced && st.ret.t < RETURN_TIME) this.starts++
          st.w.set(0, 0, 0)
          this.showReturn(st, 0)
        } else this.show(st, { x: b.x, y: b.y, z: b.z, opacity: 0, visible: false })
        return
      }
      const pose = dropPose(st.drop, st.anim)
      pose.opacity = holeSight(pose.z, this.R)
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
      this.show(st, { x: b.x, y: b.y, z: b.z, opacity: 0, visible: false })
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
      if (b) this.show(st, { x: b.x, y: b.y, z: b.z, opacity: 0, visible: false })
      else st.mesh.visible = false
      st.idle = this.ver
      return
    }
    const at = Math.min(slot, tr.slots.length - 1)
    r.t += dt
    if (slot !== r.slot) {
      // a ball before it left the trough (or the order changed): it rolls on from where it is
      r.from = r.t === Infinity || !st.mesh.visible ? null : this.simPos(st)
      if (r.from) r.t = 0
      r.slot = slot
    }
    let x: number, y: number, z: number
    let settled: boolean
    if (r.from === null) {
      const p = returnPose(tr, at, r.t, this.reduced)
      x = p.x
      y = p.y
      z = p.z
      settled = p.done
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
      const vy = (y - p.y) / dt
      st.w.set(-vy / this.R, 0, -vx / this.R)
      integrateSpin(st.mesh.quaternion, st.w, dt)
    }
    this.show(st, { x, y, z, opacity: 1, visible: true })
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
