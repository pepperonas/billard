import { Vector3 } from 'three'
import type { Vec2 } from '../../../shared/sim/types.ts'

/**
 * The one place where simulation space (metres, z up, y along the table width) meets Three.js
 * (y up). three.x = sim.x, three.y = sim.z + R (ball centre; sim.z is the ball's bottom),
 * three.z = −sim.y.
 */
export function toThree(p: Vec2, z: number, R: number): Vector3 {
  return new Vector3(p.x, z + R, -p.y)
}

export function fromThree(v: { x: number; y: number; z: number }, R: number): { p: Vec2; z: number } {
  // `+ 0` turns −0 into 0 so the round trip is the identity under toEqual.
  return { p: { x: v.x, y: -v.z + 0 }, z: v.y - R }
}
