import type { Ball, Physics } from './types.ts'
import { CUE } from './cue.ts'

/** True if the ball lies on the cloth (z = 0 and no vertical speed): only then cloth friction acts. */
export const onTable = (b: Ball): boolean => b.z === 0 && b.vz === 0

/**
 * Velocity half of a flight substep: gravity, vz -= g·dt. `step` resolves the contacts of
 * airborne balls between this and `flightPosition` (velocity-level resting contact).
 */
export function flightVelocity(b: Ball, ph: Physics, dt: number): void {
  b.vz -= ph.g * dt
}

/**
 * Position half of a flight substep: p += v·dt (no cloth friction, no air drag). `z0`/`vz0`
 * are the height and vertical speed at the start of the substep (before `flightVelocity`).
 * `exact` (no contact touched the ball this substep): z follows the exact constant-g parabola
 * z0 + vz0·dt - g·dt²/2 and a landing has the exact impact speed sqrt(vz0² + 2·g·z0), so free
 * flight conserves energy. Otherwise semi-implicit: z += vz·dt with the contact-resolved vz,
 * impact speed |vz|. Landing (z ≤ 0 while falling): z = 0, vz = CUE.tableE · impact, or 0
 * below CUE.restVz (the ball stays on the cloth); the rest of the substep is dropped.
 * Returns the impact speed (0 = no landing).
 */
export function flightPosition(b: Ball, ph: Physics, dt: number, z0: number, vz0: number, exact: boolean): number {
  b.p.x += b.v.x * dt
  b.p.y += b.v.y * dt
  const z = exact ? z0 + vz0 * dt - 0.5 * ph.g * dt * dt : b.z + b.vz * dt
  if (z <= 0 && b.vz < 0) {
    const impact = exact ? Math.sqrt(Math.max(0, vz0 * vz0 + 2 * ph.g * Math.max(0, z0))) : -b.vz
    const up = CUE.tableE * impact
    b.z = 0
    b.vz = up < CUE.restVz ? 0 : up
    return impact
  }
  b.z = z
  return 0
}

/** One free-flight substep (`flightVelocity` + exact `flightPosition`); `landed` = impact speed, 0 = none. */
export function flightStep(b: Ball, ph: Physics, dt: number): { landed: number } {
  const z0 = b.z
  const vz0 = b.vz
  flightVelocity(b, ph, dt)
  return { landed: flightPosition(b, ph, dt, z0, vz0, true) }
}
