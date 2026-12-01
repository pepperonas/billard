import type { Ball, Physics, Vec3 } from './types.ts'
import { ballFriction, cross3, norm, sub } from './vec.ts'
import { CUE } from './cue.ts'

/** Contact test on the 3D centre distance (centre height R + z; for two balls on the cloth dz = 0, the plain 2D test). */
export const touching = (a: Ball, b: Ball, R: number): boolean => {
  const dx = b.p.x - a.p.x
  const dy = b.p.y - a.p.y
  const dz = b.z - a.z
  const lim = 2 * R + 1e-9
  return dx * dx + dy * dy + dz * dz <= lim * lim
}

/**
 * Ball-ball impact with friction throw. Returns the approach speed along the line of
 * centres (0 = no impact, balls are separating or at rest relative to each other).
 * Routing is by height only: if both balls have z = 0 this is exactly the step-1 2D impact
 * (bit-identical, also for a ball at z = 0 with vz ≠ 0, e.g. one lifting off); otherwise
 * `collideBalls3` handles the airborne case (`dt` = substep length, bounds the overlap rewind).
 *
 * `correct = false` is the predictive, velocity-only pass of `step` (before airborne balls
 * move; `allow` = approach speed along n that is still allowed, gap / dt). It acts only through
 * `collideBalls3`: with both z = 0 it does nothing and returns 0 (no impact, no overlap
 * correction) — such a pair, e.g. a ball just lifting off next to a resting one, is resolved by
 * the regular contact pass after the move.
 */
export function collideBalls(
  a: Ball,
  b: Ball,
  R: number,
  m: number,
  ph: Physics,
  correct = true,
  allow = 0,
  dt = 0,
): number {
  if (a.z !== 0 || b.z !== 0) return collideBalls3(a, b, R, m, ph, correct, allow, dt)
  if (!correct) return 0
  const d = sub(b.p, a.p)
  const dist = Math.sqrt(d.x * d.x + d.y * d.y)
  const n = dist > 0 ? norm(d) : { x: 1, y: 0 }
  const overlap = 2 * R - dist
  if (overlap > 0) {
    const h = overlap / 2
    a.p.x -= n.x * h
    a.p.y -= n.y * h
    b.p.x += n.x * h
    b.p.y += n.y * h
  }
  const vn = (a.v.x - b.v.x) * n.x + (a.v.y - b.v.y) * n.y
  if (!(vn > 0)) return 0

  // 3D slip at the contact point from the pre-impact state: r_a = R n, r_b = -R n (n.z = 0).
  const rn: Vec3 = { x: R * n.x, y: R * n.y, z: 0 }
  const wa = cross3(a.w, rn)
  const wb = cross3(b.w, { x: -rn.x, y: -rn.y, z: 0 })
  let sx = a.v.x + wa.x - (b.v.x + wb.x)
  let sy = a.v.y + wa.y - (b.v.y + wb.y)
  const sz = wa.z - wb.z
  const sn = sx * n.x + sy * n.y
  sx -= sn * n.x
  sy -= sn * n.y
  const sl = Math.sqrt(sx * sx + sy * sy + sz * sz)

  const jn = ((1 + ph.eBall) * m * vn) / 2
  a.v.x -= (jn / m) * n.x
  a.v.y -= (jn / m) * n.y
  b.v.x += (jn / m) * n.x
  b.v.y += (jn / m) * n.y

  if (sl > 1e-12) {
    const jt = Math.min(ballFriction(ph, sl) * jn, (sl * m) / 7)
    // Friction on a opposes the slip (3D impulse); the z velocity change is discarded, the spin change kept.
    const J: Vec3 = { x: (-jt * sx) / sl, y: (-jt * sy) / sl, z: (-jt * sz) / sl }
    a.v.x += J.x / m
    a.v.y += J.y / m
    b.v.x -= J.x / m
    b.v.y -= J.y / m
    const I = 0.4 * m * R * R
    // dw = (r x J) / I; for ball b both r and J flip sign, so the change is identical.
    const dw = cross3(rn, J)
    a.w.x += dw.x / I
    a.w.y += dw.y / I
    a.w.z += dw.z / I
    b.w.x += dw.x / I
    b.w.y += dw.y / I
    b.w.z += dw.z / I
  }
  return vn
}

/**
 * Applies a vertical velocity change: a ball on the cloth (z = 0) does not take a downward
 * change (the cloth absorbs it), an upward one becomes its vz; an airborne ball takes it all.
 */
const addVz = (b: Ball, ground: boolean, d: number) => {
  if (!ground || d > 0) b.vz += d
}

/**
 * Lifts (dz > 0) or lowers ball `b` by up to `dz`, paying the potential energy m·g·dz out of
 * its vertical kinetic energy (|vz| shrinks, its sign is kept), so the positional correction
 * never adds energy. A lift is limited to vz²/(2g); a ball is never pushed below the cloth.
 * Returns the height change actually applied.
 */
const shiftZ = (b: Ball, dz: number, g: number): number => {
  let d = dz
  if (d > 0) {
    d = Math.min(d, (b.vz * b.vz) / (2 * g))
    const v2 = Math.max(0, b.vz * b.vz - 2 * g * d)
    b.vz = Math.sign(b.vz) * Math.sqrt(v2)
  } else if (b.z + d < 0) d = -b.z
  b.z += d
  return d
}

/** Below this horizontal centre offset (m) a ball on top of another counts as exactly centred. */
const CENTRED = 1e-9
/** Fixed symmetry break (m, along +x) for an exactly centred ball on top of another. */
const TIP_OFFSET = 1e-6
/**
 * Overlaps up to this depth (m) are tolerated, not corrected: resting contact is handled at
 * velocity level (see `step`), and correcting its residual micro-overlap would move a supported
 * ball without velocity. Impact overlaps above it are undone by a rewind (see `collideBalls3`).
 */
const OVERLAP_TOL = 5e-5

/**
 * Impact when at least one ball is off the cloth: 3D line of centres n (centre height R + z).
 *
 * Normal impulse with the correct effective mass: a ball lying on the cloth (z = 0) cannot
 * move down, so it responds to the normal impulse only horizontally (inverse mass |n_xy|²/m
 * along n instead of 1/m): jn = (1 + e)·vn·m / (ka + kb), ka = |n_xy|² for a ball on the
 * cloth, 1 otherwise (both airborne: the step-1 formula). Restitution e = eBall for approach
 * speeds ≥ CUE.contactRestVz, 0 below (resting contact). Friction as in 2D (capped at sl·m/7).
 * Vertical velocity changes go to vz, except that a ball on the cloth does not take a downward
 * part (the cloth absorbs it). The impulse only removes energy.
 *
 * `correct = false` (the predictive velocity pass in `step`, before airborne balls move):
 * resting contacts only. The approach beyond `allow` (= gap/dt) is removed with e = 0, so the
 * ball closes the gap and touches without overlapping. A supported ball's gravity-gained
 * normal velocity is removed and its tangential part stays: the tangential acceleration
 * g·sinφ·cosφ along the supporting sphere, i.e. the physical tip-off. Impacts
 * (vn ≥ contactRestVz) are left to the regular contact pass (bouncing before the move would add
 * energy: gravity was already added to the velocity for the whole substep). Returns vn if an impulse was applied.
 *
 * `correct = true` (regular contact pass, after the move): impulse, then an overlap above
 * OVERLAP_TOL is undone by rewinding each airborne ball along its velocity at the time of this
 * call (at most `dt`). That is the velocity it moved with in this substep unless an earlier pair
 * in the same contact pass (a cluster impact) has already changed it; then the rewind follows
 * the velocity after that pair's impulse, i.e. it approximates the travelled path — still no
 * jump across the line of centres. The lift of a rewind is paid from vz (`shiftZ`), so energy including m·g·z never
 * rises. A remaining overlap is removed by pushing a ball on the cloth horizontally away, or
 * tolerated (≤ 2e-4 m in all tested cases).
 *
 * Symmetry break: an upper ball whose horizontal offset is below CENTRED is moved TIP_OFFSET
 * along +x (deterministic, one time, only increases the distance; costs no energy).
 */
function collideBalls3(a: Ball, b: Ball, R: number, m: number, ph: Physics, correct: boolean, allow: number, dt: number): number {
  const ga = a.z === 0
  const gb = b.z === 0
  let dx = b.p.x - a.p.x
  let dy = b.p.y - a.p.y
  let dz = b.z - a.z
  if (dz !== 0 && dx * dx + dy * dy < CENTRED * CENTRED) {
    if (dz > 0) b.p.x += TIP_OFFSET
    else a.p.x += TIP_OFFSET
    dx = b.p.x - a.p.x
  }
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
  const n: Vec3 = dist > 0 ? { x: dx / dist, y: dy / dist, z: dz / dist } : { x: 0, y: 0, z: 1 }
  const vn = (a.v.x - b.v.x) * n.x + (a.v.y - b.v.y) * n.y + (a.vz - b.vz) * n.z

  if (!correct) {
    if (!(vn < CUE.contactRestVz) || !(vn - allow > 0)) return 0
    impulse3(a, b, ga, gb, n, vn - allow, 0, R, m, ph)
    return vn
  }

  // closing speed contributed by each airborne ball (pre-impact), for the rewind
  const ca = ga ? 0 : Math.max(0, a.v.x * n.x + a.v.y * n.y + a.vz * n.z)
  const cb = gb ? 0 : Math.max(0, -(b.v.x * n.x + b.v.y * n.y + b.vz * n.z))
  const avx = a.v.x
  const avy = a.v.y
  const avz = a.vz
  const bvx = b.v.x
  const bvy = b.v.y
  const bvz = b.vz
  let hit = 0
  if (vn > 0) {
    impulse3(a, b, ga, gb, n, vn, vn < CUE.contactRestVz ? 0 : ph.eBall, R, m, ph)
    hit = vn
  }

  const overlap = 2 * R - dist
  if (overlap > OVERLAP_TOL) {
    const c = ca + cb
    if (c > 0) {
      const t = Math.min(dt, overlap / c)
      if (ca > 0) rewind(a, avx, avy, avz, t, ph.g)
      if (cb > 0) rewind(b, bvx, bvy, bvz, t, ph.g)
    }
    dx = b.p.x - a.p.x
    dy = b.p.y - a.p.y
    dz = b.z - a.z
    const need = 4 * R * R - dz * dz
    const hd2 = dx * dx + dy * dy
    if ((ga || gb) && need > 0 && hd2 < need) {
      // remaining overlap: push the ball on the cloth away horizontally (never an airborne one)
      const hd = Math.sqrt(hd2)
      const ux = hd > 0 ? dx / hd : 1
      const uy = hd > 0 ? dy / hd : 0
      const push = Math.sqrt(need) - hd
      if (ga) {
        a.p.x -= ux * push
        a.p.y -= uy * push
      } else {
        b.p.x += ux * push
        b.p.y += uy * push
      }
    }
  }
  return hit
}

/**
 * Moves an airborne ball back along the velocity (vx, vy, vz) it travelled with, for time t.
 * The height change goes through `shiftZ` (a lift is paid from vz); if only part of the lift
 * can be paid, the horizontal rewind is scaled to the same fraction.
 */
function rewind(b: Ball, vx: number, vy: number, vz: number, t: number, g: number): void {
  const want = -vz * t
  const got = shiftZ(b, want, g)
  const f = want !== 0 ? got / want : 1
  b.p.x -= vx * t * f
  b.p.y -= vy * t * f
}

/** Normal impulse removing (1 + e)·vn of relative approach (effective mass, see `collideBalls3`) plus friction. */
function impulse3(a: Ball, b: Ball, ga: boolean, gb: boolean, n: Vec3, vn: number, e: number, R: number, m: number, ph: Physics): void {
  const rn: Vec3 = { x: R * n.x, y: R * n.y, z: R * n.z }
  const wa = cross3(a.w, rn)
  const wb = cross3(b.w, { x: -rn.x, y: -rn.y, z: -rn.z })
  let sx = a.v.x + wa.x - (b.v.x + wb.x)
  let sy = a.v.y + wa.y - (b.v.y + wb.y)
  let sz = a.vz + wa.z - (b.vz + wb.z)
  const sn = sx * n.x + sy * n.y + sz * n.z
  sx -= sn * n.x
  sy -= sn * n.y
  sz -= sn * n.z
  const sl = Math.sqrt(sx * sx + sy * sy + sz * sz)

  const hz = n.x * n.x + n.y * n.y
  const jn = ((1 + e) * m * vn) / ((ga ? hz : 1) + (gb ? hz : 1))
  // velocity change of a (b gets the opposite)
  let dvx = (-jn / m) * n.x
  let dvy = (-jn / m) * n.y
  let dvz = (-jn / m) * n.z
  if (sl > 1e-12) {
    const jt = Math.min(ballFriction(ph, sl) * jn, (sl * m) / 7)
    const J: Vec3 = { x: (-jt * sx) / sl, y: (-jt * sy) / sl, z: (-jt * sz) / sl }
    dvx += J.x / m
    dvy += J.y / m
    dvz += J.z / m
    const I = 0.4 * m * R * R
    const dw = cross3(rn, J)
    a.w.x += dw.x / I
    a.w.y += dw.y / I
    a.w.z += dw.z / I
    b.w.x += dw.x / I
    b.w.y += dw.y / I
    b.w.z += dw.z / I
  }
  a.v.x += dvx
  a.v.y += dvy
  b.v.x -= dvx
  b.v.y -= dvy
  addVz(a, ga, dvz)
  addVz(b, gb, -dvz)
}
