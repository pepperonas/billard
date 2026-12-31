/** The picture of the tavern's pint (pint-world.ts computes it): glass, beer with its real level, spills and shards. */
import * as THREE from 'three'
import type { Table } from '../../../shared/sim/index.ts'
import type { Quality } from './quality.ts'
import { SKIP_OVERRIDE } from './post.ts'
import { inner, MAX_SPLATS, outer, PINT, pintOf, SHARDS, type PintWorld } from './pint-world.ts'

const RINGS = 5
const MAX_DROPS = 340
/** The lining of beer drawn a hair inside the glass, so the two surfaces never fight. */
const GAP = 0.0004

/** A soft-edged, irregular blot (alpha in the green channel): spilled beer. */
function blotTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = c.getContext('2d')!
  g.fillStyle = '#000'
  g.fillRect(0, 0, 256, 256)
  let s = 4711
  const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
  g.fillStyle = '#fff'
  g.filter = 'blur(2px)'
  const ph = [r() * 6, r() * 6, r() * 6, r() * 6]
  g.beginPath()
  for (let k = 0; k <= 160; k++) {
    const a = (k / 160) * 2 * Math.PI
    const d = 88 + 13 * Math.sin(2 * a + ph[0]!) + 9 * Math.sin(3 * a + ph[1]!) + 5 * Math.sin(7 * a + ph[2]!) + 3 * Math.sin(13 * a + ph[3]!)
    g.lineTo(128 + d * Math.cos(a), 128 + d * Math.sin(a))
  }
  g.fill()
  for (let k = 0; k < 16; k++) {
    const a = r() * 6.283
    const d = 104 + r() * 18
    g.beginPath()
    g.ellipse(128 + d * Math.cos(a), 128 + d * Math.sin(a), 2 + r() * 5, 1.5 + r() * 3, a, 0, 6.283)
    g.fill()
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.NoColorSpace
  return t
}

/** A piece of the glass's wall: a curved, ragged patch round +x, its middle at the origin. */
function shardGeometry(seed: number): THREE.BufferGeometry {
  let s = seed
  const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
  const n = 7
  const R = outer(PINT.height * 0.6)
  const rim: [number, number][] = []
  for (let k = 0; k < n; k++) {
    const a = ((k + 0.7 * r()) / n) * 2 * Math.PI
    const d = 0.55 + 0.6 * r()
    rim.push([0.017 * d * Math.cos(a), 0.024 * d * Math.sin(a)])
  }
  // on the cylinder: the first coordinate runs round it, the second along it
  const at = (u: number, v: number, t: number): [number, number, number] => {
    const a = u / R
    return [(R - t) * Math.cos(a) - R, v, (R - t) * Math.sin(a)]
  }
  const pos: number[] = []
  const tri = (...p: [number, number, number][]) => p.forEach((q) => pos.push(...q))
  for (let k = 0; k < n; k++) {
    const a = rim[k]!
    const b = rim[(k + 1) % n]!
    const w = PINT.wall
    tri(at(0, 0, 0), at(b[0], b[1], 0), at(a[0], a[1], 0))
    tri(at(0, 0, w), at(a[0], a[1], w), at(b[0], b[1], w))
    tri(at(a[0], a[1], 0), at(b[0], b[1], 0), at(b[0], b[1], w))
    tri(at(a[0], a[1], 0), at(b[0], b[1], w), at(a[0], a[1], w))
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

/** A lid-and-wall mesh of the beer (or the head on it): its vertices are written per frame. */
class Liquid {
  readonly geo = new THREE.BufferGeometry()
  private readonly pos: Float32Array
  constructor(private readonly seg: number) {
    // wall: 2 rings; lid: RINGS rings + centre
    const n = seg * (2 + RINGS) + 1
    this.pos = new Float32Array(3 * n)
    const idx: number[] = []
    const wrap = (k: number) => k % seg
    for (let k = 0; k < seg; k++) {
      const a = k
      const b = wrap(k + 1)
      idx.push(a, seg + a, b, b, seg + a, seg + b)
    }
    for (let i = 0; i < RINGS; i++)
      for (let k = 0; k < seg; k++) {
        const o = seg * (2 + i)
        const a = o + k
        const b = o + wrap(k + 1)
        if (i + 1 < RINGS) idx.push(a, a + seg, b, b, a + seg, b + seg)
        else idx.push(a, seg * (2 + RINGS), b)
      }
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage))
    this.geo.setIndex(idx)
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, PINT.height / 2, 0), PINT.height)
  }

  /** `low(x, z)` / `high(x, z)`: heights above the foot; `bump`: relief of the lid. */
  write(low: (x: number, z: number) => number, high: (x: number, z: number) => number, bump: (a: number, f: number) => number): void {
    const { pos, seg } = this
    const put = (i: number, x: number, y: number, z: number) => {
      pos[3 * i] = x
      pos[3 * i + 1] = y
      pos[3 * i + 2] = z
    }
    const r0 = inner(PINT.inside + 0.05) - GAP
    for (let k = 0; k < seg; k++) {
      const a = (2 * Math.PI * k) / seg
      const c = Math.cos(a)
      const s = Math.sin(a)
      const yl = low(r0 * c, r0 * s)
      const yh = high(r0 * c, r0 * s)
      const rl = inner(yl) - GAP
      const rh = inner(yh) - GAP
      put(k, rl * c, yl, rl * s)
      put(seg + k, rh * c, yh, rh * s)
      for (let i = 0; i < RINGS; i++) {
        const f = 1 - i / RINGS
        put(seg * (2 + i) + k, rh * f * c, i === 0 ? yh : high(r0 * f * c, r0 * f * s) + bump(a, f), rh * f * s)
      }
    }
    put(seg * (2 + RINGS), 0, high(0, 0) + bump(0, 0), 0)
    this.geo.attributes.position!.needsUpdate = true
    this.geo.computeVertexNormals()
  }
}

export type PintView = { world: PintWorld; update: (dt: number) => void }

/**
 * Builds the pint into `props` (three space). `wall` / `coaster`: the painted textures. Everything exists from the start
 * — spills and pieces with nothing in them yet — so nothing is compiled when the glass goes over.
 */
export function buildPint(props: THREE.Group, table: Table, q: Quality, tex: { wall: THREE.Texture | null; coaster: THREE.Texture | null }): PintView {
  const world = pintOf(table)
  const fine = q === 'high' || q === 'ultra'
  const seg = q === 'low' ? 20 : fine ? 40 : 28
  const group = new THREE.Group()
  group.name = 'rail-pint'
  props.add(group)

  const coaster = new THREE.Mesh(
    new THREE.BoxGeometry(0.082, PINT.coaster, 0.082).rotateY(0.18),
    new THREE.MeshStandardMaterial({ name: 'beer-coaster', color: 0xffffff, map: tex.coaster, roughness: 0.95 }),
  )
  coaster.name = 'beer-coaster'
  coaster.position.set(PINT.x, table.railH + PINT.coaster / 2, world.glass.p.z)
  coaster.receiveShadow = q !== 'low'
  group.add(coaster)

  // the glass, its origin at the foot
  const glass = new THREE.Group()
  glass.name = 'pint-glass'
  group.add(glass)
  const H = PINT.height
  const wallMat = new THREE.MeshPhysicalMaterial({
    name: 'pint-grunge-glass', color: 0xffffff, map: tex.wall, transparent: true, opacity: 0.5, roughness: 0.14,
    clearcoat: 1, clearcoatRoughness: 0.08, depthWrite: false, side: THREE.DoubleSide,
  })
  // a tavern tumbler: a slight swell under the lip, a rolled rim
  const profile: [number, number][] = []
  for (let k = 0; k <= 16; k++) {
    const y = (H * k) / 16
    const swell = 0.0011 * Math.exp(-(((y - 0.104) / 0.012) ** 2))
    profile.push([outer(y) + swell - (k === 0 ? 0.0008 : 0), y])
  }
  const wallGeo = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg)
  const wall = new THREE.Mesh(wallGeo, wallMat)
  wall.name = 'pint-wall'
  wall.renderOrder = 3
  const footMat = new THREE.MeshPhysicalMaterial({ name: 'pint-base', color: 0xc4cbc2, transparent: true, opacity: 0.36, roughness: 0.06, clearcoat: 1, depthWrite: false })
  const footGeo = new THREE.LatheGeometry([[0, 0.003], [PINT.foot * 0.7, 0.0012], [PINT.foot - 0.0012, 0], [PINT.foot, 0.0016], [outer(PINT.inside) - 0.0006, PINT.inside], [0, PINT.inside - 0.0022]].map(([r, y]) => new THREE.Vector2(r, y)), seg)
  const foot = new THREE.Mesh(footGeo, footMat)
  foot.name = 'pint-foot'
  foot.renderOrder = 2
  const rim = new THREE.Mesh(new THREE.TorusGeometry(PINT.rim - 0.0008, 0.0012, 6, seg).rotateX(Math.PI / 2).translate(0, H, 0), footMat)
  rim.name = 'pint-rim'
  rim.renderOrder = 3
  glass.add(foot, wall, rim)

  // beer and head
  const beerMat = new THREE.MeshPhysicalMaterial({ name: 'rail-beer', color: 0xa56a14, roughness: 0.07, clearcoat: 1, emissive: 0x3a2002, emissiveIntensity: 0.2, side: THREE.DoubleSide })
  const foamMat = new THREE.MeshStandardMaterial({ name: 'rail-foam', color: 0xeadfc6, roughness: 0.94, side: THREE.DoubleSide })
  const beer = new Liquid(seg)
  const foam = new Liquid(seg)
  const beerMesh = new THREE.Mesh(beer.geo, beerMat)
  const foamMesh = new THREE.Mesh(foam.geo, foamMat)
  beerMesh.name = 'rail-beer'
  foamMesh.name = 'rail-foam'
  beerMesh.castShadow = foamMesh.castShadow = q !== 'low'
  glass.add(beerMesh, foamMesh)

  // spilled: single splashes, the puddle on the floor, drops in the air
  const blot = blotTexture()
  const wetMat = new THREE.MeshPhysicalMaterial({
    name: 'beer-wet', color: 0x4a2a0c, transparent: true, opacity: 0.55, alphaMap: blot, roughness: 0.2, clearcoat: 0.25,
    clearcoatRoughness: 0.12, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  })
  const disc = new THREE.PlaneGeometry(2.6, 2.6).rotateX(-Math.PI / 2)
  const splats = new THREE.InstancedMesh(disc, wetMat, MAX_SPLATS)
  splats.name = 'beer-splats'
  const puddle = new THREE.Mesh(disc, wetMat)
  puddle.name = 'beer-puddle'
  const froth = new THREE.Mesh(disc, new THREE.MeshStandardMaterial({
    name: 'beer-froth', color: 0xe8dcc0, transparent: true, opacity: 0.34, alphaMap: blot, roughness: 0.96, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  }))
  froth.name = 'beer-froth'
  const drops = new THREE.InstancedMesh(new THREE.SphereGeometry(1, fine ? 10 : 7, fine ? 7 : 5), beerMat, MAX_DROPS)
  drops.name = 'beer-drops'
  // the pieces: thicker to the eye than the whole wall, their broken edges catch the light
  const shardMat = new THREE.MeshPhysicalMaterial({ name: 'pint-shard', color: 0xaebbb2, transparent: true, opacity: 0.36, roughness: 0.05, clearcoat: 1, depthWrite: false, side: THREE.DoubleSide, flatShading: true })
  const per = Math.ceil(SHARDS / 3)
  const shards = [11, 77, 353].map((s, i) => {
    const m = new THREE.InstancedMesh(shardGeometry(s), shardMat, per)
    m.name = `pint-shards-${i}`
    m.castShadow = fine
    return m
  })
  const wet: THREE.Object3D[] = [splats, puddle, froth]
  for (const m of [splats, drops, ...shards]) m.frustumCulled = false
  for (const m of [...wet, drops, ...shards]) m.userData[SKIP_OVERRIDE] = true
  for (const m of wet) m.renderOrder = 1
  group.add(splats, puddle, froth, drops, ...shards)

  const m4 = new THREE.Matrix4()
  const none = new THREE.Matrix4().makeScale(0, 0, 0)
  const up = new THREE.Vector3(0, 1, 0)
  const pos = new THREE.Vector3()
  const quat = new THREE.Quaternion()
  const scale = new THREE.Vector3()
  const fill = (m: THREE.InstancedMesh, from: number) => {
    for (let i = from; i < m.instanceMatrix.count; i++) m.setMatrixAt(i, none)
    m.instanceMatrix.needsUpdate = true
  }
  let laid = -1
  let served = -1
  let time = 0
  const bottom = PINT.inside

  function level(): void {
    const w = world
    const head = 0.0135 * w.foam
    const top = (x: number, z: number) => bottom + w.surfaceHeight(x, z)
    beer.write(() => bottom, top, () => 0)
    // the head: uneven, thinner where the glass leans over it
    foam.write((x, z) => Math.min(H - 0.0006, top(x, z) - 0.0002), (x, z) => Math.min(H + 0.0035, top(x, z) + head),
      (a, f) => head * 0.16 * (Math.sin(3 * a + 1.1) * f + 0.8 * Math.cos(5 * a * f + 6 * f) + 0.5 * (1 - f)))
    beerMesh.visible = w.volume > 0
    foamMesh.visible = w.volume > 0 && w.foam > 0.03
  }

  function update(dt: number): void {
    time += dt
    const w = world
    const fresh = served !== w.served
    served = w.served
    const whole = w.phase !== 'broken'
    wall.visible = rim.visible = whole
    if (whole) {
      up.set(0, 1, 0).applyQuaternion(w.glass.q)
      glass.position.copy(w.glass.p).addScaledVector(up, -w.com)
      glass.quaternion.copy(w.glass.q)
      level()
    } else {
      beerMesh.visible = foamMesh.visible = false
      up.set(0, 1, 0).applyQuaternion(w.foot.q)
      glass.position.copy(w.foot.p).addScaledVector(up, -0.01)
      glass.quaternion.copy(w.foot.q)
    }
    if (!fresh && !w.busy && laid === w.splats.length) return
    // splashes
    if (fresh || laid !== w.splats.length) {
      laid = w.splats.length
      w.splats.forEach((s, i) => {
        quat.setFromAxisAngle(UP, s.turn)
        const k = s.r / 0.9
        splats.setMatrixAt(i, m4.compose(pos.set(s.p.x, s.p.y + 0.0004 + (i % 40) * 0.000012, s.p.z), quat, scale.set(k, 1, k * (0.7 + 0.3 * ((i * 7) % 5) / 4))))
      })
      fill(splats, laid)
      // a film about a millimetre and a half deep
      const r = Math.sqrt(w.puddle.volume / (Math.PI * 0.0015)) * 1.15
      puddle.position.copy(w.puddle.p).setY(w.floorY + 0.0011)
      puddle.scale.setScalar(Math.max(1e-6, r))
      puddle.scale.y = 1
      froth.position.copy(puddle.position).setY(w.floorY + 0.0014)
      froth.position.x += r * 0.12
      froth.rotation.y = 1.9
      froth.scale.set(Math.max(1e-6, r * 0.62), 1, Math.max(1e-6, r * 0.5))
    }
    let n = 0
    for (const d of w.drops) {
      if (!d.alive || n >= MAX_DROPS) continue
      // a falling drop is drawn out along its way
      const v = d.v.length()
      quat.setFromUnitVectors(UP, v > 0.05 ? pos.copy(d.v).divideScalar(v) : UP)
      drops.setMatrixAt(n++, m4.compose(d.p, quat, scale.set(d.r * 0.8, d.r * (1 + Math.min(2.6, v * 0.9)), d.r * 0.8)))
    }
    fill(drops, n)
    const c = [0, 0, 0]
    for (const s of w.shards) {
      const i = c[s.shape]!++
      if (i < per) shards[s.shape]!.setMatrixAt(i, m4.compose(s.p, s.q, scale.setScalar(s.size)))
    }
    shards.forEach((m, k) => fill(m, c[k]!))
  }
  update(0)
  return { world, update }
}
const UP = new THREE.Vector3(0, 1, 0)
