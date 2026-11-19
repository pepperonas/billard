import { play, type Game, type PlayInput, type PlayResult } from '../../shared/game/index.ts'

/**
 * One ball at one moment. `x,y,z` = position (z = height of the ball's bottom), `wx,wy,wz` =
 * angular velocity (spin). `potted` = the simulation's world flag. `out` = the ball left the
 * table (an `offTable` event at or before this moment); it implies `potted`.
 */
export type BallSnap = { id: number; x: number; y: number; z: number; wx: number; wy: number; wz: number; potted: boolean; out: boolean }
export type Snapshot = { t: number; balls: BallSnap[] }

/** Interpolates recorded snapshots. Position and spin are linear; `potted`/`out` flip when the snapshot that has them is reached. */
export class Playback {
  private cursor = 0
  constructor(private readonly snaps: Snapshot[]) {
    if (snaps.length === 0) throw new Error('Playback needs at least one snapshot')
  }

  get duration(): number {
    return this.snaps[this.snaps.length - 1]!.t
  }

  /** Time of the last `sample` call; `done` once it reached the end. */
  private last = 0
  get done(): boolean {
    return this.last >= this.duration
  }

  sample(t: number): Snapshot {
    const s = this.snaps
    this.last = t
    if (t <= s[0]!.t) return s[0]!
    const end = s[s.length - 1]!
    if (t >= end.t) return end
    // Time normally moves forward: resume from the last segment, search only if it moved back.
    let i = this.cursor
    if (i >= s.length - 1 || s[i]!.t > t) i = 0
    while (s[i + 1]!.t <= t) i++
    this.cursor = i
    const a = s[i]!
    const b = s[i + 1]!
    const k = (t - a.t) / (b.t - a.t)
    const lerp = (p: number, q: number) => p + (q - p) * k
    return {
      t,
      balls: a.balls.map((p, j) => {
        const q = b.balls[j]!
        // Same ball at the same index in every snapshot (world order is stable). A ball reaching
        // its flag only at b stays unflagged until b is sampled.
        return { id: p.id, x: lerp(p.x, q.x), y: lerp(p.y, q.y), z: lerp(p.z, q.z), wx: lerp(p.wx, q.wx), wy: lerp(p.wy, q.wy), wz: lerp(p.wz, q.wz), potted: p.potted, out: p.out }
      }),
    }
  }
}

export type Recorded = { result: PlayResult; playback: Playback | null }

/**
 * Plays the shot on the game (the game state advances) and records a snapshot per `onFrame`
 * call. The world handed to `onFrame` is live and read-only, so values are copied, never the
 * world. `out` comes from the result's `offTable` events. A rejected input (`ok: false`) yields
 * `playback: null`.
 */
export function recordShot(g: Game, input: PlayInput): Recorded {
  const snaps: Snapshot[] = []
  const result = play(g, input, (t, w) => {
    snaps.push({ t, balls: w.balls.map((b) => ({ id: b.id, x: b.p.x, y: b.p.y, z: b.z, wx: b.w.x, wy: b.w.y, wz: b.w.z, potted: b.potted, out: false })) })
  })
  if (!result.ok) return { result, playback: null }
  // `out` is derived after the run: the events are only complete in the result.
  const offAt = new Map<number, number>()
  for (const e of result.events) if (e.type === 'offTable' && !offAt.has(e.a)) offAt.set(e.a, e.t)
  for (const s of snaps) for (const b of s.balls) b.out = (offAt.get(b.id) ?? Infinity) <= s.t
  return { result, playback: new Playback(snaps) }
}
