/**
 * The pint on the tavern table's rail (easter egg), computed: the glass is a rigid body, the beer in it a volume with
 * a level surface. Nothing is scripted — the cue pushes the glass where it touches it, the glass rocks on its foot or
 * goes over, beer runs out as fast as the head over its rim drives it, and what goes over the edge falls to the floor
 * and breaks. In the air the beer is a string of parcels (drawn as one stream while they hang together); where they
 * land it is a film that spreads, runs over the rail's edge, trickles down the cabinet and soaks into the cloth
 * (beer-film.ts). Three space (y up), metres; no rendering here (see pint.ts). It never touches the game.
 */
import * as THREE from 'three'
import type { Table } from '../../../shared/sim/index.ts'
import { Film } from './beer-film.ts'
import { cushionProfile, tableDims } from './table-geom.ts'

const V3 = THREE.Vector3
const G = 9.81
const H = 0.002
const MAX_FRAME = 0.1

/** The glass: outer radii at foot and rim, height, the beer's space inside (from `inside` above the foot). */
export const PINT = { foot: 0.0258, rim: 0.0358, height: 0.132, inside: 0.015, wall: 0.0024, coaster: 0.0024, x: -0.5, mass: 0.36 } as const
/** Beer in a fresh glass (m³) and the densities that matter. */
const FULL = 1.75e-4
const BEER = 1010
/** A parcel of beer in the air (m³). */
const PARCEL = 5.5e-7
/** From this impact on the floor (m/s) the glass breaks. */
const BREAK_AT = 1.4
/** The rail's edge is followed in stretches of so many cells. */
const EDGE_STEP = 5

export type PintEvent = { kind: 'touch' | 'knock' | 'spill' | 'smash'; speed: number }
/** The cue as a rod in three space: tip, unit axis to the butt, length, radius at both ends. */
export type CueRod = { tip: THREE.Vector3; axis: THREE.Vector3; length: number; r0: number; r1: number }
/**
 * A bit of beer in the air. Neighbours of one `chain` (their `seq` one apart) belong to the same stream; `wide`: how
 * flat the stream still is from the lip it came over, along `side`.
 */
export type Drop = { p: THREE.Vector3; v: THREE.Vector3; volume: number; foam: number; alive: boolean; chain: number; seq: number; age: number; side: THREE.Vector3; wide: number }
/** A single small drop lying somewhere (too small for the film). */
export type Bead = { p: THREE.Vector3; r: number; turn: number; flat: number }
/** A trickle on the cabinet's side, its head at (x along the rail, y three space). */
export type Trickle = { x: number; y: number; volume: number; lean: number }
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

/** The rail film's strip: from the rail's outer edge inwards over the wood, the cushion and a hand's breadth of cloth. */
export const RAIL_FILM = { nx: 225, dx: 0.004, x0: PINT.x - 0.45, beyond: 0.13 } as const
export const FLOOR_FILM = { nx: 160, ny: 116, dx: 0.01, x0: PINT.x - 0.8, out: 0.86 } as const

/** Height of what lies `s` metres inwards of the rail's outer edge (above the cloth). */
export function railHeight(t: Table): (s: number) => number {
  const d = tableDims(t)
  const prof = cushionProfile(t).pts.slice(cushionProfile(t).nose)
  return (s) => {
    if (s < d.edge) return t.railH - d.edge + Math.sqrt(Math.max(0, d.edge ** 2 - (d.edge - s) ** 2))
    const nose = d.rail - s
    if (nose >= d.cushion) return t.railH
    if (nose < 0) return 0
    for (let k = 1; k < prof.length; k++) if (nose <= prof[k]![0]) {
      const [a, ha] = prof[k - 1]!
      const [b, hb] = prof[k]!
      return ha + ((hb - ha) * (nose - a)) / (b - a)
    }
    return t.railH
  }
}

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
  readonly beads: Bead[] = []
  /** The beer on the rail (row 0 = its outer edge), on the cabinet's side (row 0 = its top; only trails) and the floor. */
  readonly rail: Film
  readonly side: Film
  readonly floor: Film
  readonly trickles: Trickle[] = []
  /** What ran off to where nothing is drawn (m³): the books must balance. */
  lost = 0
  /** The cube of chalk beside it: the glass takes it along. */
  readonly chalk: Rigid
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
  private readonly chalkAt = new V3()
  private readonly heightAt: (s: number) => number
  private readonly sideTop: number
  private readonly sideEnd: number
  private chain = 0
  private seq = 0
  /** The curtain over the edge: per stretch of it the running chain and what waits to fall. */
  private readonly edge = Array.from({ length: Math.ceil(RAIL_FILM.nx / EDGE_STEP) }, () => ({ wait: 0, foam: 0, chain: 0, seq: 0, since: 9, x: undefined as number | undefined, next: 1 }))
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
    this.heightAt = railHeight(table)
    const { dx, nx, beyond } = RAIL_FILM
    const at = this.heightAt
    this.rail = new Film({
      nx, ny: Math.ceil((d.rail + beyond) / dx), dx, open: true, grain: 2.6, seed: 5,
      // the old rail leans outwards a little, its edge is worn round; the nose of the cushion is steep
      fall: (j) => (j * dx > d.rail ? 0 : Math.max(-1.2, Math.min(1.2, (at(j * dx) - at((j + 1) * dx)) / dx - (j * dx < d.rail - d.cushion ? 0.03 : 0)))),
      cloth: (j) => (j + 0.5) * dx > d.rail - d.cushion,
    })
    this.sideTop = table.railH - d.edge
    this.sideEnd = table.kind === 'pool' ? d.bodyBottom : -0.03
    this.side = new Film({ nx, ny: Math.ceil((this.sideTop - this.sideEnd) / dx), dx })
    this.floor = new Film({ nx: FLOOR_FILM.nx, ny: FLOOR_FILM.ny, dx: FLOOR_FILM.dx, grain: 2.2, seed: 9 })
    const c = 0.0095
    this.chalk = new Rigid(0.024, 0.024 * c * c * 0.67, 0.024 * c * c * 0.67, [], 0)
    for (const x of [-0.012, 0.012]) for (const y of [-0.0085, 0.0085]) for (const z of [-0.0115, 0.0115]) this.chalk.pts.push(new V3(x, y, z))
    this.chalkAt.set((-0.54 * table.length) / 2, table.railH + 0.0085, -(table.width / 2 + d.rail * 0.67))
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
    this.beads.length = 0
    this.trickles.length = 0
    this.rail.clear()
    this.side.clear()
    this.floor.clear()
    this.lost = 0
    this.landed.clear()
    for (const e of this.edge) Object.assign(e, { wait: 0, foam: 0, since: 9 })
    this.chalk.p.copy(this.chalkAt)
    this.chalk.q.identity()
    this.chalk.v.set(0, 0, 0)
    this.chalk.w.set(0, 0, 0)
    this.chalk.asleep = true
    this.vLast.set(0, 0, 0)
    this.volume = FULL
    this.foam = 1
    Object.assign(this.lean, { x: 0, z: 0, vx: 0, vz: 0 })
    this.spilled = 0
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
    return (this.phase !== 'broken' && !this.glass.asleep) || this.drops.some((d) => d.alive) || this.rail.awake || this.floor.awake || this.rail.foaming || this.floor.foaming || this.trickles.length > 0 || !this.chalk.asleep || this.shards.some((s) => !s.still) || (this.phase === 'broken' && !this.foot.asleep)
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
      this.spread(steps * H)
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
        this.nudge()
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
    const c = this.chalk
    if (!c.asleep) {
      c.v.y -= G * H
      c.move(H)
      const hit = this.collide(c, false)
      if (Math.max(hit.floor, hit.other) > 0.6) this.events.push({ kind: 'knock', speed: Math.max(hit.floor, hit.other) * 0.25 })
      c.w.multiplyScalar(1 - 3 * H)
      c.calm = c.v.length() < 0.02 && c.w.length() < 0.8 ? c.calm + 1 : 0
      if (c.calm > 80) c.asleep = true
    }
    this.fly()
    for (const s of this.shards) if (!s.still) this.shard(s)
  }

  /** The glass against the cube of chalk (a ball of its size, near enough). */
  private nudge(): void {
    const g = this.glass
    const c = this.chalk
    const up = B1.copy(UP).applyQuaternion(g.q)
    const foot = B2.copy(g.p).addScaledVector(up, -this.com)
    const y = Math.max(0, Math.min(PINT.height, B3.copy(c.p).sub(foot).dot(up)))
    const at = B3.copy(foot).addScaledVector(up, y)
    N.copy(c.p).sub(at)
    const d = N.length()
    const reach = outer(y) + 0.0115
    if (d >= reach || d < 1e-6) return
    N.divideScalar(d)
    const rg = B4.copy(at).addScaledVector(N, outer(y)).sub(g.p)
    const rc = B5.copy(N).multiplyScalar(-0.0115)
    const vg = g.velocityAt(rg, B6)
    const vc = c.velocityAt(rc, B7)
    const vn = B8.copy(vc).sub(vg).dot(N)
    if (vn < 0) {
      const j = (-1.25 * vn) / (1 / c.mass + 1 / g.mass)
      c.push(B8.copy(N).multiplyScalar(j), rc)
      g.push(B8.multiplyScalar(-1), rg)
      c.v.y += 0.12 * j / c.mass
      c.asleep = false
      c.calm = 0
      if (-vn > 0.15) this.events.push({ kind: 'knock', speed: -vn * 0.5 })
    }
    c.p.addScaledVector(N, reach - d)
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

  /** The beer's volume under the plane y·n = `c` (glass frame, from the inside's bottom), however the glass lies. */
  private fill(c: number): number {
    const { n } = this.level
    const top = PINT.height - PINT.inside
    const side = Math.hypot(n.x, n.z)
    const cone = (h: number) => {
      const a = inner(PINT.inside)
      const b = inner(PINT.inside + h)
      return (Math.PI * h * (a * a + a * b + b * b)) / 3
    }
    if (side < 0.02) return cone(Math.max(0, Math.min(top, n.y > 0 ? c / n.y : top)))
    let v = 0
    const dy = top / SLICES
    for (let k = 0; k < SLICES * 3; k++) {
      const y = ((k + 0.5) * dy) / 3
      const r = inner(PINT.inside + y)
      const t = (c - n.y * y) / side
      v += t >= r ? Math.PI * r * r : t <= -r ? 0 : Math.PI * r * r - (r * r * Math.acos(t / r) - t * Math.sqrt(r * r - t * t))
    }
    return (v * dy) / 3
  }

  /** The level at which `volume` fits into the leaning glass. */
  private findLevel(): void {
    this.level.n.set(this.lean.x, 1, this.lean.z).normalize()
    // from the world's up into the glass's frame
    this.level.n.applyQuaternion(Q1.copy(this.glass.q).conjugate())
    let lo = -0.16
    let hi = 0.16
    for (let i = 0; i < 18; i++) {
      const m = (lo + hi) / 2
      if (this.fill(m) < this.volume) lo = m
      else hi = m
    }
    this.level.c = (lo + hi) / 2
  }

  private beer(dt: number): void {
    if (this.phase === 'broken') return
    const g = this.glass
    // the surface wants to stand across to what the beer feels: gravity less the glass's own acceleration
    const ax = g.asleep ? 0 : (g.v.x - this.vLast.x) / dt
    const ay = g.asleep ? 0 : (g.v.y - this.vLast.y) / dt
    const az = g.asleep ? 0 : (g.v.z - this.vLast.z) / dt
    this.vLast.copy(g.v)
    const down = Math.max(0, Math.min(2.5 * G, G + ay))
    const l = this.lean
    if (down > 0.25 * G) {
      const tx = Math.max(-0.8, Math.min(0.8, ax / down))
      const tz = Math.max(-0.8, Math.min(0.8, az / down))
      const n = Math.max(1, Math.ceil(dt / 0.004))
      for (let i = 0; i < n; i++) {
        const h = dt / n
        l.vx += (-340 * (l.x - tx) - 2.6 * l.vx) * h
        l.vz += (-340 * (l.z - tz) - 2.6 * l.vz) * h
        l.x = Math.max(-0.9, Math.min(0.9, l.x + l.vx * h))
        l.z = Math.max(-0.9, Math.min(0.9, l.z + l.vz * h))
      }
    }
    this.findLevel()
    if (this.volume <= 0) return
    // the lowest point of the rim: what stands over it runs out, as over a weir
    const { n: nn } = this.level
    const r = inner(PINT.height)
    const side = Math.hypot(nn.x, nn.z)
    const head = Math.min(2 * r, this.level.c - (nn.y * (PINT.height - PINT.inside) - side * r))
    if (head <= 0.0004) return
    // falling freely the beer falls with its glass; lying full it gulps for air
    const pull = Math.max(0.03 * G, down)
    this.gulp += dt
    const gulp = head > 0.6 * r ? 0.78 + 0.22 * Math.sin(this.gulp * 44) : 1
    const width = Math.min(2 * r, 2 * Math.sqrt(2 * r * head))
    const out = Math.min(this.volume, 0.42 * Math.sqrt(2 * pull) * width * head ** 1.5 * gulp * dt)
    const before = this.volume
    this.volume -= out
    if (this.volume < FULL * 0.012) this.volume = 0
    // the head lies on top and goes first
    const foam = Math.min(1, (this.foam * 0.9 * FULL * 0.18) / Math.max(1e-9, before * 0.12))
    this.foam = Math.max(this.volume > 0 ? 0.12 : 0, this.foam - (out / FULL) * 1.15)
    if (this.spilled === 0) this.events.push({ kind: 'spill', speed: 1 })
    this.spilled += before - this.volume
    // lighter now, and easier to turn
    g.mass = PINT.mass + this.volume * BEER
    g.across = g.mass * (0.03 * 0.03 / 4 + PINT.height ** 2 / 12)
    g.along = g.mass * 0.03 * 0.03 * (0.95 - (0.33 * this.volume) / FULL)
    const lip = B1.set(side > 1e-6 ? (nn.x / side) * -r : 0, PINT.height - this.com, side > 1e-6 ? (nn.z / side) * -r : r).applyQuaternion(g.q)
    const v = g.velocityAt(lip, B2)
    // away from the mouth, level with the ground
    const go = B3.copy(UP).applyQuaternion(g.q).multiplyScalar(0.8).add(B4.copy(lip).setY(0).normalize().multiplyScalar(0.6))
    go.y = Math.min(0, go.y)
    if (go.lengthSq() > 1e-6) go.normalize()
    const speed = 0.62 * Math.sqrt(2 * pull * head)
    const across = B5.copy(lip).cross(B6.copy(UP).applyQuaternion(g.q)).normalize()
    this.pour(lip.add(g.p), v.addScaledVector(go, speed), before - this.volume, foam, across, width)
    this.findLevel()
  }
  private gulp = 0

  private owed = 0
  private pour(p: THREE.Vector3, v: THREE.Vector3, volume: number, foam: number, side: THREE.Vector3, width: number): void {
    this.owed += volume
    const n = this.volume <= 0 ? Math.ceil(this.owed / PARCEL) : Math.floor(this.owed / PARCEL)
    if (n <= 0) return
    const each = this.volume <= 0 ? this.owed / n : PARCEL
    this.owed -= n * each
    const k = () => this.rnd() - 0.5
    const now = this.time
    if (now - this.poured > 0.07) this.chain0 = ++this.chain
    // spread over the way the beer went since the last frame
    const gap = Math.min(0.034, now - this.poured)
    const on = now - this.poured < 0.034
    const from = { p: this.lipAt.clone(), v: this.lipV.clone() }
    this.lipAt.copy(p)
    this.lipV.copy(v)
    this.poured = now
    for (let i = 0; i < n; i++) {
      const t = gap * (1 - (i + 1) / n)
      // it wavers as a whole: neighbours go nearly the same way
      const w = this.seq * 0.11
      const sway = new V3(Math.sin(w) + 0.5 * Math.sin(2.7 * w + 1), 0.5 * Math.sin(1.7 * w + 2), Math.sin(1.3 * w + 4)).multiplyScalar(0.035)
      // (the lip moved since the last frame: each parcel leaves from where it was then)
      const f = on ? (i + 1) / n : 1
      const at = from.p.clone().lerp(p, f)
      const go = from.v.clone().lerp(v, f).add(sway)
      this.drops.push({
        p: at.addScaledVector(go, t).setY(at.y - (G * t * t) / 2), v: go.setY(go.y - G * t),
        volume: each, foam: Math.max(0, Math.min(1, foam + 0.3 * k())), alive: true, chain: this.chain0, seq: this.seq++, age: t, side: side.clone(), wide: width,
      })
    }
  }
  private time = 0
  private poured = -9
  /** Streams whose first beer has landed. */
  readonly landed = new Set<number>()
  /** The stream coming out of the glass now (−1: none). */
  get pouring(): number {
    return this.time - this.poured < 0.04 && this.phase !== 'broken' ? this.chain0 : -1
  }
  private chain0 = -1
  private readonly lipAt = new V3()
  private readonly lipV = new V3()

  private fly(): void {
    this.time += H
    let dead = 0
    const { x0 } = RAIL_FILM
    for (const d of this.drops) {
      if (!d.alive) {
        dead++
        continue
      }
      d.age += H
      d.v.y -= G * H
      d.p.addScaledVector(d.v, H)
      const s = d.p.z - this.outZ
      if (s > 0) {
        const y = this.heightAt(s)
        if (d.p.y > y) continue
        if (d.p.y < y - 0.02 && s < 0.03 && y > 0.02) {
          // from outside against the cabinet
          this.trickle(d.p.x, Math.min(this.sideTop, d.p.y), d.volume)
          d.alive = false
          continue
        }
        d.alive = false
        if (d.chain > 0) this.landed.add(d.chain)
        if (d.volume < 1.2e-7 && this.bead(d, y)) this.lost += d.volume
        else if (!this.rail.add(d.p.x - x0, s, d.volume, d.foam, 0.007, d.v.x * 0.5, d.v.z * 0.5)) this.lost += d.volume
        else this.splash(d, y)
      } else {
        if (d.p.y > this.floorY) continue
        d.alive = false
        if (d.chain > 0) this.landed.add(d.chain)
        if (d.volume < 1.2e-7 && this.bead(d, this.floorY)) this.lost += d.volume
        else if (!this.floor.add(d.p.x - FLOOR_FILM.x0, d.p.z - (this.outZ - FLOOR_FILM.out), d.volume, d.foam * 0.3, 0.014, d.v.x * 0.45, d.v.z * 0.45)) this.lost += d.volume
        else this.splash(d, this.floorY)
      }
    }
    // the dead ones give their place back
    if (dead > 200) this.drops.splice(0, this.drops.length, ...this.drops.filter((d) => d.alive))
  }

  /** A hard landing throws up a few small drops. */
  private splash(d: Drop, y: number): void {
    const v = -d.v.y
    if (v < 1 || this.rnd() > 0.32 || this.drops.length > 700) return
    const n = 1 + Math.floor(this.rnd() * Math.min(3, v))
    for (let i = 0; i < n; i++) {
      const a = this.rnd() * 6.283
      const out = v * (0.1 + 0.3 * this.rnd())
      const volume = 1.5e-8 + 8e-8 * this.rnd() * this.rnd()
      // (taken from the parcel that made it: too little to matter to the film, so it is only booked)
      this.lost -= volume
      this.drops.push({ p: new V3(d.p.x, y + 0.002, d.p.z), v: new V3(Math.cos(a) * out, v * (0.14 + 0.24 * this.rnd()), Math.sin(a) * out), volume, foam: 0.1, alive: true, chain: -1, seq: 0, age: 1, side: new V3(1, 0, 0), wide: 0 })
    }
  }

  /** A small drop that lies where it fell. */
  private bead(d: Drop, y: number): boolean {
    const s = d.p.z - this.outZ
    // into what is wet already
    if (this.wetAt(d.p.x, s)) return false
    if (this.beads.length >= MAX_BEADS) return true
    // cloth swallows it
    if (s > 0 && this.heightAt(s) < this.railY - 1e-4 ? s > 0.02 : s > 0.08) return true
    const r = 1.35 * Math.cbrt((3 * d.volume) / (4 * Math.PI))
    this.beads.push({ p: new V3(d.p.x, y, d.p.z), r, turn: this.rnd() * 6.283, flat: 1 + 0.5 * this.rnd() * Math.min(2, Math.hypot(d.v.x, d.v.z)) })
    return true
  }

  private wetAt(x: number, s: number): boolean {
    const [f, u, v] = s > 0 ? [this.rail, x - RAIL_FILM.x0, s] : [this.floor, x - FLOOR_FILM.x0, s + FLOOR_FILM.out]
    const i = Math.floor(u / f.dx)
    const j = Math.floor(v / f.dx)
    return i >= 0 && j >= 0 && i < f.nx && j < f.ny && f.h[i + f.nx * j]! > 0.00015
  }

  /** The films move on, and what runs over the rail's edge falls as threads and drops or trickles down the cabinet. */
  private spread(dt: number): void {
    const { rail, floor } = this
    if (rail.awake || rail.foaming) {
      const n = Math.max(1, Math.ceil(dt / 0.0085))
      for (let i = 0; i < n; i++) rail.step(dt / n)
    }
    if (floor.awake || floor.foaming) {
      const n = Math.max(1, Math.ceil(dt / 0.017))
      for (let i = 0; i < n; i++) floor.step(dt / n)
    }
    // the puddle takes in the drops it reaches
    if (this.beads.length && (rail.awake || floor.awake)) {
      const dry = this.beads.filter((b) => !this.wetAt(b.p.x, b.p.z - this.outZ))
      if (dry.length < this.beads.length) this.beads.splice(0, this.beads.length, ...dry)
    }
    const { x0, dx, nx } = RAIL_FILM
    this.edge.forEach((e, k) => {
      let q = 0
      let at = 0
      let foam = 0
      for (let i = k * EDGE_STEP; i < Math.min(nx, (k + 1) * EDGE_STEP); i++) {
        const o = rail.over[i]!
        if (o <= 0) continue
        q += o
        at += o * i
        foam += o * Math.min(1, rail.foam[i]! / Math.max(1e-6, rail.h[i]!))
        rail.over[i] = 0
      }
      e.since += dt
      if (q > 0) {
        e.wait += q
        e.foam = foam / q
        e.x = (e.x ?? at / q) + (at / q - (e.x ?? at / q)) * 0.15
      }
      // a drop hangs until it is heavy enough; what runs well runs on as a thread
      const run = q / dt > 2.2e-6
      const size = (run ? 1.4e-7 : 0.9e-7) * e.next
      if (e.wait < size || e.x === undefined) return
      e.next = 0.45 + 1.5 * this.rnd()
      const x = x0 + (e.x + 0.5) * dx + (run ? 0.0012 : 0.014) * (this.rnd() - 0.5)
      if (!run && this.rnd() < 0.45) {
        this.trickle(x, this.sideTop, e.wait)
        e.wait = 0
        return
      }
      if (run) {
        this.trickle(x + (this.rnd() - 0.5) * 0.02, this.sideTop, e.wait * 0.16)
        e.wait *= 0.84
      }
      if (e.since > 0.05 || !run) {
        e.chain = ++this.chain
        e.seq = 0
      }
      e.since = 0
      const m = Math.min(6, Math.max(1, Math.round(e.wait / PARCEL)))
      for (let i = 0; i < m; i++) {
        const t = dt * ((i + this.rnd()) / m)
        this.drops.push({
          p: new V3(x + (this.rnd() - 0.5) * 0.0012, this.sideTop - 0.002 - 0.12 * t, this.outZ - 0.0035), v: new V3((this.rnd() - 0.5) * 0.02, -0.12 - G * t, -0.03 - 0.1 * this.rnd() ** 2),
          volume: e.wait / m, foam: e.foam * 0.6, alive: true, chain: e.chain, seq: e.seq++, age: 0.2, side: new V3(1, 0, 0), wide: 0,
        })
      }
      e.wait = 0
    })
    // down the cabinet: a head that feeds the trail behind it and looks for the wet way
    const side = this.side
    for (const t of this.trickles) {
      const ml = t.volume * 1e6
      const v = 0.02 + 0.5 * Math.min(1, ml / 0.5)
      let way = v * dt
      while (way > 0 && t.volume > 0) {
        const d = Math.min(way, dx * 0.7)
        way -= d
        t.y -= d
        t.lean += (this.rnd() - 0.5) * 0.35 - t.lean * 0.08
        t.x += t.lean * d
        const i = Math.round((t.x - x0) / dx - 0.5)
        const j = Math.round((this.sideTop - t.y) / dx - 0.5)
        if (j >= side.ny || t.y < this.sideEnd || i < 1 || i >= nx - 1) {
          if (t.volume > 0) this.drops.push({ p: new V3(t.x, this.sideEnd - 0.003, this.outZ - 0.002), v: new V3(0, -0.05, 0), volume: t.volume, foam: 0, alive: true, chain: -1, seq: 0, age: 1, side: new V3(1, 0, 0), wide: 0 })
          t.volume = 0
          break
        }
        const c = i + nx * Math.max(0, j)
        const pull = side.h[c + 1]! - side.h[c - 1]!
        t.x += Math.max(-0.0004, Math.min(0.0004, pull * 1.5))
        const need = Math.max(0, 0.00042 - side.h[c]!) * dx * dx * 1.6
        const give = Math.min(t.volume, need)
        if (give > 0 && side.add(t.x - x0, this.sideTop - t.y, give, 0, 0.0028)) t.volume -= give
      }
      if (t.volume > 0 && t.volume < 1.2e-8) {
        if (!side.add(t.x - x0, Math.max(dx, this.sideTop - t.y), t.volume, 0, 0.003)) this.lost += t.volume
        t.volume = 0
      }
    }
    side.awake = false
    for (let i = this.trickles.length - 1; i >= 0; i--) if (this.trickles[i]!.volume <= 0) this.trickles.splice(i, 1)
  }
  private trickle(x: number, y: number, volume: number): void {
    // joins one that is just setting out
    const near = this.trickles.find((t) => Math.abs(t.x - x) < 0.008 && t.y - y > -0.02 && t.y - y < 0.001)
    if (near) near.volume += volume
    else if (this.trickles.length < 48) this.trickles.push({ x, y, volume, lean: 0 })
    else this.trickles[Math.floor(this.rnd() * 48)]!.volume += volume
  }

  /** All the beer there is (m³), wherever it went. */
  get books(): number {
    let v = this.volume + this.owed + this.rail.volume + this.side.volume + this.floor.volume + this.lost
    for (const d of this.drops) if (d.alive) v += d.volume
    for (const t of this.trickles) v += t.volume
    for (const e of this.edge) v += e.wait
    return v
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
      // a few large pieces of the wall, many smaller ones, splinters
      const kind = i < 8 ? 0 : i < 32 ? 1 : 2
      const y = PINT.height * (0.14 + 0.84 * this.rnd())
      const a = (2 * Math.PI * (i + 0.7 * this.rnd())) / 9
      const n = new V3(Math.cos(a), 0, Math.sin(a)).applyQuaternion(g.q)
      const p = foot.clone().addScaledVector(up, y).addScaledVector(n, outer(y))
      p.y = Math.max(p.y, this.floorY + 0.003)
      const v = g.velocityAt(p.clone().sub(g.p), new V3())
      // what came down goes outwards along the floor
      const go = n.clone().setY(0).multiplyScalar((kind === 0 ? 0.16 : kind === 1 ? 0.36 : 0.52) * speed * (0.3 + this.rnd()))
      v.multiplyScalar(0.35).add(go).add(new V3(k() * 0.7, Math.abs(k()) * 0.75 * speed + 0.2, k() * 0.7))
      const q = g.q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(UP, -a))
      this.shards.push({ p, q, v, w: new V3(k() * 40, k() * 40, k() * 40), size: kind === 0 ? 1.35 + 0.6 * this.rnd() : kind === 1 ? 0.5 + 0.6 * this.rnd() : 0.12 + 0.26 * this.rnd(), shape: i % 3, still: false })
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
    const n = Math.ceil(left / PARCEL)
    // a crown: most of it low and outwards, some of it up
    for (let i = 0; i < n; i++) {
      const a = this.rnd() * 2 * Math.PI
      const t = speed * (0.1 + 0.4 * this.rnd() * this.rnd())
      this.drops.push({
        p: c.clone().add(new V3(k() * 0.05, 0, k() * 0.05)), v: new V3(Math.cos(a) * t + g.v.x * 0.3, speed * (0.06 + 0.42 * this.rnd() ** 3), Math.sin(a) * t + g.v.z * 0.3),
        volume: left / n, foam: 0.35 * this.rnd(), alive: true, chain: -1, seq: 0, age: 1, side: new V3(1, 0, 0), wide: 0,
      })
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
const B8 = new V3()

export const SHARDS = 72
export const MAX_BEADS = 220
/** Slices the beer's volume is summed over. */
const SLICES = 16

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
