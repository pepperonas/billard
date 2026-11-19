import type { Ball, Physics, Vec3 } from './types.ts'
import { cross3, norm, sub } from './vec.ts'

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
