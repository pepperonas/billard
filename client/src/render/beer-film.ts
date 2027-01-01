/**
 * A film of spilled beer on a surface, computed as shallow water on a grid (pure, no rendering): it runs downhill and
 * levels out, friction grows as it gets thin, its edge is held by surface tension until enough has gathered behind it
 * (that is what gives a puddle its outline), what stays wet keeps a thin coat, cloth drinks it. The head drifts along
 * and dies away. Lengths in metres, `h`/`foam`/`soak` are depths in metres.
 */
const G = 9.81
/** Beer, m²/s. */
const VISCOSITY = 1.8e-6
/** A wet surface keeps this much. */
const COAT = 0.00012
/** Cloth takes up this much, and passes it on above the second value. */
export const SOAK_FULL = 0.0024
const WICK_AT = 0.0014

export type FilmOptions = {
  nx: number
  ny: number
  dx: number
  /** Metres of fall per metre along v, for each row (positive: it runs towards higher rows). */
  fall?: (row: number) => number
  /** Rows of cloth. */
  cloth?: (row: number) => boolean
  /** Row 0 is an edge the beer runs over (what does is collected in `over`). */
  open?: boolean
  /** How far the grain runs along x: the edge gives way more easily that way. */
  grain?: number
  seed?: number
  /** How hard it is for the edge to move on (1: old varnish). */
  hold?: number
}

export class Film {
  readonly h: Float32Array
  readonly foam: Float32Array
  readonly soak: Float32Array
  /** Volume (m³) that ran over the open edge, per column, until somebody takes it. */
  readonly over: Float32Array
  readonly nx: number
  readonly ny: number
  readonly dx: number
  /** Counts changes of the picture. */
  version = 0
  awake = false
  private readonly u: Float32Array
  private readonly v: Float32Array
  private readonly qx: Float32Array
  private readonly qy: Float32Array
  private readonly give: Float32Array
  private readonly dh: Float32Array
  private readonly df: Float32Array
  /** The depth a dry spot asks for before the edge moves onto it. */
  private readonly hold: Float32Array
  private readonly fall: Float32Array
  private readonly cloth: Uint8Array
  private readonly open: boolean
  private calm = 0
  private froth = false
  private i0 = 1e9
  private i1 = -1
  private j0 = 1e9
  private j1 = -1

  constructor(o: FilmOptions) {
    const { nx, ny } = o
    this.nx = nx
    this.ny = ny
    this.dx = o.dx
    this.open = o.open ?? false
    const n = nx * ny
    this.h = new Float32Array(n)
    this.foam = new Float32Array(n)
    this.soak = new Float32Array(n)
    this.over = new Float32Array(nx)
    // u[i, j]: across the face between columns i − 1 and i; v the same for rows
    this.u = new Float32Array((nx + 1) * ny)
    this.v = new Float32Array(nx * (ny + 1))
    this.qx = new Float32Array((nx + 1) * ny)
    this.qy = new Float32Array(nx * (ny + 1))
    this.give = new Float32Array(n)
    this.dh = new Float32Array(n)
    this.df = new Float32Array(n)
    this.fall = Float32Array.from({ length: ny }, (_, j) => o.fall?.(j) ?? 0)
    this.cloth = Uint8Array.from({ length: ny }, (_, j) => (o.cloth?.(j) ? 1 : 0))
    // old varnish: greasy here, worn there
    this.hold = new Float32Array(n)
    const grain = o.grain ?? 1
    const seed = o.seed ?? 1
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = (i * o.dx) / grain
      const y = j * o.dx
      const k = 0.5 * noise(x * 16, y * 16, seed) + 0.3 * noise(x * 41, y * 41, seed + 3) + 0.2 * noise(x * 105, y * 105, seed + 7)
      // (dry cloth beads it off at first)
      this.hold[i + nx * j] = (this.cloth[j] ? 0.0034 : 0.0005) + 0.0062 * (o.hold ?? 1) * k * k
    }
  }

  clear(): void {
    for (const a of [this.h, this.foam, this.soak, this.over, this.u, this.v]) a.fill(0)
    this.i0 = this.j0 = 1e9
    this.i1 = this.j1 = -1
    this.awake = this.froth = false
    this.calm = 0
    this.version++
  }

  /** All the beer in it, in the cloth as well (m³). */
  get volume(): number {
    let s = 0
    for (let k = 0; k < this.h.length; k++) s += this.h[k]! + this.soak[k]!
    for (let i = 0; i < this.nx; i++) s += this.over[i]! / (this.dx * this.dx)
    return s * this.dx * this.dx
  }

  /**
   * `volume` lands at (x, y) (metres from the grid's corner) over a spot of radius `r`, moving at (vx, vy); `foam` =
   * how much of it is head (0–1). False if that is outside.
   */
  add(x: number, y: number, volume: number, foam: number, r: number, vx = 0, vy = 0): boolean {
    const { nx, ny, dx } = this
    const ci = x / dx - 0.5
    const cj = y / dx - 0.5
    if (ci < 0 || cj < 0 || ci > nx - 1 || cj > ny - 1) return false
    const k = Math.max(0.75, r / dx)
    const a0 = Math.max(0, Math.floor(ci - 1.6 * k))
    const a1 = Math.min(nx - 1, Math.ceil(ci + 1.6 * k))
    const b0 = Math.max(0, Math.floor(cj - 1.6 * k))
    const b1 = Math.min(ny - 1, Math.ceil(cj + 1.6 * k))
    let sum = 0
    const w = (i: number, j: number) => Math.exp(-1.6 * (((i - ci) / k) ** 2 + ((j - cj) / k) ** 2))
    for (let j = b0; j <= b1; j++) for (let i = a0; i <= a1; i++) sum += w(i, j)
    const each = volume / (dx * dx) / sum
    for (let j = b0; j <= b1; j++)
      for (let i = a0; i <= a1; i++) {
        const c = i + nx * j
        const d = each * w(i, j)
        const m = d / (this.h[c]! + d)
        this.h[c]! += d
        this.foam[c] = Math.min(0.005, this.foam[c]! + d * foam * 1.6)
        for (const f of [i + (nx + 1) * j, i + 1 + (nx + 1) * j]) this.u[f]! += (vx - this.u[f]!) * m * 0.5
        for (const f of [c, c + nx]) this.v[f]! += (vy - this.v[f]!) * m * 0.5
      }
    this.i0 = Math.min(this.i0, a0)
    this.i1 = Math.max(this.i1, a1)
    this.j0 = Math.min(this.j0, b0)
    this.j1 = Math.max(this.j1, b1)
    this.awake = true
    if (foam > 0) this.froth = true
    this.calm = 0
    this.version++
    return true
  }

  /** One step; `dt` up to about dx / 0.25 m/s. */
  step(dt: number): void {
    if (this.froth) this.fade(dt)
    if (!this.awake) return
    const { nx, ny, dx, h, u, v, qx, qy, give, hold } = this
    const i0 = Math.max(0, this.i0 - 1)
    const i1 = Math.min(nx - 1, this.i1 + 1)
    const j0 = Math.max(0, this.j0 - 1)
    const j1 = Math.min(ny - 1, this.j1 + 1)
    const top = (0.45 * dx) / dt
    for (let j = j0; j <= j1; j++) give.fill(0, i0 + nx * j, i1 + 1 + nx * j)
    /** The flow (depth × way) over one face from cell `a` to cell `b` (−1: the open edge). */
    const face = (s: number, a: number, b: number, drop: number): number => {
      const ha = h[a]!
      const hb = b < 0 ? 0 : h[b]!
      if (ha <= COAT && hb <= COAT) return (this.q = 0)
      s += (dt * G * (ha - hb + drop)) / dx
      const up = s > 0 ? ha : hb
      const to = s > 0 ? b : a
      // (the last creeping stops: a puddle's edge sticks)
      if (s < 0.0012 && s > -0.0012) return (this.q = 0)
      s /= 1 + dt * (1.6 + (3 * VISCOSITY) / Math.max(1e-7, up * up))
      if (up <= COAT) return (this.q = 0)
      // the edge stands until there is enough behind it
      const down = s > 0 ? hb : ha
      if (down < COAT * 0.8 && up < (to < 0 ? 0.0011 : this.damp(to) ? 0.0006 : hold[to]!)) return (this.q = 0)
      s = s > top ? top : s < -top ? -top : s
      this.q = (s * (up - COAT) * dt) / dx
      return s
    }
    for (let j = j0; j <= j1; j++)
      for (let i = i0 + 1; i <= i1; i++) {
        const f = i + (nx + 1) * j
        const b = i + nx * j
        u[f] = face(u[f]!, b - 1, b, 0)
        const q = this.q
        qx[f] = q
        if (q > 0) give[b - 1]! += q
        else give[b]! -= q
      }
    for (let j = j0; j <= j1; j++) {
      if (j === 0) {
        if (!this.open) continue
        for (let i = i0; i <= i1; i++) {
          // over the edge: the same face, seen from outside
          v[i] = -face(-v[i]!, i, -1, Math.max(0, -this.fall[0]! * dx) + 0.0006)
          const q = Math.max(0, this.q)
          qy[i] = -q
          give[i]! += q
        }
        continue
      }
      const drop = ((this.fall[j - 1]! + this.fall[j]!) / 2) * dx
      for (let i = i0; i <= i1; i++) {
        const b = i + nx * j
        v[b] = face(v[b]!, b - nx, b, drop)
        const q = this.q
        qy[b] = q
        if (q > 0) give[b - nx]! += q
        else give[b]! -= q
      }
    }
    // nobody gives more than there is
    let moved = 0
    const part = (a: number) => {
      const g = give[a]!
      const m = h[a]! - COAT
      return g > m ? Math.max(0, m) / g : 1
    }
    const { foam, dh, df } = this
    const carry = (a: number, b: number, q: number) => {
      q *= part(a)
      if (q === 0) return
      if (q > moved) moved = q
      const f = foam[a]! * Math.min(1, q / Math.max(1e-7, h[a]!))
      dh[a]! -= q
      df[a]! -= f
      if (b < 0) this.over[a]! += q * dx * dx
      else {
        dh[b]! += q
        df[b]! += f
      }
    }
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const c = i + nx * j
        if (i > i0) {
          const q = qx[i + (nx + 1) * j]!
          if (q > 0) carry(c - 1, c, q)
          else if (q < 0) carry(c, c - 1, -q)
        }
        if (j === 0) {
          if (this.open && qy[c]! < 0) carry(c, -1, -qy[c]!)
        } else if (j > j0) {
          const q = qy[c]!
          if (q > 0) carry(c - nx, c, q)
          else if (q < 0) carry(c, c - nx, -q)
        }
      }
    let li = 1e9
    let hi = -1
    let lj = 1e9
    let hj = -1
    for (let j = j0; j <= j1; j++) {
      const cloth = this.cloth[j]!
      for (let i = i0; i <= i1; i++) {
        const c = i + nx * j
        h[c] = Math.max(0, h[c]! + dh[c]!)
        foam[c] = Math.max(0, foam[c]! + df[c]!)
        dh[c] = df[c] = 0
        if (cloth && h[c]! > 0) {
          const t = Math.min(h[c]!, SOAK_FULL - this.soak[c]!, 0.02 * dt)
          if (t > 0) {
            h[c]! -= t
            this.soak[c]! += t
            foam[c]! *= 1 - 3 * dt
            if (t > moved) moved = t
          }
        }
        if (h[c]! > 0 || this.soak[c]! > 0) {
          if (i < li) li = i
          if (i > hi) hi = i
          if (j < lj) lj = j
          if (j > hj) hj = j
        }
      }
      if (cloth) moved = Math.max(moved, this.wick(j, i0, i1, dt))
    }
    this.i0 = Math.min(this.i0, li)
    this.i1 = Math.max(this.i1, hi)
    this.j0 = Math.min(this.j0, lj)
    this.j1 = Math.max(this.j1, hj)
    this.calm = moved < 3e-7 ? this.calm + 1 : 0
    if (this.calm > 40) this.awake = false
    this.version++
  }
  private q = 0
  private damp(c: number): boolean {
    return this.soak[c]! > 0
  }

  /** Beer creeps on through the cloth. */
  private wick(j: number, i0: number, i1: number, dt: number): number {
    const { nx, soak } = this
    let most = 0
    const rate = Math.min(0.25, 5 * dt)
    for (let i = i0; i <= i1; i++) {
      const c = i + nx * j
      const go = (b: number) => {
        const d = (Math.max(0, soak[c]! - WICK_AT) - Math.max(0, soak[b]! - WICK_AT) * 0.98) * rate * 0.25
        if (d <= 1e-9) return
        soak[c]! -= d
        soak[b]! += d
        if (d > most) most = d
      }
      if (i > 0) go(c - 1)
      if (i < nx - 1) go(c + 1)
      if (j > 0 && this.cloth[j - 1]) go(c - nx)
      if (j < this.ny - 1 && this.cloth[j + 1]) go(c + nx)
    }
    return most
  }

  /** The head dies: fast where it is thin. */
  private fade(dt: number): void {
    let any = false
    const { nx, foam } = this
    for (let j = Math.max(0, this.j0); j <= Math.min(this.ny - 1, this.j1); j++)
      for (let c = this.i0 + nx * j; c <= this.i1 + nx * j; c++) {
        const f = foam[c]!
        if (f <= 0) continue
        const g = f - dt * (0.00002 + 0.03 * f)
        foam[c] = g > 0 ? g : 0
        if (g > 0) any = true
      }
    this.froth = any
    this.version++
  }
  get foaming(): boolean {
    return this.froth
  }
}

/** Smooth value noise, 0–1. */
export function noise(x: number, y: number, seed: number): number {
  const i = Math.floor(x)
  const j = Math.floor(y)
  const s = (t: number) => t * t * (3 - 2 * t)
  const fx = s(x - i)
  const fy = s(y - j)
  const r = (a: number, b: number) => {
    let n = (Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(seed, 1442695041)) | 0
    n = Math.imul(n ^ (n >>> 13), 1274126177)
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295
  }
  return (r(i, j) * (1 - fx) + r(i + 1, j) * fx) * (1 - fy) + (r(i, j + 1) * (1 - fx) + r(i + 1, j + 1) * fx) * fy
}
