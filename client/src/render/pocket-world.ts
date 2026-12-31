/**
 * What happens to a ball once it is potted, computed: a small 3D rigid-sphere solver of its own (no Three.js, no
 * animation curves). The game's simulation ends at the capture; from there every ball has a position, a velocity and
 * a spin here and falls under gravity against the pocket as it is built — over the rounded slate edge, between the
 * jaws, against the leather at the back, down the funnel — and against every other ball in there.
 *
 * Pool: it lands in the boot under the pocket, rattles, rolls out through its opening into the gully inside the cabinet
 * (one dimension: a run whose length depends on the pocket), comes out under the hood of the ball return and rolls down
 * the tray into the balls lying there. Snooker: it drops into the net onto the pile and stays.
 *
 * Fixed steps of `H`, so the result does not depend on the frame rate. Sim coordinates, `z` is the CENTRE's height
 * above the cloth. Only pictures and sounds come from here: nothing feeds back into the game.
 */
import type { Table, Vec2 } from '../../../shared/sim/index.ts'
import { trayEnds, troughFloor, troughFor, trayBuild, type Trough } from './ball-return.ts'
import { dropHole, farArc, insidePolygon, LINING_TOP, pocketBag, rayExit, tableSides, type P3 } from './table-geom.ts'

export type Zone = 'pocket' | 'gully' | 'tray'
/** What a ball knocked against (the sound's choice); `gully`: it sets off through the cabinet. */
export type KnockKind = 'leather' | 'boot' | 'net' | 'ball' | 'board' | 'gully'
export type Knock = { kind: KnockKind; speed: number }

export type Body = {
  id: number
  zone: Zone
  pocket: number
  p: P3
  v: P3
  w: P3
  /** Its centre has been over the hole: from then on it cannot come back onto the cloth. */
  over: boolean
  asleep: boolean
  /** Steps it has been nearly still. */
  calm: number
  age: number
  /** In the gully: metres still to roll to the tray, and its speed. */
  left: number
  speed: number
}

const G = 9.81
const H = 0.001
/** Most time one update may simulate (s): a longer frame is a jump the caller settles at once. */
const MAX_FRAME = 0.25
/** Radius of the cloth's fold over the slate edge (m), as built in table.ts. */
const WRAP = 0.004
/** The cloth falls towards the hole on the last centimetres (m/s²): a ball that creeps into the pocket still drops. */
const SHELF_PULL = 0.9
/** Contacts slower than this (m/s) do not bounce and are not heard. */
const SOFT = 0.07
const HEARD = 0.12
/** Below these a ball counts as still (m/s), for this many steps. */
const STILL = 0.005
const NET_STILL = 0.03
const STILL_STEPS = 140
/** The slope of the boot's floor towards its opening, and of the gully (rise per metre). */
export const BOOT_SLOPE = 0.05
const GULLY_PULL = 0.38
const GULLY_DRAG = 0.05
/** Speed kept round the gully's bend at the head end. */
const BEND = 0.78
/** The tray floor is a shallow trough across its width: it leads the balls to the middle (rise per metre off it). */
const TRAY_CAMBER = 1.6

type Surface = { e: number; mu: number; roll: number; kind: KnockKind }
const CLOTH: Surface = { e: 0.2, mu: 0.2, roll: 0, kind: 'leather' }
const LEATHER: Surface = { e: 0.34, mu: 0.32, roll: 0.02, kind: 'leather' }
const RUBBER: Surface = { e: 0.5, mu: 0.2, roll: 0, kind: 'leather' }
const BOOT: Surface = { e: 0.3, mu: 0.3, roll: 0.012, kind: 'boot' }
const NET: Surface = { e: 0.06, mu: 0.45, roll: 0.05, kind: 'net' }
const FELT: Surface = { e: 0.12, mu: 0.22, roll: 0.0042, kind: 'boot' }
const BOARD: Surface = { e: 0.42, mu: 0.2, roll: 0, kind: 'board' }

type Shape = {
  c: Vec2
  r: number
  hole: Vec2[]
  /** The cloth's edge in front of the hole (open polyline). */
  front: Vec2[]
  /** The jaws and the back of the pocket (open polyline), walls from the lining's top to the rail. */
  wall: Vec2[]
  /** Per wall piece: rubber (a jaw) or leather. */
  rubber: boolean[]
  /** Radius of the lining's top at `ANGLES` directions round `c`. */
  rim: Float64Array
}
const ANGLES = 96
/** Arc detail of the collision outlines: the same for every quality level, so every device computes the same fall. */
const ARC = 18

const dot = (a: P3, b: P3) => a.x * b.x + a.y * b.y + a.z * b.z
const speedOf = (v: P3) => Math.hypot(v.x, v.y, v.z)

/** Pool: the unit direction in which a ball leaves the boot of the pocket at `c` (along the cabinet to the head end). */
export function bootExit(c: Vec2, t: Table): Vec2 {
  // a head-end pocket: along the short side towards the return's entry
  if (c.x < -t.length / 4) return { x: 0, y: Math.sign(troughFor(t, t.R).entry.y - c.y) || 1 }
  return { x: -1, y: 0 }
}
/** Half the opening angle of the boot's doorway (rad): a little wider than the ball. */
export function doorHalf(r: number, R: number): number {
  return Math.asin(Math.min(0.95, (1.3 * R) / r))
}

let loose = false
/** Debug only (`&flatnet=1`, the e2e check's broken variant): balls in one pocket do not see each other. */
export function useLoosePockets(on: boolean): void {
  loose = on
}

export class PocketWorld {
  readonly bodies: Body[] = []
  private knocks: Knock[] = []
  private readonly shapes: Shape[]
  private readonly trough: Trough | null
  private readonly pool: boolean
  private readonly R: number
  /** The profile below the lining's top: (radius share of r, height), from the throat down. */
  private readonly bag: readonly (readonly [number, number])[]
  private readonly bottom: number
  private rest = 0

  constructor(private readonly table: Table) {
    this.pool = table.kind === 'pool'
    this.R = table.R
    this.trough = this.pool ? troughFor(table, table.R) : null
    const { bottom, bag } = pocketBag(table.kind)
    this.bottom = bottom
    this.bag = bag
    const sides = tableSides(table)
    this.shapes = table.pockets.map((pk, k) => {
      const hole = dropHole(table, sides, k, ARC)
      const before = sides.find((s) => s.endPocket === k)!
      const after = sides.find((s) => s.startPocket === k)!
      const back = farArc(pk.c, before.pts[3], after.pts[0], ARC)
      const tip1 = hole[ARC]!
      const front = [tip1, ...hole.slice(ARC + 1), hole[0]!]
      const wall = [before.pts[2], ...back, after.pts[1]]
      const outline = [...back, ...hole.slice(ARC + 1)]
      const rim = new Float64Array(ANGLES)
      for (let i = 0; i < ANGLES; i++) {
        const a = (i / ANGLES) * 2 * Math.PI
        const q = rayExit(pk.c, { x: Math.cos(a), y: Math.sin(a) }, outline)
        rim[i] = Math.hypot(q.x - pk.c.x, q.y - pk.c.y)
      }
      return { c: pk.c, r: pk.r, hole, front, wall, rubber: wall.slice(1).map((_, i) => i === 0 || i === wall.length - 2), rim }
    })
  }

  body(id: number): Body | undefined {
    return this.bodies.find((b) => b.id === id)
  }

  /** The balls lying or rolling in pocket `k` (snooker: its net). */
  inPocket(k: number): Body[] {
    return this.bodies.filter((b) => b.zone === 'pocket' && b.pocket === k)
  }

  /** A ball is potted: from its capture position (z = its bottom) with the velocity and spin it came in with. */
  drop(id: number, pocket: number, at: P3, v: P3, w: P3): Body {
    this.remove(id)
    const b: Body = {
      id, zone: 'pocket', pocket, p: { x: at.x, y: at.y, z: at.z + this.R }, v: { ...v }, w: { ...w },
      over: false, asleep: false, calm: 0, age: 0, left: 0, speed: 0,
    }
    this.bodies.push(b)
    return b
  }

  /** A ball lying still at `p` (its centre): a position loaded or skipped to. */
  lay(id: number, zone: Zone, pocket: number, p: P3): Body {
    this.remove(id)
    const b: Body = { id, zone, pocket, p: { ...p }, v: zero(), w: zero(), over: true, asleep: true, calm: STILL_STEPS, age: 0, left: 0, speed: 0 }
    this.bodies.push(b)
    return b
  }

  /** Takes a ball out; the ones that lay against it start to move. */
  remove(id: number): void {
    const i = this.bodies.findIndex((b) => b.id === id)
    if (i < 0) return
    const b = this.bodies[i]!
    this.bodies.splice(i, 1)
    for (const o of this.bodies) if (o.zone === b.zone && (b.zone === 'tray' || o.pocket === b.pocket)) wake(o)
  }

  clear(): void {
    this.bodies.length = 0
    this.knocks = []
    this.rest = 0
  }

  /** The same balls in the same motion (a quality level swap builds a new ball set). */
  copyFrom(o: PocketWorld): void {
    this.bodies.length = 0
    for (const b of o.bodies) this.bodies.push({ ...b, p: { ...b.p }, v: { ...b.v }, w: { ...b.w } })
    this.rest = o.rest
  }

  /** The knocks since the last call. */
  takeKnocks(): Knock[] {
    const k = this.knocks
    this.knocks = []
    return k
  }

  /** The summed speed of the balls rolling through the gully inside the cabinet (its rumble). */
  gullySpeed(): number {
    let s = 0
    for (const b of this.bodies) if (b.zone === 'gully') s += b.speed
    return s
  }
  /** The summed speed of the balls rolling in the tray. */
  traySpeed(): number {
    let s = 0
    for (const b of this.bodies) if (b.zone === 'tray' && !b.asleep) s += Math.abs(b.v.y)
    return s
  }

  get moving(): boolean {
    return this.bodies.some((b) => !b.asleep)
  }

  /** Everything comes to rest at once (a skipped playback, reduced motion): pool in a row in the tray, snooker in the net. */
  settle(place: (b: Body, n: number) => P3 | null): void {
    // pool: who is furthest on lies first
    const rank = (b: Body) => (b.zone === 'tray' ? -b.p.y : b.zone === 'gully' ? 10 + b.left : 100 - b.age)
    const order = this.pool ? [...this.bodies].sort((a, b) => rank(a) - rank(b)) : this.bodies
    const count: number[] = []
    const out: Body[] = []
    for (const b of order) {
      const k = this.pool ? 0 : b.pocket
      const n = (count[k] = (count[k] ?? -1) + 1)
      const p = place(b, n)
      if (p) out.push({ ...b, zone: this.pool ? 'tray' : 'pocket', p, v: zero(), w: zero(), over: true, asleep: true, calm: STILL_STEPS })
    }
    this.bodies.splice(0, this.bodies.length, ...out)
    this.knocks = []
  }

  step(dt: number): void {
    if (!this.moving) {
      this.rest = 0
      return
    }
    this.rest += Math.min(MAX_FRAME, Math.max(0, dt))
    while (this.rest >= H) {
      this.rest -= H
      this.tick()
    }
  }

  private tick(): void {
    const bs = this.bodies
    for (const b of bs) {
      if (b.asleep) continue
      b.age += H
      if (b.zone === 'gully') continue
      b.v.z -= G * H
      b.p.x += b.v.x * H
      b.p.y += b.v.y * H
      b.p.z += b.v.z * H
    }
    this.gully()
    for (let it = 0; it < 3; it++) {
      for (let i = 0; i < bs.length; i++) {
        const a = bs[i]!
        if (a.zone === 'gully') continue
        for (let j = i + 1; j < bs.length; j++) {
          const b = bs[j]!
          if (b.zone !== a.zone || (loose && a.zone === 'pocket') || (a.asleep && b.asleep) || (a.zone === 'pocket' && a.pocket !== b.pocket)) continue
          this.pair(a, b)
        }
      }
      for (const b of bs) {
        if (b.asleep || b.zone === 'gully') continue
        if (b.zone === 'pocket') this.pocket(b, it === 0)
        else this.tray(b, it === 0)
      }
    }
    for (const b of bs) {
      if (b.asleep || b.zone === 'gully') continue
      // (a net gives: what lies in it settles sooner)
      const still = this.pool ? STILL : b.age > 3.5 ? NET_STILL * 4 : NET_STILL
      if (speedOf(b.v) < still && speedOf(b.w) * this.R < still * 1.5) b.calm++
      else b.calm = 0
      // (a pool ball in the boot never stays: its floor leads it out)
      if (b.calm >= STILL_STEPS && !(this.pool && b.zone === 'pocket')) {
        b.asleep = true
        b.v = zero()
        b.w = zero()
      }
    }
  }

  // --- contacts ------------------------------------------------------------------------------------------------

  /** Contact of `b` with something fixed: outward normal `n`, overlap `d` (> 0). Impulses per unit mass. */
  private touch(b: Body, nx: number, ny: number, nz: number, d: number, s: Surface): void {
    const R = this.R
    b.p.x += nx * d
    b.p.y += ny * d
    b.p.z += nz * d
    const vn = b.v.x * nx + b.v.y * ny + b.v.z * nz
    if (vn >= 0) return
    const hit = -vn
    // leather and boards swallow a hard knock relatively more
    const e = hit > SOFT ? s.e / (1 + hit * 0.12) : 0
    const jn = (1 + e) * hit
    b.v.x += jn * nx
    b.v.y += jn * ny
    b.v.z += jn * nz
    if (hit > HEARD) this.knocks.push({ kind: s.kind, speed: hit })
    // friction at the contact point (r = −R·n): slip u = v + w × r
    const rx = -R * nx
    const ry = -R * ny
    const rz = -R * nz
    let ux = b.v.x + (b.w.y * rz - b.w.z * ry)
    let uy = b.v.y + (b.w.z * rx - b.w.x * rz)
    let uz = b.v.z + (b.w.x * ry - b.w.y * rx)
    const un = ux * nx + uy * ny + uz * nz
    ux -= un * nx
    uy -= un * ny
    uz -= un * nz
    const u = Math.hypot(ux, uy, uz)
    if (u > 1e-9) {
      const j = Math.min(s.mu * jn, (2 / 7) * u) / u
      const jx = -j * ux
      const jy = -j * uy
      const jz = -j * uz
      b.v.x += jx
      b.v.y += jy
      b.v.z += jz
      const k = 5 / (2 * R * R)
      b.w.x += k * (ry * jz - rz * jy)
      b.w.y += k * (rz * jx - rx * jz)
      b.w.z += k * (rx * jy - ry * jx)
    }
    // rolling resistance and the spin about the contact normal wear off with the load
    if (s.roll > 0) {
      const f = s.roll * jn
      const vt = Math.hypot(b.v.x, b.v.y, b.v.z)
      if (vt > 1e-9) {
        const k = Math.max(0, 1 - f / vt)
        b.v.x *= k
        b.v.y *= k
        b.v.z *= k
        b.w.x *= k
        b.w.y *= k
        b.w.z *= k
      }
      const wn = b.w.x * nx + b.w.y * ny + b.w.z * nz
      const dw = Math.sign(wn) * Math.min(Math.abs(wn), (4 * f) / R)
      b.w.x -= dw * nx
      b.w.y -= dw * ny
      b.w.z -= dw * nz
    }
  }

  private pair(a: Body, b: Body): void {
    const R = this.R
    let nx = a.p.x - b.p.x
    let ny = a.p.y - b.p.y
    let nz = a.p.z - b.p.z
    const l2 = nx * nx + ny * ny + nz * nz
    if (l2 >= 4 * R * R) return
    const l = Math.sqrt(l2)
    if (l < 1e-9) {
      nx = 0
      ny = 0
      nz = 1
    } else {
      nx /= l
      ny /= l
      nz /= l
    }
    const d = 2 * R - l
    const vx = a.v.x - b.v.x
    const vy = a.v.y - b.v.y
    const vz = a.v.z - b.v.z
    const vn = vx * nx + vy * ny + vz * nz
    // a sleeping ball carries what lies on it and wakes when it is pushed
    if (a.asleep || b.asleep) {
      const s = a.asleep ? a : b
      if (-vn > 0.03) wake(s)
      else {
        const o = a.asleep ? b : a
        const k = a.asleep ? -1 : 1
        o.p.x += k * nx * d
        o.p.y += k * ny * d
        o.p.z += k * nz * d
        if (vn < 0) {
          o.v.x -= k * vn * nx
          o.v.y -= k * vn * ny
          o.v.z -= k * vn * nz
        }
        return
      }
    }
    a.p.x += (nx * d) / 2
    a.p.y += (ny * d) / 2
    a.p.z += (nz * d) / 2
    b.p.x -= (nx * d) / 2
    b.p.y -= (ny * d) / 2
    b.p.z -= (nz * d) / 2
    if (vn >= 0) return
    const hit = -vn
    if (hit > HEARD) this.knocks.push({ kind: 'ball', speed: hit })
    const j = ((1 + (hit > SOFT ? 0.92 : 0)) * hit) / 2
    a.v.x += j * nx
    a.v.y += j * ny
    a.v.z += j * nz
    b.v.x -= j * nx
    b.v.y -= j * ny
    b.v.z -= j * nz
    // friction between the two skins: slip = Δv − R (w_a + w_b) × n
    const wx = a.w.x + b.w.x
    const wy = a.w.y + b.w.y
    const wz = a.w.z + b.w.z
    let ux = vx - R * (wy * nz - wz * ny)
    let uy = vy - R * (wz * nx - wx * nz)
    let uz = vz - R * (wx * ny - wy * nx)
    const un = ux * nx + uy * ny + uz * nz
    ux -= un * nx
    uy -= un * ny
    uz -= un * nz
    const u = Math.hypot(ux, uy, uz)
    if (u < 1e-9) return
    const jt = Math.min(0.06 * j, u / 7) / u
    const jx = -jt * ux
    const jy = -jt * uy
    const jz = -jt * uz
    a.v.x += jx
    a.v.y += jy
    a.v.z += jz
    b.v.x -= jx
    b.v.y -= jy
    b.v.z -= jz
    const k = 5 / (2 * R)
    // r_a = −R n, r_b = +R n; the impulse on b is −J: both get the same torque −R n × J
    const tx = -k * (ny * jz - nz * jy)
    const ty = -k * (nz * jx - nx * jz)
    const tz = -k * (nx * jy - ny * jx)
    a.w.x += tx
    a.w.y += ty
    a.w.z += tz
    b.w.x += tx
    b.w.y += ty
    b.w.z += tz
  }

  // --- in the pocket ---------------------------------------------------------------------------------------------

  private pocket(b: Body, first: boolean): void {
    const s = this.shapes[b.pocket]!
    const R = this.R
    const dx = b.p.x - s.c.x
    const dy = b.p.y - s.c.y
    const over = insidePolygon(b.p, s.hole)
    if (over) b.over = true

    if (b.p.z > LINING_TOP - R) {
      // the front: cloth, then its fold over the slate edge
      if (!over && !b.over) {
        if (first) {
          // the last bit of cloth falls away towards the hole; nothing captured rolls back out
          const l = Math.hypot(dx, dy)
          if (l > 1e-6) {
            const out = (b.v.x * dx + b.v.y * dy) / l
            const want = -SHELF_PULL * H - Math.max(0, out + 0.02)
            b.v.x += (want * dx) / l
            b.v.y += (want * dy) / l
          }
        }
        if (b.p.z < R) this.touch(b, 0, 0, 1, R - b.p.z, CLOTH)
      } else this.edge(b, s, over)
      // the jaws and the back
      for (let i = 0; i + 1 < s.wall.length; i++) {
        const p = s.wall[i]!
        const q = s.wall[i + 1]!
        const ex = q.x - p.x
        const ey = q.y - p.y
        const k = Math.max(0, Math.min(1, ((b.p.x - p.x) * ex + (b.p.y - p.y) * ey) / (ex * ex + ey * ey || 1)))
        const wx = b.p.x - (p.x + ex * k)
        const wy = b.p.y - (p.y + ey * k)
        const wz = b.p.z - Math.max(LINING_TOP, Math.min(this.table.railH, b.p.z))
        const l = Math.hypot(wx, wy, wz)
        if (l < R && l > 1e-9) this.touch(b, wx / l, wy / l, wz / l, R - l, s.rubber[i] ? RUBBER : LEATHER)
      }
      // it cannot leave upwards over the rail
      if (b.p.z > 2.2 * R && b.v.z > 0) b.v.z = 0
    }
    if (b.p.z - R < LINING_TOP) this.below(b, s)
  }

  /** The fold of the cloth over the slate edge in front of the hole; `over` = the centre is above the hole now. */
  private edge(b: Body, s: Shape, over: boolean): void {
    const R = this.R
    let best = Infinity
    let qx = 0
    let qy = 0
    for (let i = 0; i + 1 < s.front.length; i++) {
      const p = s.front[i]!
      const q = s.front[i + 1]!
      const ex = q.x - p.x
      const ey = q.y - p.y
      const k = Math.max(0, Math.min(1, ((b.p.x - p.x) * ex + (b.p.y - p.y) * ey) / (ex * ex + ey * ey || 1)))
      const x = p.x + ex * k
      const y = p.y + ey * k
      const d = Math.hypot(b.p.x - x, b.p.y - y)
      if (d < best) {
        best = d
        qx = x
        qy = y
      }
    }
    let wx = b.p.x - qx
    let wy = b.p.y - qy
    if (!over) {
      // it was over the hole and comes back over the edge (a hard rebound off the leather): held at the edge
      const l = Math.hypot(wx, wy) || 1
      const nx = -wx / l
      const ny = -wy / l
      const out = b.v.x * nx + b.v.y * ny
      if (out < 0) {
        b.v.x -= 1.1 * out * nx
        b.v.y -= 1.1 * out * ny
      }
      b.p.x = qx + nx * 1e-5
      b.p.y = qy + ny * 1e-5
      wx = nx * 1e-5
      wy = ny * 1e-5
    }
    const wz = b.p.z - Math.max(LINING_TOP, Math.min(-WRAP, b.p.z))
    const l = Math.hypot(wx, wy, wz)
    const reach = R + WRAP
    if (l < reach && l > 1e-9) this.touch(b, wx / l, wy / l, wz / l, reach - l, CLOTH)
  }

  /** Below the lining's top: the leather funnel, then the boot (pool) or the net (snooker). */
  private below(b: Body, s: Shape): void {
    const R = this.R
    const dx = b.p.x - s.c.x
    const dy = b.p.y - s.c.y
    const l = Math.hypot(dx, dy)
    const ux = l > 1e-9 ? dx / l : 1
    const uy = l > 1e-9 ? dy / l : 0
    const f = ((Math.atan2(uy, ux) / (2 * Math.PI) + 1) % 1) * ANGLES
    const i0 = Math.floor(f) % ANGLES
    const rim = s.rim[i0]! + (s.rim[(i0 + 1) % ANGLES]! - s.rim[i0]!) * (f - Math.floor(f))
    let door = false
    if (this.pool) {
      // the boot: a floor falling towards its opening; no wall there
      const ex = bootExit(s.c, this.table)
      const along = dx * ex.x + dy * ex.y
      const side = -dx * ex.y + dy * ex.x
      const n = Math.hypot(1, BOOT_SLOPE)
      const zf = bootFloor(along)
      const d = R - (b.p.z - zf) / n
      if (d > 0) this.touch(b, (BOOT_SLOPE * ex.x) / n, (BOOT_SLOPE * ex.y) / n, 1 / n, d, BOOT)
      door = b.p.z - R < this.bottom - 0.02 && along > 0 && Math.abs(side) < 1.3 * R
      if (door && l > s.r - R) {
        // in the doorway: its cheeks lead it into the gully
        const lim = 0.3 * R
        if (Math.abs(side) > lim) {
          const sg = Math.sign(side)
          this.touch(b, sg * ex.y, -sg * ex.x, 0, Math.min(0.002, Math.abs(side) - lim), BOOT)
        }
      }
      if ((door && along > s.r + R) || b.age > 4) {
        this.enterGully(b, s, Math.max(0.12, b.v.x * ex.x + b.v.y * ex.y))
        return
      }
    }
    // the profile in the half-plane through the ball's centre
    const mid = rim + (s.r - rim) * 0.65
    let ax = rim
    let az = LINING_TOP
    const N = this.bag.length + 2
    for (let i = 0; i < N; i++) {
      const bx = i === 0 ? mid : i === 1 ? s.r : this.bag[i - 2]![0] * s.r
      const bz = i === 0 ? (this.bottom + LINING_TOP) / 2 - 0.007 : i === 1 ? this.bottom : this.bag[i - 2]![1]
      const wall = i < 2 ? LEATHER : this.pool ? BOOT : NET
      const skip = this.pool && ((door && i >= 2) || i >= 4) // the doorway; the boot has its own floor
      if (!skip) {
        const ex = bx - ax
        const ez = bz - az
        const k = Math.max(0, Math.min(1, ((l - ax) * ex + (b.p.z - az) * ez) / (ex * ex + ez * ez || 1)))
        const wr = l - (ax + ex * k)
        const wz = b.p.z - (az + ez * k)
        const d = Math.hypot(wr, wz)
        if (d < R && d > 1e-9) this.touch(b, (wr / d) * ux, (wr / d) * uy, wz / d, R - d, wall)
      }
      ax = bx
      az = bz
    }
  }

  // --- inside the cabinet ----------------------------------------------------------------------------------------

  private enterGully(b: Body, s: Shape, speed: number): void {
    const e = this.trough!.entry
    const head = Math.abs(e.y - s.c.y)
    b.zone = 'gully'
    b.speed = speed
    b.left = s.c.x < -this.table.length / 4 ? head : s.c.x + this.table.length / 2 + head
    this.knocks.push({ kind: 'gully', speed })
  }

  /** One dimension: down the gully, round the bend at the head end, never through the ball ahead, into the tray. */
  private gully(): void {
    let any = false
    for (const b of this.bodies) {
      if (b.zone !== 'gully') continue
      any = true
      b.speed = Math.max(0.05, b.speed + (GULLY_PULL - GULLY_DRAG * (1 + b.speed)) * H)
      const before = b.left
      b.left -= b.speed * H
      const s = this.shapes[b.pocket]!
      const bend = Math.abs(this.trough!.entry.y - s.c.y)
      if (s.c.x > -this.table.length / 4 && before > bend && b.left <= bend) {
        this.knocks.push({ kind: 'boot', speed: b.speed * 0.5 })
        b.speed *= BEND
      }
    }
    if (!any) return
    const D = 2 * this.R
    const side = (b: Body) => Math.sign(this.shapes[b.pocket]!.c.y)
    const shared = (b: Body) => b.left <= Math.abs(this.trough!.entry.y - this.shapes[b.pocket]!.c.y)
    for (const a of this.bodies)
      for (const b of this.bodies) {
        // `a` runs ahead of `b`
        if (a === b || a.zone !== 'gully' || b.zone !== 'gully' || side(a) !== side(b)) continue
        if (shared(a) !== shared(b) && Math.abs(a.left - b.left) > D) continue
        const gap = b.left - a.left
        if (gap < 0 || (gap === 0 && a.age <= b.age) || gap >= D) continue
        b.left = a.left + D
        if (b.speed > a.speed) {
          this.knocks.push({ kind: 'ball', speed: (b.speed - a.speed) * 0.6 })
          const m = (a.speed + b.speed) / 2
          const d = ((b.speed - a.speed) / 2) * 0.9
          a.speed = m + d
          b.speed = m - d
        }
      }
    const e = this.trough!.entry
    for (const b of this.bodies) {
      if (b.zone !== 'gully' || b.left > 0) continue
      // the entry is taken: it waits behind
      let free = true
      for (const o of this.bodies) if (o.zone === 'tray' && o.p.y - e.y < D) free = false
      if (!free) {
        b.left = 0
        b.speed = 0.05
        continue
      }
      b.zone = 'tray'
      // it comes round the last bend leaning on the outer wall: how far depends on its speed
      const lean = Math.min(0.28 * this.R, 0.006 * b.speed + 0.002) * side(b)
      b.p = { x: e.x + lean, y: e.y, z: e.z + this.R + 0.0005 }
      b.v = { x: -0.22 * b.speed * side(b), y: b.speed, z: 0 }
      b.w = { x: -b.speed / this.R, y: 0, z: 0 }
      b.calm = 0
    }
  }

  // --- the tray --------------------------------------------------------------------------------------------------

  private tray(b: Body, first: boolean): void {
    const tr = this.trough!
    const R = this.R
    const e = tr.entry
    const end = tr.slots[0]!
    const slope = (e.z - end.z) / (end.y - e.y)
    const o = b.p.x - end.x
    // floor: falls along +y, rises gently to both walls
    const nx = -TRAY_CAMBER * 2 * o
    const l = Math.hypot(nx, slope, 1)
    const zf = troughFloor(tr, b.p.y)
    const d = R - (b.p.z - zf)
    if (d > -2e-5) this.touch(b, nx / l, slope / l, 1 / l, Math.max(0, d), FELT)
    if (first && b.p.z - zf < R * 0.5) b.p.z = zf + R
    const half = trayBuild(R).half
    if (Math.abs(o) > half - R) {
      const s = Math.sign(o)
      this.touch(b, -s, 0, 0, Math.abs(o) - (half - R), BOARD)
    }
    const { farIn, backIn } = trayEnds(tr, R)
    if (b.p.y > farIn - R) this.touch(b, 0, -1, 0, b.p.y - (farIn - R), BOARD)
    if (b.p.y < backIn + R) this.touch(b, 0, 1, 0, backIn + R - b.p.y, BOARD)
  }
}

const zero = (): P3 => ({ x: 0, y: 0, z: 0 })
function wake(b: Body): void {
  b.asleep = false
  b.calm = 0
}

/** Height of the boot's floor at `along` metres from the pocket's axis towards its opening (pool). */
export function bootFloor(along: number): number {
  const { bag } = pocketBag('pool')
  return bag[bag.length - 1]![1] - BOOT_SLOPE * along
}

/** Energy per unit mass of a ball: translation, spin and height. */
export const energy = (b: Body, R: number): number => 0.5 * dot(b.v, b.v) + 0.2 * R * R * dot(b.w, b.w) + G * b.p.z
