/** The picture of the tavern's pint (pint-world.ts computes it): glass, beer with its real level, spills and shards. */
import * as THREE from 'three'
import type { Table } from '../../../shared/sim/index.ts'
import type { Quality } from './quality.ts'
import { SKIP_OVERRIDE } from './post.ts'
import { clear, FilmView, GlassBeer, placeBeads, StreamView } from './beer-look.ts'
import { tableDims } from './table-geom.ts'
import { FLOOR_FILM, MAX_BEADS, outer, PINT, pintOf, RAIL_FILM, railHeight, SHARDS, type PintWorld } from './pint-world.ts'

const MAX_DROPS = 420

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

  // the beer in it, and on its way out
  const inGlass = new GlassBeer(seg, q !== 'low')
  glass.add(inGlass.group)
  const streamMat = new THREE.MeshPhysicalMaterial({
    name: 'beer-stream', color: 0xffffff, vertexColors: true, roughness: 0.06, clearcoat: 1, clearcoatRoughness: 0.04, transparent: true, opacity: 0.86, emissive: 0x6a3a08, emissiveIntensity: 0.14,
  })
  const dropMat = clear(new THREE.MeshPhysicalMaterial({ name: 'beer-drop', color: 0xffffff, opacity: 0.72, roughness: 0.05, clearcoat: 1 }))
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
  const floorFilm = new FilmView('beer-floor', world.floor, 1, (v) => new THREE.Vector3(FLOOR_FILM.x0, world.floorY + 0.0012, outZ - FLOOR_FILM.out + v), X, new THREE.Vector3(0, 0, 1))
  const films = [railFilm, sideFilm, floorFilm]
  const beads = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2), clear(new THREE.MeshPhysicalMaterial({
    name: 'beer-bead', color: 0x5a3208, roughness: 0.05, clearcoat: 1, opacity: 0.45, depthWrite: false,
  })), MAX_BEADS)
  beads.name = 'beer-beads'
  // the cube of chalk beside it
  const chalk = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.017, 0.023), new THREE.MeshStandardMaterial({ name: 'rail-chalk-loose', color: 0x9a8b61, roughness: 0.91 }))
  chalk.name = 'rail-chalk-loose'
  chalk.castShadow = q !== 'low'
  // the pieces: thicker to the eye than the whole wall, their broken edges catch the light
  const shardMat = clear(new THREE.MeshPhysicalMaterial({ name: 'pint-shard', color: 0x93a59c, opacity: 0.15, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02, ior: 1.7, envMapIntensity: 1.6, depthWrite: false, side: THREE.DoubleSide, flatShading: true }))
  const per = Math.ceil(SHARDS / 3)
  const shards = [11, 77, 353].map((s, i) => {
    const m = new THREE.InstancedMesh(shardGeometry(s), shardMat, per)
    m.name = `pint-shards-${i}`
    m.castShadow = fine
    return m
  })
  for (const m of [beads, ...shards]) {
    m.frustumCulled = false
    m.userData[SKIP_OVERRIDE] = true
  }
  beads.renderOrder = 1
  group.add(...films.map((f) => f.mesh), beads, stream.mesh, stream.drops, chalk, ...shards)

  const m4 = new THREE.Matrix4()
  const none = new THREE.Matrix4().makeScale(0, 0, 0)
  const up = new THREE.Vector3(0, 1, 0)
  const scale = new THREE.Vector3()
  const fill = (m: THREE.InstancedMesh, from: number) => {
    for (let i = from; i < m.instanceMatrix.count; i++) m.setMatrixAt(i, none)
    m.instanceMatrix.needsUpdate = true
  }
  let laid = -1
  let served = -1
  let time = 0
  let still = false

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
      inGlass.update(w.level.n, w.level.c, w.volume, w.foam, time)
    } else {
      inGlass.group.visible = false
      up.set(0, 1, 0).applyQuaternion(w.foot.q)
      glass.position.copy(w.foot.p).addScaledVector(up, -0.01)
      glass.quaternion.copy(w.foot.q)
    }
    if (!fresh && !w.busy && still) return
    still = !w.busy
    for (const f of films) f.update()
    if (fresh || laid !== w.beads.length) {
      laid = w.beads.length
      placeBeads(beads, w.beads)
    }
    stream.update(w.drops, w.pouring, w.landed)
    chalk.position.copy(w.chalk.p)
    chalk.quaternion.copy(w.chalk.q)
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
