/**
 * The pint on the tavern table's rail (easter egg), computed: the glass is a rigid body, the beer in it a volume with
 * a level surface. Nothing is scripted — the cue pushes the glass where it touches it, the glass rocks on its foot or
 * goes over, beer runs out as soon as the surface reaches the rim, and what goes over the edge falls to the floor and
 * breaks. Three space (y up), metres; no rendering here (see pint.ts). It never touches the game.
 */
import * as THREE from 'three'
import type { Table } from '../../../shared/sim/index.ts'
import { tableDims } from './table-geom.ts'

const V3 = THREE.Vector3
const G = 9.81
const H = 0.002
const MAX_FRAME = 0.1

/** The glass: outer radii at foot and rim, height, the beer's space inside (from `inside` above the foot). */
export const PINT = { foot: 0.0258, rim: 0.0358, height: 0.132, inside: 0.015, wall: 0.0024, coaster: 0.0024, x: -0.5, mass: 0.36 } as const
/** Beer in a fresh glass (m³) and the densities that matter. */
const FULL = 1.75e-4
const BEER = 1010
/** A full glass runs out in so many drops. */
const DROPS = 340
/** From this impact on the floor (m/s) the glass breaks. */
const BREAK_AT = 1.4

export type PintEvent = { kind: 'touch' | 'knock' | 'spill' | 'smash'; speed: number }
/** The cue as a rod in three space: tip, unit axis to the butt, length, radius at both ends. */
export type CueRod = { tip: THREE.Vector3; axis: THREE.Vector3; length: number; r0: number; r1: number }
/** A bit of beer in the air, or (`wet`) where it landed. */
export type Drop = { p: THREE.Vector3; v: THREE.Vector3; r: number; alive: boolean }
export type Splat = { p: THREE.Vector3; r: number; turn: number; floor: boolean }
export type Shard = { p: THREE.Vector3; q: THREE.Quaternion; v: THREE.Vector3; w: THREE.Vector3; size: number; shape: number; still: boolean }

/** Radius of the glass's outside / of the beer's space at `y` above the foot. */
export const outer = (y: number) => PINT.foot + ((PINT.rim - PINT.foot) * y) / PINT.height
export const inner = (y: number) => outer(y) - PINT.wall

/** A rigid turned piece: its hull as points round its own y axis (relative to its centre of mass). */
class Rigid {
  readonly p = new V3()
  readonly q = new THREE.Quaternion()
  readonly v = new V3()
  readonly w = new V3()
  readonly pts: THREE.Vector3[] = []
  asleep = true
  calm = 0
  constructor(public mass: number, public across: number, public along: number, rings: readonly (readonly [number, number])[], n: number) {
    for (const [r, y] of rings) for (let k = 0; k < n; k++) {
      const a = (2 * Math.PI * k) / n
      this.pts.push(new V3(r * Math.cos(a), y, r * Math.sin(a)))
    }
  }

  /** I⁻¹·t in the world frame (`across` / `along` = moments of inertia about any cross axis / the own axis). */
  private readonly ax = new V3()
  invI(t: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    this.ax.set(0, 1, 0).applyQuaternion(this.q)
    const a = t.dot(this.ax)
    return out.copy(t).addScaledVector(this.ax, -a).divideScalar(this.across).addScaledVector(this.ax, a / this.along)
  }

  velocityAt(r: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.w).cross(r).add(this.v)
  }

  push(j: THREE.Vector3, r: THREE.Vector3): void {
    this.v.addScaledVector(j, 1 / this.mass)
    T1.copy(r).cross(j)
    this.w.add(this.invI(T1, T2))
  }

  /** 1 / effective mass at `r` along `n`. */
  private k(r: THREE.Vector3, n: THREE.Vector3): number {
    T1.copy(r).cross(n)
    this.invI(T1, T2)
    T2.cross(r)
    return 1 / this.mass + T2.dot(n)
  }

  /**
   * One contact at `r` (from the centre of mass) with outward normal `n`, against something moving at `u`. Returns the
   * speed it was hit with.
   */
  contact(r: THREE.Vector3, n: THREE.Vector3, u: THREE.Vector3 | null, e: number, mu: number): number {
    this.velocityAt(r, C1)
    if (u) C1.sub(u)
    const vn = C1.dot(n)
    if (vn >= 0) return 0
    const jn = (-(1 + (vn < -0.15 ? e : 0)) * vn) / this.k(r, n)
    this.push(C2.copy(n).multiplyScalar(jn), r)
    this.velocityAt(r, C1)
    if (u) C1.sub(u)
    C1.addScaledVector(n, -C1.dot(n))
    const s = C1.length()
    if (s > 1e-6) {
      C1.divideScalar(s)
      const jt = Math.min(mu * jn, s / this.k(r, C1))
      this.push(C2.copy(C1).multiplyScalar(-jt), r)
    }
    return -vn
  }

  move(h: number): void {
    this.p.addScaledVector(this.v, h)
    const a = this.w.length() * h
    if (a > 1e-9) this.q.premultiply(Q1.setFromAxisAngle(T1.copy(this.w).normalize(), a)).normalize()
  }
}
const T1 = new V3()
const T2 = new V3()
const C1 = new V3()
const C2 = new V3()
const Q1 = new THREE.Quaternion()
const UP = new V3(0, 1, 0)
const N = new V3()
const RR = new V3()

/** Deterministic noise: the glass breaks the same way for the same fall. */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
}

export type Phase = 'standing' | 'loose' | 'broken'

export class PintWorld {
  phase: Phase = 'standing'
  glass!: Rigid
  /** Height of the centre of mass above the foot. */
  readonly com = 0.056
  /** After the break: the heavy foot of the glass. */
  readonly foot: Rigid
  shards: Shard[] = []
  readonly drops: Drop[] = []
  readonly splats: Splat[] = []
  /** The puddle on the floor: its middle and how much beer is in it (m³). */
  readonly puddle = { p: new V3(), volume: 0 }
  volume = FULL
  /** What is left of the head, 0–1. */
  foam = 1
  /** The surface's lean against the horizontal (x, z), swinging: the slosh. */
  readonly lean = { x: 0, z: 0, vx: 0, vz: 0 }
  /** The surface normal in the glass's own frame and its constant: y·n = level (see `surfaceHeight`). */
  readonly level = { n: new V3(0, 1, 0), c: 0 }
  /** Counts everything that changes the picture for good (a refill): views rebuild their static parts on it. */
  served = 0

  private events: PintEvent[] = []
  private rest = 0
  private readonly rnd = lcg(20261)
  private readonly prev: { tip: THREE.Vector3; axis: THREE.Vector3 } = { tip: new V3(), axis: new V3() }
  private hadCue = false
  /** The cue appeared where the glass stands: it does not count as touching until it has been clear of it. */
  private ghost = false
  private touching = 0
  private spilled = 0
  private readonly vLast = new V3()
  private readonly railY: number
  private readonly railZ: number
  /** The rail's outer edge and its inner limit, three z (the far rail: outward is −z). */
  private readonly outZ: number
  private readonly inZ: number
  readonly floorY: number

  constructor(table: Table) {
    const d = tableDims(table)
    this.railY = table.railH
    this.railZ = -(table.width / 2 + (d.cushion + d.rail - d.edge) / 2)
    this.outZ = -(table.width / 2 + d.rail)
    this.inZ = -(table.width / 2 + 0.006)
    this.floorY = d.floor
    const f = 0.02
    this.foot = new Rigid(0.12, 0.12 * (0.026 * 0.026 / 4 + f * f / 12), 0.12 * 0.026 * 0.026 / 2, [[0.0255, -f / 2], [0.0268, f / 2]], 10)
    this.serve()
  }

  /** A fresh pint on its coaster. */
  serve(): void {
    const m = PINT.mass + FULL * BEER
    const r = 0.03
    // (the beer turns only partly with the glass)
    this.glass = new Rigid(m, m * (r * r / 4 + PINT.height ** 2 / 12), m * r * r * 0.62,
      [0, 0.33, 0.67, 1].map((k) => [outer(k * PINT.height), k * PINT.height - this.com] as const), 28)
    this.glass.p.set(PINT.x, this.railY + PINT.coaster + this.com, this.railZ)
    this.phase = 'standing'
    this.shards = []
    this.drops.length = 0
    this.splats.length = 0
    this.puddle.volume = 0
    this.volume = FULL
    this.foam = 1
    Object.assign(this.lean, { x: 0, z: 0, vx: 0, vz: 0 })
    this.spilled = 0
    this.onRail = 0
    this.runX = null
    this.ghost = true
    this.events = []
    this.served++
    this.findLevel()
  }

  takeEvents(): PintEvent[] {
    const e = this.events
    this.events = []
    return e
  }

  /** The table shook (a stroke): the beer swings a little. */
  shake(strength: number): void {
    const a = this.rnd() * 2 * Math.PI
    this.lean.vx += Math.cos(a) * strength
    this.lean.vz += Math.sin(a) * strength
  }

  get busy(): boolean {
    return (this.phase !== 'broken' && !this.glass.asleep) || this.drops.some((d) => d.alive) || this.onRail >= (FULL / DROPS) * 44 || this.shards.some((s) => !s.still) || (this.phase === 'broken' && !this.foot.asleep)
  }

  update(dt: number, cue: CueRod | null): void {
    this.rest += Math.min(MAX_FRAME, Math.max(0, dt))
    const steps = Math.floor(this.rest / H)
    this.rest -= steps * H
    // the cue's way over this frame; a jump (another player's turn, a new position) is no push
    let from: { tip: THREE.Vector3; axis: THREE.Vector3 } | null = null
    if (cue) {
      const jump = !this.hadCue || this.prev.tip.distanceTo(cue.tip) > 0.45 || this.prev.axis.dot(cue.axis) < 0.8
      if (jump) this.ghost = true
      else from = { tip: this.prev.tip.clone(), axis: this.prev.axis.clone() }
    }
    if (steps > 0) {
      for (let i = 0; i < steps; i++) {
        const k = (i + 1) / steps
        if (cue && this.phase !== 'broken') {
          const tip = from ? A1.copy(from.tip).lerp(cue.tip, k) : A1.copy(cue.tip)
          const axis = from ? A2.copy(from.axis).lerp(cue.axis, k).normalize() : A2.copy(cue.axis)
          this.cue(cue, tip, axis, from, cue, steps * H)
        }
        this.tick()
      }
      if (cue) {
        this.prev.tip.copy(cue.tip)
        this.prev.axis.copy(cue.axis)
      }
      this.hadCue = cue !== null
      this.beer(steps * H)
    }
  }

  // --- the glass -------------------------------------------------------------------------------------------------

  private cue(c: CueRod, tip: THREE.Vector3, axis: THREE.Vector3, from: { tip: THREE.Vector3; axis: THREE.Vector3 } | null, to: CueRod, dt: number): void {
    const g = this.glass
    // nearest points of the cue's line and the glass's axis
    const up = B1.copy(UP).applyQuaternion(g.q)
    const foot = B2.copy(g.p).addScaledVector(up, -this.com)
    const w = B3.copy(tip).sub(foot)
    const b = axis.dot(up)
    const d = axis.dot(w)
    const e = up.dot(w)
    const den = 1 - b * b
    let s = den > 1e-6 ? (b * e - d) / den : 0
    s = Math.max(0, Math.min(c.length, s))
    let y = Math.max(0, Math.min(PINT.height, e + b * s))
    s = Math.max(0, Math.min(c.length, b * y - d))
    y = Math.max(0, Math.min(PINT.height, e + b * s))
    const on = B4.copy(tip).addScaledVector(axis, s)
    const at = B5.copy(foot).addScaledVector(up, y)
    N.copy(at).sub(on)
    const dist = N.length()
    const reach = c.r0 + ((c.r1 - c.r0) * s) / c.length + outer(y)
    if (dist >= reach || dist < 1e-6) {
      if (dist > reach + 0.004) this.ghost = false
      this.touching = Math.max(0, this.touching - H)
      return
    }
    if (this.ghost) return
    N.divideScalar(dist)
    // the push comes from the side, never through the glass's own axis
    RR.copy(at).addScaledVector(N, -outer(y)).sub(g.p)
    const u = B6.set(0, 0, 0)
    if (from && dt > 0) {
      u.copy(to.tip).addScaledVector(to.axis, s).sub(B7.copy(from.tip).addScaledVector(from.axis, s)).divideScalar(dt)
      if (u.length() > 3) u.setLength(3)
    }
    const hit = g.contact(RR, N, u, 0.2, 0.22)
    g.p.addScaledVector(N, Math.min(0.004, reach - dist))
    if (this.touching <= 0 && hit > 0.02) this.events.push({ kind: 'touch', speed: hit })
    this.touching = 0.35
    if (hit > 0.008) this.wake()
  }

  private wake(): void {
    this.glass.asleep = false
    this.glass.calm = 0
    if (this.phase === 'standing') this.phase = 'loose'
  }

  private tick(): void {
    if (this.phase !== 'broken') {
      const g = this.glass
      if (!g.asleep) {
        g.v.y -= G * H
        const up = B1.copy(UP).applyQuaternion(g.q)
        // an old rail, worn round towards its outer edge: what rolls on it ends up on the floor, not on the cloth
        if (up.y < 0.7 && g.p.y > this.railY) g.v.z -= 1.25 * H
        g.move(H)
        const hit = this.collide(g, up.y > 0.9)
        if (hit.floor > BREAK_AT) {
          this.smash(hit.floor)
          return
        }
        if (hit.other > 0.35) this.events.push({ kind: 'knock', speed: hit.other })
        g.w.multiplyScalar(1 - 0.9 * H)
        if (g.v.length() < 0.012 && g.w.length() < 0.25) g.calm++
        else g.calm = 0
        if (g.calm > 120) {
          g.asleep = true
          g.v.set(0, 0, 0)
          g.w.set(0, 0, 0)
          if (B1.copy(UP).applyQuaternion(g.q).y > 0.999) this.phase = 'standing'
        }
      }
    } else if (!this.foot.asleep) {
      const f = this.foot
      f.v.y -= G * H
      f.move(H)
      const hit = this.collide(f, false)
      if (Math.max(hit.floor, hit.other) > 0.5) this.events.push({ kind: 'knock', speed: Math.max(hit.floor, hit.other) * 0.6 })
      f.w.multiplyScalar(1 - 2.5 * H)
      if (f.v.length() < 0.03 && f.w.length() < 0.6) f.calm++
      else f.calm = 0
      if (f.calm > 100) f.asleep = true
    }
    this.fly()
    for (const s of this.shards) if (!s.still) this.shard(s)
  }

  /** The hull of `g` against rail, cabinet and floor; returns the hardest hits. */
  private collide(g: Rigid, upright: boolean): { floor: number; other: number } {
    let floor = 0
    let other = 0
    let px = 0
    let py = 0
    let pz = 0
    for (let it = 0; it < 3; it++)
      for (const local of g.pts) {
        RR.copy(local).applyQuaternion(g.q)
        const x = g.p.x + RR.x
        const y = g.p.y + RR.y
        const z = g.p.z + RR.z
        let pen = 0
        let isFloor = false
        // the coaster lifts the standing glass
        const top = this.railY + (upright && Math.abs(x - PINT.x) < 0.041 && Math.abs(z - this.railZ) < 0.041 ? PINT.coaster : 0)
        if (y < this.floorY) {
          pen = this.floorY - y
          N.set(0, 1, 0)
          isFloor = true
        } else if (z > this.outZ && y < top) {
          const over = top - y
          const side = z - this.outZ
          if (over < side || over < 0.004) {
            pen = over
            N.set(0, 1, 0)
          } else {
            pen = side
            N.set(0, 0, -1)
          }
        }
        if (pen > 0) {
          // (a standing glass sticks to its coaster and to the old varnish: pushed low down it goes over rather than sliding)
          const hit = g.contact(RR, N, null, isFloor ? 0.25 : 0.3, upright ? 1 : 0.32)
          if (it === 0) {
            if (isFloor) floor = Math.max(floor, hit)
            else other = Math.max(other, hit)
            px = Math.abs(N.x * pen) > Math.abs(px) ? N.x * pen : px
            py = Math.abs(N.y * pen) > Math.abs(py) ? N.y * pen : py
            pz = Math.abs(N.z * pen) > Math.abs(pz) ? N.z * pen : pz
          }
        }
        // never onto the cloth
        if (z > this.inZ && y > this.floorY + 0.3) {
          N.set(0, 0, -1)
          const hit = g.contact(RR, N, null, 0.1, 0.1)
          if (it === 0) {
            other = Math.max(other, hit)
            pz = Math.min(pz, this.inZ - z)
          }
        }
      }
    g.p.x += px * 0.5
    g.p.y += py * 0.5
    g.p.z += pz * 0.5
    return { floor, other }
  }

  // --- the beer --------------------------------------------------------------------------------------------------

  /** Height of the surface above the inside's bottom at (x, z) in the glass's frame, held inside the glass. */
  surfaceHeight(x: number, z: number): number {
    const { n, c } = this.level
    const h = (c - n.x * x - n.z * z) / Math.max(0.06, n.y)
    return Math.max(0, Math.min(PINT.height - PINT.inside, h))
  }

  private fill(c: number): number {
    this.level.c = c
    let v = 0
    for (const col of COLUMNS) {
      const h = this.surfaceHeight(col.x, col.z)
      // the glass widens upwards
      const k = inner(PINT.inside + h / 2) / inner(PINT.inside)
      v += col.a * h * k * k
    }
    return v
  }

  /** The level at which `volume` fits into the leaning glass. */
  private findLevel(): void {
    this.level.n.set(this.lean.x, 1, this.lean.z).normalize()
    // from the world's up into the glass's frame
    this.level.n.applyQuaternion(Q1.copy(this.glass.q).conjugate())
    let lo = -0.2
    let hi = 0.25
    for (let i = 0; i < 22; i++) {
      const m = (lo + hi) / 2
      if (this.fill(m) < this.volume) lo = m
      else hi = m
    }
    this.level.c = (lo + hi) / 2
  }

  private beer(dt: number): void {
    if (this.phase === 'broken') return
    const g = this.glass
    // the surface wants to stand across to what the beer feels (gravity less the glass's own acceleration)
    const ax = g.asleep ? 0 : (g.v.x - this.vLast.x) / dt
    const az = g.asleep ? 0 : (g.v.z - this.vLast.z) / dt
    this.vLast.copy(g.v)
    const l = this.lean
    const tx = Math.max(-0.8, Math.min(0.8, ax / G))
    const tz = Math.max(-0.8, Math.min(0.8, az / G))
    const n = Math.max(1, Math.ceil(dt / 0.004))
    for (let i = 0; i < n; i++) {
      const h = dt / n
      l.vx += (-340 * (l.x - tx) - 2.6 * l.vx) * h
      l.vz += (-340 * (l.z - tz) - 2.6 * l.vz) * h
      l.x = Math.max(-0.9, Math.min(0.9, l.x + l.vx * h))
      l.z = Math.max(-0.9, Math.min(0.9, l.z + l.vz * h))
    }
    this.findLevel()
    if (this.volume <= 0) return
    // over the rim? the lowest point of the rim decides how much the glass can hold like this
    const { n: nn } = this.level
    const top = PINT.height - PINT.inside
    const r = inner(PINT.height)
    const side = Math.hypot(nn.x, nn.z)
    const cRim = nn.y * top - side * r
    let out = 0
    if (nn.y < 0.1) out = this.volume
    else if (this.level.c > cRim) {
      const c = this.level.c
      out = this.volume - this.fill(cRim)
      this.level.c = c
    }
    if (out <= 0) return
    out = Math.min(out, FULL * dt * (nn.y < 0.1 ? 5 : 3.2))
    this.volume = Math.max(0, this.volume - out)
    if (this.volume < FULL * 0.02) this.volume = 0
    this.foam = Math.max(0, this.foam - (out / FULL) * 1.4)
    if (this.spilled === 0) this.events.push({ kind: 'spill', speed: 1 })
    this.spilled += out
    g.mass = PINT.mass + this.volume * BEER
    // it leaves over that lowest point of the rim
    const lip = B1.set(side > 1e-6 ? (nn.x / side) * -r : 0, PINT.height - this.com, side > 1e-6 ? (nn.z / side) * -r : r).applyQuaternion(g.q)
    const v = g.velocityAt(lip, B2)
    const outward = B3.copy(lip).normalize()
    this.pour(lip.add(g.p), v, outward, out)
    this.findLevel()
  }

  private owed = 0
  private pour(p: THREE.Vector3, v: THREE.Vector3, outward: THREE.Vector3, volume: number): void {
    const each = FULL / DROPS
    this.owed += volume / each
    while (this.owed >= 1) {
      this.owed--
      const k = () => this.rnd() - 0.5
      this.drops.push({
        p: p.clone().add(new V3(k() * 0.02, k() * 0.006, k() * 0.02)),
        v: v.clone().addScaledVector(outward, 0.25 + 0.35 * this.rnd()).add(new V3(k() * 0.16, k() * 0.1, k() * 0.16)),
        r: 0.0014 + 0.0026 * this.rnd() * this.rnd(), alive: true,
      })
    }
  }

  /** Beer standing on the rail (m³), where it stands, and the seconds until the next drip over the edge. */
  private onRail = 0
  private runX: number | null = null
  private drip = 0.35
  private drips(): void {
    const each = FULL / DROPS
    if (this.onRail < each * 44 || this.runX === null) return
    this.drip -= H
    if (this.drip > 0) return
    // the fuller, the faster
    this.drip = (0.05 + 0.1 * this.rnd()) * Math.min(6, (each * 140) / this.onRail)
    this.onRail -= each
    const x = this.runX + 0.05 * (Math.floor(this.rnd() * 3) - 1) + 0.006 * this.rnd()
    this.drops.push({ p: new V3(x, this.railY - 0.012, this.outZ - 0.003), v: new V3(0, -0.1, -0.03 * this.rnd()), r: 0.0026 + 0.0012 * this.rnd(), alive: true })
  }

  private fly(): void {
    this.drips()
    for (const d of this.drops) {
      if (!d.alive) continue
      d.v.y -= G * H
      d.p.addScaledVector(d.v, H)
      const overRail = d.p.z > this.outZ
      const cloth = d.p.z > -(-this.inZ - 0.045)
      const ground = !overRail ? this.floorY : cloth ? 0 : this.railY
      if (overRail && d.p.y < ground - 0.03) {
        // against the cabinet: it runs down outside
        d.p.z = this.outZ - 0.001
        d.v.z = -0.05
        continue
      }
      if (d.p.y > ground) continue
      d.alive = false
      const each = FULL / DROPS
      if (!overRail) {
        const u = this.puddle
        u.p.lerp(B7.set(d.p.x, this.floorY, d.p.z), each / (u.volume + each))
        u.p.y = this.floorY
        u.volume += each
      } else if (!cloth) {
        // on the rail it spreads and runs over the edge, drip by drip
        this.onRail += each
        this.runX = this.runX === null ? d.p.x : this.runX + (d.p.x - this.runX) * 0.08
      }
      if (this.splats.length < MAX_SPLATS)
        this.splats.push({ p: new V3(d.p.x, ground, d.p.z), r: d.r * (4 + 4.5 * this.rnd() + Math.min(3, -d.v.y * 0.7)), turn: this.rnd() * 6.283, floor: !overRail })
    }
    // the dead ones give their place back
    if (this.drops.length > 600) this.drops.splice(0, this.drops.length, ...this.drops.filter((d) => d.alive))
  }

  // --- the break ------------------------------------------------------------------------------------------------

  private smash(speed: number): void {
    const g = this.glass
    this.phase = 'broken'
    this.events.push({ kind: 'smash', speed })
    const up = new V3(0, 1, 0).applyQuaternion(g.q)
    const foot = g.p.clone().addScaledVector(up, -this.com)
    const k = () => this.rnd() - 0.5
    // the wall in pieces, each from where it was in the glass
    for (let i = 0; i < SHARDS; i++) {
      const y = PINT.height * (0.14 + 0.84 * this.rnd())
      const a = (2 * Math.PI * (i + 0.7 * this.rnd())) / 9
      const n = new V3(Math.cos(a), 0, Math.sin(a)).applyQuaternion(g.q)
      const p = foot.clone().addScaledVector(up, y).addScaledVector(n, outer(y))
      p.y = Math.max(p.y, this.floorY + 0.003)
      const v = g.velocityAt(p.clone().sub(g.p), new V3())
      // what came down goes outwards along the floor
      const go = n.clone().setY(0).multiplyScalar(0.45 * speed * (0.35 + this.rnd()))
      v.multiplyScalar(0.35).add(go).add(new V3(k() * 0.7, Math.abs(k()) * 0.75 * speed + 0.2, k() * 0.7))
      const q = g.q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(UP, -a))
      this.shards.push({ p, q, v, w: new V3(k() * 40, k() * 40, k() * 40), size: 0.45 + 0.85 * this.rnd() * this.rnd(), shape: i % 3, still: false })
    }
    this.foot.p.copy(foot).addScaledVector(up, 0.01)
    this.foot.p.y = Math.max(this.foot.p.y, this.floorY + 0.012)
    this.foot.q.copy(g.q)
    this.foot.v.copy(g.v).multiplyScalar(0.3)
    this.foot.v.y = Math.abs(g.v.y) * 0.22
    this.foot.w.copy(g.w).multiplyScalar(0.5)
    this.foot.asleep = false
    this.foot.calm = 0
    // the rest of the beer splashes out
    const left = this.volume
    this.volume = 0
    this.foam = 0
    const c = g.p.clone()
    c.y = this.floorY + 0.02
    const each = FULL / DROPS
    for (let n = left / each; n > 0; n--) {
      const a = this.rnd() * 2 * Math.PI
      const s = speed * (0.12 + 0.42 * this.rnd() * this.rnd())
      this.drops.push({ p: c.clone().add(new V3(k() * 0.05, 0, k() * 0.05)), v: new V3(Math.cos(a) * s, speed * (0.1 + 0.45 * this.rnd() * this.rnd()), Math.sin(a) * s), r: 0.0012 + 0.0026 * this.rnd() * this.rnd(), alive: true })
    }
  }

  private shard(s: Shard): void {
    s.v.y -= G * H
    s.p.addScaledVector(s.v, H)
    const a = s.w.length() * H
    if (a > 1e-9) s.q.premultiply(Q1.setFromAxisAngle(T1.copy(s.w).normalize(), a)).normalize()
    // under the table the cabinet's legs stand further in: only the floor counts
    const lie = this.floorY + 0.0015
    if (s.p.y > lie) return
    s.p.y = lie
    if (s.v.y < -0.25) {
      s.v.y *= -0.3
      s.w.multiplyScalar(0.55)
    } else s.v.y = 0
    s.v.x *= 0.94
    s.v.z *= 0.94
    // it settles on its hollow side or its back
    const n = B1.set(1, 0, 0).applyQuaternion(s.q)
    const flat = B2.set(0, n.y >= 0 ? 1 : -1, 0)
    Q1.setFromUnitVectors(n, flat)
    Q2.identity().slerp(Q1, 0.05)
    s.q.premultiply(Q2).normalize()
    s.w.multiplyScalar(0.9)
    if (s.v.length() < 0.03 && Math.abs(n.y) > 0.985) s.still = true
  }
}
const Q2 = new THREE.Quaternion()
const A1 = new V3()
const A2 = new V3()
const B1 = new V3()
const B2 = new V3()
const B3 = new V3()
const B4 = new V3()
const B5 = new V3()
const B6 = new V3()
const B7 = new V3()

export const SHARDS = 34
export const MAX_SPLATS = 260

/** The inside's cross-section in small areas (at the bottom's radius): the beer's volume is summed over them. */
const COLUMNS = (() => {
  const out: { x: number; z: number; a: number }[] = []
  const r = inner(PINT.inside)
  const rings = 4
  for (let i = 0; i < rings; i++) {
    const r0 = (r * i) / rings
    const r1 = (r * (i + 1)) / rings
    for (let k = 0; k < 14; k++) {
      const a = (2 * Math.PI * (k + 0.5)) / 14
      const m = (r0 + r1) / 2
      out.push({ x: m * Math.cos(a), z: m * Math.sin(a), a: (Math.PI * (r1 * r1 - r0 * r0)) / 14 })
    }
  }
  return out
})()

const worlds = new WeakMap<Table, PintWorld>()
/** A new game: a fresh pint, if there is one on this table. */
export function refillPint(table: Table): void {
  const w = worlds.get(table)
  if (w && w.phase !== 'standing') w.serve()
}
/** The one pint of a table: shared by its stages, so a quality change does not put a new one there. */
export function pintOf(table: Table): PintWorld {
  let w = worlds.get(table)
  if (!w) worlds.set(table, (w = new PintWorld(table)))
  return w
}
