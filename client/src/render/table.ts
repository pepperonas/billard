import { detailBatch } from './room-detail.ts'
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { D_RADIUS, baulkX, poolSpots, snookerSpots } from '../../../shared/game/index.ts'
import type { Table, Vec2 } from '../../../shared/sim/index.ts'
import { CLOTH_NORMAL, clothMaterial } from './cloth.ts'
import { simFrame } from './coords.ts'
import { SKIP_OVERRIDE } from './post.ts'
import type { Quality } from './quality.ts'
import {
  type P3,
  type Side,
  bedOutline,
  cushionProfile,
  cushionRows,
  depthAt,
  pocketBag,
  farArc,
  friezeNotches,
  oldPocketsOn,
  type Notch,
  offsetSide,
  platePolygon,
  dropHole,
  railHole,
  railOutline,
  tableDims,
  tableSides,
} from './table-geom.ts'
import { brushedTexture, loadSurface, netTexture } from './textures.ts'
import { buildPint } from './pint.ts'
import { bootExit, bootFloor, doorHalf } from './pocket-world.ts'
import { trayBuild, trayEnds, troughFloor, troughFor } from './ball-return.ts'
import type { Location } from './room.ts'

const sub3 = (a: P3, b: P3): P3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const cross = (a: P3, b: P3): P3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x })
const dot3 = (a: P3, b: P3): number => a.x * b.x + a.y * b.y + a.z * b.z
const dist3 = (a: P3, b: P3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
const area2 = (p: Vec2[]): number => p.reduce((s, a, i) => s + a.x * p[(i + 1) % p.length]!.y - p[(i + 1) % p.length]!.x * a.y, 0)

/** Part of a convex or concave polygon with n·p ≤ k (Sutherland–Hodgman, one plane). */
function clipHalf(poly: Vec2[], n: Vec2, k: number): Vec2[] {
  const out: Vec2[] = []
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!
    const q = poly[(i + 1) % poly.length]!
    const dp = p.x * n.x + p.y * n.y - k
    const dq = q.x * n.x + q.y * n.y - k
    if (dp <= 0) out.push(p)
    if (dp * dq < 0) {
      const u = dp / (dp - dq)
      out.push({ x: p.x + u * (q.x - p.x), y: p.y + u * (q.y - p.y) })
    }
  }
  return out
}

type GridOpts = { hint: P3; sharpRows?: boolean[]; sharpCols?: boolean[]; shade?: number[] }

/**
 * Collects triangles for one material, in simulation space. Attributes: position, normal, uv (metres, so textures
 * tile at the same scale everywhere), uv1 (once over the whole table: the cloth's wear map), color (shading of the
 * cloth folds; 1 elsewhere).
 */
class Geo {
  private pos: number[] = []
  private nor: number[] = []
  private uv: number[] = []
  private col: number[] = []
  private idx: number[] = []
  constructor(private span: { x: number; y: number }) {}

  private vert(p: P3, n: P3, u: number, v: number, c = 1): number {
    this.pos.push(p.x, p.y, p.z)
    this.nor.push(n.x, n.y, n.z)
    this.uv.push(u, v)
    this.col.push(c, c, c)
    return this.pos.length / 3 - 1
  }

  /**
   * A surface given as rows × columns of points (e.g. a cross-section swept along a path). Normals are smoothed inside
   * blocks bounded by sharp rows/columns. The winding is chosen so the faces look towards `hint`.
   */
  grid(rows: P3[][], o: GridOpts): void {
    const R = rows.length
    const C = rows[0]!.length
    const P = (i: number, j: number) => rows[i]![j]!
    // u along each row, v down each column (metres)
    const u = rows.map((r) => {
      const a = [0]
      for (let j = 1; j < C; j++) a.push(a[j - 1]! + dist3(r[j]!, r[j - 1]!))
      return a
    })
    const v: number[][] = rows.map(() => new Array<number>(C).fill(0))
    for (let i = 1; i < R; i++) for (let j = 0; j < C; j++) v[i]![j] = v[i - 1]![j]! + dist3(P(i, j), P(i - 1, j))
    let flip = false
    find: for (let i = 0; i + 1 < R; i++)
      for (let j = 0; j + 1 < C; j++) {
        const f = cross(sub3(P(i, j + 1), P(i, j)), sub3(P(i + 1, j), P(i, j)))
        if (Math.hypot(f.x, f.y, f.z) > 1e-12) {
          flip = dot3(f, o.hint) < 0
          break find
        }
      }
    const cuts = (n: number, sharp?: boolean[]) => {
      const b = [0]
      for (let i = 1; i < n - 1; i++) if (sharp?.[i]) b.push(i)
      b.push(n - 1)
      return b
    }
    const rb = cuts(R, o.sharpRows)
    const cb = cuts(C, o.sharpCols)
    for (let ri = 0; ri + 1 < rb.length; ri++)
      for (let ci = 0; ci + 1 < cb.length; ci++) {
        const r0 = rb[ri]!
        const r1 = rb[ri + 1]!
        const c0 = cb[ci]!
        const c1 = cb[ci + 1]!
        const w = c1 - c0 + 1
        const acc: P3[] = []
        for (let i = r0; i <= r1; i++) for (let j = c0; j <= c1; j++) acc.push({ x: 0, y: 0, z: 0 })
        const add = (i: number, j: number, n: P3) => {
          const a = acc[(i - r0) * w + (j - c0)]!
          a.x += n.x
          a.y += n.y
          a.z += n.z
        }
        for (let i = r0; i < r1; i++)
          for (let j = c0; j < c1; j++) {
            const n1 = cross(sub3(P(i, j + 1), P(i, j)), sub3(P(i + 1, j), P(i, j)))
            const n2 = cross(sub3(P(i + 1, j + 1), P(i, j + 1)), sub3(P(i + 1, j), P(i, j + 1)))
            for (const [a, b] of [[i, j], [i, j + 1], [i + 1, j]] as const) add(a, b, n1)
            for (const [a, b] of [[i, j + 1], [i + 1, j + 1], [i + 1, j]] as const) add(a, b, n2)
          }
        const base: number[] = []
        for (let i = r0; i <= r1; i++)
          for (let j = c0; j <= c1; j++) {
            let n = acc[(i - r0) * w + (j - c0)]!
            const l = Math.hypot(n.x, n.y, n.z)
            n = l > 1e-15 ? { x: n.x / l, y: n.y / l, z: n.z / l } : o.hint
            if (flip) n = { x: -n.x, y: -n.y, z: -n.z }
            base.push(this.vert(P(i, j), n, u[i]![j]!, v[i]![j]!, o.shade?.[i] ?? 1))
          }
        const id = (i: number, j: number) => base[(i - r0) * w + (j - c0)]!
        for (let i = r0; i < r1; i++)
          for (let j = c0; j < c1; j++) {
            const a = id(i, j)
            const b = id(i, j + 1)
            const c = id(i + 1, j)
            const d = id(i + 1, j + 1)
            if (flip) this.idx.push(a, c, b, b, c, d)
            else this.idx.push(a, b, c, b, d, c)
          }
      }
  }

  /** A flat polygon (with holes) at height z, facing up (or down). UVs = x, y. */
  flat(contour: Vec2[], holes: Vec2[][], z: number, down = false, shade = 1): void {
    const ccw = area2(contour) > 0 ? contour : [...contour].reverse()
    const hs = holes.map((h) => (area2(h) < 0 ? h : [...h].reverse()))
    const all = [ccw, ...hs].flat()
    const faces = THREE.ShapeUtils.triangulateShape(
      ccw.map((p) => new THREE.Vector2(p.x, p.y)),
      hs.map((h) => h.map((p) => new THREE.Vector2(p.x, p.y))),
    )
    const n = { x: 0, y: 0, z: down ? -1 : 1 }
    const base = all.map((p) => this.vert({ x: p.x, y: p.y, z }, n, p.x, p.y, shade))
    for (const f of faces) {
      const [a, b, c] = f as [number, number, number]
      const pa = all[a]!
      const pb = all[b]!
      const pc = all[c]!
      const up = (pb.x - pa.x) * (pc.y - pa.y) - (pb.y - pa.y) * (pc.x - pa.x) > 0
      if (up !== down) this.idx.push(base[a]!, base[b]!, base[c]!)
      else this.idx.push(base[a]!, base[c]!, base[b]!)
    }
  }

  /** A thin plate: top face at z1 and walls down to z0. */
  slab(poly: Vec2[], z0: number, z1: number): void {
    const p = area2(poly) > 0 ? poly : [...poly].reverse()
    this.flat(p, [], z1)
    let u = 0
    for (let i = 0; i < p.length; i++) {
      const a = p[i]!
      const b = p[(i + 1) % p.length]!
      const l = Math.hypot(b.x - a.x, b.y - a.y)
      if (l < 1e-9) continue
      const n = { x: (b.y - a.y) / l, y: -(b.x - a.x) / l, z: 0 }
      const v0 = this.vert({ ...a, z: z0 }, n, u, 0)
      const v1 = this.vert({ ...b, z: z0 }, n, u + l, 0)
      const v2 = this.vert({ ...b, z: z1 }, n, u + l, z1 - z0)
      const v3 = this.vert({ ...a, z: z1 }, n, u, z1 - z0)
      this.idx.push(v0, v1, v2, v0, v2, v3)
      u += l
    }
  }

  /**
   * A flat polygon (with holes) facing up, split along the given convex regions (half-planes n·p ≤ k), each with its
   * own UV mapping: the rail top is cut at the mitres so the grain runs along every rail.
   */
  flatRegions(contour: Vec2[], holes: Vec2[][], z: number, regions: { planes: [Vec2, number][]; uv: (p: Vec2) => [number, number] }[]): void {
    const ccw = area2(contour) > 0 ? contour : [...contour].reverse()
    const hs = holes.map((h) => (area2(h) < 0 ? h : [...h].reverse()))
    const all = [ccw, ...hs].flat()
    const faces = THREE.ShapeUtils.triangulateShape(
      ccw.map((p) => new THREE.Vector2(p.x, p.y)),
      hs.map((h) => h.map((p) => new THREE.Vector2(p.x, p.y))),
    )
    const up = { x: 0, y: 0, z: 1 }
    for (const f of faces) {
      let tri = (f as number[]).map((i) => all[i]!)
      if (area2(tri) < 0) tri = tri.reverse()
      for (const reg of regions) {
        let poly = tri
        for (const [n, k] of reg.planes) poly = clipHalf(poly, n, k)
        if (poly.length < 3 || Math.abs(area2(poly)) < 1e-12) continue
        const ids = poly.map((q) => {
          const [u, v] = reg.uv(q)
          return this.vert({ x: q.x, y: q.y, z }, up, u, v)
        })
        for (let i = 1; i + 1 < ids.length; i++) this.idx.push(ids[0]!, ids[i]!, ids[i + 1]!)
      }
    }
  }

  /**
   * A metal plate `z1 - z0` thick whose top edge is rounded off with radius `bevel`, so the edge catches a highlight
   * (sharp vertical walls, a quarter round, a flat top inset by the bevel).
   */
  plate(poly: Vec2[], z0: number, z1: number, bevel: number): void {
    let p = area2(poly) > 0 ? poly : [...poly].reverse()
    p = p.filter((q, i) => Math.hypot(q.x - p[(i + 1) % p.length]!.x, q.y - p[(i + 1) % p.length]!.y) > 1e-6)
    const n = p.length
    const edgeIn = p.map((a, i) => {
      const b = p[(i + 1) % n]!
      const l = Math.hypot(b.x - a.x, b.y - a.y)
      return { x: -(b.y - a.y) / l, y: (b.x - a.x) / l }
    })
    const inset = p.map((_, i) => {
      const a = edgeIn[(i - 1 + n) % n]!
      const b = edgeIn[i]!
      const m = { x: a.x + b.x, y: a.y + b.y }
      const l = Math.hypot(m.x, m.y) || 1
      const k = 1 / Math.max(0.35, (m.x * b.x + m.y * b.y) / l)
      return { x: (m.x / l) * k, y: (m.y / l) * k }
    })
    const sharp = p.map((_, i) => {
      const a = edgeIn[(i - 1 + n) % n]!
      const b = edgeIn[i]!
      return a.x * b.x + a.y * b.y < Math.cos((30 * Math.PI) / 180)
    })
    const ring = (off: number, z: number): P3[] => {
      const r = p.map((q, i) => ({ x: q.x + inset[i]!.x * off, y: q.y + inset[i]!.y * off, z }))
      return [...r, r[0]!]
    }
    const sharpCols = [...sharp, sharp[0]!]
    const out = { x: -edgeIn[0]!.x, y: -edgeIn[0]!.y, z: 0 }
    this.grid([ring(0, z0), ring(0, z1 - bevel)], { hint: out, sharpCols })
    const round: P3[][] = []
    for (let k = 0; k <= 3; k++) {
      const a = ((Math.PI / 2) * k) / 3
      round.push(ring(bevel * (1 - Math.cos(a)), z1 - bevel + bevel * Math.sin(a)))
    }
    this.grid(round, { hint: { x: out.x, y: out.y, z: 1 }, sharpCols })
    this.flat(p.map((q, i) => ({ x: q.x + inset[i]!.x * bevel, y: q.y + inset[i]!.y * bevel })), [], z1)
  }

  /** A planar polygon in 3D given by 2D coordinates in its own plane; faces `n`. */
  cap(pts2: [number, number][], to3: (p: [number, number]) => P3, n: P3): void {
    const faces = THREE.ShapeUtils.triangulateShape(pts2.map(([a, b]) => new THREE.Vector2(a, b)), [])
    const p3 = pts2.map(to3)
    const base = pts2.map(([a, b], i) => this.vert(p3[i]!, n, a, b))
    for (const f of faces) {
      const [a, b, c] = f as [number, number, number]
      const fn = cross(sub3(p3[b]!, p3[a]!), sub3(p3[c]!, p3[a]!))
      if (dot3(fn, n) >= 0) this.idx.push(base[a]!, base[b]!, base[c]!)
      else this.idx.push(base[a]!, base[c]!, base[b]!)
    }
  }

  /** A planar polygon with holes in 3D, given by 2D coordinates in its own plane; faces `n`. */
  capHoles(outer: [number, number][], holes: [number, number][][], to3: (p: [number, number]) => P3, n: P3): void {
    const faces = THREE.ShapeUtils.triangulateShape(
      outer.map(([a, b]) => new THREE.Vector2(a, b)),
      holes.map((h) => h.map(([a, b]) => new THREE.Vector2(a, b))),
    )
    const all = [outer, ...holes].flat()
    const p3 = all.map(to3)
    const base = all.map(([a, b], i) => this.vert(p3[i]!, n, a, b))
    for (const f of faces) {
      const [a, b, c] = f as [number, number, number]
      const fn = cross(sub3(p3[b]!, p3[a]!), sub3(p3[c]!, p3[a]!))
      if (dot3(fn, n) >= 0) this.idx.push(base[a]!, base[b]!, base[c]!)
      else this.idx.push(base[a]!, base[c]!, base[b]!)
    }
  }

  get empty(): boolean {
    return this.idx.length === 0
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    const uv1: number[] = []
    for (let i = 0; i < this.pos.length; i += 3) uv1.push(this.pos[i]! / this.span.x + 0.5, this.pos[i + 1]! / this.span.y + 0.5)
    g.setAttribute('uv1', new THREE.Float32BufferAttribute(uv1, 2))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    g.setIndex(this.idx)
    g.computeBoundingSphere()
    return g
  }
}

/** Segment counts per quality level. */
export function detail(q: Quality): { arc: number; corner: number; lathe: number } {
  if (q === 'low') return { arc: 10, corner: 4, lathe: 12 }
  if (q === 'medium') return { arc: 16, corner: 6, lathe: 18 }
  return { arc: 24, corner: 8, lathe: 28 }
}

/** Cushion rubber covered in cloth, swept along every side, with caps at the jaw tips. */
function addCushions(g: Geo, t: Table, sides: Side[]): void {
  const prof = cushionProfile(t)
  const w = tableDims(t).cushion
  // the closed cross-section (with the base back to the crease) for the caps at the jaw tips, where the rubber is
  // tapered (depthAt); repeated points after the clamp are dropped
  const capAt = (i: number): [number, number][] => {
    const pts = [...prof.pts, [w, 0] as [number, number]].map(([d, h]): [number, number] => [depthAt(i, d), h])
    return pts.filter((q, k) => k === 0 || Math.hypot(q[0] - pts[k - 1]![0], q[1] - pts[k - 1]![1]) > 1e-6)
  }
  for (const s of sides) {
    const rows = cushionRows(s, prof)
    for (let k = 0; k < 3; k++)
      g.grid(rows.map((r) => [r[k]!, r[k + 1]!]), {
        hint: { x: -s.outs[k]!.x, y: -s.outs[k]!.y, z: 0 },
        sharpRows: prof.sharp,
        shade: prof.shade,
      })
    for (const [i, from] of [[0, 1], [3, 2]] as const) {
      const p = s.pts[i]
      const q = s.pts[from]
      const l = Math.hypot(p.x - q.x, p.y - q.y)
      g.cap(capAt(i), ([d, h]) => ({ ...offsetSide(s, i, d), z: h }), { x: (p.x - q.x) / l, y: (p.y - q.y) / l, z: 0 })
    }
  }
}

/** Profile of the rail's outer edge and the cabinet below: (offset from the outer edge, height). */
function bodyProfile(t: Table): { pts: [number, number][]; sharp: boolean[] } {
  const d = tableDims(t)
  const top = t.railH
  const pts: [number, number][] = []
  const sharp: boolean[] = []
  const push = (e: number, z: number, s = false) => {
    pts.push([e, z])
    sharp.push(s)
  }
  // rounded top edge
  for (let k = 0; k <= 6; k++) {
    const a = (Math.PI / 2) * (k / 6)
    push(-d.edge + d.edge * Math.sin(a), top - d.edge + d.edge * Math.cos(a))
  }
  const b = d.bodyBottom
  if (t.kind === 'pool') {
    push(0, -0.028, true)
    push(-0.005, -0.031)
    push(-0.005, -0.041, true)
    push(0, -0.044, true)
    push(0, b + 0.008)
    push(-0.003, b + 0.001)
    push(-0.008, b, true)
    push(-0.11, b, true)
  } else {
    // heavier snooker frieze: rail, a cove, a beaded frieze panel, a moulded foot
    push(0, -0.03, true)
    push(-0.012, -0.036)
    push(-0.018, -0.047, true)
    push(0.004, -0.052, true)
    push(0.006, -0.058)
    push(0.004, -0.064, true)
    push(-0.004, -0.068, true)
    push(-0.004, b + 0.04, true)
    push(0.004, b + 0.034, true)
    push(0.008, b + 0.024)
    push(0.008, b + 0.006, true)
    push(0.002, b, true)
    push(-0.12, b, true)
  }
  return { pts, sharp }
}

function addRailAndBody(g: Geo, t: Table, sides: Side[], dt: ReturnType<typeof detail>): void {
  const d = tableDims(t)
  // four rails meeting in mitres at the corners: the long rails take the grain along x, the short ones along y
  const k = t.width / 2 - t.length / 2 // the mitre lines y = ±x + k pass through the outer corners
  const along: (p: Vec2) => [number, number] = (p) => [p.x, p.y]
  const across: (p: Vec2) => [number, number] = (p) => [p.y, p.x]
  g.flatRegions(railOutline(t, d.rail - d.edge, dt.corner), [railHole(t, sides, dt.arc)], t.railH, [
    { planes: [[{ x: 1, y: -1 }, -k], [{ x: -1, y: -1 }, -k]], uv: along }, // y ≥ |x| + k: far long rail
    { planes: [[{ x: 1, y: 1 }, -k], [{ x: -1, y: 1 }, -k]], uv: along }, // y ≤ −(|x| + k): near long rail
    { planes: [[{ x: -1, y: 1 }, k], [{ x: -1, y: -1 }, k]], uv: across }, // x ≥ |y| − k: short rail at +x
    { planes: [[{ x: 1, y: 1 }, k], [{ x: 1, y: -1 }, k]], uv: across }, // x ≤ −(|y| − k): short rail at −x
  ])
  const prof = bodyProfile(t)
  // snooker: below the rail's edge the frieze is cut away at every pocket (`friezeNotches`), so the nets hang free
  const notches = friezeNotches(t)
  const split = notches.length ? prof.pts.findIndex(([e, z]) => e === 0 && z <= FRIEZE_TOP) : prof.pts.length - 1
  const rows = prof.pts.slice(0, split + 1).map(([e, z]) => {
    const ring = railOutline(t, d.rail + e, dt.corner).map((p) => ({ ...p, z }))
    return [...ring, ring[0]!]
  })
  g.grid(rows, { hint: { x: 1, y: 0, z: 1 }, sharpRows: prof.sharp.slice(0, split + 1) })
  if (notches.length) addFrieze(g, t, prof.pts.slice(split), prof.sharp.slice(split), notches)
  // underside panel (seen from low cameras between the legs)
  g.flat(railOutline(t, d.rail - 0.11, dt.corner), [], d.bodyBottom, true)
}

/** Snooker: the height of the rail's outer edge where the frieze below it starts (and the notches' ceiling). */
const FRIEZE_TOP = -0.03

/**
 * Snooker: the frieze below the rail as straight panels between the notches (`friezeNotches`), each the body profile
 * `pts` (offset from the outer edge, height) swept along its side. Every panel end that meets a notch is closed by a
 * wall back to the notch's inner side, and a notch open on one side only (a middle pocket's) gets a back wall: the
 * cabinet stays closed round the open corner where the net hangs.
 */
function addFrieze(g: Geo, t: Table, pts: [number, number][], sharp: boolean[], notches: Notch[]): void {
  const d = tableDims(t)
  const hxo = t.length / 2 + d.rail
  const hyo = t.width / 2 + d.rail
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-9
  // the four sides: a point at (position along the side, offset e from its outer edge, height z), the outward normal,
  // the side's extent, and the notches on it as [from, to] along it with their inner bound across it
  const sides = [
    { at: (u: number, e: number, z: number): P3 => ({ x: u, y: hyo + e, z }), out: { x: 0, y: 1, z: 0 }, half: hxo, cut: notches.filter((n) => near(n.y1, hyo)).map((n) => [n.x0, n.x1, n.y0] as const), cross: (v: number): P3 => ({ x: 0, y: v, z: 0 }) },
    { at: (u: number, e: number, z: number): P3 => ({ x: u, y: -hyo - e, z }), out: { x: 0, y: -1, z: 0 }, half: hxo, cut: notches.filter((n) => near(n.y0, -hyo)).map((n) => [n.x0, n.x1, n.y1] as const), cross: (v: number): P3 => ({ x: 0, y: v, z: 0 }) },
    { at: (u: number, e: number, z: number): P3 => ({ x: hxo + e, y: u, z }), out: { x: 1, y: 0, z: 0 }, half: hyo, cut: notches.filter((n) => near(n.x1, hxo)).map((n) => [n.y0, n.y1, n.x0] as const), cross: (v: number): P3 => ({ x: v, y: 0, z: 0 }) },
    { at: (u: number, e: number, z: number): P3 => ({ x: -hxo - e, y: u, z }), out: { x: -1, y: 0, z: 0 }, half: hyo, cut: notches.filter((n) => near(n.x0, -hxo)).map((n) => [n.y0, n.y1, n.x1] as const), cross: (v: number): P3 => ({ x: v, y: 0, z: 0 }) },
  ]
  const top = pts[0]![1]
  const bottom = pts[pts.length - 1]![1]
  for (const s of sides) {
    const cut = [...s.cut].sort((a, b) => a[0] - b[0])
    // free stretches between the notches (the corners are always notched, so every panel is straight)
    let from = -s.half
    let fromCut: (typeof cut)[number] | null = null
    for (const c of [...cut, null]) {
      const to = c ? c[0] : s.half
      if (to - from > 1e-9) {
        g.grid(pts.map(([e, z]) => [s.at(from, e, z), s.at(to, e, z)]), { hint: s.out, sharpRows: sharp })
        // the panel's ends at a notch: a wall from its outer face back to the notch's inner side
        const wall = (u: number, inner: number, dir: number) => {
          const back = (z: number): P3 => {
            const p = s.at(u, 0, z)
            const q = s.cross(inner)
            return s.out.x ? { x: q.x, y: p.y, z } : { x: p.x, y: q.y, z }
          }
          const along = s.out.x ? { x: 0, y: dir, z: 0 } : { x: dir, y: 0, z: 0 }
          g.grid(pts.map(([e, z]) => [s.at(u, e, z), back(z)]), { hint: along, sharpRows: sharp })
        }
        if (fromCut) wall(from, fromCut[2], -1)
        if (c) wall(to, c[2], 1)
      }
      if (c) {
        from = c[1]
        fromCut = c
      }
    }
  }
  // a middle notch (open on one side only): its back wall, facing out
  for (const n of notches) {
    const sides4 = [near(n.y1, hyo), near(n.y0, -hyo), near(n.x1, hxo), near(n.x0, -hxo)].filter(Boolean).length
    if (sides4 !== 1) continue
    const y = near(n.y1, hyo) ? n.y0 : n.y1
    const sy = near(n.y1, hyo) ? 1 : -1
    g.grid([[{ x: n.x0, y, z: top }, { x: n.x1, y, z: top }], [{ x: n.x0, y, z: bottom }, { x: n.x1, y, z: bottom }]], { hint: { x: 0, y: sy, z: 0 } })
  }
}

/** Legs: square tapered posts (pool) or heavy turned legs (snooker). */
function addLegs(g: Geo, t: Table, dt: ReturnType<typeof detail>): void {
  const d = tableDims(t)
  const hx = t.length / 2 + d.rail
  const hy = t.width / 2 + d.rail
  const b = d.bodyBottom
  const f = d.floor
  if (t.kind === 'pool') {
    // (height, half width, chamfer)
    const prof: [number, number, number][] = [
      [b, 0.072, 0.01],
      [b - 0.045, 0.072, 0.01],
      [b - 0.05, 0.062, 0.008],
      [f + 0.09, 0.05, 0.007],
      [f + 0.075, 0.064, 0.01],
      [f + 0.012, 0.064, 0.01],
      [f, 0.06, 0.008],
    ]
    const sharpRows = [false, true, true, true, true, true, false]
    for (const sx of [-1, 1])
      for (const sy of [-1, 1]) {
        const cx = sx * (hx - 0.16)
        const cy = sy * (hy - 0.14)
        const rows = prof.map(([z, h, c]) => {
          const ring: Vec2[] = [
            { x: h, y: -h + c }, { x: h, y: h - c }, { x: h - c, y: h }, { x: -h + c, y: h },
            { x: -h, y: h - c }, { x: -h, y: -h + c }, { x: -h + c, y: -h }, { x: h - c, y: -h },
          ]
          return [...ring, ring[0]!].map((p) => ({ x: cx + p.x, y: cy + p.y, z }))
        })
        g.grid(rows, { hint: { x: 1, y: 0, z: 0 }, sharpRows, sharpCols: rows[0]!.map(() => true) })
      }
    return
  }
  // turned snooker leg: (height, radius)
  const prof: [number, number][] = [
    [b, 0.074], [b - 0.05, 0.074], [b - 0.056, 0.064], [b - 0.075, 0.062], [b - 0.09, 0.054],
    [-0.4, 0.058], [-0.44, 0.08], [-0.49, 0.09], [-0.54, 0.084], [-0.6, 0.064], [-0.66, 0.052], [-0.7, 0.05],
    [-0.725, 0.06], [-0.745, 0.06], [-0.76, 0.05], [f + 0.03, 0.052], [f + 0.012, 0.062], [f, 0.06],
  ]
  const sharpRows = prof.map((_, i) => [1, 2, 4, 12, 14, 15].includes(i))
  const xs = [-0.43, -0.145, 0.145, 0.43].map((k) => k * t.length)
  for (const x of xs)
    for (const sy of [-1, 1]) {
      const cy = sy * (hy - 0.14)
      const rows = prof.map(([z, r]) => {
        const ring: P3[] = []
        for (let k = 0; k <= dt.lathe; k++) {
          const a = (2 * Math.PI * k) / dt.lathe
          ring.push({ x: x + r * Math.cos(a), y: cy + r * Math.sin(a), z })
        }
        return ring
      })
      g.grid(rows, { hint: { x: 1, y: 0, z: 0 }, sharpRows })
    }
}

/** Height of the metal fitting round a pocket above the rail (brass plate on pool, iron edge on snooker). */
const FITTING = { pool: 0.004, snooker: 0.002 } as const

/**
 * A pocket: the cloth rolled over the front edge of the drop hole, a leather lining from the rail opening and the
 * shelf into a round throat at the capture radius, a rounded leather roll along the rim at the back, and the bag
 * below: a shallow net cup under the leather drop (pool: light cord, snooker: dark), where a potted ball rests in
 * view (table-geom.ts `pocketBag`).
 */
function addPocket(geo: Record<'cloth' | 'leather' | 'net' | 'underside', Geo>, t: Table, sides: Side[], p: number, dt: ReturnType<typeof detail>, notch?: Notch): void {
  const hole = dropHole(t, sides, p, dt.arc)
  const c = t.pockets[p]!.c
  const r = t.pockets[p]!.r
  const before = sides.find((s) => s.endPocket === p)!
  const after = sides.find((s) => s.startPocket === p)!
  const rim = farArc(c, before.pts[3], after.pts[0], dt.arc) // the rail opening at the back, jaw tip to jaw tip
  const front = hole.slice(dt.arc + 1) // cloth edge in front of the hole, from the second jaw tip round to the first
  const toC = (q: Vec2): Vec2 => {
    const l = Math.hypot(c.x - q.x, c.y - q.y)
    return { x: (c.x - q.x) / l, y: (c.y - q.y) / l }
  }
  // the cloth wraps over the slate edge: a quarter round of radius `wrap` from the shelf down into the hole
  const wrap = 0.004
  const wrapRows: P3[][] = []
  for (let k = 0; k <= 4; k++) {
    const a = ((Math.PI / 2) * k) / 4
    wrapRows.push(front.map((q) => {
      const u = toC(q)
      return { x: q.x + u.x * wrap * Math.sin(a), y: q.y + u.y * wrap * Math.sin(a), z: -wrap * (1 - Math.cos(a)) }
    }))
  }
  geo.cloth.grid(wrapRows, { hint: { x: 0, y: 0, z: 1 }, shade: [1, 0.9, 0.75, 0.6, 0.5] })
  const wrapped = wrapRows[wrapRows.length - 1]!
  // lining columns: the rim at rail height, then the wrapped front edge
  const cols: P3[] = [
    ...rim.map((q) => ({ ...q, z: t.railH })),
    { ...rim[rim.length - 1]!, z: -wrap },
    ...wrapped,
    { ...rim[0]!, z: -wrap },
  ]
  cols.push(cols[0]!)
  const throat = (q: P3, s: number, z: number): P3 => {
    const l = Math.hypot(q.x - c.x, q.y - c.y)
    const tx = c.x + ((q.x - c.x) * r) / l
    const ty = c.y + ((q.y - c.y) * r) / l
    return { x: q.x + (tx - q.x) * s, y: q.y + (ty - q.y) * s, z }
  }
  const pool = t.kind === 'pool'
  const { bottom, bag } = pocketBag(t.kind) // where the leather ends and the bag begins, and the bag
  const rows: P3[][] = [
    cols,
    cols.map((q) => ({ ...q, z: Math.min(q.z, -0.014) })),
    cols.map((q) => throat(q, 0.65, (bottom - 0.014) / 2 - 0.007)),
    cols.map((q) => throat(q, 1, bottom)),
  ]
  geo.leather.grid(rows, { hint: { x: c.x - cols[0]!.x, y: c.y - cols[0]!.y, z: 0 }, sharpRows: [false, true, false, false] })
  if (notch) addNotchCeiling(geo.underside, t, rows, notch, dt)

  // leather roll along the rim, sitting on the metal fitting
  const top = t.railH + FITTING[t.kind]
  const rr = pool ? 0.0045 : 0.004
  const prof: [number, number][] = [[-0.4 * rr, top - 0.012]]
  for (let k = 0; k <= 8; k++) {
    const a = Math.PI - (Math.PI * k) / 8
    prof.push([0.6 * rr + rr * Math.cos(a), top + rr * Math.sin(a) * (k === 0 || k === 8 ? 0 : 1)])
  }
  prof.push([1.6 * rr + 0.0012, top - 0.0004])
  const rollRows = prof.map(([q, z]) => rim.map((m) => {
    const u = toC(m)
    return { x: m.x - u.x * q, y: m.y - u.y * q, z }
  }))
  geo.leather.grid(rollRows, { hint: { x: 0, y: 0, z: 1 } })

  if (pool && !oldPocketsOn()) {
    addBoot(geo.net, t, c, r, bottom, dt.lathe)
    return
  }
  // the bag (snooker's net; see `pocketBag`)
  const a0 = Math.atan2(cols[0]!.y - c.y, cols[0]!.x - c.x)
  const nrows = bag.map(([sc, z]) => {
    const ring: P3[] = []
    for (let k = 0; k <= dt.lathe; k++) {
      const a = a0 + (2 * Math.PI * k) / dt.lathe
      ring.push({ x: c.x + sc * r * Math.cos(a), y: c.y + sc * r * Math.sin(a), z })
    }
    return ring
  })
  geo.net.grid(nrows, { hint: { x: -Math.cos(a0), y: -Math.sin(a0), z: 0 } })
}

/**
 * Pool: the boot under a pocket, as the solver has it (pocket-world.ts): a dark tube from the leather down to a floor
 * that falls towards its opening, and there a short channel leading the ball in under the rail, out of the light.
 */
function addBoot(g: Geo, t: Table, c: Vec2, r: number, bottom: number, lathe: number): void {
  const e = bootExit(c, t)
  const half = 1.3 * t.R
  const phi = doorHalf(r, t.R)
  const aE = Math.atan2(e.y, e.x)
  const at = (along: number, side: number, z: number): P3 => ({ x: c.x + along * e.x - side * e.y, y: c.y + along * e.y + side * e.x, z })
  const down = { x: 0, y: 0, z: 1 }
  // the tube, open where the channel begins
  const wall: P3[][] = [[], []]
  for (let k = 0; k <= lathe; k++) {
    const a = phi + ((2 * Math.PI - 2 * phi) * k) / lathe
    const along = r * Math.cos(a)
    wall[0]!.push(at(along, r * Math.sin(a), bottom))
    wall[1]!.push(at(along, r * Math.sin(a), bootFloor(along)))
  }
  g.grid(wall, { hint: { x: -Math.cos(aE + phi), y: -Math.sin(aE + phi), z: 0 } })
  // its floor
  g.grid([1, 0.5, 0.02].map((s) => {
    const ring: P3[] = []
    for (let k = 0; k <= lathe; k++) {
      const a = (2 * Math.PI * k) / lathe
      ring.push(at(s * r * Math.cos(a), s * r * Math.sin(a), bootFloor(s * r * Math.cos(a))))
    }
    return ring
  }), { hint: down })
  // the channel
  const x0 = r * Math.cos(phi)
  const x1 = r + 2.4 * t.R
  const section = (x: number): P3[] => [at(x, -half, bottom), at(x, -half, bootFloor(x)), at(x, half, bootFloor(x)), at(x, half, bottom), at(x, -half, bottom)]
  g.grid([section(x0), section(x1)], { hint: { x: -e.y, y: e.x, z: 0 }, sharpCols: [true, true, true, true, true] })
  g.grid([[at(x1, -half, bottom), at(x1, half, bottom)], [at(x1, -half, bootFloor(x1)), at(x1, half, bootFloor(x1))]], { hint: { x: -e.x, y: -e.y, z: 0 } })
}

/**
 * Snooker: the underside of the rail over a frieze notch (`FRIEZE_TOP`, facing down): the rail outline clipped to the
 * notch, with the pocket's leather lining passing through it (the hole is the lining's own section at that height,
 * interpolated between its rows, so nothing shows between them).
 */
function addNotchCeiling(g: Geo, t: Table, leather: P3[][], n: Notch, dt: ReturnType<typeof detail>): void {
  let poly = railOutline(t, tableDims(t).rail, dt.corner)
  poly = clipHalf(poly, { x: -1, y: 0 }, -n.x0)
  poly = clipHalf(poly, { x: 1, y: 0 }, n.x1)
  poly = clipHalf(poly, { x: 0, y: -1 }, -n.y0)
  poly = clipHalf(poly, { x: 0, y: 1 }, n.y1)
  const z = FRIEZE_TOP
  const hole: Vec2[] = []
  const C = leather[0]!.length - 1 // the last column repeats the first
  for (let j = 0; j < C; j++)
    for (let i = 0; i + 1 < leather.length; i++) {
      const a = leather[i]![j]!
      const b = leather[i + 1]![j]!
      if (a.z >= z && b.z < z) {
        const k = (a.z - z) / (a.z - b.z)
        hole.push({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k })
        break
      }
    }
  g.flat(poly, hole.length === C ? [hole] : [], z, true)
}

/**
 * Pool: the ball return at the head end, as on a coin-op table — an open wooden tray hung on the cabinet just below the
 * rail, along the short side (`troughFor`: the slots and the entry; `trayBuild`: its measures). A floor falling gently
 * toward the far end, a back wall against the cabinet, a lower front lip, an end board at the far end, all wood with
 * brass trim on the wall tops; the floor and the inner faces are lined with a dark matt felt (`lining`), so the balls'
 * colours stand out and nothing round them catches a hot highlight. Potted balls come out from under a hood at the
 * entry end; its inside is lined dark (`net`, double-sided: nothing behind it shows through).
 */
function addReturn(geo: Record<'wood' | 'net' | 'plate' | 'lining', Geo>, t: Table): void {
  const R = t.R
  const tr = troughFor(t, R)
  const b = trayBuild(R)
  const e = trayEnds(tr, R)
  const x0 = tr.slots[0]!.x // the balls' centre line
  const at = (o: number, h: number, y: number): P3 => ({ x: x0 - o, y, z: troughFloor(tr, y) + h })
  // a closed (o, h) outline swept from y0 to y1 with both ends capped; the outline starts with its bottom edge
  const box = (g: Geo, outline: [number, number][], y0: number, y1: number) => {
    const ring = (y: number) => [...outline, outline[0]!].map(([o, h]) => at(o, h, y))
    g.grid([ring(y0), ring(y1)], { hint: { x: 0, y: 0, z: -1 }, sharpCols: outline.map(() => true).concat(true) })
    g.cap(outline, ([o, h]) => at(o, h, y0), { x: 0, y: -1, z: 0 })
    g.cap(outline, ([o, h]) => at(o, h, y1), { x: 0, y: 1, z: 0 })
  }
  const rect = (o0: number, o1: number, h0: number, h1: number): [number, number][] => [[o0, h0], [o1, h0], [o1, h1], [o0, h1]]
  const ob = -b.half - b.back // back wall's outer face (on the cabinet)
  const ol = b.half + b.lip // front lip's outer face
  // the floor board, lined on top
  box(geo.lining, rect(-b.half, b.half, -b.floor, 0), e.back, e.farIn)
  // back wall and front lip (wood), brass trim on their tops
  box(geo.wood, rect(ob, -b.half, -b.floor, b.backTop), e.back, e.far)
  box(geo.wood, rect(b.half, ol, -b.floor, b.lipTop), e.back, e.far)
  box(geo.plate, rect(ob - 0.001, -b.half + 0.001, b.backTop, b.backTop + b.trim), e.hood, e.far)
  box(geo.plate, rect(b.half - 0.001, ol + 0.001, b.lipTop, b.lipTop + b.trim), e.hood, e.far)
  // the far end board, its top falling from the back wall to the lip
  box(geo.wood, [[-b.half, -b.floor], [b.half, -b.floor], [b.half, b.lipTop], [-b.half, b.backTop]], e.farIn, e.far)
  // the felt on the walls' inner faces (just proud of the wood)
  const felt = (o: number, top: number, n: P3) =>
    geo.lining.grid([[at(o, 0, e.hood), at(o, top, e.hood)], [at(o, 0, e.farIn), at(o, top, e.farIn)]], { hint: n })
  felt(-b.half + 0.0005, b.backTop, { x: -1, y: 0, z: 0 })
  felt(b.half - 0.0005, b.lipTop, { x: 1, y: 0, z: 0 })
  // the hood over the entry: a wooden box over the tray, its end facing the run open where the tray is
  const hood = rect(ob, ol, -b.floor, b.hoodTop)
  const ring = (y: number) => [...hood, hood[0]!].map(([o, h]) => at(o, h, y))
  geo.wood.grid([ring(e.back), ring(e.hood)], { hint: { x: 0, y: 0, z: -1 }, sharpCols: [true, true, true, true, true] })
  geo.wood.cap(hood, ([o, h]) => at(o, h, e.back), { x: 0, y: -1, z: 0 })
  const ceil = b.hoodTop - 0.008
  const open = rect(-b.half, b.half, 0, ceil)
  geo.wood.capHoles(hood, [open.slice().reverse()], ([o, h]) => at(o, h, e.hood), { x: 0, y: 1, z: 0 })
  // inside the hood: dark walls, ceiling and end round the waiting ball
  const inner: [number, number][] = [[-b.half, 0], [-b.half, ceil], [b.half, ceil], [b.half, 0]]
  geo.net.grid(inner.map(([o, h]) => [at(o, h, e.backIn), at(o, h, e.hood - 0.0005)]), { hint: { x: 0, y: 0, z: -1 } })
  geo.net.cap(open, ([o, h]) => at(o, h, e.backIn), { x: 0, y: 1, z: 0 })
}

/** Pool: 18 sight diamonds inlaid in the rail top (every eighth of the length, every quarter of the width). */
function addDiamonds(g: Geo, t: Table): void {
  const d = tableDims(t)
  const mid = (d.cushion + d.rail - d.edge) / 2
  const hx = t.length / 2
  const hy = t.width / 2
  const z0 = t.railH
  const z1 = t.railH + 0.0007
  const rhomb = (x: number, y: number, along: 'x' | 'y') => {
    const a = 0.012
    const b = 0.0055
    const pts: Vec2[] = along === 'x'
      ? [{ x: x + a, y }, { x, y: y + b }, { x: x - a, y }, { x, y: y - b }]
      : [{ x, y: y + a }, { x: x - b, y }, { x, y: y - a }, { x: x + b, y }]
    g.slab(pts, z0, z1)
  }
  for (const k of [1, 2, 3, 5, 6, 7])
    for (const sy of [-1, 1]) rhomb(-hx + (k * t.length) / 8, sy * (hy + mid), 'x')
  for (const k of [1, 2, 3])
    for (const sx of [-1, 1]) rhomb(sx * (hx + mid), -hy + (k * t.width) / 4, 'y')
}

/** Custom Miami Vice faceted crystal diamond inlays set into the piano-black wood rails flanking every pocket. */
function addMiamiPocketDiamonds(g: Geo, t: Table): void {
  const d = tableDims(t)
  const mid = (d.cushion + d.rail - d.edge) / 2
  const hx = t.length / 2
  const hy = t.width / 2
  const z0 = t.railH
  const z1 = t.railH + 0.0014
  const gem = (x: number, y: number, a: number, b: number, along: 'x' | 'y') => {
    const pts: Vec2[] = along === 'x'
      ? [{ x: x + a, y }, { x, y: y + b }, { x: x - a, y }, { x, y: y - b }]
      : [{ x, y: y + a }, { x: x - b, y }, { x, y: y - a }, { x: x + b, y }]
    g.slab(pts, z0, z1)
  }
  // 3-stone Art Deco diamond clusters flanking each pocket on the wood rails
  const cornerOff = d.plate + 0.045
  const midOff = d.plate + 0.025
  for (const sy of [-1, 1]) {
    const ry = sy * (hy + mid)
    // flanking both middle pockets
    for (const sx of [-1, 1]) {
      gem(sx * midOff, ry, 0.015, 0.0075, 'x')
      gem(sx * (midOff + 0.032), ry, 0.0085, 0.0045, 'x')
    }
    // flanking the four corner pockets on the long rails
    for (const sx of [-1, 1]) {
      const cx = sx * (hx - cornerOff)
      gem(cx, ry, 0.015, 0.0075, 'x')
      gem(cx - sx * 0.032, ry, 0.0085, 0.0045, 'x')
    }
  }
  for (const sx of [-1, 1]) {
    const rx = sx * (hx + mid)
    // flanking the four corner pockets on the short end rails
    for (const sy of [-1, 1]) {
      const cy = sy * (hy - cornerOff)
      gem(rx, cy, 0.015, 0.0075, 'y')
      gem(rx, cy - sy * 0.032, 0.0085, 0.0045, 'y')
    }
  }
}

/** Chalk marks on the cloth: snooker baulk line, D and the six colour spots; pool head and foot spot. */
function addMarkings(g: Geo, t: Table): void {
  const z = 0.0002
  const dot = (c: Vec2, r: number) => {
    const pts: Vec2[] = []
    for (let k = 0; k < 14; k++) pts.push({ x: c.x + r * Math.cos((2 * Math.PI * k) / 14), y: c.y + r * Math.sin((2 * Math.PI * k) / 14) })
    g.flat(pts, [], z)
  }
  if (t.kind === 'pool') {
    const s = poolSpots(t)
    dot(s.foot, 0.006)
    dot(s.head, 0.006)
    return
  }
  const bx = baulkX(t)
  const hw = 0.0013
  const hy = t.width / 2
  g.flat([{ x: bx - hw, y: -hy }, { x: bx + hw, y: -hy }, { x: bx + hw, y: hy }, { x: bx - hw, y: hy }], [], z)
  // the D: a half ring towards the baulk cushion
  const n = 40
  const ring: Vec2[] = []
  for (let k = 0; k <= n; k++) {
    const a = Math.PI / 2 + (Math.PI * k) / n
    ring.push({ x: bx + (D_RADIUS + hw) * Math.cos(a), y: (D_RADIUS + hw) * Math.sin(a) })
  }
  for (let k = n; k >= 0; k--) {
    const a = Math.PI / 2 + (Math.PI * k) / n
    ring.push({ x: bx + (D_RADIUS - hw) * Math.cos(a), y: (D_RADIUS - hw) * Math.sin(a) })
  }
  g.flat(ring, [], z)
  for (const s of Object.values(snookerSpots(t))) dot(s, 0.0045)
}

/** Everything the table is made of, merged into one mesh per material. */
export function buildTable(t: Table, q: Quality, location: Location = 'club'): THREE.Group {
  const d = tableDims(t)
  const dt = detail(q)
  const span = { x: t.length + 2 * d.rail, y: t.width + 2 * d.rail }
  const sides = tableSides(t)
  const geo = {
    cloth: new Geo(span),
    cushion: new Geo(span),
    wood: new Geo(span),
    plate: new Geo(span),
    leather: new Geo(span),
    net: new Geo(span),
    pearl: new Geo(span),
    chalk: new Geo(span),
    lining: new Geo(span),
    underside: new Geo(span),
  }
  geo.cloth.flat(bedOutline(t, sides, dt.arc), [], 0)
  addCushions(geo.cushion, t, sides)
  addRailAndBody(geo.wood, t, sides, dt)
  addLegs(geo.wood, t, dt)
  const notches = friezeNotches(t)
  for (let p = 0; p < t.pockets.length; p++) {
    addPocket(geo, t, sides, p, dt, notches.find((n) => n.pocket === p))
    // brass plates on the pool table; on the snooker table the wood runs round the pocket and a narrow dark iron
    // edge carries the leather roll
    const width = t.kind === 'pool' ? d.plate : 0.006
    geo.plate.plate(platePolygon(t, sides, p, dt.arc, width), t.railH - 0.001, t.railH + FITTING[t.kind], t.kind === 'pool' ? 0.0016 : 0.0009)
  }
  if (t.kind === 'pool') {
    addDiamonds(geo.pearl, t)
    addReturn(geo, t)
  }
  if (location === 'miami') addMiamiPocketDiamonds(geo.pearl, t)
  addMarkings(geo.chalk, t)

  const mats = tableMaterials(t, q, location)
  const group = new THREE.Group()
  group.name = `table-${t.kind}`
  for (const [name, g] of Object.entries(geo) as [keyof typeof geo, Geo][]) {
    if (g.empty) continue
    const mesh = new THREE.Mesh(g.geometry(), mats[name])
    mesh.name = name
    // the cloth casts no shadow (the lamp's light passes the bed), and neither does the rail's underside over the
    // snooker notches: a real slate would stop the lamp's light there, but then a ball in a net hanging under the rail
    // would lie in the dark; this way the net and the ball in it are lit, as the room's light does on a real table
    mesh.castShadow = name !== 'chalk' && name !== 'cloth' && name !== 'underside'
    mesh.receiveShadow = name !== 'net'
    if (name === 'chalk') mesh.renderOrder = 1
    group.add(mesh)
  }
  if (location === 'miami') {
    // Subtle recessed Art Deco neon accent strips tucked underneath the table's outer frieze skirt
    const hx = t.length / 2 + d.rail - d.edge + 0.002
    const hy = t.width / 2 + d.rail - d.edge + 0.002
    const stripZ = d.bodyBottom * 0.68
    const pinkMat = new THREE.MeshStandardMaterial({ name: 'table-neon-pink', color: 0x1a0610, emissive: 0xe8287c, emissiveIntensity: 2.2 })
    const cyanMat = new THREE.MeshStandardMaterial({ name: 'table-neon-cyan', color: 0x06161a, emissive: 0x00d8e8, emissiveIntensity: 2.0 })
    for (const sy of [-1, 1]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(2 * hx - 0.12, 0.009, 0.009), pinkMat)
      m.name = 'table-neon-long'
      m.position.set(0, sy * hy, stripZ)
      group.add(m)
    }
    for (const sx of [-1, 1]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.009, 2 * hy - 0.12, 0.009), cyanMat)
      m.name = 'table-neon-short'
      m.position.set(sx * hx, 0, stripZ)
      group.add(m)
    }
  }
  if ((location === 'club' || location === 'dive') && q !== 'low') {
    const side = location === 'club' ? -1 : 1
    const rim = t.width / 2 + d.rail * .67
    const chalkY = side * rim
    detailBatch(group, 'rail-chalk', new THREE.BoxGeometry(.024, .023, .017),
      new THREE.MeshStandardMaterial({ roughness: .91 }),
      [-.54, .45].map((x, i) => ({ x: x * t.length / 2, y: chalkY, z: t.railH + .0085,
        turn: i * .38, scale: [1, 1, i ? .72 : 1] as const,
        color: location === 'dive' ? 0x9a8b61 : 0x587a91 }))
        // (the tavern's cube beside the pint can be knocked down: pint-world.ts)
        .slice(location === 'dive' ? 1 : 0))
    if (location === 'club' && (q === 'high' || q === 'ultra')) {
      const strip = new THREE.BoxGeometry(t.length * .32, .003, .0006)
      const inlay = new THREE.MeshStandardMaterial({ color: 0x95764a, metalness: .45, roughness: .46 })
      detailBatch(group, 'rail-inlay', strip, inlay,
        [-1, 1].flatMap((direction) => [-.27, .27].map((u) => ({
          x: t.length * u, y: direction * (t.width / 2 + d.rail * .8), z: t.railH + .0004,
        }))))
      const bridge = new THREE.Group()
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(.006, .01, .52, 8).rotateZ(Math.PI / 2),
        new THREE.MeshStandardMaterial({ color: 0x8e613b, roughness: .55 }))
      shaft.position.x = -.21
      bridge.add(shaft)
      const head = new THREE.Mesh(mergeGeometries([
        new THREE.BoxGeometry(.016, .043, .009),
        new THREE.BoxGeometry(.012, .042, .009).rotateX(.54),
      ])!, inlay)
      head.position.x = .055
      bridge.add(head)
      bridge.name = 'rail-bridge'
      bridge.position.set(t.length * .26, -rim, t.railH + .009)
      group.add(bridge)
    }
  }
  if (location === 'dive') addDiveTableDetails(group, t, d)
  const out = simFrame(group) as THREE.Group
  if (location === 'dive') addDiveRailProps(out, t, d, q)
  return out
}

/** Procedural grungy, "versifftes" tavern pint glass texture: dried foam lacing rings, smudges & condensation. */
function divePintGlassTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 256
  const g = c.getContext('2d')!
  let seed = 707
  const r = () => {
    seed = (seed + 0x6d2b79f5) >>> 0
    let x = seed
    x = Math.imul(x ^ (x >>> 15), x | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
  // faint hazy glass tint
  g.fillStyle = 'rgba(218, 212, 198, 0.22)'
  g.fillRect(0, 0, 256, 256)

  // sticky dried amber/cream foam lacing rings clinging to the upper inside walls (y = 18..135)
  for (const ry of [26, 54, 84, 114]) {
    g.strokeStyle = 'rgba(235, 222, 192, 0.42)'
    g.lineWidth = 3 + r() * 4
    g.beginPath()
    for (let x = 0; x <= 256; x += 8) {
      const y = ry + Math.sin(x * 0.08 + ry) * 4 + (r() - 0.5) * 4
      if (x === 0) g.moveTo(x, y)
      else g.lineTo(x, y)
    }
    g.stroke()
    // foam lacing blobs & drips
    for (let k = 0; k < 14; k++) {
      const bx = r() * 256
      const by = ry + (r() - 0.5) * 14
      const rad = 3 + r() * 8
      const gr = g.createRadialGradient(bx, by, 1, bx, by, rad)
      gr.addColorStop(0, 'rgba(242, 232, 206, 0.48)')
      gr.addColorStop(1, 'rgba(242, 232, 206, 0)')
      g.fillStyle = gr
      g.beginPath()
      g.arc(bx, by, rad, 0, Math.PI * 2)
      g.fill()
    }
  }

  // greasy fingerprint & palm smudges on the outside glass
  for (let i = 0; i < 10; i++) {
    const x = 18 + r() * 220
    const y = 30 + r() * 165
    const rad = 14 + r() * 20
    const gr = g.createRadialGradient(x, y, 2, x, y, rad)
    gr.addColorStop(0, 'rgba(198, 190, 174, 0.28)')
    gr.addColorStop(1, 'rgba(198, 190, 174, 0)')
    g.fillStyle = gr
    g.beginPath()
    g.ellipse(x, y, rad, rad * 0.72, r() * Math.PI, 0, Math.PI * 2)
    g.fill()
  }

  // tiny condensation droplets on the lower cold beer zone
  for (let i = 0; i < 60; i++) {
    const x = r() * 256
    const y = 128 + r() * 116
    g.fillStyle = 'rgba(255, 250, 238, 0.34)'
    g.beginPath()
    g.arc(x, y, 1 + r() * 1.8, 0, Math.PI * 2)
    g.fill()
  }

  // subtle sticky rim residue at the lip
  g.fillStyle = 'rgba(224, 210, 180, 0.32)'
  g.fillRect(0, 0, 256, 7)

  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = THREE.RepeatWrapping
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Stained soggy cardboard beer coaster texture. */
function diveCoasterTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 128
  const g = c.getContext('2d')!
  g.fillStyle = '#b9a682'
  g.fillRect(0, 0, 128, 128)
  g.strokeStyle = '#6c2018'
  g.lineWidth = 4
  g.strokeRect(10, 10, 108, 108)
  g.beginPath()
  g.arc(64, 64, 38, 0, Math.PI * 2)
  g.stroke()
  // dried brown beer-ring stain across the coaster
  g.strokeStyle = 'rgba(72, 42, 16, 0.42)'
  g.lineWidth = 6
  g.beginPath()
  g.arc(70, 62, 34, 0, Math.PI * 2)
  g.stroke()
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Soft wispy curling tobacco-smoke tendril texture for the rail ashtray cigarette. */
function railSmokeTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 128
  const g = c.getContext('2d')!
  g.clearRect(0, 0, 128, 128)
  for (let i = 0; i < 14; i++) {
    const u = i / 13
    const x = 64 + Math.sin(u * Math.PI * 2.1) * 14
    const y = 14 + u * 100
    const rad = 14 + Math.sin(u * Math.PI) * 18
    const gr = g.createRadialGradient(x, y, 1, x, y, rad)
    gr.addColorStop(0, 'rgba(210, 224, 240, 0.22)')
    gr.addColorStop(0.55, 'rgba(195, 206, 220, 0.08)')
    gr.addColorStop(1, 'rgba(180, 190, 205, 0)')
    g.fillStyle = gr
    g.beginPath()
    g.arc(x, y, rad, 0, Math.PI * 2)
    g.fill()
  }
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/**
 * Photorealistic Rocker-Kneipe rail props sitting flush on the far long wood rail (in Three.js Y-up space):
 * 1. Battered metal ashtray with crushed stubs & a lit cigarette that physically burns down + rising smoke tendrils.
 * 2. Grungy, foam-laced tavern pint glass on a stained cardboard coaster with stroke-triggered liquid slosh physics.
 */
function addDiveRailProps(tableGroup: THREE.Group, t: Table, d: ReturnType<typeof tableDims>, q: Quality): void {
  // Cancel simFrame's -PI/2 X rotation so propsRoot uses standard Three.js Y-up coordinates
  const props = new THREE.Group()
  props.name = 'dive-rail-props'
  props.rotation.x = Math.PI / 2
  tableGroup.add(props)

  const railY = t.railH
  const railZ = -(t.width / 2 + (d.cushion + d.rail - d.edge) / 2)

  // --- 1. Battered metal ashtray + slowly burning-down cigarette + rising smoke (x = +0.48) -----------------
  const ax = 0.48
  const az = railZ
  const ashGroup = new THREE.Group()
  ashGroup.name = 'rail-ashtray'
  ashGroup.position.set(ax, railY, az)
  props.add(ashGroup)

  const metalMat = new THREE.MeshPhysicalMaterial({ name: 'ashtray-steel', color: 0x7a7670, metalness: 0.88, roughness: 0.34 })
  const ashBedMat = new THREE.MeshStandardMaterial({ name: 'ash-bed', color: 0x5c5852, roughness: 0.98 })
  const ashTipMat = new THREE.MeshStandardMaterial({ name: 'cig-ash', color: 0x928e86, roughness: 0.98 })
  const filterMat = new THREE.MeshStandardMaterial({ name: 'cig-cork', color: 0xc47b3a, roughness: 0.84 })
  const paperMat = new THREE.MeshStandardMaterial({ name: 'cig-white', color: 0xe6e1d6, roughness: 0.92 })
  const emberMat = new THREE.MeshStandardMaterial({ name: 'rail-ember', color: 0x380802, emissive: new THREE.Color(0xff4610), emissiveIntensity: 3.4 })

  // Ashtray body, rolled rim & grey ash pile
  const trayBase = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.038, 0.014, 20).translate(0, 0.007, 0), metalMat)
  const trayRim = new THREE.Mesh(new THREE.TorusGeometry(0.042, 0.0045, 8, 22).rotateX(Math.PI / 2).translate(0, 0.014, 0), metalMat)
  const ashPile = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.036, 0.004, 16).translate(0, 0.013, 0), ashBedMat)
  // two crushed old stubs resting in the ash
  const stub1 = new THREE.Mesh(new THREE.CylinderGeometry(0.0034, 0.0036, 0.019, 6).rotateZ(Math.PI / 2).rotateY(0.7).translate(-0.012, 0.017, 0.009), filterMat)
  const stub2 = new THREE.Mesh(new THREE.CylinderGeometry(0.0034, 0.0036, 0.017, 6).rotateZ(Math.PI / 2).rotateY(-1.1).translate(0.01, 0.017, -0.011), filterMat)
  ashGroup.add(trayBase, trayRim, ashPile, stub1, stub2)

  // Lit cigarette resting across the rim notch (angled slightly inward)
  const cigRoot = new THREE.Group()
  cigRoot.position.set(0, 0.019, 0)
  cigRoot.rotation.y = 0.42
  cigRoot.rotation.z = -0.11
  ashGroup.add(cigRoot)

  const filterLen = 0.022
  const fullPaperLen = 0.052
  const cigFilter = new THREE.Mesh(new THREE.CylinderGeometry(0.0036, 0.0036, filterLen, 8).rotateZ(Math.PI / 2).translate(-0.026, 0, 0), filterMat)
  const paperGeo = new THREE.CylinderGeometry(0.0035, 0.0035, 1, 8).rotateZ(Math.PI / 2).translate(0.5, 0, 0)
  const cigPaper = new THREE.Mesh(paperGeo, paperMat)
  cigPaper.position.x = -0.026 + filterLen / 2
  const emberMesh = new THREE.Mesh(new THREE.SphereGeometry(0.0039, 8, 8), emberMat)
  const ashTipGeo = new THREE.CylinderGeometry(0.0031, 0.0035, 1, 8).rotateZ(Math.PI / 2).translate(0.5, 0, 0)
  const ashTip = new THREE.Mesh(ashTipGeo, ashTipMat)
  cigRoot.add(cigFilter, cigPaper, emberMesh, ashTip)

  // The wisps sit near the sightline. Keep their coverage small and leave them out of depth/normal overrides.
  const smokeCount = q === 'low' ? 0 : q === 'medium' ? 2 : q === 'high' ? 5 : 7
  const smokeWisps: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number; speed: number; dx: number; dz: number }[] = []
  if (smokeCount > 0) {
    const smokeTex = railSmokeTexture()
    const smokePlane = new THREE.PlaneGeometry(1, 1)
    for (let i = 0; i < smokeCount; i++) {
      const mat = new THREE.MeshBasicMaterial({
        name: 'rail-cig-smoke', color: 0xc2d0e0, map: smokeTex,
        transparent: true, opacity: 0.16, depthWrite: false,
      })
      const mesh = new THREE.Mesh(smokePlane, mat)
      mesh.userData[SKIP_OVERRIDE] = true
      mesh.renderOrder = 3
      props.add(mesh)
      smokeWisps.push({
        mesh, mat, phase: i / smokeCount, speed: 0.2 + (i % 3) * 0.035,
        dx: ((i * 37) % 11 - 5) * 0.008,
        dz: ((i * 53) % 11 - 5) * 0.008,
      })
    }
  }

  // --- 2. The pint on its coaster: a real glass of real beer (pint-world.ts) ------------------------------------
  const pint = buildPint(props, t, q, { wall: divePintGlassTexture(), coaster: diveCoasterTexture() })
  tableGroup.userData.pint = pint

  // --- Per-frame animation: cigarette burn-down, ember pulse, rising smoke --------------
  let elapsed = 0
  const emberWorld = new THREE.Vector3()
  const localEmber = new THREE.Vector3()
  const coolSmoke = new THREE.Color(0xb8c8dc)
  const warmSmoke = new THREE.Color(0xdccbb4)

  const update = (dt: number, cam?: THREE.Camera, impulse = 0) => {
    elapsed += dt
    // the stroke shakes the table: the beer swings
    if (impulse > 0) pint.world.shake(Math.min(2.6, 0.9 + impulse * 1.4))
    // 3. Slowly burning-down cigarette (~140s full burn cycle, then fresh)
    const burn = (elapsed * 0.0045) % 0.72
    const paperLen = Math.max(0.012, fullPaperLen * (1 - burn))
    const ashLen = Math.min(0.018, 0.004 + burn * 0.022)
    cigPaper.scale.x = paperLen
    const tipX = cigPaper.position.x + paperLen
    emberMesh.position.x = tipX + 0.001
    ashTip.position.x = tipX + 0.0025
    ashTip.scale.x = ashLen
    emberMat.emissiveIntensity = 2.9 + Math.sin(elapsed * 2.4) * 0.75 + Math.sin(elapsed * 6.3) * 0.35

    // 4. Rising curl-noise smoke tendrils from the moving ember tip
    if (smokeWisps.length === 0) return
    emberMesh.updateMatrixWorld(true)
    props.updateMatrixWorld(true)
    emberMesh.getWorldPosition(emberWorld)
    localEmber.copy(emberWorld)
    props.worldToLocal(localEmber)
    for (const w of smokeWisps) {
      const u = (elapsed * w.speed + w.phase) % 1
      const cx = Math.sin(u * 6.2 + w.phase * 14) * (0.006 + u * 0.032)
      const cz = Math.cos(u * 5.1 + w.phase * 11) * (0.006 + u * 0.028)
      w.mesh.position.set(localEmber.x + cx + w.dx * u, localEmber.y + 0.014 + u * 0.38, localEmber.z + cz + w.dz * u)
      const sx = 0.022 + u * 0.085
      const sy = 0.04 + u * 0.13
      w.mesh.scale.set(sx, sy, 1)
      const fade = Math.sin(Math.min(1, u * 4.5) * (Math.PI / 2)) * Math.pow(1 - u, 1.35)
      w.mat.opacity = 0.22 * fade
      w.mat.color.copy(coolSmoke).lerp(warmSmoke, Math.min(1, u * 1.1))
      if (cam) w.mesh.quaternion.copy(cam.quaternion)
    }
  }
  update(0.016)
  tableGroup.userData.update = update
}

/**
 * Tape wound round the cushion at each dead spot, in two overlapping strips: it lies on the cushion's own profile, from
 * under the nose over the top to the wood, half a millimetre thick, a little askew, with a few creases and lifted ends.
 */
export function tapeGeometry(t: Table): THREE.BufferGeometry {
  const prof = cushionProfile(t).pts
  // finer than the profile's own points: evenly along its length
  const way = [0]
  for (let k = 1; k < prof.length; k++) way.push(way[k - 1]! + Math.hypot(prof[k]![0] - prof[k - 1]![0], prof[k]![1] - prof[k - 1]![1]))
  const total = way[way.length - 1]!
  const at = (u: number): [number, number, number, number] => {
    let k = 1
    while (k < prof.length - 1 && way[k]! < u) k++
    const f = (u - way[k - 1]!) / (way[k]! - way[k - 1]!)
    const [a, ha] = prof[k - 1]!
    const [b, hb] = prof[k]!
    const l = Math.hypot(b - a, hb - ha)
    // outwards of the rubber: over it and towards the cloth
    return [a + (b - a) * f, ha + (hb - ha) * f, -(hb - ha) / l, (b - a) / l]
  }
  const pos: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  const ROWS = 30
  const COLS = 16
  for (const [s, ds] of t.defects!.deadSpots.entries()) {
    const seg = t.cushions[ds.seg]
    if (!seg) continue
    const long = ds.seg < 4
    const base = long ? seg.a.y : seg.a.x
    const out = Math.sign(base)
    const wide = 2 * ds.half
    // strips about as wide as real tape, each a little over the one before
    const n = Math.max(1, Math.round(wide / 0.046))
    for (let i = 0; i < n; i++) {
      const w = wide / n + 0.007
      const mid = ds.pos - ds.half + (wide * (i + 0.5)) / n
      const skew = (((s * 7 + i * 5) % 9) - 4) * 0.0009
      const from = 0.005 + 0.004 * ((i * 3 + s) % 3)
      const to = total - 0.0045 - 0.0035 * ((i * 5 + s) % 3)
      const o = pos.length / 3
      for (let r = 0; r <= ROWS; r++) {
        const u = from + ((to - from) * r) / ROWS
        const [d, h, nx, nz] = at(u)
        for (let c = 0; c <= COLS; c++) {
          const f = c / COLS
          const crease = 0.0005 * Math.max(0, Math.sin(9.1 * f + 3 * s + i + 5 * (r / ROWS))) ** 8 + (r > ROWS - 3 && f > 0.72 ? 0.0011 * (f - 0.72) * (r - ROWS + 3) : 0)
          const lift = 0.0005 + 0.00022 * (i % 2) + crease
          const a = mid + (f - 0.5) * w + skew * (2 * (r / ROWS) - 1) * 2
          const y = base + out * (d + nx * lift)
          pos.push(long ? a : y, long ? y : a, h + nz * lift)
          uv.push((f + ((i * 3 + s) % 5)) / 5, r / ROWS)
          if (r && c) {
            const k = o + r * (COLS + 1) + c
            idx.push(k, k - 1, k - COLS - 1, k - 1, k - COLS - 2, k - COLS - 1)
          }
        }
      }
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

/** Black cloth tape after years of balls: woven, rubbed grey over the nose, chalk in it, its ends torn by hand. */
function tapeTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = 640
  c.height = 256
  const g = c.getContext('2d')!
  let s = 90210
  const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
  for (let k = 0; k < 5; k++) {
    const x0 = k * 128
    g.save()
    g.beginPath()
    // torn across: the ends run in threads
    g.moveTo(x0, 8)
    for (let x = 0; x <= 128; x += 3) g.lineTo(x0 + x, 2 + r() * 7 + 3 * Math.sin(x * 0.09 + k))
    for (let x = 128; x >= 0; x -= 3) g.lineTo(x0 + x, 253 - r() * 8 - 3 * Math.sin(x * 0.07 + 2 * k))
    g.closePath()
    g.clip()
    g.fillStyle = `rgb(${17 + 4 * r()},${18 + 4 * r()},${17 + 4 * r()})`
    g.fillRect(x0, 0, 128, 256)
    for (let y = 0; y < 256; y += 2) {
      g.fillStyle = `rgba(${r() > 0.5 ? '255,255,250' : '0,0,0'},${0.015 + 0.025 * r()})`
      g.fillRect(x0, y, 128, 1)
    }
    for (let x = 0; x < 128; x += 2) {
      g.fillStyle = `rgba(${r() > 0.5 ? '255,255,250' : '0,0,0'},${0.01 + 0.02 * r()})`
      g.fillRect(x0 + x, 0, 1, 256)
    }
    // rubbed over the nose (a quarter of the way up), dusty on top
    const worn = g.createLinearGradient(0, 40, 0, 130)
    worn.addColorStop(0, 'rgba(150,146,132,0)')
    worn.addColorStop(0.5, 'rgba(150,146,132,.17)')
    worn.addColorStop(1, 'rgba(150,146,132,.05)')
    g.fillStyle = worn
    g.fillRect(x0, 40, 128, 90)
    for (let i = 0; i < 60; i++) {
      g.fillStyle = `rgba(${r() > 0.7 ? '120,150,170' : '165,158,140'},${0.03 + 0.06 * r()})`
      g.beginPath()
      g.ellipse(x0 + r() * 128, r() * 256, 1 + r() * 9, 0.6 + r() * 2.4, r() * 3.1, 0, 6.3)
      g.fill()
    }
    g.fillStyle = 'rgba(0,0,0,.4)'
    g.fillRect(x0, 0, 2, 256)
    g.fillRect(x0 + 126, 0, 2, 256)
    g.restore()
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

/**
 * Triple-A Rocker-Kneipe coin-op tavern table hardware (in simulation space: x length, y width, z height):
 * - Dome-head aged-brass rivets flanking all 6 pocket castings
 * - Heavy forged-iron riveted corner L-brackets wrapping the outer cabinet frieze
 * - Vintage coin-op push-chute faceplate, coin slot & red enamel badge on the front apron
 * - Embossed brass maker's plaques with corner tacks & forged-iron leg foot ferrules
 */
function addDiveTableDetails(group: THREE.Group, t: Table, d: ReturnType<typeof tableDims>): void {
  const hx = t.length / 2 + d.rail
  const hy = t.width / 2 + d.rail
  const rivetMat = new THREE.MeshPhysicalMaterial({ name: 'dive-rivet', color: 0x8a6a38, metalness: 0.9, roughness: 0.34, clearcoat: 0.25 })
  const ironMat = new THREE.MeshStandardMaterial({ name: 'dive-bracket', color: 0x1e1b19, metalness: 0.82, roughness: 0.56 })
  const chromeMat = new THREE.MeshPhysicalMaterial({ name: 'dive-coin-chrome', color: 0x9e9a92, metalness: 0.92, roughness: 0.26 })
  const badgeMat = new THREE.MeshStandardMaterial({ name: 'dive-coin-badge', color: 0x7c1c16, roughness: 0.42, metalness: 0.15 })

  const rivets: THREE.BufferGeometry[] = []
  const irons: THREE.BufferGeometry[] = []
  const chromes: THREE.BufferGeometry[] = []

  // 1. Dome-head brass rivets seated on all 6 pocket castings (top of rail)
  const rz = t.railH + FITTING[t.kind] + 0.0005
  const mid = (d.cushion + d.rail - d.edge) / 2
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      // 3 rivets around each corner casting
      for (const [dx, dy] of [[0.032, 0.015], [0.015, 0.032], [0.006, 0.006]] as const) {
        rivets.push(
          new THREE.SphereGeometry(0.0038, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2)
            .rotateX(Math.PI / 2)
            .translate(sx * (hx - d.edge - dx), sy * (hy - d.edge - dy), rz),
        )
      }
    }
  }
  for (const sy of [-1, 1]) {
    // 2 rivets flanking each middle pocket casting
    for (const sx of [-1, 1]) {
      rivets.push(
        new THREE.SphereGeometry(0.0038, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2)
          .rotateX(Math.PI / 2)
          .translate(sx * (d.plate + 0.008), sy * (t.width / 2 + mid), rz),
      )
    }
  }

  // 2. Heavy forged-iron riveted corner L-brackets wrapping the cabinet apron
  const bTop = -0.024
  const bBot = d.bodyBottom + 0.012
  const bH = bTop - bBot
  const bMid = (bTop + bBot) / 2
  const bLen = 0.14
  const bTh = 0.007
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      irons.push(
        new THREE.BoxGeometry(bLen, bTh, bH).translate(sx * (hx - bLen / 2 + 0.001), sy * (hy + bTh / 2), bMid),
        new THREE.BoxGeometry(bTh, bLen, bH).translate(sx * (hx + bTh / 2), sy * (hy - bLen / 2 + 0.001), bMid),
      )
      // 2 bolts per bracket face
      for (const bz of [bTop - 0.025, bBot + 0.025]) {
        rivets.push(
          new THREE.CylinderGeometry(0.0055, 0.0055, 0.006, 6).translate(sx * (hx - 0.035), sy * (hy + bTh + 0.001), bz),
          new THREE.CylinderGeometry(0.0055, 0.0055, 0.006, 6).rotateZ(Math.PI / 2).translate(sx * (hx + bTh + 0.001), sy * (hy - 0.035), bz),
        )
      }
    }
  }

  // 3. Vintage coin-op push-chute mechanism on the front long apron (-y side)
  const coinX = -0.34
  const coinY = -hy - 0.005
  const coinZ = bMid + 0.004
  chromes.push(
    // brushed steel housing faceplate
    new THREE.BoxGeometry(0.19, 0.012, 0.115).translate(coinX, coinY, coinZ),
    // protruding push-chute slide bar & T-handle
    new THREE.BoxGeometry(0.068, 0.024, 0.026).translate(coinX + 0.036, coinY - 0.012, coinZ - 0.01),
    new THREE.CylinderGeometry(0.007, 0.007, 0.052, 8).rotateZ(Math.PI / 2).translate(coinX + 0.036, coinY - 0.026, coinZ - 0.01),
  )
  irons.push(
    // recessed coin-return cup + coin slot surround
    new THREE.BoxGeometry(0.048, 0.01, 0.048).translate(coinX - 0.052, coinY - 0.004, coinZ - 0.018),
    new THREE.BoxGeometry(0.028, 0.008, 0.005).translate(coinX + 0.036, coinY - 0.022, coinZ - 0.01),
  )
  const badge = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.006, 0.03).translate(coinX - 0.048, coinY - 0.006, coinZ + 0.028), badgeMat)
  badge.name = 'dive-coin-badge'
  group.add(badge)

  // 4. Embossed antique-brass maker's plaques on opposite long apron (+y) and foot apron (+x)
  rivets.push(
    new THREE.BoxGeometry(0.16, 0.006, 0.042).translate(0, hy + 0.003, bMid + 0.012),
    new THREE.BoxGeometry(0.006, 0.14, 0.042).translate(hx + 0.003, 0, bMid + 0.012),
  )

  // 5. Heavy forged-iron foot ferrules on pool legs
  if (t.kind === 'pool') {
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const lx = sx * (hx - 0.16)
        const ly = sy * (hy - 0.14)
        irons.push(new THREE.BoxGeometry(0.136, 0.136, 0.068).translate(lx, ly, d.floor + 0.038))
      }
    }
  }

  // 6. Old gaffer tape round the cushion where its rubber is dead (exactly at `t.defects.deadSpots`)
  if (t.defects?.deadSpots.length) {
    const tape = tapeGeometry(t)
    const map = tapeTexture()
    const m = new THREE.Mesh(tape, new THREE.MeshStandardMaterial({ name: 'dive-cushion-patch', color: map ? 0xffffff : 0x1d1e1c, map, roughness: 0.74, alphaTest: map ? 0.5 : 0, side: THREE.DoubleSide }))
    m.name = 'dive-cushion-patches'
    m.receiveShadow = true
    group.add(m)
  }

  const addMerged = (name: string, list: THREE.BufferGeometry[], mat: THREE.Material) => {
    const clean = list.map((g) => (g.index ? g.toNonIndexed() : g))
    const merged = new THREE.BufferGeometry()
    const pos: number[] = []
    const nor: number[] = []
    for (const g of clean) {
      const p = g.attributes.position!
      const n = g.attributes.normal!
      for (let i = 0; i < p.count; i++) {
        pos.push(p.getX(i), p.getY(i), p.getZ(i))
        nor.push(n.getX(i), n.getY(i), n.getZ(i))
      }
      g.dispose()
    }
    merged.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    merged.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
    const mesh = new THREE.Mesh(merged, mat)
    mesh.name = name
    mesh.castShadow = false
    mesh.receiveShadow = true
    group.add(mesh)
  }

  addMerged('dive-rivets', rivets, rivetMat)
  addMerged('dive-brackets', irons, ironMat)
  addMerged('dive-coin-op', chromes, chromeMat)
}

function tableMaterials(t: Table, q: Quality, location: Location = 'club'): Record<'cloth' | 'cushion' | 'wood' | 'plate' | 'leather' | 'net' | 'pearl' | 'chalk' | 'lining' | 'underside', THREE.Material> {
  const wood = loadSurface('wood', q, 0.9)
  const leather = loadSurface('leather', q, 3)
  const dive = location === 'dive'
  const miami = location === 'miami'
  return {
    // snooker: the rail's underside over the frieze notches (plain dark wood, seen only from below)
    underside: new THREE.MeshStandardMaterial({ name: 'underside', color: dive ? 0x18110c : miami ? 0x120e1a : 0x2a1a12, roughness: 0.88 }),
    cloth: clothMaterial(t.kind, q, CLOTH_NORMAL.bed, location, t),
    cushion: clothMaterial(t.kind, q, CLOTH_NORMAL.cushion, location, t),
    wood: new THREE.MeshPhysicalMaterial({
      name: 'wood',
      color: dive ? 0x5c3c24 : miami ? 0x181422 : t.kind === 'pool' ? 0xc4826a : 0xb07454,
      map: miami ? null : wood.map,
      normalMap: miami ? null : wood.normalMap,
      normalScale: new THREE.Vector2(.29, .29),
      roughness: dive ? 0.52 : miami ? 0.14 : 0.45,
      metalness: miami ? 0.16 : 0,
      clearcoat: dive ? 0.36 : 1,
      // the key light is a point: on a mirror-like varnish it burnt a white spot into the rail
      clearcoatRoughness: dive ? 0.38 : miami ? 0.16 : 0.2,
    }),
    plate: t.kind === 'pool'
      ? // aged, darker brass: a bright polished plate mirrored the lamp's diffuser and, seen from the tv camera across a
        // middle pocket, read as a yellow ball lying in the hole (2026-11-24)
        new THREE.MeshPhysicalMaterial({
          name: 'brass',
          color: dive ? 0x6b5130 : miami ? 0xd4a459 : 0x5e4527,
          metalness: dive ? 0.88 : miami ? 0.96 : 1,
          roughness: dive ? 0.42 : miami ? 0.24 : 0.55,
          roughnessMap: brushedTexture(),
        })
      : new THREE.MeshPhysicalMaterial({
          name: 'iron',
          color: dive ? 0x35302c : miami ? 0xcfa058 : 0x34322f,
          metalness: dive ? 0.86 : miami ? 0.94 : 1,
          roughness: dive ? 0.46 : miami ? 0.26 : 0.42,
          roughnessMap: brushedTexture(),
        }),
    leather: new THREE.MeshPhysicalMaterial({
      name: 'leather',
      color: dive ? 0x3e2418 : miami ? 0x2d1428 : 0x5a3e30,
      map: leather.map,
      normalMap: leather.normalMap,
      roughness: dive ? 0.54 : miami ? 0.36 : 0.5,
      clearcoat: dive ? 0.28 : miami ? 0.46 : 0.3,
      clearcoatRoughness: dive ? 0.44 : 0.35,
      side: THREE.DoubleSide,
    }),
    net: t.kind === 'pool'
      ? // pool: the tube under the leather and the chute's floor the ball lands on (and the inside of the ball return's
        // hood) — dark, matt rubber, faintly seen in the lamp's light
        new THREE.MeshStandardMaterial({ name: 'hole', color: 0x1e1712, roughness: 0.85, side: THREE.DoubleSide })
      : // snooker's net hangs from a dark leather throat in a notch of the frieze
        oldPocketsOn()
        ? new THREE.MeshStandardMaterial({ name: 'net', color: 0x2a201a, roughness: 0.9, side: THREE.DoubleSide }) // `&oldpocket=1`: the closed cup
        : // a light cord with open mesh (alpha map): the ball deep in the net is seen through it from the side
          new THREE.MeshStandardMaterial({ name: 'net', color: 0x6a5440, alphaMap: netTexture(40), alphaTest: 0.5, roughness: 0.9, side: THREE.DoubleSide }),
    // pool's ball return: a dark, matt felt lining the tray, so the balls' colours read
    lining: new THREE.MeshStandardMaterial({ name: 'lining', color: dive ? 0x1e1813 : miami ? 0x0f2736 : 0x2e231c, roughness: 0.94 }),
    pearl: new THREE.MeshPhysicalMaterial({
      name: 'pearl',
      color: dive ? 0xb89658 : miami ? 0xebfbff : 0xf3eee2,
      roughness: dive ? 0.34 : miami ? 0.05 : 0.2,
      metalness: dive ? 0.84 : miami ? 0.22 : 0,
      clearcoat: dive ? 0.3 : 1,
      iridescence: dive ? 0.05 : miami ? 1.0 : 0.6,
      iridescenceIOR: miami ? 2.3 : 1.3,
      ...(miami ? { emissive: 0x5ceeff, emissiveIntensity: 0.55 } : {}),
    }),
    chalk: new THREE.MeshStandardMaterial({
      name: 'chalk',
      color: dive ? 0xd6d0bc : 0xf2f0e6,
      roughness: 1,
      transparent: true,
      opacity: dive ? 0.36 : 0.55,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  }
}

/** Triangles and draw calls of a built table (for the report and budget checks). */
export function tableStats(g: THREE.Object3D): { triangles: number; drawCalls: number } {
  let triangles = 0
  let drawCalls = 0
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      const geom = o.geometry as THREE.BufferGeometry
      triangles += (geom.index ? geom.index.count : geom.attributes.position!.count) / 3
      drawCalls++
    }
  })
  return { triangles, drawCalls }
}
