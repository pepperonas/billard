import type { Ball, Physics, Segment, Vec2 } from './types.ts'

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

/** Number of equal increments of the cushion normal impulse (Mathavan-style integration). */
export const CUSHION_STEPS = 40

/** Increments used by the last bounceCushion call (diagnostics for tests; deterministic, no effect). */
let lastIterations = 0
export const cushionIterations = (): number => lastIterations

/**
 * Cushion impact with impulse integration (after Mathavan et al. 2010, simplified). The rubber nose
 * touches the ball above its centre (sin(theta) = noseH/R - 1), contact vector
 * r_c = R(-n cos(theta), sin(theta)); the slate touches at r_t = (0, 0, -R). The cushion normal force
 * acts along -r_c/R = (n cos(theta), -sin(theta)): it also presses the ball into the slate, whose
 * normal impulse cancels that downward part (the ball stays on the cloth; vertical velocity is never
 * changed). The cushion normal impulse P is integrated in CUSHION_STEPS equal increments dP:
 *
 * - compression while the approach speed along the cushion normal is > 0, recording the work Wc,
 * - restitution until the released work equals eCushion^2 * Wc (energy form of the restitution).
 *
 * Per increment, in this order: the normal impulse dP (plus the slate normal dN = dP sin(theta)),
 * the slate friction (at most muSlide dN, against the slate slip), the cushion friction (at most
 * muCushion dP, against the nose slip). Each friction impulse is limited so it never reverses its
 * own slip: it stops at the sticking impulse. Because the slate keeps the vertical velocity at 0,
 * the nose has an anisotropic tangential mobility: 7/(2m) along the rail, (5/2 + sin^2)/m along
 * the second tangent t2 = (n sin(theta), cos(theta)).
 *
 * With reverse english the nose keeps slipping and the cushion friction acts over the whole impulse;
 * the cloth friction (slate slip) further brakes the ball along the rail, so reverse english shortens
 * the rebound angle. Returns the approach speed (0 = no impact).
 *
 * Height: `step` calls this for every ball with z <= railH, so an airborne ball at the nose
 * (0 < z <= railH) is treated as if it lay on the cloth, including the slate friction (muSlide).
 * That only removes energy; a proper airborne cushion contact is deferred to step 5.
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
  // tangent basis at the nose: t1 horizontal along the rail, t2 = (n sinT, cosT); both normal to r_c
  const t1x = -n.y
  const t1y = n.x
  const t2x = n.x * sinT
  const t2y = n.y * sinT
  const t2z = cosT
  // nose contact vector r_c, cushion normal direction (force on the ball) nc = -r_c/R
  const rcx = -R * n.x * cosT
  const rcy = -R * n.y * cosT
  const rcz = R * sinT
  const I = 0.4 * m * R * R
  // inverse tangential mobilities at the nose with vz held at 0
  const k1 = 3.5 / m
  const k2 = (2.5 + sinT * sinT) / m
  // approach speed along nc (vz = 0): a = -cosT (v . n); one normal increment changes it by kn dP
  const kn = (cosT * cosT) / m
  const e = ph.eCushion
  const dP = ((1 + e) * m * vn) / (cosT * CUSHION_STEPS)

  let vx = b.v.x
  let vy = b.v.y
  let wx = b.w.x
  let wy = b.w.y
  let wz = b.w.z
  let compressing = true
  let wc = 0 // work absorbed during compression
  let wr = 0 // work released during restitution
  let it = 0
  let done = false
  for (; it < 8 * CUSHION_STEPS && !done; it++) {
    const a0 = -cosT * (vx * n.x + vy * n.y)
    if (compressing && !(a0 > 0)) compressing = false
    if (!compressing && !(wc > 0)) break
    // normal increment (exact end of compression / exact restitution work in the last increment)
    let dPi = dP
    let lastCompression = false
    if (compressing) {
      if (a0 <= kn * dPi) {
        dPi = a0 / kn
        lastCompression = true
      }
    } else {
      const rem = e * e * wc - wr
      if (!(rem > 1e-12 * wc)) break
      const s0 = -a0 // separation speed
      const need = (Math.sqrt(s0 * s0 + 2 * kn * rem) - s0) / kn
      // exact final increment: restitution ends after its friction blocks (a remainder left by
      // rounding, 1e-19..2e-16, must not start a tail of vanishing increments)
      if (need <= dPi) {
        dPi = need
        done = true
      }
    }
    vx += (n.x * cosT * dPi) / m
    vy += (n.y * cosT * dPi) / m
    const a1 = a0 - kn * dPi
    if (compressing) wc += 0.5 * (a0 + a1) * dPi
    else wr -= 0.5 * (a0 + a1) * dPi
    // the normal increment ended exactly at zero approach: restitution from the next increment on
    // (the friction below may shift the approach speed a little; restitution handles either sign)
    if (lastCompression) compressing = false

    // slate friction. The cloth normal is taken as dN = dP sin(theta), the part pressed down by the
    // tilted cushion normal; the vertical part jz of the nose friction (also absorbed by the slate) is
    // left out, because the slate friction is applied before the nose friction of the same increment.
    // Bound: |jz| <= muCushion cos(theta) dP = 0.135 dP (pool) / 0.128 dP (snooker) < sin(theta) dP = 0.27 dP /
    // 0.4 dP, so the true cloth normal dN - jz stays positive and within 50 % / 32 % of dN.
    // slate slip of the contact point (0, 0, -R) is (vx - R wy, vy + R wx); mobility 7/(2m)
    const sx = vx - R * wy
    const sy = vy + R * wx
    const sl = Math.sqrt(sx * sx + sy * sy)
    if (sl > 1e-12) {
      const jt = Math.min(ph.muSlide * dPi * sinT, sl / k1)
      const jx = (-jt * sx) / sl
      const jy = (-jt * sy) / sl
      vx += jx / m
      vy += jy / m
      // r_t x J with r_t = (0, 0, -R)
      wx += (R * jy) / I
      wy -= (R * jx) / I
    }

    // cushion friction: nose slip components along t1, t2 (vz = 0)
    const cx = vx + (wy * rcz - wz * rcy)
    const cy = vy + (wz * rcx - wx * rcz)
    const cz = wx * rcy - wy * rcx
    const s1 = cx * t1x + cy * t1y
    const s2 = cx * t2x + cy * t2y + cz * t2z
    const sn = Math.sqrt(s1 * s1 + s2 * s2)
    if (sn > 1e-12) {
      const lim = ph.muCushion * dPi
      // sticking impulse (zeroes the slip) if within the friction limit, else slide against the slip,
      // capped so no slip component reverses (the larger mobility k1 reaches zero first)
      let j1 = -s1 / k1
      let j2 = -s2 / k2
      if (j1 * j1 + j2 * j2 > lim * lim) {
        const jt = Math.min(lim, sn / k1)
        j1 = (-jt * s1) / sn
        j2 = (-jt * s2) / sn
      }
      const jx = j1 * t1x + j2 * t2x
      const jy = j1 * t1y + j2 * t2y
      const jz = j2 * t2z
      // the vertical part jz is absorbed by the slate (vz stays 0) but still acts with its torque
      vx += jx / m
      vy += jy / m
      wx += (rcy * jz - rcz * jy) / I
      wy += (rcz * jx - rcx * jz) / I
      wz += (rcx * jy - rcy * jx) / I
    }
  }
  lastIterations = it
  b.v.x = vx
  b.v.y = vy
  b.w.x = wx
  b.w.y = wy
  b.w.z = wz
  if (!(Number.isFinite(b.v.x) && Number.isFinite(b.v.y) && Number.isFinite(b.w.x + b.w.y + b.w.z))) {
    throw new Error('cushion impulse produced non-finite state')
  }
  return vn
}
