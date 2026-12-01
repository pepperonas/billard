import type { Vec2, Vec3 } from './types.ts'

export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y })
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y })
export const scale = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s })
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y
export const len = (a: Vec2): number => Math.sqrt(a.x * a.x + a.y * a.y)
export const norm = (a: Vec2): Vec2 => {
  const l = len(a)
  return l > 0 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 }
}
/**
 * e^(−x) for x ≥ 0 from + − * / only (the purity rule: Math.exp may differ between engines). The argument is halved
 * until it is at most 1/16, a 6-term Taylor series gives e^(−y) to ~1e-12 there, and squaring undoes the halving.
 * x ≥ 40 gives 0; a negative or non-finite x gives 1 (callers pass speeds, never negative).
 */
export function expNeg(x: number): number {
  if (!(x > 0)) return 1
  if (x >= 40) return 0
  let y = x
  let k = 0
  while (y > 0.0625) {
    y *= 0.5
    k++
  }
  let r = 1 - y * (1 - (y / 2) * (1 - (y / 3) * (1 - (y / 4) * (1 - (y / 5) * (1 - y / 6)))))
  for (let i = 0; i < k; i++) r *= r
  return r
}

/**
 * Ball-ball friction for a contact slip speed `sl` (m/s): μ = muBall + muBallSlow·e^(−muBallDecay·sl) — Alciatore's
 * fit to Marlow's measurements (TP A.14): ~0.11 at a slow slip, ~0.01 at a fast one, so a slow cut throws more.
 */
export const ballFriction = (ph: { muBall: number; muBallSlow: number; muBallDecay: number }, sl: number): number => ph.muBall + ph.muBallSlow * expNeg(ph.muBallDecay * sl)

export const cross3 = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
})
