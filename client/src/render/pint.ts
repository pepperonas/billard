/** The picture of the tavern's pint (pint-world.ts computes it): glass, beer with its real level, spills and shards. */
import * as THREE from 'three'
import type { Table } from '../../../shared/sim/index.ts'
import type { Quality } from './quality.ts'
import { SKIP_OVERRIDE } from './post.ts'
import { clear, CrownView, FilmView, GlassBeer, placeBeads, StreamView } from './beer-look.ts'
import { tableDims } from './table-geom.ts'
import { FLOOR_FILM, MAX_BEADS, outer, PINT, pintOf, RAIL_FILM, railHeight, SPLINTERS, type PintWorld, type Shard } from './pint-world.ts'

const MAX_DROPS = 420

const MAX_VERTS = 20000
const MAX_INDEX = 54000

/** All pieces of the wall in one mesh: each keeps its shape (glass-break.ts) and follows its own body. */
class PiecesView {
  readonly mesh: THREE.Mesh
  private readonly pos = new Float32Array(3 * MAX_VERTS)
  private readonly nor = new Float32Array(3 * MAX_VERTS)
  private readonly col = new Float32Array(4 * MAX_VERTS)
  private readonly idx = new Uint16Array(MAX_INDEX)
  private readonly geo = new THREE.BufferGeometry()
  private of: readonly Shard[] | null = null
  private readonly start: number[] = []

  constructor(mat: THREE.Material) {
    const dyn = (a: Float32Array, n: number) => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage)
    this.geo.setAttribute('position', dyn(this.pos, 3))
    this.geo.setAttribute('normal', dyn(this.nor, 3))
    this.geo.setAttribute('color', dyn(this.col, 4))
    this.geo.setIndex(new THREE.BufferAttribute(this.idx, 1))
    this.geo.setDrawRange(0, 0)
    this.mesh = new THREE.Mesh(this.geo, mat)
    this.mesh.name = 'pint-pieces'
  }

  update(shards: readonly Shard[], foot: { p: THREE.Vector3; q: THREE.Quaternion; asleep: boolean }): void {
    const fresh = this.of !== shards
    if (fresh) this.lay(shards)
    let moved = fresh
    shards.forEach((s, i) => {
      const o = this.start[i]!
      if (o < 0) return
      const body = s.held ? foot : s.body
      if (!fresh && body.asleep && this.lain[i]) return
      this.lain[i] = body.asleep
      moved = true
      const { q } = body
      const at = s.held ? HELD.copy(s.held).applyQuaternion(q).add(body.p) : body.p
      MAT.compose(at, q, ONE)
      const m = MAT.elements
      const { pos, nor } = s.piece
      for (let k = 0; k < pos.length; k += 3) {
        const [x, y, z] = [pos[k]!, pos[k + 1]!, pos[k + 2]!]
        this.pos[o + k] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!
        this.pos[o + k + 1] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!
        this.pos[o + k + 2] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!
        const [a, b, c] = [nor[k]!, nor[k + 1]!, nor[k + 2]!]
        this.nor[o + k] = m[0]! * a + m[4]! * b + m[8]! * c
        this.nor[o + k + 1] = m[1]! * a + m[5]! * b + m[9]! * c
        this.nor[o + k + 2] = m[2]! * a + m[6]! * b + m[10]! * c
      }
    })
    if (!moved) return
    this.geo.attributes.position!.needsUpdate = true
    this.geo.attributes.normal!.needsUpdate = true
  }
  private lain: boolean[] = []

  private lay(shards: readonly Shard[]): void {
    this.of = shards
    this.start.length = this.lain.length = 0
    let v = 0
    let n = 0
    for (const { piece } of shards) {
      const count = piece.edge.length
      if (v + count > MAX_VERTS || n + piece.idx.length > MAX_INDEX) {
        this.start.push(-1)
        continue
      }
      this.start.push(3 * v)
      for (const i of piece.idx) this.idx[n++] = v + i
      for (let i = 0; i < count; i++, v++) {
        const e = piece.edge[i]!
        // the broken edge is where one sees the glass: greenish, and bright against any light
        this.col.set(e ? [0.62, 0.86, 0.76, 0.5] : [0.30, 0.36, 0.33, 0.07], 4 * v)
      }
    }
    this.geo.setDrawRange(0, n)
    this.geo.index!.needsUpdate = true
    this.geo.attributes.color!.needsUpdate = true
    this.mesh.visible = n > 0
  }
}
const ONE = new THREE.Vector3(1, 1, 1)
const MAT = new THREE.Matrix4()
const HELD = new THREE.Vector3()

export type PintView = { world: PintWorld; update: (dt: number, slow?: number) => void }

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

  // the beer in it, and on its way out
  const inGlass = new GlassBeer(seg, q !== 'low')
  glass.add(inGlass.group)
  const streamMat = clear(new THREE.MeshPhysicalMaterial({
    name: 'beer-stream', color: 0xffffff, vertexColors: true, roughness: 0.06, clearcoat: 1, clearcoatRoughness: 0.04, transparent: true, opacity: 0.74, emissive: 0x6a3a08, emissiveIntensity: 0.14,
  }))
  const dropMat = clear(new THREE.MeshPhysicalMaterial({ name: 'beer-drop', color: 0xffffff, opacity: 0.42, roughness: 0.04, clearcoat: 1 }))
  const crown = new CrownView(clear(new THREE.MeshPhysicalMaterial({ name: 'beer-skin', color: 0xf0c878, opacity: 0.34, vertexColors: true, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.03, depthWrite: false, side: THREE.DoubleSide })))
  const stream = new StreamView(streamMat, dropMat, fine, MAX_DROPS)
  // where it lands: on the rail and the cloth, down the cabinet's side, on the floor
  const d = tableDims(table)
  const outZ = -(table.width / 2 + d.rail)
  const X = new THREE.Vector3(1, 0, 0)
  const height = railHeight(table)
  const lie = 0.0007
  const railFilm = new FilmView('beer-rail', world.rail, world.rail.ny, (v) => new THREE.Vector3(RAIL_FILM.x0, height(v) + lie, outZ + v - (v < 0.002 ? lie : v > d.rail - 0.001 && v < d.rail + 0.003 ? -lie : 0)), X, new THREE.Vector3(0, 0, 1))
  const top = table.railH - d.edge
  const sideFilm = new FilmView('beer-side', world.side, 1, (v) => new THREE.Vector3(RAIL_FILM.x0, top - v, outZ - lie), X, new THREE.Vector3(0, -1, 0))
  const floorFilm = new FilmView('beer-floor', world.floor, 1, (v) => new THREE.Vector3(FLOOR_FILM.x0, world.floorY + 0.0012, outZ - FLOOR_FILM.out + v), X, new THREE.Vector3(0, 0, 1), 1)
  const films = [railFilm, sideFilm, floorFilm]
  const beads = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2), clear(new THREE.MeshPhysicalMaterial({
    name: 'beer-bead', color: 0x8a5418, roughness: 0.05, clearcoat: 1, opacity: 0.34, depthWrite: false,
  })), MAX_BEADS)
  beads.name = 'beer-beads'
  // the cube of chalk beside it
  const chalk = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.017, 0.023), new THREE.MeshStandardMaterial({ name: 'rail-chalk-loose', color: 0x9a8b61, roughness: 0.91 }))
  chalk.name = 'rail-chalk-loose'
  chalk.castShadow = q !== 'low'
  // the pieces of the wall, and the splinters
  const pieces = new PiecesView(clear(new THREE.MeshPhysicalMaterial({ name: 'pint-piece', color: 0xffffff, vertexColors: true, roughness: 0.03, clearcoat: 1, clearcoatRoughness: 0.02, ior: 1.52, envMapIntensity: 1.25, depthWrite: false, side: THREE.DoubleSide })))
  const splinters = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(1).scale(1, 0.55, 0.8), clear(new THREE.MeshPhysicalMaterial({ name: 'pint-splinter', color: 0xb9dccd, opacity: 0.42, roughness: 0.03, clearcoat: 1, envMapIntensity: 2.2, flatShading: true })), SPLINTERS)
  splinters.name = 'pint-splinters'
  pieces.mesh.castShadow = fine
  for (const m of [beads, pieces.mesh, splinters]) {
    m.frustumCulled = false
    m.userData[SKIP_OVERRIDE] = true
  }
  pieces.mesh.renderOrder = splinters.renderOrder = 2
  beads.renderOrder = 1
  group.add(...films.map((f) => f.mesh), beads, crown.mesh, stream.mesh, stream.drops, chalk, pieces.mesh, splinters)

  const m4 = new THREE.Matrix4()
  const up = new THREE.Vector3(0, 1, 0)
  const scale = new THREE.Vector3()
  let laid = -1
  let served = -1
  let time = 0
  let still = false

  /** `slow`: how slowly time runs (1: as ever): drops are streaks only to an eye that cannot follow them. */
  function update(dt: number, slow = 1): void {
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
      inGlass.update(w.level.n, w.level.c, w.volume, w.foam, time)
    } else {
      inGlass.group.visible = false
      up.set(0, 1, 0).applyQuaternion(w.foot.q)
      glass.position.copy(w.foot.p).addScaledVector(up, -0.01)
      glass.quaternion.copy(w.foot.q)
    }
    if (!fresh && !w.busy && still) return
    still = !w.busy
    floorFilm.mesh.position.x = w.floorX - FLOOR_FILM.x0
    for (const f of films) f.update()
    if (fresh || laid !== w.beads.length) {
      laid = w.beads.length
      placeBeads(beads, w.beads)
    }
    stream.update(w.drops, w.pouring, w.landed, slow < 0.9 ? 0.12 : 1)
    crown.update(w.crown)
    chalk.position.copy(w.chalk.p)
    chalk.quaternion.copy(w.chalk.q)
    pieces.update(w.shards, w.foot)
    splinters.count = w.splinters.length
    splinters.visible = w.splinters.length > 0
    w.splinters.forEach((x, i) => splinters.setMatrixAt(i, m4.compose(x.p, x.q, scale.setScalar(x.size))))
    splinters.instanceMatrix.needsUpdate = true
  }
  update(0)
  return { world, update }
}
