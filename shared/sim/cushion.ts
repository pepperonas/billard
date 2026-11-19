import type { Ball, Physics, Segment, Vec2, Vec3 } from './types.ts'
import { cross3 } from './vec.ts'

/**
 * Closest point of `seg` to the ball centre. Returns the unit normal from that point to
 * the centre (interior or endpoint contact, also works from behind a jaw) and the
 * penetration depth R - distance. Null when not touching.
 */
export function cushionContact(b: Ball, seg: Segment, R: number): { n: Vec2; depth: number } | null {
  const abx = seg.b.x - seg.a.x
  const aby = seg.b.y - seg.a.y
  const l2 = abx * abx + aby * aby
  let t = l2 > 0 ? ((b.p.x - seg.a.x) * abx + (b.p.y - seg.a.y) * aby) / l2 : 0
  t = Math.max(0, Math.min(1, t))
  const dx = b.p.x - (seg.a.x + abx * t)
  const dy = b.p.y - (seg.a.y + aby * t)
  const dist = Math.sqrt(dx * dx + dy * dy)
  if (!(dist < R)) return null
  const n = dist > 1e-12 ? { x: dx / dist, y: dy / dist } : { x: seg.n.x, y: seg.n.y }
  return { n, depth: R - dist }
}

/**
 * Simplified Han cushion model. The rubber nose touches the ball above its centre
 * (sin(theta) = noseH/R - 1), so contact vector r = R(-n cos(theta), sin(theta)).
 * Normal impulse is horizontal along n; friction opposes the 3D slip at the nose,
 * capped by the sticking impulse 2m/7 |s|. Returns the approach speed (0 = no impact).
 *
 * Effet sign convention (cushion normal n = +y, ball travelling towards -x): w.z > 0
 * makes the nose contact point move in +x, i.e. against the travel direction. That is
 * "running english": the cushion grips less, the rebound runs on and the angle widens.
 */
export function bounceCushion(b: Ball, n: Vec2, depth: number, R: number, m: number, ph: Physics): number {
  if (depth > 0) {
    b.p.x += n.x * depth
    b.p.y += n.y * depth
  }
  const vn = -(b.v.x * n.x + b.v.y * n.y)
  if (!(vn > 0)) return 0

  const sinT = ph.noseH / R - 1
  const cosT = Math.sqrt(1 - sinT * sinT)
  const r: Vec3 = { x: -R * n.x * cosT, y: -R * n.y * cosT, z: R * sinT }
  const wr = cross3(b.w, r)
  let sx = b.v.x + wr.x
  let sy = b.v.y + wr.y
  let sz = wr.z
  // remove the component along the contact normal -r/R
  const sr = (sx * r.x + sy * r.y + sz * r.z) / (R * R)
  sx -= sr * r.x
  sy -= sr * r.y
  sz -= sr * r.z
  const sl = Math.sqrt(sx * sx + sy * sy + sz * sz)

  const jn = (1 + ph.eCushion) * m * vn
  // Han model: the normal force acts along the contact normal -r/R. Its horizontal part is jn*n
  // (restitution as specified); its vertical part presses the ball into the cloth (reaction absorbed
  // there, z velocity discarded) and, being parallel to r, produces no torque. A purely horizontal
  // Jn applied at the raised contact point would exert a torque and feed spin energy in (energy rose).
  let J: Vec3 = { x: jn * n.x, y: jn * n.y, z: (-jn * sinT) / cosT }
  if (sl > 1e-12) {
    const jt = Math.min(ph.muCushion * jn, (sl * 2 * m) / 7)
    J = { x: J.x - (jt * sx) / sl, y: J.y - (jt * sy) / sl, z: J.z - (jt * sz) / sl }
  }
  b.v.x += J.x / m
  b.v.y += J.y / m
  const I = 0.4 * m * R * R
  const dw = cross3(r, J)
  b.w.x += dw.x / I
  b.w.y += dw.y / I
  b.w.z += dw.z / I
  if (!(Number.isFinite(b.v.x) && Number.isFinite(b.v.y) && Number.isFinite(b.w.x + b.w.y + b.w.z))) {
    throw new Error('cushion impulse produced non-finite state')
  }
  return vn
}
