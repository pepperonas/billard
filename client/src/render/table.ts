import * as THREE from 'three'
import { D_RADIUS, baulkX, poolSpots, snookerSpots } from '../../../shared/game/index.ts'
import type { Table, Vec2 } from '../../../shared/sim/index.ts'
import { clothMaterial } from './cloth.ts'
import { simFrame } from './coords.ts'
import type { Quality } from './quality.ts'
import {
  type P3,
  type Side,
  bedOutline,
  cushionProfile,
  cushionRows,
  offsetSide,
  lipPolygon,
  platePolygon,
  dropHole,
  railHole,
  railOutline,
  tableDims,
  tableSides,
} from './table-geom.ts'
import { loadSurface, netTexture } from './textures.ts'

const sub3 = (a: P3, b: P3): P3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const cross = (a: P3, b: P3): P3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x })
const dot3 = (a: P3, b: P3): number => a.x * b.x + a.y * b.y + a.z * b.z
const dist3 = (a: P3, b: P3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
const area2 = (p: Vec2[]): number => p.reduce((s, a, i) => s + a.x * p[(i + 1) % p.length]!.y - p[(i + 1) % p.length]!.x * a.y, 0)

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
function detail(q: Quality): { arc: number; corner: number; lathe: number } {
  if (q === 'low') return { arc: 10, corner: 4, lathe: 12 }
  if (q === 'medium') return { arc: 16, corner: 6, lathe: 18 }
  return { arc: 24, corner: 8, lathe: 28 }
}

/** Cushion rubber covered in cloth, swept along every side, with caps at the jaw tips. */
function addCushions(g: Geo, t: Table, sides: Side[]): void {
  const prof = cushionProfile(t)
  const w = tableDims(t).cushion
  // the closed cross-section (with the base back to the crease) for the caps at the jaw tips
  const capPts: [number, number][] = [...prof.pts, [w, 0]]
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
      g.cap(capPts, ([d, h]) => ({ ...offsetSide(s, i, d), z: h }), { x: (p.x - q.x) / l, y: (p.y - q.y) / l, z: 0 })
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
  g.flat(railOutline(t, d.rail - d.edge, dt.corner), [railHole(t, sides, dt.arc)], t.railH)
  const prof = bodyProfile(t)
  const rows = prof.pts.map(([e, z]) => {
    const ring = railOutline(t, d.rail + e, dt.corner).map((p) => ({ ...p, z }))
    return [...ring, ring[0]!]
  })
  g.grid(rows, { hint: { x: 1, y: 0, z: 1 }, sharpRows: prof.sharp })
  // underside panel (seen from low cameras between the legs)
  g.flat(railOutline(t, d.rail - 0.11, dt.corner), [], d.bodyBottom, true)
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

/** Leather lining of a pocket (from the opening down into a round throat) and the net bag below it. */
function addPocket(leather: Geo, net: Geo, t: Table, sides: Side[], p: number, dt: ReturnType<typeof detail>): void {
  const hole = dropHole(t, sides, p, dt.arc)
  const c = t.pockets[p]!.c
  const r = t.pockets[p]!.r
  // columns round the drop hole: its back (the rail opening) is lined up to the rail top, its front (the cloth
  // shelf, the jaws) from the cloth down; the jaw tips appear twice so the lining steps there
  const back = hole.slice(0, dt.arc + 1)
  const front = hole.slice(dt.arc + 1)
  const cols: { p: Vec2; top: number }[] = [
    ...back.map((q) => ({ p: q, top: t.railH })),
    { p: back[back.length - 1]!, top: 0 },
    ...front.map((q) => ({ p: q, top: 0 })),
    { p: back[0]!, top: 0 },
  ]
  cols.push(cols[0]!)
  const round = (q: Vec2, s: number): Vec2 => {
    const l = Math.hypot(q.x - c.x, q.y - c.y)
    const target = { x: c.x + ((q.x - c.x) * r) / l, y: c.y + ((q.y - c.y) * r) / l }
    return { x: q.x + (target.x - q.x) * s, y: q.y + (target.y - q.y) * s }
  }
  const rows: P3[][] = [
    cols.map((k) => ({ ...k.p, z: k.top })),
    cols.map((k) => ({ ...k.p, z: -0.014 })),
    cols.map((k) => ({ ...round(k.p, 0.65), z: -0.045 })),
    cols.map((k) => ({ ...round(k.p, 1), z: -0.075 })),
  ]
  leather.grid(rows, { hint: { x: c.x - cols[0]!.p.x, y: c.y - cols[0]!.p.y, z: 0 }, sharpRows: [false, true, false, false] })
  // the net bag: a rounded sack hanging from the throat
  const a0 = Math.atan2(cols[0]!.p.y - c.y, cols[0]!.p.x - c.x)
  const bag: [number, number][] = [[1, -0.075], [1.05, -0.11], [0.98, -0.15], [0.75, -0.185], [0.4, -0.205], [0.04, -0.212]]
  const nrows = bag.map(([s, z]) => {
    const ring: P3[] = []
    for (let k = 0; k <= dt.lathe; k++) {
      const a = a0 + (2 * Math.PI * k) / dt.lathe
      ring.push({ x: c.x + s * r * Math.cos(a), y: c.y + s * r * Math.sin(a), z })
    }
    return ring
  })
  net.grid(nrows, { hint: { x: -Math.cos(a0), y: -Math.sin(a0), z: 0 } })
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
export function buildTable(t: Table, q: Quality): THREE.Group {
  const d = tableDims(t)
  const dt = detail(q)
  const span = { x: t.length + 2 * d.rail, y: t.width + 2 * d.rail }
  const sides = tableSides(t)
  const geo = {
    cloth: new Geo(span),
    wood: new Geo(span),
    plate: new Geo(span),
    leather: new Geo(span),
    net: new Geo(span),
    pearl: new Geo(span),
    chalk: new Geo(span),
  }
  geo.cloth.flat(bedOutline(t, sides, dt.arc), [], 0)
  addCushions(geo.cloth, t, sides)
  addRailAndBody(geo.wood, t, sides, dt)
  addLegs(geo.wood, t, dt)
  for (let p = 0; p < t.pockets.length; p++) {
    addPocket(geo.leather, geo.net, t, sides, p, dt)
    // brass plates on the pool table; on the snooker table the wood runs round the pocket and a leather lip
    // finishes the pocket edge
    if (t.kind === 'pool') geo.plate.slab(platePolygon(t, sides, p, dt.arc), t.railH, t.railH + 0.0028)
    else geo.leather.slab(lipPolygon(t, sides, p, dt.arc), t.railH, t.railH + 0.0025)
  }
  if (t.kind === 'pool') addDiamonds(geo.pearl, t)
  addMarkings(geo.chalk, t)

  const mats = tableMaterials(t, q)
  const group = new THREE.Group()
  group.name = `table-${t.kind}`
  for (const [name, g] of Object.entries(geo) as [keyof typeof geo, Geo][]) {
    if (g.empty) continue
    const mesh = new THREE.Mesh(g.geometry(), mats[name])
    mesh.name = name
    mesh.castShadow = name !== 'chalk' && name !== 'cloth'
    mesh.receiveShadow = name !== 'net'
    if (name === 'chalk') mesh.renderOrder = 1
    group.add(mesh)
  }
  return simFrame(group) as THREE.Group
}

function tableMaterials(t: Table, q: Quality): Record<'cloth' | 'wood' | 'plate' | 'leather' | 'net' | 'pearl' | 'chalk', THREE.Material> {
  const wood = loadSurface('wood', q, 0.9)
  const leather = loadSurface('leather', q, 3)
  return {
    cloth: clothMaterial(t.kind, q),
    wood: new THREE.MeshPhysicalMaterial({
      name: 'wood',
      color: t.kind === 'pool' ? 0xc4826a : 0xb07454,
      map: wood.map,
      normalMap: wood.normalMap,
      roughness: 0.45,
      clearcoat: 1,
      clearcoatRoughness: 0.07,
    }),
    plate: new THREE.MeshPhysicalMaterial({ name: 'brass', color: 0xcf9d45, metalness: 1, roughness: 0.3 }),
    leather: new THREE.MeshPhysicalMaterial({
      name: 'leather',
      color: 0x5a3e30,
      map: leather.map,
      normalMap: leather.normalMap,
      roughness: 0.5,
      clearcoat: 0.3,
      clearcoatRoughness: 0.35,
      side: THREE.DoubleSide,
    }),
    net: new THREE.MeshStandardMaterial({
      name: 'net',
      color: 0x241a14,
      alphaMap: netTexture(40),
      alphaTest: 0.5,
      roughness: 0.9,
      side: THREE.DoubleSide,
    }),
    pearl: new THREE.MeshPhysicalMaterial({ name: 'pearl', color: 0xf3eee2, roughness: 0.2, clearcoat: 1, iridescence: 0.6 }),
    chalk: new THREE.MeshStandardMaterial({
      name: 'chalk',
      color: 0xf2f0e6,
      roughness: 1,
      transparent: true,
      opacity: 0.55,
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
