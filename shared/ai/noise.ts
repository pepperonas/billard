import type { Shot } from '../sim/cue.ts'
import type { LevelParams } from './types.ts'

/** √3: scales the centred Irwin–Hall sum of 4 uniforms (variance 4/12) to σ = 1. */
const SQRT3 = 1.7320508075688772
const SPIN_MAX = 0.6
const POWER_MIN = 0.1
const POWER_MAX = 8

/** Approximately normal draw (Irwin–Hall, 4 uniforms), mean 0, σ 1, range ±2√3. */
export function gauss(r: () => number): number {
  return (r() + r() + r() + r() - 2) * SQRT3
}

/**
 * The execution error of a level: `dir` turned by ≈ `angleSigma·gauss` radians (perpendicular
 * offset, then normalised), power `× (1 + powerSigma·gauss)` clamped to 0.1–8, `a`/`b` shifted by
 * `spinSigma·gauss` and pulled back into the 0.6 spin disc. `elev` is kept. Draws in a fixed order.
 */
export function perturb(shot: Shot, p: LevelParams, r: () => number): Shot {
  const l = Math.sqrt(shot.dir.x * shot.dir.x + shot.dir.y * shot.dir.y)
  const dx = shot.dir.x / l
  const dy = shot.dir.y / l
  const e = p.angleSigma * gauss(r)
  const nx = dx - e * dy
  const ny = dy + e * dx
  const nl = Math.sqrt(nx * nx + ny * ny)
  const power = Math.min(POWER_MAX, Math.max(POWER_MIN, shot.power * (1 + p.powerSigma * gauss(r))))
  let a = shot.a + p.spinSigma * gauss(r)
  let b = shot.b + p.spinSigma * gauss(r)
  const s = Math.sqrt(a * a + b * b)
  if (s > SPIN_MAX) {
    a = (a * SPIN_MAX) / s
    b = (b * SPIN_MAX) / s
  }
  return { dir: { x: nx / nl, y: ny / nl }, power, a, b, elev: shot.elev }
}
