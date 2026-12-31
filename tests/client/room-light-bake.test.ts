import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { bakeGeometry, bakeMaterial, bakePoint, splitEdges, type BakeScene } from '../../client/src/render/bake.ts'

const scene = (o: Partial<BakeScene> = {}): BakeScene => ({
  lights: [{ at: [0, 2, 0], color: new THREE.Color(1, 1, 1), power: 1 }],
  boxes: [], ambient: new THREE.Color(0, 0, 0), hx: 4, hz: 4, floor: 0, ceiling: 3, ...o,
})
/** Directed irradiance (red) at a point of a surface. */
const lit = (s: BakeScene, x: number, y: number, z: number, n: [number, number, number] = [0, 1, 0]) => {
  const out = new Float32Array(9)
  bakePoint(s, x, y, z, ...n, out, 0)
  return { ambient: out[0]!, direct: out[3]!, dir: new THREE.Vector3(out[6], out[7], out[8]) }
}

describe('baked room light', () => {
  it('falls off with distance and turns towards the lamp', () => {
    const s = scene()
    const near = lit(s, 0, 1, 0)
    const far = lit(s, 0, 0, 0)
    expect(near.direct).toBeGreaterThan(far.direct * 2)
    expect(far.dir.normalize().y).toBeCloseTo(1, 2)
    // facing away: nothing direct
    expect(lit(s, 0, 1, 0, [0, -1, 0]).direct).toBeCloseTo(0, 5)
  })

  it('furniture throws a shadow, a soft light does not', () => {
    const table = [-0.5, 0.9, -0.5, 0.5, 1, 0.5] as const
    expect(lit(scene({ boxes: [table] }), 0, 0, 0).direct).toBeLessThan(lit(scene(), 0, 0, 0).direct * 0.1)
    const soft = scene({ boxes: [table] })
    soft.lights[0]!.soft = true
    expect(lit(soft, 0, 0, 0).direct).toBeCloseTo(lit(scene(), 0, 0, 0).direct, 5)
  })

  it('a shade lights only its cone', () => {
    const s = scene()
    s.lights[0]!.aim = [0, -1, 0]
    s.lights[0]!.cone = 0.8
    expect(lit(s, 0, 0, 0).direct).toBeGreaterThan(0)
    expect(lit(s, 3.5, 0.5, 0).direct).toBeCloseTo(0, 5)
  })

  it('corners get less of the bounce light than the middle of the floor', () => {
    const s = scene({ lights: [], ambient: new THREE.Color(1, 1, 1) })
    expect(lit(s, 3.95, 0, 3.95).ambient).toBeLessThan(lit(s, 0, 0, 0).ambient * 0.7)
  })

  it('every vertex gets finite light, also right at the lamp', () => {
    const g = new THREE.BoxGeometry(0.1, 0.1, 0.1).translate(0, 2, 0)
    bakeGeometry(g, scene())
    for (const k of ['bakeA', 'bakeD', 'bakeL']) for (const v of g.attributes[k]!.array) expect(Number.isFinite(v), k).toBe(true)
  })
})

describe('splitEdges', () => {
  it('leaves no long edge, keeps the area and opens no gap', () => {
    const src = new THREE.PlaneGeometry(2, 1.3)
    const g = splitEdges(src, 0.3)
    const p = g.attributes.position!
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
    let area = 0
    // an inner edge belongs to two triangles, a border edge to one: with a gap or a T-joint a border edge lies inside
    const edges = new Map<string, number>()
    const key = (v: THREE.Vector3) => `${v.x.toFixed(4)},${v.y.toFixed(4)}`
    for (let i = 0; i < p.count; i += 3) {
      a.fromBufferAttribute(p, i)
      b.fromBufferAttribute(p, i + 1)
      c.fromBufferAttribute(p, i + 2)
      area += new THREE.Triangle(a, b, c).getArea()
      for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
        expect(u.distanceTo(v)).toBeLessThanOrEqual(0.3 + 1e-6)
        const k = [key(u), key(v)].sort().join('|')
        edges.set(k, (edges.get(k) ?? 0) + 1)
      }
    }
    expect(area).toBeCloseTo(2.6, 4)
    for (const [k, n] of edges) {
      if (n === 2) continue
      const [u, v] = k.split('|').map((s) => s.split(',').map(Number))
      const border = (Math.abs(u![0]!) > 0.9999 && u![0] === v![0]) || (Math.abs(u![1]!) > 0.6499 && u![1] === v![1])
      expect(border, k).toBe(true)
    }
  })
})

describe('bakeMaterial', () => {
  // The patch works on three.js' own shader text: a new version that words it differently must fail here, not on screen.
  const patched = (glow = 0) => {
    const m = new THREE.MeshPhysicalMaterial()
    m.userData.glow = glow
    bakeMaterial(m, { min: new THREE.Vector3(-1, -1, -1), max: new THREE.Vector3(1, 1, 1), eye: new THREE.Vector3() })
    const shader = { uniforms: {} as Record<string, unknown>, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader }
    m.onBeforeCompile(shader as never, null as never)
    return { m, ...shader }
  }

  it('feeds the baked light in and bends reflections to the room', () => {
    const { vertexShader: v, fragmentShader: f, uniforms } = patched()
    expect(v).toContain('vBakeD = bakeD')
    expect(f).toContain('RE_Direct(bakeLight')
    expect(f).toContain('roomMax - vRoomAt')
    expect(Object.keys(uniforms).sort()).toEqual(['roomEye', 'roomMax', 'roomMin'])
  })

  it('leaves out the lights of the table and copies the soft material after the metals are worked out', () => {
    const { fragmentShader: f } = patched()
    expect(f).toContain('#if 0 && ( NUM_SPOT_LIGHTS > 0 )')
    expect(f).toContain('#if 0 && ( NUM_RECT_AREA_LIGHTS > 0 )')
    const at = f.indexOf('PhysicalMaterial broad = material;')
    expect(at).toBeGreaterThan(f.indexOf('material.multiScatteringCompensation'))
    expect(f.indexOf('geometryClearcoatNormal, broad, reflectedLight')).toBeGreaterThan(at)
    expect(f).not.toContain('geometryClearcoatNormal, material, reflectedLight')
  })

  it('back-lit glass is a program of its own', () => {
    expect(patched(0.5).fragmentShader).toContain('float through')
    expect(patched().fragmentShader).not.toContain('float through')
    expect(patched(0.5).m.customProgramCacheKey()).not.toBe(patched().m.customProgramCacheKey())
  })
})
