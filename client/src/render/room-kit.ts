import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Table } from '../../../shared/sim/index.ts'
import { BAKE_EDGE, bakeInstances, bakeMaterial, fromArrays, toArrays, type BakeBox, type BakeLight, type BakeScene, type ReflectionBox } from './bake.ts'
import { bakeAside, canBakeAside } from './bake-pool.ts'
import { runBake, type BakeAnswer, type BakeJob } from './bake-worker.ts'
import { disposeTree, texturesOf } from './dispose.ts'
import type { PropLoader, PropPart } from './props.ts'
import type { Quality } from './quality.ts'
import { ROOM_GAP } from './room-space.ts'
import { tableDims } from './table-geom.ts'

/**
 * What the three rooms are built with: architecture from profiles (mouldings, panels, bevelled boxes), light worked out
 * at build time (bake.ts) and the modelled furniture (props.ts).
 */
export type Wall = 'n' | 's' | 'w' | 'e'

/** Where a model stands: position, turn about the vertical axis, scale. */
export interface Spot {
  at: readonly [number, number, number]
  turn?: number
  scale?: number | readonly [number, number, number]
}
export interface PropOptions {
  /** Meshes (by name) drawn until the model is there, and instead of it where it never comes (low, offline). */
  standIn?: string[]
  /** Change a part's (own copy of the) material. */
  tweak?: (m: THREE.MeshStandardMaterial, part: string) => void
  /** All spots are one mesh (a row of stools): they fade together. Otherwise each stands for itself. */
  together?: boolean
  /** Stands against a wall or hangs there: never in the way of the table, never fades. */
  fixed?: boolean
  /** Many triangles: from the high level up only, below it the stand-in stays. */
  heavy?: boolean
}

/** The state of a room's models; `reveal` puts them in the place of their stand-ins. */
export interface PropState {
  pending: number
  /** Batches of meshes whose light is still being worked out beside the page; until then the room must not be drawn. */
  baking: number
  revealed: boolean
  reveal: () => void
}

/** UVs in metres: each vertex takes the two coordinates across its main direction, so grain keeps its scale. */
export function metric(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = geo.attributes.position!
  const n = geo.attributes.normal!
  const uv = new Float32Array(p.count * 2)
  for (let i = 0; i < p.count; i++) {
    // one choice for the whole triangle: a rounded edge must not tear the grain
    const k = geo.index ? i : i - (i % 3)
    let ax = Math.abs(n.getX(i))
    let ay = Math.abs(n.getY(i))
    let az = Math.abs(n.getZ(i))
    if (!geo.index) {
      ax = Math.abs(n.getX(k) + n.getX(k + 1) + n.getX(k + 2))
      ay = Math.abs(n.getY(k) + n.getY(k + 1) + n.getY(k + 2))
      az = Math.abs(n.getZ(k) + n.getZ(k + 1) + n.getZ(k + 2))
    }
    if (ax >= ay && ax >= az) uv.set([p.getZ(i), p.getY(i)], i * 2)
    else if (ay >= az) uv.set([p.getX(i), p.getZ(i)], i * 2)
    else uv.set([p.getX(i), p.getY(i)], i * 2)
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  return geo
}

/** Grain along x is stored along v in the wood maps: turned for parts that lie. */
export function turnUV(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const uv = geo.attributes.uv!
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i))
  return geo
}

/** One triangle list out of many parts (indexed or not). */
export function join(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = parts.map((g) => {
    const t = g.index ? g.toNonIndexed() : g
    for (const k of Object.keys(t.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') t.deleteAttribute(k)
    if (!t.attributes.uv) metric(t)
    return t
  })
  return flat.length === 1 ? flat[0]! : mergeGeometries(flat)!
}

/**
 * How finely round things are built: 1 on high, less below (set by roomKit for the room it starts, builders run in one
 * go). Small bevels are left out there; on a phone they are under a pixel wide.
 */
let fine = 1
const segments = (n: number) => (fine === 1 ? n : Math.max(5, Math.round(n * fine)))

/** A bevelled box: the edge catches the light. */
export function block(w: number, h: number, d: number, x: number, y: number, z: number, r = 0.006): THREE.BufferGeometry {
  const rr = Math.min(r, w / 2.01, h / 2.01, d / 2.01)
  const g = fine < 1 && r <= 0.012 ? new THREE.BoxGeometry(w, h, d).toNonIndexed() : new RoundedBoxGeometry(w, h, d, r > 0.02 ? (fine === 1 ? 4 : 2) : 1, rr)
  return metric(g.translate(x, y, z))
}

/**
 * Nested rectangles, each step [inset, height above the ground plane]: a raised panel, a coffer, a picture frame. Lies
 * in the xy plane, centred, facing +z; closed by a flat field unless `open`.
 */
export function stepped(w: number, h: number, steps: readonly (readonly [number, number])[], open = false): THREE.BufferGeometry {
  const pos: number[] = []
  const quad = (a: number[], b: number[], c: number[], d: number[]) => pos.push(...a, ...b, ...c, ...a, ...c, ...d)
  const corner = ([i, z]: readonly [number, number]) => [
    [-w / 2 + i, -h / 2 + i, z],
    [w / 2 - i, -h / 2 + i, z],
    [w / 2 - i, h / 2 - i, z],
    [-w / 2 + i, h / 2 - i, z],
  ]
  for (let s = 0; s + 1 < steps.length; s++) {
    const o = corner(steps[s]!)
    const n = corner(steps[s + 1]!)
    for (let k = 0; k < 4; k++) quad(o[k]!, o[(k + 1) % 4]!, n[(k + 1) % 4]!, n[k]!)
  }
  if (!open) {
    const c = corner(steps[steps.length - 1]!)
    quad(c[0]!, c[1]!, c[2]!, c[3]!)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return metric(g)
}

/** Turns something built facing +z round to a wall (0 = its middle; `along` runs to the right as seen from inside). */
export function hang(geo: THREE.BufferGeometry, wall: Wall, along: number, y: number, room: { hx: number; hz: number }, off = 0): THREE.BufferGeometry {
  if (wall === 'n') return geo.translate(along, y, -room.hz + off)
  if (wall === 's') return geo.rotateY(Math.PI).translate(-along, y, room.hz - off)
  if (wall === 'w') return geo.rotateY(Math.PI / 2).translate(-room.hx + off, y, -along)
  return geo.rotateY(-Math.PI / 2).translate(room.hx - off, y, along)
}

/**
 * A moulding running round the whole room with mitred corners: its profile as [distance from the wall, height], from
 * bottom to top (the side towards the room is drawn).
 */
export function cornice(profile: readonly (readonly [number, number])[], hx: number, hz: number): THREE.BufferGeometry {
  const pos: number[] = []
  const nor: number[] = []
  const uv: number[] = []
  let run = 0
  for (let s = 0; s + 1 < profile.length; s++) {
    const [d0, y0] = profile[s]!
    const [d1, y1] = profile[s + 1]!
    const len = Math.hypot(d1 - d0, y1 - y0)
    // outward normal of the profile (towards the room): right of the direction of travel
    const nd = (y1 - y0) / len
    const ny = -(d1 - d0) / len
    for (const side of ['n', 'e', 's', 'w'] as const) {
      const at = (d: number, y: number, end: number): [number[], number] => {
        const x = hx - d
        const z = hz - d
        if (side === 'n') return [[end * x, y, -z], end * x]
        if (side === 's') return [[-end * x, y, z], end * x]
        if (side === 'e') return [[x, y, end * z], end * z]
        return [[-x, y, -end * z], end * z]
      }
      const n = side === 'n' ? [0, ny, nd] : side === 's' ? [0, ny, -nd] : side === 'e' ? [-nd, ny, 0] : [nd, ny, 0]
      const c = [at(d0, y0, -1), at(d0, y0, 1), at(d1, y1, 1), at(d1, y1, -1)]
      const v = [run, run, run + len, run + len]
      for (const k of [0, 1, 2, 0, 2, 3]) {
        pos.push(...c[k]![0])
        nor.push(...n)
        uv.push(v[k]!, c[k]![1])
      }
    }
    run += len
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  return g
}

/** A turned part from its profile [radius, height]. */
export function turned(profile: readonly (readonly [number, number])[], x: number, y: number, z: number, seg = 20): THREE.BufferGeometry {
  return new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), segments(seg)).translate(x, y, z)
}

/** A round bar between two points. */
export function rod(a: readonly [number, number, number], b: readonly [number, number, number], r: number, seg = 10): THREE.BufferGeometry {
  const from = new THREE.Vector3(...a)
  const to = new THREE.Vector3(...b)
  const d = to.clone().sub(from)
  const g = new THREE.CylinderGeometry(r, r, d.length(), segments(seg))
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()))
  return g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2)
}

/** A bent tube through points (neon, cables). */
export function tube(points: readonly (readonly [number, number, number])[], r: number, closed = false, seg = 8, steps = points.length * 6): THREE.BufferGeometry {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), closed, 'centripetal'), segments(steps), r, segments(seg), closed)
}

/**
 * Upholstery: a cushion w × h that swells to `puff`, with buttons in a diamond grid pulled in (`cols` × `rows`, 0 = plain).
 * Built facing +z on the xy plane, centred.
 */
export function cushion(w: number, h: number, puff: number, cols = 0, rows = 0, fine = 1): THREE.BufferGeometry {
  const nx = Math.max(8, Math.round((cols ? cols * 10 : 14) * fine))
  const ny = Math.max(6, Math.round((rows ? rows * 10 : 10) * fine))
  const g = new THREE.PlaneGeometry(w, h, nx, ny)
  const p = g.attributes.position!
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) / w + 0.5
    const v = p.getY(i) / h + 0.5
    // rounds off within a fifth of the size at the border
    const e = (t: number) => Math.sqrt(1 - (1 - Math.min(1, Math.max(0, Math.min(t, 1 - t)) * 5)) ** 2)
    let z = puff * e(u) * e(v)
    if (cols && rows) {
      // folds run along both diagonals between the buttons
      const a = u * cols + v * rows
      const b = u * cols - v * rows
      const fold = Math.min(Math.abs(Math.sin(Math.PI * a)), Math.abs(Math.sin(Math.PI * b)))
      const button = Math.abs(Math.sin(Math.PI * a)) + Math.abs(Math.sin(Math.PI * b))
      z -= puff * 0.5 * e(u) * e(v) * (0.45 * Math.exp(-fold * 7) + 0.9 * Math.exp(-button * 3.4))
    }
    p.setZ(i, z)
  }
  g.computeVertexNormals()
  const uv = g.attributes.uv!
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w, uv.getY(i) * h)
  return g
}

const outline = (g: THREE.BufferGeometry): THREE.Box3 => new THREE.Box3().setFromBufferAttribute(g.attributes.position as THREE.BufferAttribute)

/**
 * Rooms are lit beside the page (bake-pool.ts) while this is on: whoever builds one then waits for `PropState.baking`
 * before showing it. Off: at once, on the page (a room that is shown the moment it is built).
 */
let aside = false
export function lightAside<T>(on: boolean, build: () => T): T {
  const before = aside
  aside = on && canBakeAside()
  try {
    return build()
  } finally {
    aside = before
  }
}

export function roomKit(t: Table, q: Quality, height: number, prop?: PropLoader) {
  fine = q === 'high' || q === 'ultra' ? 1 : q === 'medium' ? 0.7 : 0.5
  const g = new THREE.Group()
  g.name = 'room'
  const fy = tableDims(t).floor
  const hx = t.length / 2 + ROOM_GAP.x
  const hz = t.width / 2 + ROOM_GAP.z
  const top = fy + height
  const rich = q !== 'low'
  const detailed = q === 'high' || q === 'ultra'
  const lights: BakeLight[] = []
  const d = tableDims(t)
  // the table itself throws the first shadow
  const boxes: BakeBox[] = [[-t.length / 2 - d.rail, fy + 0.42, -t.width / 2 - d.rail, t.length / 2 + d.rail, -0.05, t.width / 2 + d.rail]]
  const ambient = new THREE.Color(0.2, 0.2, 0.2)
  /** Brightness of the whole room: every practical and the bounce light. */
  const gain = { value: 1 }
  const props = new THREE.Group()
  props.name = 'props'
  props.visible = false
  const standIns = new Set<string>()
  const state: PropState = { pending: 0, baking: 0, revealed: false, reveal: () => undefined }
  const box: ReflectionBox = { min: new THREE.Vector3(-hx, fy, -hz), max: new THREE.Vector3(hx, top, hz), eye: new THREE.Vector3(0, fy + 1.55, 0) }
  const scene: BakeScene = { lights, boxes, ambient, hx, hz, floor: fy, ceiling: top }
  let finished = false
  const beside = aside

  const add = (name: string, geo: THREE.BufferGeometry | THREE.BufferGeometry[], mat: THREE.Material, shadow = { cast: false, receive: true }) => {
    // the outlines of the pieces tell whether something stands in the way (room-fade.ts); asking every triangle does not pay
    const outlines = Array.isArray(geo) ? geo.map(outline) : null
    const m = new THREE.Mesh(Array.isArray(geo) ? join(geo) : geo, mat)
    m.name = name
    if (outlines) m.userData.outlines = outlines
    m.castShadow = shadow.cast
    m.receiveShadow = shadow.receive
    g.add(m)
    return m
  }
  /** Something that glows: no shadows either way. */
  const glow = (name: string, geo: THREE.BufferGeometry | THREE.BufferGeometry[], mat: THREE.Material) => add(name, geo, mat, { cast: false, receive: false })

  const bakes = (m: THREE.Material): m is THREE.MeshStandardMaterial => {
    const s = m as THREE.MeshStandardMaterial
    // tubes and screens have a shader of their own; what only glows needs no light
    return !!s.isMeshStandardMaterial && !(s.customProgramCacheKey() as string).startsWith('room-light') && s.color.r + s.color.g + s.color.b > 0
  }
  /** Works out the light of meshes: the instanced ones at once (few points), the rest together, in the workers if it may. */
  const light = (meshes: THREE.Mesh[]) => {
    const list: THREE.Mesh[] = []
    const jobs: BakeJob[] = []
    for (const m of meshes) {
      const mats = Array.isArray(m.material) ? m.material : [m.material]
      if (!mats.every(bakes)) continue
      if ((m as THREE.InstancedMesh).isInstancedMesh) bakeInstances(m as THREE.InstancedMesh, scene)
      else {
        const long = m.name === 'floor' || m.name === 'walls' || m.name === 'ceiling' || m.name === 'floor-rug' ? (detailed ? 0.2 : 0.35) : detailed ? BAKE_EDGE : 0.55
        list.push(m)
        // a model keeps its shared vertices, what is built here becomes a triangle list
        const model = m.parent === props
        jobs.push({ arrays: toArrays(m.geometry, model), max: model ? null : long })
      }
      for (const x of mats) bakeMaterial(x, box)
    }
    if (!jobs.length) return
    const put = (done: BakeAnswer['done']) => done.forEach((d, k) => {
      const m = list[k]!
      const old = m.geometry
      m.geometry = fromArrays(d.arrays, d.light)
      if (m.parent === props && old.index) m.geometry.setIndex(old.index)
      old.dispose()
    })
    if (!beside) return put(runBake(scene, jobs))
    state.baking++
    void bakeAside(scene, jobs).then(put).finally(() => state.baking--)
  }

  return {
    g, fy, hx, hz, top, rich, detailed, lights, boxes, ambient, gain, add, glow,
    /** Stand a model in the room (from medium up); it appears once every model of the room is there. */
    place(name: string, meshName: string, spots: Spot[], o: PropOptions = {}): void {
      if (!prop || !rich || (o.heavy && !detailed)) return
      const stand = (parts: PropPart[]) => {
        put(parts, meshName, spots, o)
        for (const s of o.standIn ?? []) standIns.add(s)
      }
      const parts = prop.now?.(name, q)
      if (parts) return stand(parts)
      state.pending++
      prop(name, q).then(
        (parts) => {
          state.pending--
          stand(parts)
        },
        () => {
          state.pending--
        },
      )
    },
    /** Everything built so far whose name is in the list belongs to walls and ceiling: it never fades. */
    fixed(...names: string[]): void {
      g.traverse((o) => {
        if (names.some((n) => o.name === n || (n.endsWith('*') && o.name.startsWith(n.slice(0, -1))))) o.userData.fixed = true
      })
    },
    /** A piece of furniture for the shadows: centre on the floor plane, size. */
    solid(x: number, z: number, w: number, dz: number, y0: number, y1: number): void {
      boxes.push([x - w / 2, fy + y0, z - dz / 2, x + w / 2, fy + y1, z + dz / 2])
    },
    /** Last step of a builder: works out the light of everything in the room. */
    finish(): THREE.Group {
      finished = true
      for (const l of lights) l.power *= gain.value
      ambient.multiplyScalar(gain.value)
      // a mesh may share its geometry with none: every bake writes into the geometry
      g.updateMatrixWorld(true)
      const all: THREE.Mesh[] = []
      g.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && o.parent !== props && !o.userData.moves) all.push(o as THREE.Mesh)
      })
      light(all.filter((m) => m.matrixWorld.equals(IDENTITY)))
      g.add(props)
      g.userData.props = state
      // models that were here from the start
      light(props.children as THREE.Mesh[])
      // from here up the camera is among the beams (room-fade.ts)
      g.userData.overhead = top - 0.62
      return g
    },
  }

  function put(parts: PropPart[], meshName: string, spots: Spot[], o: PropOptions): void {
    const pose = new THREE.Object3D()
    const made: THREE.Mesh[] = []
    for (const part of parts) {
      const geos = spots.map((s) => {
        pose.position.set(...s.at)
        pose.rotation.y = s.turn ?? 0
        if (typeof s.scale === 'number') pose.scale.setScalar(s.scale)
        else if (s.scale) pose.scale.set(...s.scale)
        else pose.scale.setScalar(1)
        pose.updateMatrix()
        return part.geometry.clone().applyMatrix4(pose.matrix)
      })
      const mat = part.material.clone()
      o.tweak?.(mat, part.material.name)
      const groups = o.together || geos.length === 1 ? [geos] : geos.map((x) => [x])
      groups.forEach((list, i) => {
        const m = new THREE.Mesh(list.length > 1 ? mergeGeometries(list)! : list[0]!, mat)
        m.name = groups.length > 1 ? `${meshName}-${i + 1}` : meshName
        m.receiveShadow = false
        if (o.fixed) m.userData.fixed = true
        // the outline of each piece is enough to tell whether it stands in the way (room-fade.ts)
        else
          m.userData.outlines = list.map(outline)
        props.add(m)
        made.push(m)
      })
    }
    if (finished) light(made)
    state.reveal = () => {
      if (state.revealed) return
      state.revealed = true
      props.visible = true
      const gone: THREE.Object3D[] = []
      g.traverse((x) => {
        if (x.parent === g && standIns.has(x.name)) gone.push(x)
      })
      for (const x of gone) x.removeFromParent()
      // with what only they showed (the painted picture that stood in for the framed one)
      const kept = texturesOf(g)
      const used = new Set<THREE.Material>()
      g.traverse((x) => {
        const m = (x as THREE.Mesh).material
        for (const y of m ? [m].flat() : []) used.add(y)
      })
      for (const x of gone) {
        const m = (x as THREE.Mesh).material
        // a material the room still wears stays as it is (freeing it would build its program again)
        if (m && [m].flat().some((y) => used.has(y))) (x as THREE.Mesh).geometry.dispose()
        else disposeTree(x, kept)
      }
    }
  }
}
export type RoomKit = ReturnType<typeof roomKit>
const IDENTITY = new THREE.Matrix4()
