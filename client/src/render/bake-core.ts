/**
 * The arithmetic of the baked room light (bake.ts), on plain arrays and without Three.js: it runs in the bake workers
 * (bake-worker.ts) and, where there are none, on the page itself. Same code, same numbers.
 */
export interface Rgb {
  r: number
  g: number
  b: number
}
export interface BakeLight {
  at: readonly [number, number, number]
  color: Rgb
  /** Candela, like a PointLight's intensity. */
  power: number
  /** A shade: only this direction is lit, `cone` = cosine of the half angle where it ends. */
  aim?: readonly [number, number, number]
  cone?: number
  /** Metres; the light has died away there. */
  reach?: number
  /** Throws no shadows (a wash too close to its own fitting). */
  soft?: boolean
}
/** A piece of furniture for shadows: min and max corner. */
export type BakeBox = readonly [number, number, number, number, number, number]

export interface BakeScene {
  lights: BakeLight[]
  boxes: BakeBox[]
  /** Bounce light everywhere (irradiance), tinted by the room. */
  ambient: Rgb
  /** The room: half sizes, floor and ceiling height (for the darkening of corners). */
  hx: number
  hz: number
  floor: number
  ceiling: number
}

/** Longest edge of a baked surface (m): light changes over this distance. */
export const BAKE_EDGE = 0.32
const GRAZE = 2e-3

/** Does the segment a → a + d meet a box (that does not hold a itself)? */
function hidden(ax: number, ay: number, az: number, dx: number, dy: number, dz: number, boxes: readonly BakeBox[]): boolean {
  for (const b of boxes) {
    if (ax > b[0] - 0.03 && ax < b[3] + 0.03 && ay > b[1] - 0.03 && ay < b[4] + 0.03 && az > b[2] - 0.03 && az < b[5] + 0.03) continue
    let t0 = 0
    let t1 = 0.97
    let lo = (b[0] - ax) / dx
    let hi = (b[3] - ax) / dx
    if (lo > hi) [lo, hi] = [hi, lo]
    t0 = Math.max(t0, lo)
    t1 = Math.min(t1, hi)
    if (!(t0 <= t1)) continue
    lo = (b[1] - ay) / dy
    hi = (b[4] - ay) / dy
    if (lo > hi) [lo, hi] = [hi, lo]
    t0 = Math.max(t0, lo)
    t1 = Math.min(t1, hi)
    if (!(t0 <= t1)) continue
    lo = (b[2] - az) / dz
    hi = (b[5] - az) / dz
    if (lo > hi) [lo, hi] = [hi, lo]
    if (Math.max(t0, lo) <= Math.min(t1, hi)) return true
  }
  return false
}

/** Light at one point: writes ambient, directed light and its main direction (9 numbers) into `out` at `o`. */
export function bakePoint(s: BakeScene, x: number, y: number, z: number, nx: number, ny: number, nz: number, out: Float32Array, o: number): void {
  // corners and the foot of a wall see less of the room
  const edge = (d: number) => 1 - 0.42 * Math.exp(-Math.max(0, d) / 0.28)
  const ax = 1 - Math.abs(nx)
  const ay = 1 - Math.abs(ny)
  const az = 1 - Math.abs(nz)
  const ao =
    (1 - ay + ay * edge(y - s.floor) * edge(s.ceiling - y)) *
    (1 - ax + ax * edge(s.hx - Math.abs(x))) *
    (1 - az + az * edge(s.hz - Math.abs(z)))
  let ar = s.ambient.r * ao
  let ag = s.ambient.g * ao
  let ab = s.ambient.b * ao
  let dr = 0
  let dg = 0
  let db = 0
  let lx = 0
  let ly = 0
  let lz = 0
  for (const l of s.lights) {
    const vx = l.at[0] - x
    const vy = l.at[1] - y
    const vz = l.at[2] - z
    const d2 = vx * vx + vy * vy + vz * vz
    const reach = l.reach ?? 9
    if (d2 > reach * reach) continue
    const d = Math.sqrt(d2) || 1e-4
    const cos = (vx * nx + vy * ny + vz * nz) / d
    if (cos < -0.35) continue
    // a source is never a point: no spike right beside it
    let e = l.power / (d2 + 0.03)
    const fade = 1 - (d / reach) ** 4
    e *= fade * fade
    if (l.aim) {
      const c = -(vx * l.aim[0] + vy * l.aim[1] + vz * l.aim[2]) / d
      const edge0 = l.cone ?? 0
      const k = Math.min(1, Math.max(0, (c - edge0) / Math.max(0.05, (1 - edge0) * 0.7)))
      e *= k * k * (3 - 2 * k)
    }
    if (e < 0.004) continue
    let lit = 1
    if (!l.soft && e * Math.max(cos, 0.1) > 0.02) {
      // three points of the source: a soft edge
      const px = x + nx * 0.02
      const py = y + ny * 0.02
      const pz = z + nz * 0.02
      const r = 0.11
      lit = 0
      if (!hidden(px, py, pz, vx + r + GRAZE, vy, vz - r, s.boxes)) lit += 1 / 3
      if (!hidden(px, py, pz, vx - r, vy + r * 0.5 + GRAZE, vz - r * 0.3 + GRAZE, s.boxes)) lit += 1 / 3
      if (!hidden(px, py, pz, vx + GRAZE, vy - r * 0.5, vz + r + GRAZE, s.boxes)) lit += 1 / 3
      lit = 0.06 + 0.94 * lit
    }
    const direct = e * lit * Math.max(0, cos)
    // a little wraps round edges and comes back from the surroundings
    const wrap = e * (0.25 + 0.75 * lit) * 0.16 * ((cos + 0.35) / 1.35)
    ar += l.color.r * wrap
    ag += l.color.g * wrap
    ab += l.color.b * wrap
    dr += l.color.r * direct
    dg += l.color.g * direct
    db += l.color.b * direct
    lx += (vx / d) * direct
    ly += (vy / d) * direct
    lz += (vz / d) * direct
  }
  const n = Math.hypot(lx, ly, lz)
  out[o] = ar
  out[o + 1] = ag
  out[o + 2] = ab
  out[o + 3] = dr
  out[o + 4] = dg
  out[o + 5] = db
  // no direct light: along the normal (never a zero vector, the shader normalizes it)
  out[o + 6] = n > 1e-5 ? lx / n : nx
  out[o + 7] = n > 1e-5 ? ly / n : ny
  out[o + 8] = n > 1e-5 ? lz / n : nz || 1e-3
}

/** A triangle list as plain arrays: name → numbers per vertex and the numbers. */
export type Arrays = Record<string, { size: number; data: Float32Array }>

/** The light (9 numbers, see bake.ts) at every vertex of a triangle list whose positions are room coordinates. */
export function bakeArrays(pos: Float32Array, nor: Float32Array, s: BakeScene): Float32Array {
  const count = pos.length / 3
  const data = new Float32Array(count * 9)
  // Neighbours in a triangle list repeat their corners: the light at a corner (to 5 mm and a few degrees) is worked out
  // once. An open hash table over whole numbers; text keys in a Map cost as much as the light itself.
  let size = 64
  while (size < count * 2) size *= 2
  const slots = new Int32Array(size).fill(-1)
  const keys = new Int32Array(count * 4)
  for (let i = 0; i < count; i++) {
    const x = pos[i * 3]!
    const y = pos[i * 3 + 1]!
    const z = pos[i * 3 + 2]!
    const nx = nor[i * 3]!
    const ny = nor[i * 3 + 1]!
    const nz = nor[i * 3 + 2]!
    const kx = Math.round(x * 200)
    const ky = Math.round(y * 200)
    const kz = Math.round(z * 200)
    const kn = Math.round(nx * 6) + 8 + (Math.round(ny * 6) + 8) * 32 + (Math.round(nz * 6) + 8) * 1024
    let h = (Math.imul(kx, 73856093) ^ Math.imul(ky, 19349663) ^ Math.imul(kz, 83492791) ^ Math.imul(kn, 2654435761 | 0)) & (size - 1)
    let from = -1
    for (; (from = slots[h]!) >= 0; h = (h + 1) & (size - 1)) {
      const k = from * 4
      if (keys[k] === kx && keys[k + 1] === ky && keys[k + 2] === kz && keys[k + 3] === kn) break
    }
    if (from < 0) {
      slots[h] = i
      keys[i * 4] = kx
      keys[i * 4 + 1] = ky
      keys[i * 4 + 2] = kz
      keys[i * 4 + 3] = kn
      bakePoint(s, x, y, z, nx, ny, nz, data, i * 9)
    } else data.copyWithin(i * 9, from * 9, from * 9 + 9)
  }
  return data
}

/**
 * Splits every triangle edge longer than `max` at its middle until none is left. The choice depends on the edge alone,
 * so neighbouring triangles split alike and no gaps open. Returns the same arrays when nothing was too long.
 */
export function splitArrays(src: Arrays, max: number): Arrays {
  const names = Object.keys(src)
  const sizes = names.map((k) => src[k]!.size)
  const stride = sizes.reduce((a, b) => a + b, 0)
  const at = names.indexOf('position')
  const off = sizes.slice(0, at).reduce((a, b) => a + b, 0)
  const count = src.position!.data.length / 3
  const m2 = max * max
  const pos = src.position!.data
  const far = (i: number, j: number) => (pos[i]! - pos[j]!) ** 2 + (pos[i + 1]! - pos[j + 1]!) ** 2 + (pos[i + 2]! - pos[j + 2]!) ** 2 > m2
  let need = false
  for (let i = 0; i < count * 3 && !need; i += 9) need = far(i, i + 3) || far(i + 3, i + 6) || far(i + 6, i)
  if (!need) return src
  const read = (i: number): Float32Array => {
    const v = new Float32Array(stride)
    let o = 0
    for (let k = 0; k < names.length; k++) for (let c = 0; c < sizes[k]!; c++) v[o++] = src[names[k]!]!.data[i * sizes[k]! + c]!
    return v
  }
  const long = (a: Float32Array, b: Float32Array) =>
    (a[off]! - b[off]!) ** 2 + (a[off + 1]! - b[off + 1]!) ** 2 + (a[off + 2]! - b[off + 2]!) ** 2 > m2
  const mid = (a: Float32Array, b: Float32Array) => a.map((v, i) => (v + b[i]!) / 2)
  const done: Float32Array[] = []
  const work: Float32Array[] = []
  for (let i = 0; i < count; i++) work.push(read(i))
  while (work.length) {
    const c = work.pop()!
    const b = work.pop()!
    const a = work.pop()!
    const ab = long(a, b) ? mid(a, b) : null
    const bc = long(b, c) ? mid(b, c) : null
    const ca = long(c, a) ? mid(c, a) : null
    const n = (ab ? 1 : 0) + (bc ? 1 : 0) + (ca ? 1 : 0)
    if (n === 0) {
      done.push(a, b, c)
      continue
    }
    if (n === 3) work.push(a, ab!, ca!, ab!, b, bc!, ca!, bc!, c, ab!, bc!, ca!)
    else if (n === 1) {
      if (ab) work.push(a, ab, c, ab, b, c)
      else if (bc) work.push(b, bc, a, bc, c, a)
      else work.push(c, ca!, b, ca!, a, b)
    } else if (!ab) work.push(a, b, bc!, a, bc!, ca!, ca!, bc!, c)
    else if (!bc) work.push(b, c, ca!, b, ca!, ab, ab, ca!, a)
    else work.push(c, a, ab, c, ab, bc, bc, ab, b)
  }
  const out: Arrays = {}
  let o = 0
  names.forEach((k, j) => {
    const size = sizes[j]!
    const data = new Float32Array(done.length * size)
    done.forEach((v, i) => {
      for (let c = 0; c < size; c++) data[i * size + c] = v[o + c]!
    })
    out[k] = { size, data }
    o += size
  })
  return out
}
