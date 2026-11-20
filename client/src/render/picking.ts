import { type PerspectiveCamera, Plane, Raycaster, Vector2, Vector3 } from 'three'
import type { Vec2 } from '../../../shared/sim/index.ts'
import { fromThree, toThree } from './coords.ts'

const ray = new Raycaster()
const cloth = new Plane(new Vector3(0, 1, 0), 0)

/** The point under the pointer on the plane through the balls' centres (sim coordinates), or null (it misses). */
export function clothPoint(canvas: HTMLCanvasElement, camera: PerspectiveCamera, R: number, e: { clientX: number; clientY: number }): Vec2 | null {
  const r = canvas.getBoundingClientRect()
  ray.setFromCamera(new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera)
  cloth.constant = -R
  const hit = ray.ray.intersectPlane(cloth, new Vector3())
  return hit ? fromThree(hit, R).p : null
}

/** A ball resting at `p` on screen (CSS px) and its radius there. */
export function ballOnScreen(canvas: HTMLCanvasElement, camera: PerspectiveCamera, R: number, p: Vec2): { x: number; y: number; r: number } {
  const r = canvas.getBoundingClientRect()
  const centre = toThree(p, 0, R)
  const c = centre.clone().project(camera)
  const edge = centre.clone().addScaledVector(new Vector3().setFromMatrixColumn(camera.matrixWorld, 0), R).project(camera)
  const x = r.left + ((c.x + 1) / 2) * r.width
  const y = r.top + ((1 - c.y) / 2) * r.height
  return { x, y, r: Math.abs(edge.x - c.x) * 0.5 * r.width }
}
