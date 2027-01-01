/**
 * How the pint breaks (pure, no rendering): the wall of the glass is cut into pieces that fit together exactly — small
 * ones round the spot that hit the floor, long ones further away, ragged edges shared by both neighbours. Everything in
 * the glass's own frame (y up from the foot), metres.
 */
import * as THREE from 'three'

/** The wall that breaks: outer radius at a height, its thickness, from where to where. */
export type Wall = { outer: (y: number) => number; thick: number; from: number; to: number }

export type Piece = {
  /** Its middle in the glass's frame; the points below are relative to it. */
  at: THREE.Vector3
  /** Vertices: position, normal; `edge` 1 on the broken edge, 0 on the faces. Triangles in `idx`. */
  pos: Float32Array
  nor: Float32Array
  edge: Float32Array
  idx: Uint16Array
  /** Points of its hull. */
  hull: THREE.Vector3[]
  /** m² of wall. */
  area: number
  /** Distance of its middle from the spot that hit (along the wall). */
  far: number
  /** Height of its middle above the foot. */
  y: number
}

type P2 = [number, number]

/** `n` seeds round the spot `hit` (angle round the axis, height); deterministic for the same `rnd`. */
export function breakWall(wall: Wall, hit: { a: number; y: number }, n: number, rnd: () => number): Piece[] {
  // the wall unrolled: s round it, y up; lengthwise it cracks further than across
  const R = wall.outer((wall.from + wall.to) / 2)
  const C = 2 * Math.PI * R
  const LONG = 0.6
  const wrap = (s: number) => s - C * Math.round(s / C)
  const hy = Math.min(wall.to - 0.002, Math.max(wall.from + 0.002, hit.y))
  const seeds: P2[] = []
  for (let i = 0; seeds.length < n && i < n * 20; i++) {
    const far = i % 5 === 4
    const d = far ? 0 : 0.11 * rnd() ** 1.7 + 0.002
    const t = 2 * Math.PI * rnd()
    const s = far ? C * (rnd() - 0.5) : wrap(d * Math.cos(t))
    const y = far ? wall.from + (wall.to - wall.from) * rnd() : hy + (d / LONG) * Math.sin(t) * 0.8
    if (y < wall.from || y > wall.to) continue
    seeds.push([s, y])
  }
  const a0 = hit.a
  const at = (s: number, y: number, inside: boolean, out: THREE.Vector3): THREE.Vector3 => {
    const a = a0 + s / R
    const r = wall.outer(y) - (inside ? wall.thick : 0)
    return out.set(r * Math.cos(a), y, r * Math.sin(a))
  }
  const pieces: Piece[] = []
  for (let i = 0; i < seeds.length; i++) {
    const [sx, sy] = seeds[i]!
    // the cell of this seed: a rectangle cut by the middle line to every other seed (and its copies round the glass)
    let poly: P2[] = [[sx - C / 2, wall.from], [sx + C / 2, wall.from], [sx + C / 2, wall.to], [sx - C / 2, wall.to]]
    for (let j = 0; j < seeds.length && poly.length > 2; j++) for (const turn of [-C, 0, C]) {
      if (i === j && turn === 0) continue
      const qx = seeds[j]![0] + turn
      const qy = seeds[j]![1]
      const nx = qx - sx
      const ny = (qy - sy) * LONG * LONG
      const c = nx * (qx + sx) / 2 + ny * (qy + sy) / 2
      poly = clip(poly, nx, ny, c)
      if (poly.length < 3) break
    }
    if (poly.length < 3) continue
    const ring = ragged(poly, C, wall)
    let area = 0
    for (let k = 0; k < ring.length; k++) {
      const p = ring[k]!
      const q = ring[(k + 1) % ring.length]!
      area += (p[0] * q[1] - q[0] * p[1]) / 2
    }
    if (area < 3e-6) continue
    pieces.push(solid(ring, area, at, Math.hypot(wrap(sx), (sy - hy) * LONG)))
  }
  return pieces
}

/** What of `poly` lies on the side nx·x + ny·y ≤ c. */
function clip(poly: P2[], nx: number, ny: number, c: number): P2[] {
  const out: P2[] = []
  for (let k = 0; k < poly.length; k++) {
    const p = poly[k]!
    const q = poly[(k + 1) % poly.length]!
    const a = nx * p[0] + ny * p[1] - c
    const b = nx * q[0] + ny * q[1] - c
    if (a <= 0) out.push(p)
    if ((a < 0 && b > 0) || (a > 0 && b < 0)) {
      const t = a / (a - b)
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t])
    }
  }
  return out
}

/** Edges split and bent a little; the bend depends on the place alone, so both neighbours get the same edge. */
function ragged(poly: P2[], C: number, wall: Wall): P2[] {
  const out: P2[] = []
  for (let k = 0; k < poly.length; k++) {
    const p = poly[k]!
    const q = poly[(k + 1) % poly.length]!
    out.push(p)
    const len = Math.hypot(q[0] - p[0], q[1] - p[1])
    const n = Math.min(14, Math.ceil(len / 0.005))
    // the rim and the foot stay as they are
    const border = (p[1] >= wall.to - 1e-7 && q[1] >= wall.to - 1e-7) || (p[1] <= wall.from + 1e-7 && q[1] <= wall.from + 1e-7)
    for (let i = 1; i < n; i++) {
      const t = i / n
      const x = p[0] + (q[0] - p[0]) * t
      const y = p[1] + (q[1] - p[1]) * t
      const a = (2 * Math.PI * x) / C
      const w = border ? 0 : Math.min(0.0011, len * 0.07) * 4 * t * (1 - t)
      out.push([x + w * Math.sin(7 * a + y * 610), Math.min(wall.to, Math.max(wall.from, y + w * Math.cos(5 * a + 2 + y * 430)))])
    }
  }
  return out
}

function solid(ring: P2[], area: number, at: (s: number, y: number, inside: boolean, out: THREE.Vector3) => THREE.Vector3, far: number): Piece {
  const V3 = THREE.Vector3
  let mx = 0
  let my = 0
  for (const p of ring) {
    mx += p[0] / ring.length
    my += p[1] / ring.length
  }
  const middle = new V3()
  const t = new V3()
  for (const p of ring) middle.add(at(p[0], p[1], false, t)).add(at(p[0], p[1], true, t))
  middle.divideScalar(2 * ring.length)
  const n = ring.length
  const count = 2 * (2 * n + 1) + 4 * n
  const pos = new Float32Array(3 * count)
  const nor = new Float32Array(3 * count)
  const edge = new Float32Array(count)
  const idx: number[] = []
  let v = 0
  const put = (p: THREE.Vector3, nx: number, ny: number, nz: number, e: number) => {
    pos[3 * v] = p.x - middle.x
    pos[3 * v + 1] = p.y - middle.y
    pos[3 * v + 2] = p.z - middle.z
    nor[3 * v] = nx
    nor[3 * v + 1] = ny
    nor[3 * v + 2] = nz
    edge[v++] = e
  }
  // the faces keep the glass's curve: a middle and two rings
  for (const inside of [false, true]) {
    const k = inside ? -1 : 1
    const o = v
    const out = (s: number, y: number) => {
      at(s, y, inside, t)
      const r = Math.hypot(t.x, t.z)
      put(t, (k * t.x) / r, 0, (k * t.z) / r, 0)
    }
    out(mx, my)
    for (const p of ring) out((mx + p[0]) / 2, (my + p[1]) / 2)
    for (const p of ring) out(p[0], p[1])
    const tri = (a: number, b: number, c: number) => (inside ? idx.push(o + a, o + b, o + c) : idx.push(o + a, o + c, o + b))
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      tri(0, 1 + i, 1 + j)
      tri(1 + i, 1 + n + i, 1 + n + j)
      tri(1 + i, 1 + n + j, 1 + j)
    }
  }
  const e1 = new V3()
  const e2 = new V3()
  for (let i = 0; i < n; i++) {
    const p = ring[i]!
    const q = ring[(i + 1) % n]!
    const a = at(p[0], p[1], false, new V3())
    const b = at(q[0], q[1], false, new V3())
    const c = at(q[0], q[1], true, new V3())
    const d = at(p[0], p[1], true, new V3())
    e1.copy(b).sub(a).cross(e2.copy(d).sub(a)).normalize()
    // outwards
    if (e1.dot(t.copy(a).sub(middle)) < 0) e1.negate()
    idx.push(v, v + 1, v + 2, v, v + 2, v + 3)
    for (const w of [a, b, c, d]) put(w, e1.x, e1.y, e1.z, 1)
  }
  const hull: THREE.Vector3[] = []
  const step = Math.max(1, Math.floor(n / 7))
  for (let i = 0; i < n; i += step) {
    hull.push(at(ring[i]![0], ring[i]![1], false, new V3()).sub(middle))
    if ((i / step) % 2 === 0) hull.push(at(ring[i]![0], ring[i]![1], true, new V3()).sub(middle))
  }
  hull.push(at(mx, my, false, new V3()).sub(middle))
  return { at: middle, pos, nor, edge, idx: Uint16Array.from(idx), hull, area, far, y: my }
}
