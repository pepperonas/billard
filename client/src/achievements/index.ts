import { strokeShape } from './stats.ts'
import { APP_VERSION, award, ProfileStore, type Profile } from './profiles.ts'
import { applyStroke, dayOf, newSeatFrame, type Mode, type SeatFrame } from './track.ts'
import { DUEL, mergeHistory, ONLINE, type GameRow } from './history.ts'
import type { StrokeDone } from '../app/session.ts'

/** Who plays on a seat: a profile name, or null (the computer, the online opponent, nobody). */
export type Seats = [string | null, string | null]
export type Unlock = { profile: string; key: string }
export type UnlockMeta = { frameEnd: boolean }

/** The seats' states of the running frame, kept over a reload (sessionStorage). */
export const FRAME_KEY = 'billard-frame-stats'
type FrameState = { seed: number; shotNo: number; secs: number; partial: boolean; frames: [SeatFrame, SeatFrame] }
/** A pause between two strokes counts as play up to this long (s): beyond it nobody is at the table. */
export const IDLE_MAX = 120

function readFrame(s: Pick<Storage, 'getItem'> | null): FrameState | null {
  try {
    const o = JSON.parse(s?.getItem(FRAME_KEY) ?? 'null') as FrameState | null
    if (!o || typeof o !== 'object' || !Array.isArray(o.frames) || o.frames.length !== 2) return null
    const frames = o.frames.map((f) => {
      const e = newSeatFrame()
      for (const k of Object.keys(e) as (keyof SeatFrame)[]) {
        const v = (f as Record<string, unknown> | null)?.[k]
        if (typeof v !== typeof e[k] || (typeof v === 'number' && !Number.isFinite(v))) return null
        ;(e as Record<string, unknown>)[k] = v
      }
      return e
    })
    if (!frames[0] || !frames[1] || typeof o.seed !== 'number' || typeof o.shotNo !== 'number' || typeof o.secs !== 'number' || !Number.isFinite(o.secs)) return null
    return { seed: o.seed, shotNo: o.shotNo, secs: Math.max(0, o.secs), partial: o.partial === true, frames: [frames[0], frames[1]] }
  } catch {
    return null
  }
}

/**
 * The achievements at runtime: feeds every finished stroke to the profiles playing it, counts the small things (a
 * replay, a camera, a day), and tells `onUnlock` about each new achievement (the toast). A new frame starts the seats'
 * frame state afresh (`frameStart`). Everything here runs when a stroke's playback is over, never during one.
 */
export class Achiever {
  private frames: [SeatFrame, SeatFrame] = [newSeatFrame(), newSeatFrame()]
  private listeners: ((u: Unlock[], meta: UnlockMeta) => void)[] = []
  /** Seconds played in this frame, and the time of the last stroke (or the frame's start). */
  private secs = 0
  private lastAt: number
  /** The frame was joined midway without its earlier counts. Null: no stroke of it seen yet. */
  private partial: boolean | null = null
  constructor(readonly store: ProfileStore, private now: () => Date = () => new Date(), private session: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null = null) {
    this.lastAt = now().getTime()
  }

  onUnlock(f: (u: Unlock[], meta: UnlockMeta) => void): void {
    this.listeners.push(f)
  }
  frameStart(): void {
    this.frames = [newSeatFrame(), newSeatFrame()]
    this.secs = 0
    this.partial = null
    this.lastAt = this.now().getTime()
  }

  /** The first stroke seen of a frame: its opening, or a frame continued after a reload (its counts are taken up again). */
  private join(game: { seed: number; shotNo: number } | undefined): boolean {
    if (!game || game.shotNo <= 1) return false
    const kept = readFrame(this.session)
    if (!kept || kept.seed !== game.seed || kept.shotNo !== game.shotNo - 1) return true
    this.frames = kept.frames
    this.secs = kept.secs
    return kept.partial
  }

  private keep(game: { seed: number; shotNo: number } | undefined, over: boolean): void {
    try {
      if (over || !game) this.session?.removeItem(FRAME_KEY)
      else this.session?.setItem(FRAME_KEY, JSON.stringify({ seed: game.seed, shotNo: game.shotNo, secs: this.secs, partial: this.partial === true, frames: this.frames } satisfies FrameState))
    } catch {
      /* storage full or blocked: after a reload the frame's figures are unknown */
    }
  }
  stroke(x: StrokeDone, mode: Mode, seats: Seats, ai: { player: 0 | 1; level: number } | null): void {
    const now = this.now()
    const shape = strokeShape(x.events, x.after.kind === '8ball' ? 'pool' : 'snooker', x.cueStart, x.posOf)
    const shooter = x.before.turn
    if (mode !== 'training' && this.partial === null) this.partial = this.join(x.game)
    const partial = this.partial === true
    const dt = Math.min(IDLE_MAX, Math.max(0, (now.getTime() - this.lastAt) / 1000))
    this.lastAt = now.getTime()
    // whole seconds go to the counter: the rest is carried on in `secs`
    const before = Math.floor(this.secs)
    this.secs += dt
    const played = Math.floor(this.secs) - before
    const frameEnd = x.after.phase === 'over' && x.before.phase !== 'over'
    const touched: Profile[] = []
    for (const seat of [0, 1] as const) {
      const name = seats[seat]
      if (!name) continue
      const p = this.store.get(name, now)
      p.since ??= { at: now.toISOString(), v: APP_VERSION }
      if (!touched.includes(p)) p.stats.playSeconds += played
      applyStroke(p.stats, this.frames[seat], seat, {
        mode, before: x.before, after: x.after, shooter, foul: x.foul, shape,
        shot: { power: x.input.shot.power, a: x.input.shot.a ?? 0, b: x.input.shot.b ?? 0, elev: x.input.shot.elev ?? 0 },
        ai, hour: now.getHours(), partial,
      })
      if (frameEnd && mode !== 'training') p.history = mergeHistory(p.history, [this.row(seat, x, mode, ai, now, partial)])
      if (seat === shooter) this.day(p, now)
      touched.push(p)
    }
    if (mode !== 'training') this.keep(x.game, frameEnd)
    if (frameEnd) this.frameStart()
    this.commit(touched, now, frameEnd)
  }

  /** The finished frame as a row of this seat's history. */
  private row(seat: 0 | 1, x: StrokeDone, mode: Mode, ai: { level: number } | null, now: Date, partial: boolean): GameRow {
    const f = this.frames[seat]
    const at = Math.floor(now.getTime() / 1000)
    const id = `${at.toString(36)}-${((x.game?.seed ?? now.getTime()) >>> 0).toString(36)}`
    const opponent = mode === 'online' ? ONLINE : mode === 'ai' && ai ? (Math.max(0, Math.min(3, ai.level)) as 0 | 1 | 2 | 3) : DUEL
    const won = x.after.winner === seat ? 1 : 0
    const n = partial ? [0, 0, 0, 0, 0] as const : [f.pots, f.strokes, f.fouls, f.bestRun, Math.round(this.secs)] as const
    return [id, at, x.after.kind === '8ball' ? 0 : 1, opponent, won, ...n]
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
