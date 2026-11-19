import type { Ball, Physics } from './types.ts'

const SLIP_EPS = 1e-6

/** True if the ball is (nearly) still; if so, v and w are set to exactly 0. */
export function isAtRest(b: Ball, _R: number): boolean {
  const v = Math.sqrt(b.v.x * b.v.x + b.v.y * b.v.y)
  const w = Math.sqrt(b.w.x * b.w.x + b.w.y * b.w.y + b.w.z * b.w.z)
  if (v < 1e-4 && w < 1e-2) {
    b.v.x = 0
    b.v.y = 0
    b.w.x = 0
    b.w.y = 0
    b.w.z = 0
    return true
  }
  return false
}

/** Advances position by v*dt, then applies cloth friction (sliding / rolling / spin decay). */
export function clothStep(b: Ball, R: number, ph: Physics, dt: number): void {
  b.p.x += b.v.x * dt
  b.p.y += b.v.y * dt

  const ux = b.v.x - R * b.w.y
  const uy = b.v.y + R * b.w.x
  const ul = Math.sqrt(ux * ux + uy * uy)
  if (ul > SLIP_EPS) {
    // sliding
    const hx = ux / ul
    const hy = uy / ul
    const v0x = b.v.x
    const v0y = b.v.y
    const w0x = b.w.x
    const w0y = b.w.y
    const a = ph.muSlide * ph.g
    b.v.x -= a * hx * dt
    b.v.y -= a * hy * dt
    const k = (5 * a) / (2 * R)
    b.w.x -= k * hy * dt
    b.w.y += k * hx * dt
    const nx = b.v.x - R * b.w.y
    const ny = b.v.y + R * b.w.x
    if (nx * ux + ny * uy <= 0) {
      // Slip flipped sign this step: snap to the exact rolling state. Cloth friction acts at the
      // contact point, so angular momentum about it is conserved: v_roll = (5 v0 + 2 R (w0 x z))/7
      // from the pre-step state. (Deriving it from the overshot post-step v added energy when
      // mu*g*dt exceeded the slip, e.g. a nearly still ball with leftover spin.)
      b.v.x = (5 * v0x + 2 * R * w0y) / 7
      b.v.y = (5 * v0y - 2 * R * w0x) / 7
      b.w.x = -b.v.y / R
      b.w.y = b.v.x / R
    }
  } else {
    // rolling
    const s = Math.sqrt(b.v.x * b.v.x + b.v.y * b.v.y)
    if (s > 0) {
      const ns = Math.max(0, s - ph.muRoll * ph.g * dt)
      const f = ns / s
      b.v.x *= f
      b.v.y *= f
    }
    b.w.x = -b.v.y / R
    b.w.y = b.v.x / R
  }

  // spin about the vertical axis
  const d = (5 * ph.muSpin * ph.g * dt) / (2 * R)
  if (b.w.z > 0) b.w.z = Math.max(0, b.w.z - d)
  else if (b.w.z < 0) b.w.z = Math.min(0, b.w.z + d)

  isAtRest(b, R)
}
