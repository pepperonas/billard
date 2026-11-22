import * as THREE from 'three'
import type { Vec2 } from '../../../shared/sim/index.ts'
import { BUTT_D, clampSpin, CUE_LENGTH, TIP_D } from '../input/aim.ts'
import type { Quality } from './quality.ts'

/**
 * The cue: a turned piece built along its own +y axis from the tip (y = 0) to the butt (y = CUE_LENGTH) — blue tip,
 * ivory ferrule, a tapered maple shaft, a thin brass joint ring, a black forearm, a dark linen wrap (ridged), a thin
 * brass ring and the black butt sleeve with a rubber bumper. Own materials, no textures. It casts a shadow from
 * `medium` up (low has no shadow map). `pose` puts it on the stroke axis behind the cue ball.
 */

/** Where the cue is: the cue ball (sim position, bottom height z), the aim, elevation (sine), tip offset, and how far the tip is back from the contact point (m). */
export type CueView = { ball: Vec2; z: number; dir: Vec2; elev: number; a: number; b: number; back: number }

/** The tip point and the unit axis from the tip towards the butt, in three space (pure; the same axis as `strikeCue`). */
export function cueAxis(v: CueView, R: number): { tip: THREE.Vector3; toButt: THREE.Vector3 } {
  const l = Math.hypot(v.dir.x, v.dir.y) || 1
  const dx = v.dir.x / l
  const dy = v.dir.y / l
  const e = Math.min(Math.max(v.elev, 0), 0.999)
  const cosE = Math.sqrt(1 - e * e)
  const c = { x: dx * cosE, y: dy * cosE, z: -e }
  const rgt = { x: dy, y: -dx, z: 0 }
  const up = { x: rgt.y * c.z - rgt.z * c.y, y: rgt.z * c.x - rgt.x * c.z, z: rgt.x * c.y - rgt.y * c.x }
  const { a, b } = clampSpin(v.a, v.b)
  const s0 = Math.sqrt(Math.max(0, 1 - a * a - b * b))
  const k = R * s0 + v.back
  // sim point: contact point on the ball, then `back` further along −c
  const px = v.ball.x + R * (a * rgt.x + b * up.x) - k * c.x
  const py = v.ball.y + R * (a * rgt.y + b * up.y) - k * c.y
  const pz = R + v.z + R * (a * rgt.z + b * up.z) - k * c.z
  return { tip: new THREE.Vector3(px, pz, -py), toButt: new THREE.Vector3(-c.x, -c.z, c.y) }
}

type Part = { pts: [number, number][]; mat: THREE.Material }

const rt = TIP_D / 2
const rb = BUTT_D / 2
const L = CUE_LENGTH

function profile(): { name: string; pts: [number, number][] }[] {
  const shaft0 = 0.036
  const joint = 0.74
  const wrap0 = 1.05
  const wrap1 = 1.3
  const r = (y: number) => rt + (rb - rt) * Math.pow(y / L, 1.15) // the taper, a touch fuller towards the butt
  const wrapPts: [number, number][] = [[r(wrap0) + 0.0004, wrap0]]
  // the linen wrap: fine ridges (a groove every 4 mm) so the lamp catches the winding
  for (let y = wrap0 + 0.002; y < wrap1 - 0.001; y += 0.004) {
    wrapPts.push([r(y) + 0.0008, y], [r(y) + 0.0005, y + 0.002])
  }
  wrapPts.push([r(wrap1) + 0.0004, wrap1])
  return [
    { name: 'tip', pts: [[0, 0], [0.0035, 0.0004], [0.0055, 0.0014], [rt * 0.99, 0.003], [rt, 0.011]] },
    { name: 'ferrule', pts: [[rt + 0.0001, 0.011], [rt + 0.0002, shaft0]] },
    { name: 'shaft', pts: [[r(shaft0), shaft0], [r(0.2), 0.2], [r(0.45), 0.45], [r(joint), joint]] },
    { name: 'joint', pts: [[r(joint) + 0.0003, joint], [r(joint) + 0.0006, joint + 0.0015], [r(joint) + 0.0006, joint + 0.0085], [r(joint) + 0.0003, joint + 0.01]] },
    { name: 'forearm', pts: [[r(joint + 0.01), joint + 0.01], [r(0.9), 0.9], [r(wrap0), wrap0]] },
    { name: 'wrap', pts: wrapPts },
    { name: 'ring', pts: [[r(wrap1) + 0.0005, wrap1], [r(wrap1) + 0.0007, wrap1 + 0.002], [r(wrap1) + 0.0005, wrap1 + 0.004]] },
    { name: 'sleeve', pts: [[r(wrap1 + 0.004), wrap1 + 0.004], [r(1.43), 1.43], [rb, L - 0.008]] },
    { name: 'bumper', pts: [[rb - 0.0005, L - 0.008], [rb - 0.001, L - 0.002], [rb - 0.004, L], [0, L]] },
  ]
}

function materials(): Record<string, THREE.Material> {
  const black = new THREE.MeshPhysicalMaterial({ color: 0x0b0b0c, roughness: 0.28, clearcoat: 0.8, clearcoatRoughness: 0.12 })
  const brass = new THREE.MeshStandardMaterial({ color: 0xc9a24a, metalness: 1, roughness: 0.28 })
  return {
    tip: new THREE.MeshStandardMaterial({ color: 0x2a5fc4, roughness: 0.95 }),
    ferrule: new THREE.MeshPhysicalMaterial({ color: 0xf1ead8, roughness: 0.35, clearcoat: 0.4 }),
    shaft: new THREE.MeshPhysicalMaterial({ color: 0xdcb878, roughness: 0.42, clearcoat: 0.55, clearcoatRoughness: 0.25, sheen: 0.2, sheenColor: new THREE.Color(0xfff0d0) }),
    joint: brass,
    forearm: black,
    wrap: new THREE.MeshStandardMaterial({ color: 0x24221f, roughness: 0.92 }),
    ring: brass,
    sleeve: black,
    bumper: new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.8 }),
  }
}

export class CueModel {
  readonly group = new THREE.Group()
  /** The turned cue, built along +y; the group puts it on the axis. */
  private readonly body = new THREE.Group()

  constructor(
    q: Quality,
    private readonly R: number,
  ) {
    this.group.name = 'cue'
    // visible from the start so a stage compiled before its swap compiles the cue's programs too (compile skips
    // hidden objects); the frame loop poses or hides it before the first draw
    const seg = q === 'low' ? 14 : q === 'medium' ? 20 : 28
    const mats = materials()
    for (const p of profile()) {
      const part: Part = { pts: p.pts, mat: mats[p.name]! }
      const geo = new THREE.LatheGeometry(part.pts.map(([r, y]) => new THREE.Vector2(r, y)), seg)
      const mesh = new THREE.Mesh(geo, part.mat)
      mesh.name = `cue-${p.name}`
      mesh.castShadow = q !== 'low'
      mesh.receiveShadow = false
      this.body.add(mesh)
    }
    this.group.add(this.body)
  }

  /** Shows the cue at `v` (null hides it). */
  pose(v: CueView | null): void {
    if (!v) {
      this.group.visible = false
      return
    }
    const { tip, toButt } = cueAxis(v, this.R)
    this.group.visible = true
    this.group.position.copy(tip)
    this.group.quaternion.setFromUnitVectors(Y, toButt)
  }
}

const Y = new THREE.Vector3(0, 1, 0)
