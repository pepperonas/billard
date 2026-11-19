import type { Ball, Physics, Vec3 } from './types.ts'
import { cross3, norm, sub } from './vec.ts'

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
 * If both balls have z = 0 this is exactly the step-1 2D impact (bit-identical); otherwise
 * `collideBalls3` handles the airborne case.
 */
export function collideBalls(a: Ball, b: Ball, R: number, m: number, ph: Physics): number {
  if (a.z !== 0 || b.z !== 0) return collideBalls3(a, b, R, m, ph)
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
    const jt = Math.min(ph.muBall * jn, (sl * m) / 7)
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
 * Applies a vertical velocity change: a ball on the cloth (`ground`) does not take a downward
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

/** Below this horizontal centre offset (m) a ball resting on another counts as exactly centred. */
const CENTRED = 1e-9
/** Fixed symmetry break (m, along +x) for an exactly centred ball on top of another. */
const TIP_OFFSET = 1e-6

/**
 * Impact when at least one ball is off the cloth: 3D line of centres n (centre height R + z),
 * same impulse model as the 2D case (restitution, friction capped at the sticking impulse).
 * Horizontal changes act on v and w as usual. The vertical part of each ball's velocity change
 * goes to vz, except that a ball lying on the cloth (z = 0 and vz = 0) does not take a downward
 * part (absorbed by the cloth; this only removes energy).
 *
 * Order: impulse first, positional correction second. A ball supported by another gains
 * vz = -g·h per substep in flight; the impulse removes the normal part of that velocity and
 * leaves the tangential part, whose horizontal component is g·h·nz·sin(tilt) away from the
 * supporting ball (sin = horizontal offset / 2R). That is gravity along the sphere, so the
 * unstable balance grows exponentially (time constant ~ sqrt(2R/g) ≈ 0.08 s). (The opposite
 * order let the energy-paid lift below consume vz first: no impulse, no tip-off.)
 * Symmetry break: an upper ball whose horizontal offset is below CENTRED is moved TIP_OFFSET
 * along +x (deterministic; only increases the distance, costs no energy).
 *
 * Positional correction: the overlap is removed along n with the vertical part given to the
 * airborne ball(s) and paid from their vertical kinetic energy (`shiftZ`); whatever vertical
 * correction that cannot pay for is made up by separating the balls horizontally (no energy
 * cost). That horizontal make-up moves only airborne balls, so a ball on the cloth is never
 * pushed beyond a cushion line by it. The correction never raises the total energy including m·g·z.
 */
function collideBalls3(a: Ball, b: Ball, R: number, m: number, ph: Physics): number {
  const ga = a.z === 0 && a.vz === 0
  const gb = b.z === 0 && b.vz === 0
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
  const overlap = 2 * R - dist

  const vn = (a.v.x - b.v.x) * n.x + (a.v.y - b.v.y) * n.y + (a.vz - b.vz) * n.z
  if (vn > 0) impulse3(a, b, ga, gb, n, vn, R, m, ph)

  if (overlap > 0) {
    const h = overlap / 2
    a.p.x -= n.x * h
    a.p.y -= n.y * h
    b.p.x += n.x * h
    b.p.y += n.y * h
    const vz = overlap * n.z // wanted increase of b.z - a.z
    if (ga) shiftZ(b, vz, ph.g)
    else if (gb) shiftZ(a, -vz, ph.g)
    else {
      shiftZ(a, -vz / 2, ph.g)
      shiftZ(b, vz / 2, ph.g)
    }
    // horizontal make-up for any vertical correction that was not paid for (airborne balls only)
    dx = b.p.x - a.p.x
    dy = b.p.y - a.p.y
    dz = b.z - a.z
    const need = 4 * R * R - dz * dz
    const hd2 = dx * dx + dy * dy
    if (need > 0 && hd2 < need) {
      const hd = Math.sqrt(hd2)
      const ux = hd > 0 ? dx / hd : 1
      const uy = hd > 0 ? dy / hd : 0
      const push = Math.sqrt(need) - hd
      const fa = ga ? 0 : gb ? 1 : 0.5
      a.p.x -= ux * push * fa
      a.p.y -= uy * push * fa
      b.p.x += ux * push * (1 - fa)
      b.p.y += uy * push * (1 - fa)
    }
  }
  return vn > 0 ? vn : 0
}

function impulse3(a: Ball, b: Ball, ga: boolean, gb: boolean, n: Vec3, vn: number, R: number, m: number, ph: Physics): void {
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

  const jn = ((1 + ph.eBall) * m * vn) / 2
  // velocity change of a (b gets the opposite)
  let dvx = (-jn / m) * n.x
  let dvy = (-jn / m) * n.y
  let dvz = (-jn / m) * n.z
  if (sl > 1e-12) {
    const jt = Math.min(ph.muBall * jn, (sl * m) / 7)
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
