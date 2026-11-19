import type { Ball, Physics } from './types.ts'
import { CUE } from './cue.ts'

/** True if the ball lies on the cloth (z = 0 and no vertical speed): only then cloth friction acts. */
export const onTable = (b: Ball): boolean => b.z === 0 && b.vz === 0

/**
 * Ballistic substep for a ball off the cloth (`z > 0` or `vz !== 0`): position moves by
 * v·dt, `v` and `w` stay unchanged (no cloth friction, no air drag). The vertical motion is
 * integrated exactly for constant gravity (z += vz·dt - g·dt²/2, vz -= g·dt), so free flight
 * conserves energy. If the ball reaches the cloth (z ≤ 0 while falling) it lands: the impact
 * speed is the exact ballistic speed from the start of the substep, sqrt(vz0² + 2·g·z0); then
 * z = 0 and vz = CUE.tableE · impact, or 0 if that is below CUE.restVz (the ball stays on the
 * cloth). The rest of the substep after the impact is dropped. `landed` = impact speed
 * (0 = no landing in this substep).
 */
export function flightStep(b: Ball, ph: Physics, dt: number): { landed: number } {
  b.p.x += b.v.x * dt
  b.p.y += b.v.y * dt
  const z0 = b.z
  const vz0 = b.vz
  const z = z0 + vz0 * dt - 0.5 * ph.g * dt * dt
  const vz = vz0 - ph.g * dt
  if (z <= 0 && vz < 0) {
    const impact = Math.sqrt(Math.max(0, vz0 * vz0 + 2 * ph.g * Math.max(0, z0)))
    const up = CUE.tableE * impact
    b.z = 0
    b.vz = up < CUE.restVz ? 0 : up
    return { landed: impact }
  }
  b.z = z
  b.vz = vz
  return { landed: 0 }
}
