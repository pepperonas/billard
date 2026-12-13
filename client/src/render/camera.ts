import * as THREE from 'three'
import { troughBounds, troughFor } from './ball-return.ts'
import type { Table, Vec2 } from '../../../shared/sim/index.ts'
import { ROOM_CAMERA_INSET, ROOM_GAP, ROOM_MIN_CEILING } from './room-space.ts'
import { tableDims } from './table-geom.ts'

/**
 * The in-game cameras (Three.js space: y up, cloth at y = 0; sim (x, y) ↦ three (x, −y), see coords.ts).
 *   top — the whole table from straight above; in portrait (aspect < 1) turned so the long side runs up the screen.
 *   aim — behind the cue ball, looking along the stroke direction, pitched AIM_PITCH degrees down.
 *   tv  — an oblique spectator camera that keeps the whole table in the picture and leans gently towards the action.
 * Changes between poses glide on a critically damped spring (no bounce); with reduced motion they jump.
 * The screenshot views of main.ts (?view=…) are separate fixed poses and do not use the rig.
 */
export type CamMode = 'top' | 'aim' | 'tv' | 'side' | 'far' | 'corner' | 'end'
export const CAM_MODES: CamMode[] = ['aim', 'top', 'tv', 'side', 'far', 'corner', 'end']

/**
 * Spectators round the table (three space, y up; +z = the near long side, +x = the foot end): where each stands (the
 * horizontal direction from the table towards them) and how steeply they look down (degrees: a standing adult a little
 * over a metre from the rail looks down ~25–35°). Each frames the whole table from there, leaning gently towards the
 * moving balls like the tv camera.
 */
export const SPECTATORS = {
  /** standing at the middle of the near long side */
  side: { h: [0, 0, 1], el: 30 },
  /** across the table, a little towards the foot end */
  far: { h: [0, 0, -1], el: 30 },
  /** at the foot end's near corner */
  corner: { h: [1, 0, 0.85], el: 31 },
  /** behind the foot end, along the table (the view down the table a player has before a long shot) */
  end: { h: [1, 0, 0], el: 24 },
} as const satisfies Record<string, { h: readonly [number, number, number]; el: number }>
export type Spectator = keyof typeof SPECTATORS
/** The spectators' vertical field of view (degrees, landscape). */
export const SPECTATOR_FOV = 52
/**
 * A phone held upright: looking across the long table makes it a stamp in a narrow picture, so each spectator moves to
 * an end of the table (along its length, as the tv camera does), from a side of their own, and looks down steeper.
 */
export const SPECTATORS_PORTRAIT = {
  side: { h: [-1, 0, 0.15], el: 68 },
  far: { h: [1, 0, -0.15], el: 68 },
  corner: { h: [1, 0, 0.25], el: 66 },
  end: { h: [1, 0, 0], el: 70 },
} as const satisfies Record<Spectator, { h: readonly [number, number, number]; el: number }>
/** The cameras of the onlookers (tv and the spectators): depth of field, a gentle lean towards the balls. */
export const isSpectator = (m: CamMode): boolean => m === 'tv' || m in SPECTATORS

/** Vertical field of view of every rig pose: wider angles stretch the balls near the frame edge into eggs. */
export const MAX_FOV = 40
export const AIM_PITCH = 25
/** The aim camera stays at least this much (degrees) steeper than a raised cue. */
export const AIM_ABOVE_CUE = 14
/** Free border round the table in the overview poses, per side, as a fraction of the image. */
export const FIT_MARGIN = 0.035
/** Tighter free border on upright phones (≥ 2 %): maximises table size on narrow screens. */
export const FIT_MARGIN_PORTRAIT = 0.022
/** Spring rate (rad/s): a camera move settles in about 1.5 s. */
export const SPRING = 4.5
/** Fast spring rate while actively pinching / scrolling zoom so touch zoom tracks fingers snappily. */
export const SPRING_ZOOM = 16
/** Into the stroke pose 4× faster: the camera is there before the cue ball reaches the first object ball. */
export const SPRING_STROKE = 4 * SPRING
/** Back from a stroke (after the hold) 2× slower: a calm return, no swing (a phone camera reached 8 m/s). */
export const SPRING_RETURN = SPRING / 2
/** Into the stroke pose the camera never moves faster than this (m/s, peak): a long way (the overview) gets a slower spring. */
export const STROKE_VMAX = 6
/** The camera holds still this long (s) after the last ball rests, so the player sees where the balls stopped. */
export const CAM_HOLD = 0.8
/** A box of moving balls over this share of the table's area: the stroke is framed by the tv overview instead. */
export const OVERVIEW_SHARE = 0.6
/** Free border round the box of moving balls in the stroke pose, per side, as a fraction of the image. */
const BOX_MARGIN = 0.04
/** tv lean: once the fastest ball is under LEAN_SLOW (m/s), the look point moves at most LEAN_LOOK_MAX (m/s). */
export const LEAN_SLOW = 0.3
export const LEAN_LOOK_MAX = 0.1
/** The tv camera's look point is this share of the way from the centre to the moving balls. */
const LEAN = 0.3

/** Zoom: a factor on each pose's base distance from its look point (smaller = closer), per mode. */
export const ZOOM_MIN = 0.35
export const ZOOM_MAX = 3.2
export const TOP_ZOOM_MAX = 1.55
export function clampZoom(z: number): number {
  return Number.isFinite(z) ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) : 1
}
/** The aim camera during a stroke is at least this steep (degrees) and keeps this free border round its two balls. */
export const STROKE_PITCH = 50
const STROKE_MARGIN = 0.16

/**
 * The parts of the image the HUD covers (fractions of its height / width, per side): the top bar with the scoreboard
 * and the prompt, the spin panel at the bottom on a phone. The overview poses keep the table between them.
 */
export type Safe = { top: number; bottom: number; left: number; right: number }

export type Pose = { pos: THREE.Vector3; look: THREE.Vector3; up: THREE.Vector3; fov: number }
/**
 * `elev` = the cue's elevation (sine): a raised cue lifts the aim camera above it (it would otherwise run through the
 * picture). `stroke` = a stroke runs: the aim camera rises behind it and keeps the cue ball's start and the first object
 * ball (`to`; null: the way ahead) in view. `zoom` (clamped to [ZOOM_MIN, ZOOM_MAX]) scales the distance. `safe` = the
 * HUD's share of the image (top and tv keep the table out from under it).
 */
export type PoseCtx = { cue?: Vec2; dir?: Vec2; elev?: number; follow?: THREE.Vector3; stroke?: StrokeView; zoom?: number; safe?: Safe; targets?: readonly Vec2[] }
/** Free border round what the aim camera must show (cue ball, ghost ball, object ball), per side, as a fraction of the image. */
export const AIM_MARGIN = 0.05
/** Without a ball ahead the aim camera keeps this far (m, × the table scale) of the line of fire in the picture. */
export const AIM_REACH = 0.6
/** Behind the cue ball the cue drawn fully back (m, × the table scale) stays in the picture too. */
const AIM_BACK = 0.3
/**
 * What the aim camera frames during a stroke: `box` = every ball that moves over the whole stroke (sim, see
 * `strokeBox`) seen along `dir`; the old form `from`/`to` (cue start and first object ball, debug `&oldcam=1`).
 */
export type StrokeView = { box: Box; dir: Vec2 } | { from: Vec2; to: Vec2 | null }
/** An axis-aligned box on the cloth (sim coordinates). */
export type Box = { x0: number; y0: number; x1: number; y1: number }

/** The smallest sim distance a ball must move between two snapshots to count as moving. */
const MOVE_EPS = 1e-5

/**
 * The box round every ball that moves during a stroke, over all its snapshots (pure): each moving ball's positions
 * from the start until it drops into a pocket or leaves the table. Balls that never move are left out. Null if none moves.
 */
export function strokeBox(snaps: readonly { balls: readonly { id: number; x: number; y: number; potted: boolean; out: boolean }[] }[]): Box | null {
  const first = new Map<number, { x: number; y: number }>()
  const moved = new Set<number>()
  for (const s of snaps)
    for (const b of s.balls) {
      if (b.potted || b.out) continue
      const f = first.get(b.id)
      if (!f) first.set(b.id, { x: b.x, y: b.y })
      else if (Math.abs(b.x - f.x) > MOVE_EPS || Math.abs(b.y - f.y) > MOVE_EPS) moved.add(b.id)
    }
  if (moved.size === 0) return null
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  for (const s of snaps)
    for (const b of s.balls) {
      if (b.potted || b.out || !moved.has(b.id)) continue
      box.x0 = Math.min(box.x0, b.x)
      box.y0 = Math.min(box.y0, b.y)
      box.x1 = Math.max(box.x1, b.x)
      box.y1 = Math.max(box.y1, b.y)
    }
  return box
}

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
/** Puts a camera at a pose (fov, aspect, up, position, look point) and updates its matrices. */
export function placeCamera(cam: THREE.PerspectiveCamera, p: Pose, aspect: number): void {
  place(cam, p, aspect)
}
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

/**
 * Like `fitDistance`, but into the part of the image the HUD leaves free (`safe`, plus `margin` per side): for each trial
 * distance the camera slides parallel to the image (pos and look together) until the points' box is centred in that
 * part, and the bisection finds the closest distance at which the box fits. Returns the distance and the slide.
 */
function fitSafe(look: THREE.Vector3, toCam: THREE.Vector3, up: THREE.Vector3, fov: number, aspect: number, pts: THREE.Vector3[], margin: number, safe: Safe, minD = 0.3): { d: number; shift: THREE.Vector3 } {
  const x0 = -1 + 2 * (safe.left + margin)
  const x1 = 1 - 2 * (safe.right + margin)
  const y0 = -1 + 2 * (safe.bottom + margin)
  const y1 = 1 - 2 * (safe.top + margin)
  // the image plane's axes in world space
  const fwd = toCam.clone().negate()
  const right = new THREE.Vector3().crossVectors(fwd, up).normalize()
  const sup = new THREE.Vector3().crossVectors(right, fwd).normalize()
  const tanY = Math.tan((fov * deg) / 2)
  const trial = (d: number) => {
    const shift = new THREE.Vector3()
    let ok = false
    for (let i = 0; i < 4; i++) {
      const l = look.clone().add(shift)
      const ndc = projectPose({ pos: l.clone().addScaledVector(toCam, d), look: l, up, fov }, aspect, pts)
      if (ndc.some((q) => q.z >= 1 || q.z <= -1)) return { ok: false, shift }
      const xs = ndc.map((q) => q.x)
      const ys = ndc.map((q) => q.y)
      const [ax, bx, ay, by] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
      ok = bx - ax <= x1 - x0 + 1e-9 && by - ay <= y1 - y0 + 1e-9 && ax >= x0 - 1e-6 && bx <= x1 + 1e-6 && ay >= y0 - 1e-6 && by <= y1 + 1e-6
      // how far the box's centre is off the free part's centre, in ndc; one ndc unit at depth d is d·tan(fov/2) world
      const ex = (x0 + x1) / 2 - (ax + bx) / 2
      const ey = (y0 + y1) / 2 - (ay + by) / 2
      if (Math.abs(ex) < 1e-4 && Math.abs(ey) < 1e-4) break
      // moving the camera right moves the picture left
      shift.addScaledVector(right, -ex * d * tanY * aspect).addScaledVector(sup, -ey * d * tanY)
    }
    return { ok, shift }
  }
  let lo = minD
  let hi = 60
  for (let i = 0; i < 36; i++) {
    const mid = (lo + hi) / 2
    if (trial(mid).ok) hi = mid
    else lo = mid
  }
  return { d: hi, shift: trial(hi).shift }
}

const deg = Math.PI / 180

/**
 * Stop the dolly before it reaches furniture or a wall. Widen the lens at the limit to keep zoom-out
 * continuous, with an aspect-aware ceiling on the angle so wide screens never stretch into a fisheye view.
 */
export function frameInsideRoom(pose: Pose, table: Table, aspect = 1): Pose {
  const offset = pose.pos.clone().sub(pose.look)
  const x = table.length / 2 + ROOM_GAP.x - ROOM_CAMERA_INSET
  const z = table.width / 2 + ROOM_GAP.z - ROOM_CAMERA_INSET
  const roof = tableDims(table).floor + ROOM_MIN_CEILING
  // Steep views can look down through the open ceiling. Shallow views stay below the fittings.
  const incline = offset.y / Math.max(1e-6, offset.length())
  const overhead = THREE.MathUtils.smoothstep(incline, .66, .90)
  const ceiling = roof + THREE.MathUtils.lerp(-.42, .52 * table.length + .15, overhead)
  const limit = Math.min(1,
    offset.x === 0 ? 1 : (x - Math.sign(offset.x) * pose.look.x) / Math.abs(offset.x),
    offset.z === 0 ? 1 : (z - Math.sign(offset.z) * pose.look.z) / Math.abs(offset.z),
    offset.y <= 0 ? 1 : (ceiling - pose.look.y) / offset.y,
  )
  if (limit >= 1) return pose
  const maxVfov = Math.min(78, Math.max(pose.fov + 4, 2 * Math.atan(Math.tan(47 * deg) / Math.max(.2, aspect)) / deg))
  const at = (scale: number): Pose => ({
    ...pose,
    pos: offset.clone().multiplyScalar(scale).add(pose.look),
    fov: Math.min(maxVfov, 2 * Math.atan(Math.tan(pose.fov * deg / 2) / scale) / deg),
  })
  const closest = at(Math.max(.01, limit))
  // Moving in and widening the lens keeps the look plane framed, but perspective pushes the near rail out of the
  // picture. A pose that showed the whole table keeps showing it: it comes in only as far as the table still fits.
  const corners = tableCorners(table)
  const extent = (p: Pose) => Math.max(...projectPose(p, aspect, corners).map(({ x, y, z }) => z < 1 ? Math.max(Math.abs(x), Math.abs(y)) : Infinity))
  const start = extent(pose)
  if (start > 1) return closest
  // The same free margin as the mode framed with (overview poses keep 3.5 %).
  const bound = Math.max(start, .965)
  const fits = (p: Pose) => extent(p) <= bound
  if (fits(closest)) return closest
  let lo = Math.max(.01, limit)
  let hi = 1
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2
    if (fits(at(mid))) hi = mid
    else lo = mid
  }
  return at(hi)
}


/** The target pose of a mode for a table and an aspect ratio (pure). */
export function poseFor(mode: CamMode, t: Table, aspect: number, ctx: PoseCtx): Pose {
  const portrait = aspect < 1
  const fov = MAX_FOV
  const zoom = clampZoom(ctx.zoom ?? 1)
  if (mode === 'top') {
    const look = new THREE.Vector3(0, 0, 0)
    // portrait: screen up = +x (the long side runs up the screen); landscape: screen up = −z (sim +y)
    const up = portrait ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, -1)
    const toCam = new THREE.Vector3(0, 1, 0)
    const p = overview(look, toCam, up, fov, aspect, t, ctx.safe, zoom)
    // when zoomed in on the top view, pan the focus smoothly toward the cue ball so pinch-zoom stays on the shot
    if (zoom < 1 && ctx.cue) {
      const k = Math.min(1, (1 - zoom) / 0.55)
      const cx = Math.max(-t.length * 0.45, Math.min(t.length * 0.45, ctx.cue.x))
      const cz = Math.max(-t.width * 0.45, Math.min(t.width * 0.45, -ctx.cue.y))
      const dx = (cx - p.look.x) * k
      const dz = (cz - p.look.z) * k
      p.look.x += dx
      p.look.z += dz
      p.pos.x += dx
      p.pos.z += dz
    }
    return p
  }
  if (mode === 'aim') {
    const cue = ctx.cue ?? { x: 0, y: 0 }
    const raw = ctx.dir ?? { x: 1, y: 0 }
    const l = Math.hypot(raw.x, raw.y) || 1
    const d3 = new THREE.Vector3(raw.x / l, 0, -raw.y / l)
    // scaled with the table: the snooker table is longer, the view reaches further ahead. The look point is only a
    // little ahead of the cue ball, so the cue drawn fully back (0.35 m) stays in the picture below it.
    // On narrow portrait phones (aspect < 1), pull back and pitch slightly steeper so the table width, side pockets,
    // and surrounding balls stay clearly visible instead of feeling like a narrow tunnel.
    const s = t.length / 2.54
    const basePitch = portrait ? Math.min(35, AIM_PITCH + (1 - Math.max(aspect, 0.42)) * 17) : AIM_PITCH
    const pitch0 = Math.max(basePitch * deg, Math.asin(Math.min(Math.max(ctx.elev ?? 0, 0), 0.99)) + AIM_ABOVE_CUE * deg)
    const up = new THREE.Vector3(0, 1, 0)
    if (ctx.stroke && 'box' in ctx.stroke) return strokeBoxPose(t, aspect, ctx.stroke.box, ctx.stroke.dir, ctx.elev ?? 0, ctx.safe)
    if (ctx.stroke) {
      // the old stroke pose (debug &oldcam=1): up behind it, the cue ball's start and the first object ball in the picture
      const { from, to } = ctx.stroke
      const a = new THREE.Vector3(from.x, t.R, -from.y)
      const b = to ? new THREE.Vector3(to.x, t.R, -to.y) : a.clone().addScaledVector(d3, 0.8 * s)
      const look = a.clone().add(b).multiplyScalar(0.5).setY(0)
      const pitch = Math.max(pitch0, STROKE_PITCH * deg)
      const toCam = d3.clone().multiplyScalar(-Math.cos(pitch)).setY(Math.sin(pitch))
      // out from under the HUD as the overview poses (on a phone the far ball would sit under the scoreboard)
      if (ctx.safe) {
        const f = fitSafe(look, toCam, up, fov, aspect, [a, b], STROKE_MARGIN, ctx.safe)
        const l = look.clone().add(f.shift)
        return { pos: l.clone().addScaledVector(toCam, Math.max(f.d, 1.1 * s) * zoom), look: l, up, fov }
      }
      const d = Math.max(fitDistance(look, toCam, up, fov, aspect, [a, b], STROKE_MARGIN), 1.1 * s)
      return { pos: look.clone().addScaledVector(toCam, d * zoom), look, up, fov }
    }
    const portraitScale = portrait ? Math.max(1, Math.min(2.1, 0.9 / Math.max(aspect, 0.42))) : 1
    const ahead = (portrait ? 0.36 : 0.18) * s
    const dist = 1.3 * s * portraitScale
    const look = new THREE.Vector3(cue.x, 0, -cue.y).addScaledVector(d3, ahead)
    const toCam = d3.clone().multiplyScalar(-Math.cos(pitch0)).setY(Math.sin(pitch0))
    const base: Pose = { pos: look.clone().addScaledVector(toCam, dist * zoom), look, up, fov }
    if (!ctx.targets) return base
    return aimFit({ ...base, pos: look.clone().addScaledVector(toCam, dist) }, toCam, d3, cue, ctx.targets, t, aspect, ctx.safe ?? NO_SAFE, s, dist, zoom)
  }
  // tv: from the near long side, towards the baulk end (landscape), or from behind the baulk end (portrait), steep
  // enough there that the table fills most of the image height (a flat view of its end leaves half the screen empty)
  const f = ctx.follow
  const lean = LEAN
  const look = new THREE.Vector3(
    f ? Math.max(-t.length / 2, Math.min(t.length / 2, f.x)) * lean : 0,
    0,
    f ? Math.max(-t.width / 2, Math.min(t.width / 2, f.z)) * lean : 0,
  )
  if (mode !== 'tv') {
    // a spectator: from where they stand, steeper on a phone held upright (the table must fill a narrow picture)
    const sp = (portrait ? SPECTATORS_PORTRAIT : SPECTATORS)[mode]
    const el = sp.el * deg
    const h = new THREE.Vector3(sp.h[0], sp.h[1], sp.h[2]).normalize()
    const toCam = h.multiplyScalar(Math.cos(el)).setY(Math.sin(el))
    // a wider angle than the tv camera's: a spectator stands in the room, a metre or two from the table (with 40° the
    // camera across the table stood behind the far wall, its wall lamp blinding the picture)
    return overview(look, toCam, new THREE.Vector3(0, 1, 0), portrait ? TV_PORTRAIT.fov : SPECTATOR_FOV, aspect, t, ctx.safe, zoom)
  }
  const el = (portrait ? TV_PORTRAIT.el : 36) * deg
  const h = portrait ? new THREE.Vector3(-1, 0, TV_PORTRAIT.side).normalize() : new THREE.Vector3(-0.42, 0, 1).normalize()
  const toCam = h.multiplyScalar(Math.cos(el)).setY(Math.sin(el))
  return overview(look, toCam, new THREE.Vector3(0, 1, 0), portrait ? TV_PORTRAIT.fov : fov, aspect, t, ctx.safe, zoom)
}

/**
 * The tv camera with the phone held upright: steeper and longer (a narrower angle from farther away), so the near end
 * of the table is not much wider than the far end and the table fills most of the image height.
 */
export const TV_PORTRAIT = { el: 74, fov: 26, side: 0 }

const NO_SAFE: Safe = { top: 0, bottom: 0, left: 0, right: 0 }

/**
 * The aim camera keeps what the shot is about in the part of the image the HUD leaves free: the cue ball, the cue drawn
 * back behind it, and `targets` (the ghost ball and the object ball, or none: AIM_REACH of the line of fire). The base
 * pose stays when all of it already fits (short shots look as before); else the camera keeps its heading and pitch,
 * slides parallel to the image and backs off as far as needed — never closer than the base pose. Both are judged at
 * zoom 1; the zoom then scales the distance (zoomed in, the player chose to see less).
 */
function aimFit(base: Pose, toCam: THREE.Vector3, d3: THREE.Vector3, cue: Vec2, targets: readonly Vec2[], t: Table, aspect: number, safe: Safe, s: number, minD: number, zoom: number): Pose {
  const c = new THREE.Vector3(cue.x, t.R, -cue.y)
  const pts = [c, c.clone().addScaledVector(d3, -AIM_BACK * s).setY(t.R * 2)]
  if (targets.length) for (const q of targets) pts.push(new THREE.Vector3(q.x, t.R, -q.y))
  else pts.push(c.clone().addScaledVector(d3, AIM_REACH * s))
  const x0 = -1 + 2 * (safe.left + AIM_MARGIN)
  const x1 = 1 - 2 * (safe.right + AIM_MARGIN)
  const y0 = -1 + 2 * (safe.bottom + AIM_MARGIN)
  const y1 = 1 - 2 * (safe.top + AIM_MARGIN)
  const fits = projectPose(base, aspect, pts).every((q) => q.z < 1 && q.z > -1 && q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1)
  if (fits) return { ...base, pos: base.look.clone().addScaledVector(toCam, minD * zoom) }
  const f = fitSafe(base.look, toCam, base.up, base.fov, aspect, pts, AIM_MARGIN, safe, minD)
  const l = base.look.clone().add(f.shift)
  // the zoom scales the fitted distance as it scales the base one (zoomed in, the player chose to see less)
  return { pos: l.clone().addScaledVector(toCam, f.d * zoom), look: l, up: base.up, fov: base.fov }
}

/**
 * The aim camera's pose for a stroke (pure): every ball that moves during it (`box`, padded by a ball radius) in the part
 * of the image the HUD leaves free, seen from behind the stroke (`dir`) at least STROKE_PITCH steep. The user's zoom does
 * not apply (it would break the fit). On a phone held upright the camera may look along the table's long axis instead,
 * when that frames the box much closer (a stroke across a narrow picture would put the camera metres high). A box over
 * OVERVIEW_SHARE of the table: the overview — the whole table (its rail tops) framed the same way, an oblique view from
 * behind the stroke. Not the tv pose itself: that one stands across the table and, held upright, 9–10 m from the aim
 * camera, a flight that at a calm speed (STROKE_VMAX) would leave the first moving balls out of the picture.
 */
/** The box covers more than OVERVIEW_SHARE of the table's area: the stroke pose frames the whole table. */
export function isOverview(t: Table, box: Box): boolean {
  return ((box.x1 - box.x0) * (box.y1 - box.y0)) / (t.length * t.width) > OVERVIEW_SHARE
}

/**
 * The last stroke pose and what it was made from: the aim camera asks for it every frame of a stroke with the same box
 * (fixed when the stroke starts), so it is computed once per box, aspect, heading, elevation and safe area. The pose is
 * shared: callers read it, never change it.
 */
let boxMemo: { t: Table; aspect: number; box: Box; x0: number; y0: number; x1: number; y1: number; dx: number; dy: number; elev: number; safe: string; pose: Pose } | null = null
const safeKey = (s?: Safe) => (s ? `${s.top},${s.bottom},${s.left},${s.right}` : '')

export function strokeBoxPose(t: Table, aspect: number, box: Box, dir: Vec2, elev: number, safe?: Safe): Pose {
  const m = boxMemo
  const sk = safeKey(safe)
  if (m && m.t === t && m.aspect === aspect && m.x0 === box.x0 && m.y0 === box.y0 && m.x1 === box.x1 && m.y1 === box.y1 && m.dx === dir.x && m.dy === dir.y && m.elev === elev && m.safe === sk)
    return m.pose
  const pose = strokeBoxPoseOf(t, aspect, box, dir, elev, safe)
  boxMemo = { t, aspect, box, x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1, dx: dir.x, dy: dir.y, elev, safe: sk, pose }
  return pose
}

function strokeBoxPoseOf(t: Table, aspect: number, box: Box, dir: Vec2, elev: number, safe?: Safe): Pose {
  const whole = isOverview(t, box)
  const fov = MAX_FOV
  const s = t.length / 2.54
  const pad = t.R
  const pts = whole
    ? tableCorners(t)
    : [
        [box.x0 - pad, box.y0 - pad],
        [box.x1 + pad, box.y0 - pad],
        [box.x1 + pad, box.y1 + pad],
        [box.x0 - pad, box.y1 + pad],
      ].map(([x, y]) => new THREE.Vector3(x, t.R, -y!))
  const look = whole ? new THREE.Vector3() : new THREE.Vector3((box.x0 + box.x1) / 2, 0, -(box.y0 + box.y1) / 2)
  const pitch = Math.max(STROKE_PITCH * deg, AIM_PITCH * deg, Math.asin(Math.min(Math.max(elev, 0), 0.99)) + AIM_ABOVE_CUE * deg)
  const up = new THREE.Vector3(0, 1, 0)
  const l = Math.hypot(dir.x, dir.y) || 1
  const heading = new THREE.Vector3(dir.x / l, 0, -dir.y / l)
  const fit = (h: THREE.Vector3) => {
    const toCam = h.clone().multiplyScalar(-Math.cos(pitch)).setY(Math.sin(pitch))
    return { toCam, ...fitSafe(look, toCam, up, fov, aspect, pts, BOX_MARGIN, safe ?? NO_SAFE, 1.1 * s) }
  }
  let best = fit(heading)
  if (aspect < 1) {
    // upright phone: along the long axis (the way the stroke runs along it) if that is much closer
    const axis = new THREE.Vector3(heading.x < 0 ? -1 : 1, 0, 0)
    const alt = fit(axis)
    if (alt.d < 0.8 * best.d) best = alt
  }
  const at = look.clone().add(best.shift)
  return { pos: at.clone().addScaledVector(best.toCam, best.d), look: at, up, fov }
}

const framed = new WeakMap<Table, THREE.Vector3[]>()
/** What the overview poses keep in the picture: the rail corners and, on pool, the ball return at the head end. */
export function overviewPoints(t: Table): THREE.Vector3[] {
  let pts = framed.get(t)
  if (!pts) {
    pts = tableCorners(t)
    if (t.kind === 'pool') for (const p of troughBounds(troughFor(t, t.R), t.R)) pts.push(new THREE.Vector3(p.x, p.z, -p.y))
    framed.set(t, pts)
  }
  return pts
}

/**
 * An overview pose (top, tv): the whole table — and the pool ball return — in the picture (out from under the HUD), the
 * distance times the zoom.
 */
function overview(look: THREE.Vector3, toCam: THREE.Vector3, up: THREE.Vector3, fov: number, aspect: number, t: Table, safe: Safe | undefined, zoom: number): Pose {
  const pts = overviewPoints(t)
  const margin = aspect < 1 ? FIT_MARGIN_PORTRAIT : FIT_MARGIN
  if (!safe) {
    const d = fitDistance(look, toCam, up, fov, aspect, pts, margin)
    return { pos: look.clone().addScaledVector(toCam, d * zoom), look, up, fov }
  }
  const { d, shift } = fitSafe(look, toCam, up, fov, aspect, pts, margin, safe)
  const l = look.clone().add(shift)
  return { pos: l.clone().addScaledVector(toCam, d * zoom), look: l, up, fov }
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
  private readonly zooms: Record<CamMode, number> = { aim: 1, top: 1, tv: 1, side: 1, far: 1, corner: 1, end: 1 }
  /**
   * The spring rate off a stroke: SPRING, or SPRING_RETURN from the end of a hold until the camera has settled on a goal
   * that is not a stroke pose (a hold can end before the stroke pose is dropped: slow motion near the end of a stroke).
   */
  private rate = SPRING
  /** Seconds left of the snappy zoom spring (pinch / wheel / reset). */
  private zoomBoost = 0
  /** The goal frozen while the camera holds after a stroke, and the seconds left. */
  private held: { g: number[]; left: number } | null = null
  /** The tv lean's follow point as used (eased towards the moving balls when they are slow), and the fastest ball. */
  private leanAt: THREE.Vector3 | null = null
  /** Per-frame scratch (no allocation in `update`): the lean point's storage, its step, the spring's last state, the placed pose. */
  private readonly leanVec = new THREE.Vector3()
  private readonly gapVec = new THREE.Vector3()
  private readonly was = new Array<number>(N).fill(0)
  private readonly upVec = new THREE.Vector3()
  private readonly placePose: Pose = { pos: new THREE.Vector3(), look: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), fov: 40 }
  private fastest = 0
  opponentOverview = false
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
    // the player picked another camera (or the game did, for a replay or placing): no hold, the normal glide
    this.held = null
    this.rate = SPRING
  }

  fit(t: Table, aspect: number): void {
    this.table = t
    this.aspect = aspect
  }

  /**
   * The point of interest of the tv camera (three space; e.g. the moving balls' centre) and the fastest ball's speed
   * (m/s). Under LEAN_SLOW the lean eases towards it (and back to the centre without one) at a capped speed instead of
   * following a stopping ball; with no speed given a target is followed at once, no target counts as at rest.
   */
  follow(target: THREE.Vector3 | null, fastest = target ? Infinity : 0): void {
    this.ctx.follow = target ?? undefined
    this.fastest = fastest
  }

  /** The camera's look point now (three space). */
  get lookPoint(): THREE.Vector3 {
    return this.x ? new THREE.Vector3(this.x[3], this.x[4], this.x[5]) : new THREE.Vector3()
  }

  /** Cue ball (sim), stroke direction (sim) and cue elevation (sine) for the aim camera. */
  aim(cue: Vec2, dir: Vec2, elev = 0, targets?: readonly Vec2[]): void {
    this.ctx.cue = { ...cue }
    this.ctx.dir = { ...dir }
    this.ctx.elev = elev
    this.ctx.targets = targets?.map((q) => ({ ...q }))
  }

  /** The zoom of the mode on now (kept per mode for the session). */
  get zoom(): number {
    return this.zooms[this.current]
  }

  /** Zooms the camera on now by `factor` (< 1: closer). The overhead view keeps the table large enough to play. */
  zoomBy(factor: number): void {
    if (!Number.isFinite(factor) || factor <= 0) return
    const cap = this.current === 'top' ? TOP_ZOOM_MAX : ZOOM_MAX
    this.zooms[this.current] = Math.min(cap, clampZoom(this.zooms[this.current] * factor))
    this.zoomBoost = 0.25
  }

  /** Resets the current camera's zoom back to 1. */
  resetZoom(): void {
    this.zooms[this.current] = 1
    this.zoomBoost = 0.25
  }

  /**
   * The old stroke pose (debug `&oldcam=1`: cue start and first object ball, the base spring), or null after any stroke
   * (a hold running keeps the camera where it is until it ends).
   */
  stroke(from: Vec2 | null, to: Vec2 | null = null): void {
    this.ctx.stroke = from ? { from: { ...from }, to: to ? { ...to } : null } : undefined
  }

  /**
   * A stroke runs: the aim camera frames `box` (every ball that moves during it) from behind `dir`, eased in on the
   * fast stroke spring. Ends a hold of the previous stroke.
   */
  strokeBox(box: Box | null, dir: Vec2): void {
    this.ctx.stroke = box ? { box: { ...box }, dir: { ...dir } } : undefined
    this.held = null
    this.rate = SPRING
  }

  /** The balls rest: the camera keeps its goal for `seconds` (whatever the poses do), then returns on the slow spring. */
  hold(seconds: number): void {
    if (!this.goal) return
    this.held = { g: flat(this.goal), left: seconds }
  }

  /** Ends a hold at once (a replay, a new game). */
  unhold(): void {
    this.held = null
  }

  /** The camera holds after a stroke (the computer's turn and the place / call views wait for it). */
  get holding(): boolean {
    return this.held !== null
  }

  /** A stroke pose is set (the aim camera rises behind a stroke). */
  get stroking(): boolean {
    return this.ctx.stroke !== undefined
  }

  /**
   * The pose the aim camera is heading for while a stroke pose is set (null otherwise: the other goals move with the
   * balls). Fixed from the moment the stroke's result arrived, so the UI can prepare for it before the playback starts.
   */
  get strokeGoal(): Pose | null {
    return this.mode === 'aim' && this.ctx.stroke !== undefined && 'box' in this.ctx.stroke ? this.goal : null
  }

  /** The HUD's share of the image (the overview poses keep the table out from under it). */
  safe(s: Safe | null): void {
    this.ctx.safe = s ?? undefined
  }

  /** The HUD's share of the image as last measured, or null. */
  get safeArea(): Safe | null {
    return this.ctx.safe ? { ...this.ctx.safe } : null
  }

  /**
   * The poses the cameras can take in play from here (top, tv, the aim camera behind and over a stroke), for the
   * warm-up (app/warm.ts): what they see is compiled before it is first shown.
   */
  poses(): Pose[] {
    if (!this.table) return []
    const t = this.table
    const cue = this.ctx.cue ?? { x: 0, y: 0 }
    const ctx = { ...this.ctx, follow: undefined }
    return [
      poseFor('top', t, this.aspect, ctx),
      poseFor('tv', t, this.aspect, ctx),
      ...(Object.keys(SPECTATORS) as Spectator[]).map((m) => poseFor(m, t, this.aspect, ctx)),
      poseFor('aim', t, this.aspect, { ...ctx, stroke: { from: cue, to: null } }),
    ]
  }

  get aspectRatio(): number {
    return this.aspect
  }

  /** Distance from the camera to its look point (the depth-of-field focus of the tv camera). */
  focusDistance(): number {
    return this.goal ? this.camera.position.distanceTo(new THREE.Vector3(this.x![3], this.x![4], this.x![5])) : 3
  }

  update(dt: number): void {
    if (!this.table) return
    const still = this.reducedMotion()
    const h = Math.min(Math.max(dt, 0), 0.1)
    // reduced motion: poses jump, so a tv camera leaning towards the moving balls would jerk every frame — it stays put
    if (still) this.leanAt = null
    else {
      const target = this.ctx.follow ?? null
      if (this.fastest >= LEAN_SLOW || this.leanAt === null) this.leanAt = target ? this.leanVec.copy(target) : null
      else {
        // slow balls: ease the lean (towards them, or back to the centre) so the look point moves ≤ LEAN_LOOK_MAX
        const gap = this.gapVec.set(0, 0, 0)
        if (target) gap.copy(target)
        gap.sub(this.leanAt)
        const step = (LEAN_LOOK_MAX / LEAN) * h
        if (gap.length() > step) gap.setLength(step)
        this.leanAt.add(gap)
        if (!target && this.leanAt.lengthSq() < 1e-12) this.leanAt = null
      }
    }
    const zoom = this.opponentOverview ? 1 : this.zoom
    const ctx = { ...this.ctx, zoom, follow: this.leanAt ?? undefined }
    const pose = poseFor(this.mode, this.table, this.aspect, ctx)
    this.goal = this.poseHook ? this.poseHook(this.mode, pose) : this.mode === 'top' ? pose : frameInsideRoom(pose, this.table, this.aspect)
    const held = this.held
    const g = held ? held.g : flat(this.goal)
    const boxPose = this.mode === 'aim' && this.ctx.stroke !== undefined && 'box' in this.ctx.stroke && !held
    if (this.zoomBoost > 0) this.zoomBoost = Math.max(0, this.zoomBoost - h)
    const w = boxPose ? SPRING_STROKE : this.zoomBoost > 0 && !held ? Math.max(this.rate, SPRING_ZOOM) : this.rate
    if (!this.x || still) {
      this.x = g
      this.v.fill(0)
    } else {
      const was = this.was
      for (let i = 0; i < N; i++) was[i] = this.x[i]!
      for (let i = 0; i < N; i++) [this.x[i], this.v[i]] = springStep(this.x[i]!, this.v[i]!, g[i]!, h, w)
      // into the stroke pose: fast, but the camera (and its look point) never moves faster than STROKE_VMAX — a long way
      // (the overview, metres away) is a steady glide, not a whip. All components scaled alike: the view stays coherent
      if (boxPose && h > 0) {
        const step = Math.max(Math.hypot(this.x[0]! - was[0]!, this.x[1]! - was[1]!, this.x[2]! - was[2]!), Math.hypot(this.x[3]! - was[3]!, this.x[4]! - was[4]!, this.x[5]! - was[5]!))
        const f = (STROKE_VMAX * h) / step
        if (f < 1)
          for (let i = 0; i < N; i++) {
            this.x[i] = was[i]! + (this.x[i]! - was[i]!) * f
            this.v[i] = (this.x[i]! - was[i]!) / h
          }
      }
    }
    if (held) {
      held.left -= Math.max(dt, 0)
      if (held.left <= 1e-9) {
        this.held = null
        this.rate = SPRING_RETURN
      }
    }
    const x = this.x
    this.settled = !held && x.every((xi, i) => Math.abs(xi - g[i]!) < 1e-4 && Math.abs(this.v[i]!) < 1e-3)
    if (this.settled && !this.ctx.stroke) this.rate = SPRING
    this.settledMode = this.settled ? this.mode : null
    const up = this.upVec.set(x[6]!, x[7]!, x[8]!)
    if (up.lengthSq() < 1e-8) up.set(0, 1, 0)
    const p = this.placePose
    p.pos.set(x[0]!, x[1]!, x[2]!)
    p.look.set(x[3]!, x[4]!, x[5]!)
    p.up = up.normalize()
    p.fov = x[9]!
    place(this.camera, p, this.aspect)
  }
}
