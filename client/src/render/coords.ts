import { Vector3, type Object3D } from 'three'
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

/**
 * Static scenery (the table) is modelled directly in simulation space: x along the table, y across it, z = height
 * above the cloth. `simFrame` turns such an object into Three.js space with the same mapping as `toThree`
 * (three.x = x, three.y = z, three.z = −y), i.e. a rotation of −90° about x. The cloth surface ends up at three.y = 0,
 * where a resting ball's bottom touches (its centre is at y = R).
 */
export function simFrame(o: Object3D): Object3D {
  o.rotation.set(-Math.PI / 2, 0, 0)
  return o
}
