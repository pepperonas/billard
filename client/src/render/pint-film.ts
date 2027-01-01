/**
 * The film of the falling pint: four shots, cut like one would cut them — the glass goes over, it falls, it breaks, and
 * what is left of it. It shows what pint-world.ts computes while it computes it, only slower; nothing is recorded and
 * nothing is staged, so every fall looks different. Pure: it says where the camera stands and how slowly time runs.
 */
import * as THREE from 'three'
import type { PintWorld } from './pint-world.ts'

export type FilmShot = 'over' | 'fall' | 'break' | 'after'
export type FilmView = { pos: THREE.Vector3; look: THREE.Vector3; fov: number; /** Times the picture's exposure: under the table it is dark. */ light: number }

/** How slowly time runs in each shot. */
const PACE = { over: 0.4, fall: 0.3, blow: 0.045, burst: 0.1, fly: 0.22, after: 1 } as const
/** The camera is down on the floor before the glass is: this far above it (m). */
const CUT_AT = 0.16
/** Seconds (of the fall's own time) the break is watched from close by. */
const WATCH = 0.42
/** Seconds the last shot lasts. */
const AFTER = 3.2
/** No shot holds longer than this (s) — a glass that takes its time on the rail is hurried along. */
const LONGEST = 2.5
/** Something went another way than it should (s): the picture goes back to the game whatever happens. */
const GIVE_UP = 9

const ease = (x: number) => {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

export class PintFilm {
  shot: FilmShot | null = null
  /** Seconds since the shot began, and since the glass broke (in the fall's own time). */
  private t = 0
  private since = 0
  private side = 1
  /** The glass as the camera follows it: a little late. */
  private readonly seen = new THREE.Vector3()
  /** Where it will hit. */
  private readonly goal = new THREE.Vector3()
  private readonly view: FilmView = { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 34, light: 1 }

  constructor(private readonly world: PintWorld, private readonly rail: { y: number; out: number }) {}

  get on(): boolean {
    return this.shot !== null
  }

  start(): void {
    const g = this.world.glass
    this.side = g.v.x < -0.02 ? -1 : 1
    this.seen.copy(g.p)
    this.cut('over')
  }

  stop(): void {
    this.shot = null
  }

  private cut(s: FilmShot): void {
    this.shot = s
    this.t = 0
  }

  /** How much of `dt` real seconds passes for the glass in this frame. */
  pace(dt: number): number {
    const w = this.world
    switch (this.shot) {
      case null:
        return dt
      case 'over':
        return dt * (this.t > LONGEST ? 1.5 : PACE.over)
      case 'fall':
        return dt * PACE.fall
      case 'break': {
        if (w.phase !== 'broken') {
          // down to a crawl as the floor comes near
          const up = Math.max(0, w.glass.p.y - w.floorY - 0.05)
          return dt * (PACE.blow + (PACE.fall - PACE.blow) * ease(up / CUT_AT))
        }
        // the blow itself, then faster and faster
        const s = this.since
        return dt * (s < 0.03 ? PACE.blow : s < 0.12 ? PACE.blow + (PACE.burst - PACE.blow) * ease((s - 0.03) / 0.09) : PACE.burst + (PACE.fly - PACE.burst) * ease((s - 0.12) / 0.2))
      }
      case 'after':
        return dt * (PACE.fly + (PACE.after - PACE.fly) * ease(this.t / 0.7))
    }
  }

  /** After the world moved on by `own` seconds (`dt` real ones): cuts where it is time, and the camera; null = over. */
  frame(dt: number, own: number, aspect: number): FilmView | null {
    const w = this.world
    if (!this.shot) return null
    this.t += dt
    if (w.phase === 'broken') this.since += own
    else this.since = 0
    if (this.shot !== 'after' && this.t > GIVE_UP) {
      this.stop()
      return null
    }
    const high = w.glass.p.y - w.floorY
    if (w.phase === 'broken' && (this.shot === 'over' || this.shot === 'fall')) this.cut('break')
    else if (this.shot === 'over' && w.offRail) this.cut('fall')
    else if (this.shot === 'fall' && high < CUT_AT) this.cut('break')
    else if (this.shot === 'break' && this.since > WATCH) this.cut('after')
    else if (this.shot === 'after' && this.t > AFTER) {
      this.stop()
      return null
    }
    this.aim(dt, aspect)
    return this.view
  }

  private aim(dt: number, aspect: number): void {
    const w = this.world
    const v = this.view
    const s = this.side
    const { out, y: rail } = this.rail
    const g = w.glass
    if (w.phase !== 'broken') {
      this.seen.lerp(g.p, 1 - Math.exp(-dt * 14))
      // where its way ends, falling freely
      const vy = g.v.y
      const h = Math.max(0, g.p.y - w.floorY - 0.03)
      const fall = w.offRail ? (vy + Math.sqrt(vy * vy + 2 * 9.81 * h)) / 9.81 : 0
      this.goal.set(g.p.x + g.v.x * fall, w.floorY, Math.min(out - 0.06, g.p.z + g.v.z * fall))
    } else this.goal.lerp(w.hit, 1 - Math.exp(-dt * 9))
    const push = ease(this.t / 2.2)
    switch (this.shot) {
      case 'over':
        // from outside, low over the rail: behind the glass lies the lit table
        v.pos.set(this.seen.x + s * (0.2 - 0.03 * push), rail + 0.115 - 0.02 * push, out - 0.3 + 0.05 * push)
        v.look.copy(this.seen).add(OFF.set(s * 0.02, -0.012, 0))
        v.fov = 33
        v.light = 1.15
        break
      case 'fall':
        // it falls past the camera
        v.pos.set(this.goal.x + s * 0.3, Math.max(w.floorY + 0.16, this.seen.y * 0.7 + (w.floorY + 0.25) * 0.3), out - 0.55)
        v.look.copy(this.seen).add(OFF.set(0, -0.02, 0))
        v.fov = 34
        v.light = 1.5
        break
      case 'break':
        v.pos.set(this.goal.x + s * (0.33 - 0.03 * push), w.floorY + 0.075 + 0.02 * push, this.goal.z - 0.3 + 0.03 * push)
        v.look.set(this.goal.x, w.floorY + 0.05 - 0.01 * push, this.goal.z)
        v.fov = 36
        v.light = 1.55
        break
      case 'after': {
        // up and away: the puddle with the pieces in it
        const k = ease(this.t / (AFTER * 0.95))
        v.pos.set(this.goal.x + s * (0.42 - 0.12 * k), w.floorY + 0.16 + 0.36 * k, this.goal.z - 0.36 - 0.06 * k)
        v.look.set(this.goal.x, w.floorY + 0.01, this.goal.z + 0.02)
        v.fov = 40
        v.light = 1.6
        break
      }
    }
    // a narrow picture needs a wider lens
    if (aspect < 1.2) v.fov = (360 / Math.PI) * Math.atan(Math.tan((v.fov * Math.PI) / 360) * Math.min(1.75, 1.2 / aspect))
  }
}
const OFF = new THREE.Vector3()
