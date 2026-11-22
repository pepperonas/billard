import * as THREE from 'three'
import type { Table, Vec2 } from '../../../shared/sim/index.ts'
import { tableDims } from './table-geom.ts'

/**
 * The in-game cameras (Three.js space: y up, cloth at y = 0; sim (x, y) ↦ three (x, −y), see coords.ts).
 *   top — the whole table from straight above; in portrait (aspect < 1) turned so the long side runs up the screen.
 *   aim — behind the cue ball, looking along the stroke direction, pitched AIM_PITCH degrees down.
 *   tv  — an oblique spectator camera that keeps the whole table in the picture and leans gently towards the action.
 * Changes between poses glide on a critically damped spring (no bounce); with reduced motion they jump.
 * The screenshot views of main.ts (?view=…) are separate fixed poses and do not use the rig.
 */
export type CamMode = 'top' | 'aim' | 'tv'
export const CAM_MODES: CamMode[] = ['aim', 'top', 'tv']

/** Vertical field of view of every rig pose: wider angles stretch the balls near the frame edge into eggs. */
export const MAX_FOV = 40
export const AIM_PITCH = 25
/** The aim camera stays at least this much (degrees) steeper than a raised cue. */
export const AIM_ABOVE_CUE = 14
/** Free border round the table in the overview poses, per side, as a fraction of the image. */
export const FIT_MARGIN = 0.035
/** Spring rate (rad/s): a camera move settles in about 1.5 s. */
export const SPRING = 4.5

export type Pose = { pos: THREE.Vector3; look: THREE.Vector3; up: THREE.Vector3; fov: number }
/** `elev` = the cue's elevation (sine): a raised cue lifts the aim camera above it (it would otherwise run through the picture). */
export type PoseCtx = { cue?: Vec2; dir?: Vec2; elev?: number; follow?: THREE.Vector3 }

/** The four outer corners of the rail tops (three space): what the overview poses keep in the picture. */
export function tableCorners(t: Table): THREE.Vector3[] {
  const r = tableDims(t).rail
  const hx = t.length / 2 + r
  const hz = t.width / 2 + r
  return [
    new THREE.Vector3(-hx, t.railH, -hz),
    new THREE.Vector3(hx, t.railH, -hz),
    new THREE.Vector3(hx, t.railH, hz),
    new THREE.Vector3(-hx, t.railH, hz),
  ]
}

const scratch = new THREE.PerspectiveCamera()
function place(cam: THREE.PerspectiveCamera, p: Pose, aspect: number): void {
  cam.fov = p.fov
  cam.aspect = aspect
  cam.near = 0.02
  cam.far = 60
  cam.up.copy(p.up)
  cam.position.copy(p.pos)
  cam.lookAt(p.look)
  cam.updateProjectionMatrix()
  cam.updateMatrixWorld(true)
}

/** Normalised device coordinates of world points seen from a pose (x, y in −1…1 inside the image, z < 1 in front). */
export function projectPose(p: Pose, aspect: number, pts: THREE.Vector3[]): THREE.Vector3[] {
  place(scratch, p, aspect)
  return pts.map((q) => q.clone().project(scratch))
}

/**
 * The distance along `toCam` (unit vector from the look point) at which every point lies inside the image with
 * `margin` free per side. Bisection: moving back along a fixed ray only ever pulls the points towards the centre.
 */
function fitDistance(look: THREE.Vector3, toCam: THREE.Vector3, up: THREE.Vector3, fov: number, aspect: number, pts: THREE.Vector3[], margin: number): number {
  const lim = 1 - 2 * margin
  const inside = (d: number) => {
    const ndc = projectPose({ pos: look.clone().addScaledVector(toCam, d), look, up, fov }, aspect, pts)
    return ndc.every((q) => q.z < 1 && q.z > -1 && Math.abs(q.x) <= lim && Math.abs(q.y) <= lim)
  }
  let lo = 0.3
  let hi = 60
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (inside(mid)) hi = mid
    else lo = mid
  }
  return hi
}

const deg = Math.PI / 180

/** The target pose of a mode for a table and an aspect ratio (pure). */
export function poseFor(mode: CamMode, t: Table, aspect: number, ctx: PoseCtx): Pose {
  const portrait = aspect < 1
  const fov = MAX_FOV
  if (mode === 'top') {
    const look = new THREE.Vector3(0, 0, 0)
    // portrait: screen up = +x (the long side runs up the screen); landscape: screen up = −z (sim +y)
    const up = portrait ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, -1)
    const toCam = new THREE.Vector3(0, 1, 0)
    const d = fitDistance(look, toCam, up, fov, aspect, tableCorners(t), FIT_MARGIN)
    return { pos: look.clone().addScaledVector(toCam, d), look, up, fov }
  }
  if (mode === 'aim') {
    const cue = ctx.cue ?? { x: 0, y: 0 }
    const raw = ctx.dir ?? { x: 1, y: 0 }
    const l = Math.hypot(raw.x, raw.y) || 1
    const d3 = new THREE.Vector3(raw.x / l, 0, -raw.y / l)
    // scaled with the table: the snooker table is longer, the view reaches further ahead. The look point is only a
    // little ahead of the cue ball, so the cue drawn fully back (0.35 m) stays in the picture below it
    const s = t.length / 2.54
    const ahead = 0.18 * s
    const dist = 1.3 * s
    const look = new THREE.Vector3(cue.x, 0, -cue.y).addScaledVector(d3, ahead)
    const pitch = Math.max(AIM_PITCH * deg, Math.asin(Math.min(Math.max(ctx.elev ?? 0, 0), 0.99)) + AIM_ABOVE_CUE * deg)
    const toCam = d3.clone().multiplyScalar(-Math.cos(pitch)).setY(Math.sin(pitch))
    return { pos: look.clone().addScaledVector(toCam, dist), look, up: new THREE.Vector3(0, 1, 0), fov }
  }
  // tv: from the near long side, towards the baulk end (landscape), or from behind the baulk end (portrait)
  const f = ctx.follow
  const lean = 0.3
  const look = new THREE.Vector3(
    f ? Math.max(-t.length / 2, Math.min(t.length / 2, f.x)) * lean : 0,
    0,
    f ? Math.max(-t.width / 2, Math.min(t.width / 2, f.z)) * lean : 0,
  )
  const el = (portrait ? 44 : 36) * deg
  const h = portrait ? new THREE.Vector3(-1, 0, 0.14).normalize() : new THREE.Vector3(-0.42, 0, 1).normalize()
  const toCam = h.multiplyScalar(Math.cos(el)).setY(Math.sin(el))
  const up = new THREE.Vector3(0, 1, 0)
  const d = fitDistance(look, toCam, up, fov, aspect, tableCorners(t), FIT_MARGIN)
  return { pos: look.clone().addScaledVector(toCam, d), look, up, fov }
}

/** One component of a critically damped spring towards `goal`, solved exactly over `dt` (stable for any step). */
function springStep(x: number, v: number, goal: number, dt: number, w: number): [number, number] {
  const e = x - goal
  const k = Math.exp(-w * dt)
  const c = v + w * e
  return [goal + (e + c * dt) * k, (v - w * c * dt) * k]
}

const N = 10 // pos 3, look 3, up 3, fov 1
const flat = (p: Pose): number[] => [p.pos.x, p.pos.y, p.pos.z, p.look.x, p.look.y, p.look.z, p.up.x, p.up.y, p.up.z, p.fov]

export class CameraRig {
  private current: CamMode = 'aim'
  private table: Table | null = null
  private aspect = 16 / 9
  private ctx: PoseCtx = {}
  private x: number[] | null = null
  private v = new Array<number>(N).fill(0)
  private goal: Pose | null = null
  /** True when the camera is at rest at its target pose (as of the last `update`). */
  settled = false
  /**
   * The mode whose target pose the camera has reached and rests at, else null. Reset at once when the mode changes
   * (`settled` would still describe the old mode until the next `update`), recomputed every `update` against the
   * current goal (a tv camera leaning towards moving balls is not settled while its goal moves).
   */
  settledMode: CamMode | null = null
  /** Debug only (`&camshift=`): changes a mode's target pose, so the browser checks can prove they see a wrong pose. */
  poseHook: ((mode: CamMode, pose: Pose) => Pose) | null = null

  constructor(
    readonly camera: THREE.PerspectiveCamera,
    private readonly reducedMotion: () => boolean,
  ) {}

  get mode(): CamMode {
    return this.current
  }

  set mode(m: CamMode) {
    if (m === this.current) return
    this.current = m
    this.settled = false
    this.settledMode = null
  }

  fit(t: Table, aspect: number): void {
    this.table = t
    this.aspect = aspect
  }

  /** The point of interest of the tv camera (three space; e.g. the moving balls' centre). */
  follow(target: THREE.Vector3 | null): void {
    this.ctx.follow = target ?? undefined
  }

  /** Cue ball (sim), stroke direction (sim) and cue elevation (sine) for the aim camera. */
  aim(cue: Vec2, dir: Vec2, elev = 0): void {
    this.ctx.cue = { ...cue }
    this.ctx.dir = { ...dir }
    this.ctx.elev = elev
  }

  /** Distance from the camera to its look point (the depth-of-field focus of the tv camera). */
  focusDistance(): number {
    return this.goal ? this.camera.position.distanceTo(new THREE.Vector3(this.x![3], this.x![4], this.x![5])) : 3
  }

  update(dt: number): void {
    if (!this.table) return
    const still = this.reducedMotion()
    // reduced motion: poses jump, so a tv camera leaning towards the moving balls would jerk every frame — it stays put
    const pose = poseFor(this.mode, this.table, this.aspect, still ? { ...this.ctx, follow: undefined } : this.ctx)
    this.goal = this.poseHook ? this.poseHook(this.mode, pose) : pose
    const g = flat(this.goal)
    if (!this.x || still) {
      this.x = g
      this.v.fill(0)
    } else {
      const h = Math.min(Math.max(dt, 0), 0.1)
      for (let i = 0; i < N; i++) [this.x[i], this.v[i]] = springStep(this.x[i]!, this.v[i]!, g[i]!, h, SPRING)
    }
    const x = this.x
    this.settled = x.every((xi, i) => Math.abs(xi - g[i]!) < 1e-4 && Math.abs(this.v[i]!) < 1e-3)
    this.settledMode = this.settled ? this.mode : null
    const up = new THREE.Vector3(x[6], x[7], x[8])
    if (up.lengthSq() < 1e-8) up.set(0, 1, 0)
    place(this.camera, { pos: new THREE.Vector3(x[0], x[1], x[2]), look: new THREE.Vector3(x[3], x[4], x[5]), up: up.normalize(), fov: x[9]! }, this.aspect)
  }
}
