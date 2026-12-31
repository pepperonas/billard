import * as THREE from 'three'
import type { GameKind } from '../../../shared/game/index.ts'
import type { Table, Vec2 } from '../../../shared/sim/index.ts'
import type { BallSnap, Snapshot } from '../playback.ts'
import { ballTexture, type BallLook } from './balltex.ts'
import { toThree } from './coords.ts'
import type { Quality } from './quality.ts'
import { trayRest, troughFor, type Trough } from './ball-return.ts'
import { bootExit, PocketWorld, type Body, type Knock } from './pocket-world.ts'
import { HOLE_SIGHT, LINING_TOP, pocketBag, oldPocketsOn, pocketClear, pocketRest, tableDims, type P3 } from './table-geom.ts'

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

/**
 * The pose of a ball: sim centre x, y, bottom height z, `opacity` (a flight off the table fades at its end), `shade`
 * (0–1, the light it gets: a potted pool ball darkens as it sinks into the hole — material, not transparency).
 */
export type Pose = { x: number; y: number; z: number; opacity: number; visible: boolean; shade: number }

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

/** Pool: the light a ball gets in the boot's doorway, `along` m from the pocket's axis: 0 once it is under the rail. */
export function doorLight(along: number, r: number, R: number): number {
  return 1 - THREE.MathUtils.smoothstep(along, r - R, r + 0.8 * R)
}

let noReturn = false
/** Debug only (`&noreturn=1`): potted pool balls stay hidden after the drop (the e2e check's broken variant). */
export function useNoReturn(on: boolean): void {
  noReturn = on
}

let oldFade = false
/** Debug only (`&oldfade=1`): a potted pool ball fades out in the hole as before sicht task 2 (the e2e check's broken variant). */
export function useOldFade(on: boolean): void {
  oldFade = on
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

/** `world`: potted, its way is computed in the ball set's `PocketWorld`. */
type Phase = 'table' | 'world' | 'fly' | 'gone'
type State = {
  id: number
  mesh: THREE.Mesh
  mat: THREE.MeshPhysicalMaterial
  phase: Phase
  /** Last position seen on the table (sim space) and its snapshot time, for the entry velocity. */
  prev: { x: number; y: number; z: number; t: number } | null
  vel: { x: number; y: number; z: number }
  w: THREE.Vector3
  anim: number
  fly: FlightPath | null
  /** Its spin when last seen on the table (sim, rad/s). */
  spin: P3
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
  /** Every potted ball on its way or at rest: in a pocket, in the gully, in the ball return, in a net (pocket-world.ts). */
  readonly world: PocketWorld
  /** The next snapshot is the first after a reset: balls potted in it that the world does not hold are laid down. */
  private fresh = true
  /** Pool: the ball return at the head end (null on snooker). */
  private readonly trough: Trough | null
  /** The ids `setReturn` was given (the balls in the return when the playback started, or now at rest). */
  private given: readonly number[] = []
  /** Balls that fell since the last reset: in the return although `given` may not list them yet. */
  private readonly fell = new Set<number>()
  /** A ball jumped in time (a skipped replay): everything is shown at rest. */
  private jumped = false
  /** `prefers-reduced-motion`: a potted ball lies in its place at once. */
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
    this.world = new PocketWorld(table)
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
      this.states.set(id, { id, mesh, mat, phase: 'gone', prev: null, vel: { x: 0, y: 0, z: 0 }, w: new THREE.Vector3(), anim: 0, fly: null, spin: { x: 0, y: 0, z: 0 }, look, base: new THREE.Color(look.color), shade: 1 })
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
    this.fresh = from.fresh
    this.given = [...from.given]
    this.fell.clear()
    for (const id of from.fell) this.fell.add(id)
    this.world.copyFrom(from.world)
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
      st.fly = o.fly
    }
  }

  /**
   * Pool: the balls that belong in the ball return while their snapshot says potted — at the start of a playback the
   * list before the stroke, at rest the list now. The balls already on their way or lying there keep their places
   * (which one lies where is what the solver made of it); one the list no longer names leaves. Snooker: no-op.
   */
  setReturn(ids: readonly number[]): void {
    if (!this.trough || noReturn) return
    if (ids.length === this.given.length && ids.every((id, i) => id === this.given[i])) return
    this.given = [...ids]
    this.fresh = true
    for (const b of [...this.world.bodies]) if (!ids.includes(b.id) && !this.fell.has(b.id)) this.world.remove(b.id)
  }

  /** The ids shown in the ball return, from its far end (debug). */
  get returned(): number[] {
    if (noReturn) return []
    return this.world.bodies.filter((b) => b.zone === 'tray').sort((a, b) => b.p.y - a.p.y).map((b) => b.id)
  }

  /** What the potted balls knocked against since the last call, on the playback's clock. */
  takeKnocks(): Knock[] {
    return this.world.takeKnocks()
  }

  /** Forget all animation state: the next snapshot is shown as it is. Balls already potted go on rolling. */
  reset(): void {
    this.lastT = -Infinity
    this.fresh = true
    this.fell.clear()
    // snooker: a potted cue ball is taken out of the net into the hand
    if (!this.trough) this.world.remove(0)
    for (const s of this.states.values()) {
      s.phase = 'gone'
      s.prev = null
      s.fly = null
      s.w.set(0, 0, 0)
    }
  }

  /** Shows snapshot `s`; `dt` = time since the last frame (s), drives spin, the potted balls and the off-table flights. */
  update(s: Snapshot, dt: number): void {
    // time moved back: a new shot or a looped playback
    if (s.t < this.lastT - 1e-9) this.reset()
    for (const b of s.balls) if (!b.potted && this.world.body(b.id)) this.world.remove(b.id)
    if (this.fresh) {
      this.fresh = false
      this.layDown(s)
    }
    for (const b of s.balls) {
      const st = this.states.get(b.id)
      if (st) this.updateBall(st, b, s.t, dt)
    }
    if (this.jumped || (this.reduced && this.world.moving)) this.world.settle((b, n) => this.place(b.pocket, n))
    this.jumped = false
    this.world.step(dt)
    for (const b of this.world.bodies) this.showBody(b, dt)
    this.lastT = s.t
    for (let i = 0; i < this.order.length; i++) {
      const st = this.states.get(this.order[i]!)!
      const p = st.mesh.position
      const z = p.y - this.R // ball bottom above the cloth
      const tray = st.mesh.visible && this.trough !== null && this.world.body(st.id)?.zone === 'tray'
      const f = tray ? 1 : st.mesh.visible ? shadowFade(z, this.R) : 0
      this.fade.setX(i, f)
      const size = 4 * this.R * (1 + Math.max(0, z) / (2 * this.R))
      this.m.makeScale(f > 0 ? size : 0, 1, f > 0 ? size : 0).setPosition(p.x, 0.0006, p.z)
      if (tray) {
        // Fit the patch between the boards and follow the grade in Three's +Z direction.
        const span = 2.55 * this.R
        const end = this.trough!.slots[0]!
        const e = this.trough!.entry
        const grade = (e.z - end.z) / (end.y - e.y)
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
      this.velocity(st, b, t)
      st.prev = { x: b.x, y: b.y, z: b.z, t }
      st.phase = 'table'
      st.w.copy(simOmegaToThree({ x: b.wx, y: b.wy, z: b.wz }))
      st.spin = { x: b.wx, y: b.wy, z: b.wz }
      integrateSpin(st.mesh.quaternion, st.w, dt)
      this.show(st, { x: b.x, y: b.y, z: b.z, opacity: 1, visible: true, shade: 1 })
      return
    }
    if (st.phase === 'table') {
      // potted since the last frame: from its capture position, with the velocity and the spin it came in with
      this.velocity(st, b, t)
      const gap = st.prev ? t - st.prev.t : 0
      if (gap < 1e-6) {
        // no time passed: a ball-in-hand preview withdrawn at rest — the ball is in the hand (pool: in the return)
        st.phase = 'gone'
        if (this.trough && this.given.includes(b.id)) this.layBall(b, 0)
      } else if (b.out) {
        st.phase = 'fly'
        st.anim = gap > JUMP ? Infinity : 0
        st.fly = flight({ x: b.x, y: b.y, z: b.z, vx: st.vel.x, vy: st.vel.y, vz: st.vel.z }, this.surface, tableDims(this.table).floor)
      } else {
        st.phase = 'world'
        this.fell.add(b.id)
        const k = this.nearestPocket(b)
        if (!this.trough) this.makeRoom(k)
        this.world.drop(b.id, k, { x: b.x, y: b.y, z: Math.max(0, b.z) }, st.vel, st.spin)
        // a jump in time (a replay skipped to its end): the ball is where it ended
        if (gap > JUMP) this.jumped = true
        return
      }
    } else if (st.phase === 'fly') st.anim += dt
    if (st.phase === 'fly' && st.fly) {
      const pose = flyPose(st.fly, st.anim)
      integrateSpin(st.mesh.quaternion, st.w, dt)
      this.show(st, pose)
      if (!pose.visible) st.phase = 'gone'
    } else if (!this.world.body(b.id)) {
      st.phase = 'gone'
      st.mesh.visible = false
    }
  }

  private velocity(st: State, b: BallSnap, t: number): void {
    if (!st.prev || t - st.prev.t <= 1e-6) return
    const h = t - st.prev.t
    st.vel = { x: (b.x - st.prev.x) / h, y: (b.y - st.prev.y) / h, z: (b.z - st.prev.z) / h }
  }

  /** A potted ball as the solver has it: seen in the pocket and in the return, hidden inside the cabinet. */
  private showBody(b: Body, dt: number): void {
    const st = this.states.get(b.id)
    if (!st) return
    st.phase = 'world'
    if (b.zone === 'gully' || (noReturn && b.zone === 'tray')) {
      st.mesh.visible = false
      return
    }
    if (!b.asleep) {
      st.w.copy(simOmegaToThree(b.w))
      integrateSpin(st.mesh.quaternion, st.w, dt)
    }
    const z = b.p.z - this.R
    let shade = 1
    if (b.zone === 'tray') {
      // the hood shades the emerging ball over roughly one diameter
      const y = b.p.y - this.trough!.entry.y
      shade = 0.36 + 0.64 * THREE.MathUtils.smoothstep(y, 0, 2 * this.R)
    } else if (this.trough) {
      const pk = this.table.pockets[b.pocket]!
      const e = bootExit(pk.c, this.table)
      shade = holeSight(z, this.R) * doorLight((b.p.x - pk.c.x) * e.x + (b.p.y - pk.c.y) * e.y, pk.r, this.R)
    }
    const fade = oldFade && b.zone === 'pocket' && this.trough !== null
    this.show(st, { x: b.p.x, y: b.p.y, z, opacity: fade ? shade : 1, visible: true, shade: fade || (oldFade && b.zone === 'tray') ? 1 : shade })
  }

  /** Where the n-th ball at rest lies (its centre): in the return's row, or in the net of pocket `k` (null: it is full). */
  private place(k: number, n: number): P3 | null {
    if (this.trough) {
      const p = trayRest(this.trough, this.R, n)
      return { x: p.x, y: p.y, z: p.z + this.R }
    }
    return netSlot(this.table.pockets[k]!, this.R, n)?.centre ?? null
  }

  /** Lays ball `b` at rest behind the ones in the return, or onto the pile in the net of pocket `k`. */
  private layBall(b: BallSnap, k: number): void {
    const near = this.trough ? this.world.bodies : this.world.inPocket(k)
    for (let n = near.length; n < 32; n++) {
      const p = this.place(k, n)
      if (!p) return
      if (near.some((o) => o.zone !== 'gully' && Math.hypot(o.p.x - p.x, o.p.y - p.y, o.p.z - p.z) < 2 * this.R - 1e-4)) continue
      this.world.lay(b.id, this.trough ? 'tray' : 'pocket', k, p)
      return
    }
  }

  /**
   * The first snapshot after a reset or a new list (a new stroke's playback, a replay, a reload, a new game): potted
   * balls the solver does not hold yet are laid down at rest. Pool: those `given`, in its order. Snooker: those lying
   * in a pocket's capture circle, not the cue ball (it is in the hand), by id.
   */
  private layDown(s: Snapshot): void {
    if (this.trough) {
      if (noReturn) return
      for (const b of [...this.world.bodies]) if (!this.fell.has(b.id) && !this.given.includes(b.id)) this.world.remove(b.id)
      for (const id of this.given) {
        const b = s.balls.find((x) => x.id === id)
        if (b && b.potted && !this.world.body(id) && this.states.get(id)!.phase !== 'table') this.layBall(b, 0)
      }
      return
    }
    for (const b of [...s.balls].sort((a, c) => a.id - c.id)) {
      if (!b.potted || b.out || b.id === 0 || this.states.get(b.id)?.phase === 'table') continue
      const k = this.table.pockets.findIndex((p) => Math.hypot(b.x - p.c.x, b.y - p.c.y) < p.r + 1e-6)
      const old = this.world.body(b.id)
      if (k < 0 || old?.pocket === k) continue
      this.layBall(b, k)
    }
  }

  /** Snooker: a net holds as many balls as `netSlot` finds places for; before one more falls in the oldest is taken out. */
  private makeRoom(k: number): void {
    const lying = this.world.inPocket(k)
    if (netSlot(this.table.pockets[k]!, this.R, lying.length) === null) this.world.remove(lying[0]!.id)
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
