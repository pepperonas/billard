import type { Ball, Physics } from './types.ts'
import { norm, sub } from './vec.ts'

export const touching = (a: Ball, b: Ball, R: number): boolean => {
  const dx = b.p.x - a.p.x
  const dy = b.p.y - a.p.y
  const lim = 2 * R + 1e-9
  return dx * dx + dy * dy <= lim * lim
}

/**
 * Ball-ball impact with friction throw. Returns the approach speed along the line of
 * centres (0 = no impact, balls are separating or at rest relative to each other).
 */
export function collideBalls(a: Ball, b: Ball, R: number, m: number, ph: Physics): number {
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

  // Slip at the contact point (in plane), from the pre-impact state: r_a = R n, r_b = -R n.
  const wz = a.w.z + b.w.z
  let sx = a.v.x - b.v.x - wz * R * n.y
  let sy = a.v.y - b.v.y + wz * R * n.x
  const sn = sx * n.x + sy * n.y
  sx -= sn * n.x
  sy -= sn * n.y
  const sl = Math.sqrt(sx * sx + sy * sy)

  const jn = ((1 + ph.eBall) * m * vn) / 2
  a.v.x -= (jn / m) * n.x
  a.v.y -= (jn / m) * n.y
  b.v.x += (jn / m) * n.x
  b.v.y += (jn / m) * n.y

  if (sl > 1e-12) {
    const jt = Math.min(ph.muBall * jn, (sl * m) / 7)
    // Friction on a opposes the slip; the z-part of the velocity change is zero (J lies in the plane).
    const jx = (-jt * sx) / sl
    const jy = (-jt * sy) / sl
    a.v.x += jx / m
    a.v.y += jy / m
    b.v.x -= jx / m
    b.v.y -= jy / m
    const I = 0.4 * m * R * R
    // dw = (r x J) / I, only the z-component is non-zero for in-plane r and J.
    const dwa = (R * (n.x * jy - n.y * jx)) / I
    a.w.z += dwa
    b.w.z += dwa // r_b = -r_a and J_b = -J_a: same sign
  }
  return vn
}
