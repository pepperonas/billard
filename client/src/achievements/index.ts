import { strokeShape } from './stats.ts'
import { award, ProfileStore, type Profile } from './profiles.ts'
import { applyStroke, dayOf, newSeatFrame, type Mode, type SeatFrame } from './track.ts'
import type { StrokeDone } from '../app/session.ts'

/** Who plays on a seat: a profile name, or null (the computer, the online opponent, nobody). */
export type Seats = [string | null, string | null]
export type Unlock = { profile: string; key: string }
export type UnlockMeta = { frameEnd: boolean }

/**
 * The achievements at runtime: feeds every finished stroke to the profiles playing it, counts the small things (a
 * replay, a camera, a day), and tells `onUnlock` about each new achievement (the toast). A new frame starts the seats'
 * frame state afresh (`frameStart`).
 */
export class Achiever {
  private frames: [SeatFrame, SeatFrame] = [newSeatFrame(), newSeatFrame()]
  private listeners: ((u: Unlock[], meta: UnlockMeta) => void)[] = []
  constructor(readonly store: ProfileStore, private now: () => Date = () => new Date()) {}

  onUnlock(f: (u: Unlock[], meta: UnlockMeta) => void): void {
    this.listeners.push(f)
  }
  frameStart(): void {
    this.frames = [newSeatFrame(), newSeatFrame()]
  }

  stroke(x: StrokeDone, mode: Mode, seats: Seats, ai: { player: 0 | 1; level: number } | null): void {
    const now = this.now()
    const shape = strokeShape(x.events, x.after.kind === '8ball' ? 'pool' : 'snooker', x.cueStart, x.posOf)
    const shooter = x.before.turn
    const touched: Profile[] = []
    for (const seat of [0, 1] as const) {
      const name = seats[seat]
      if (!name) continue
      const p = this.store.get(name, now)
      applyStroke(p.stats, this.frames[seat], seat, {
        mode, before: x.before, after: x.after, shooter, foul: x.foul, shape,
        shot: { power: x.input.shot.power, a: x.input.shot.a ?? 0, b: x.input.shot.b ?? 0, elev: x.input.shot.elev ?? 0 },
        ai, hour: now.getHours(),
      })
      if (seat === shooter) this.day(p, now)
      touched.push(p)
    }
    const frameEnd = x.after.phase === 'over' && x.before.phase !== 'over'
    if (frameEnd) this.frameStart()
    this.commit(touched, now, frameEnd)
  }

  /** A replay watched by the person(s) at this page. */
  replay(seats: Seats): void {
    this.bumpAll(seats, (p) => (p.stats.replays += 1))
  }
  /** A camera mode chosen. */
  camera(seats: Seats, mode: string): void {
    this.bumpAll(seats, (p) => {
      if (p.cams.includes(mode)) return false
      p.cams.push(mode)
      p.stats.cameras = p.cams.length
    })
  }

  private bumpAll(seats: Seats, f: (p: Profile) => unknown): void {
    const now = this.now()
    const ps: Profile[] = []
    for (const n of new Set(seats.filter((s): s is string => !!s))) {
      const p = this.store.get(n, now)
      if (f(p) !== false) ps.push(p)
    }
    if (ps.length) this.commit(ps, now)
  }
  private day(p: Profile, now: Date): void {
    const d = dayOf(now)
    if (p.lastDay === d) return
    p.lastDay = d
    p.stats.days += 1
  }
  private commit(ps: Profile[], now: Date, frameEnd = false): void {
    const out: Unlock[] = []
    for (const p of ps) {
      p.updated = now.getTime()
      for (const key of award(p, now)) out.push({ profile: p.name, key })
    }
    this.store.save()
    if (out.length) for (const l of this.listeners) l(out, { frameEnd })
  }
}
