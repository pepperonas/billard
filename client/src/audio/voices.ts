import type { SimEvent } from '../../../shared/sim/simulate.ts'
import type { Playback, Snapshot } from '../playback.ts'

/**
 * The sound's pure part (no Web Audio here, testable in Node): which voice a simulation event gets, how loud and how
 * high, the voice limit and the cursor that hands every event of a playback out exactly once per pass.
 *
 * Loudness and pitch depend only on the event's `speed` (m/s), never on the playback rate: slow motion stretches
 * when events arrive, the pitch stays.
 */
export type TableKind = 'pool' | 'snooker'
export type VoiceKind = 'ball' | 'cushion' | 'land' | 'pocketNet' | 'pocketLeather' | 'cue'

/** A voice to synthesize: `gain` linear (0..1, before the master volume), `freq` its main frequency (Hz), `dur` (s). */
export type Voice = { kind: VoiceKind; gain: number; freq: number; dur: number }

/** Below this linear gain (−40 dBFS) a voice is not heard over the room: none is made. */
export const HEAR = 0.01
/** At most this many short voices at once; a new one replaces the quietest (or is dropped if it is the quietest). */
export const MAX_VOICES = 24

/**
 * Gain from speed: `cap · min(1, speed / ref)^exp` — monotone in speed, never above `cap`. A non-finite or negative
 * speed gives 0.
 */
export function gainFor(speed: number, ref: number, cap: number, exp: number): number {
  if (!(speed > 0) || !Number.isFinite(speed)) return 0
  return cap * Math.pow(Math.min(1, speed / ref), exp)
}

/** 0..1: how hard the hit was relative to `ref` (for pitch and brightness). */
const hard = (speed: number, ref: number) => (speed > 0 && Number.isFinite(speed) ? Math.min(1, speed / ref) : 0)

/** The voice parameters per kind: reference speed (full loudness), cap, exponent of the gain curve. */
export const VOICE = {
  ball: { ref: 6, cap: 0.5, exp: 1.25 },
  cushion: { ref: 4, cap: 0.42, exp: 1.1 },
  land: { ref: 2.5, cap: 0.45, exp: 1 },
  pocket: { ref: 3, cap: 0.5, exp: 0.8 },
  cue: { ref: 8, cap: 0.45, exp: 0.9 },
} as const

const keep = (v: Voice): Voice | null => (v.gain >= HEAR ? v : null)

/** The voice of a simulation event (null: below the hearing threshold). Pockets differ by table: net or leather. */
export function voiceFor(e: SimEvent, table: TableKind): Voice | null {
  const s = e.speed
  switch (e.type) {
    case 'ball': {
      const p = VOICE.ball
      // phenolic click: 3–5 kHz, brighter when harder
      return keep({ kind: 'ball', gain: gainFor(s, p.ref, p.cap, p.exp), freq: 3000 + 2000 * hard(s, p.ref), dur: 0.06 })
    }
    case 'cushion': {
      const p = VOICE.cushion
      // dull rubber: the low-pass cut-off opens a little with the hit
      return keep({ kind: 'cushion', gain: gainFor(s, p.ref, p.cap, p.exp), freq: 260 + 700 * hard(s, p.ref), dur: 0.14 })
    }
    case 'land':
    case 'offTable': {
      const p = VOICE.land
      // a knock on slate (off the table: on the floor, a little lower)
      const low = e.type === 'offTable' ? 0.7 : 1
      return keep({ kind: 'land', gain: gainFor(s, p.ref, p.cap, p.exp), freq: (190 + 160 * hard(s, p.ref)) * low, dur: 0.09 })
    }
    case 'pocket': {
      const p = VOICE.pocket
      const g = Math.max(gainFor(s, p.ref, p.cap, p.exp), 0.12) // a pot is always heard
      return table === 'pool'
        ? keep({ kind: 'pocketNet', gain: g, freq: 110 + 60 * hard(s, p.ref), dur: 0.75 })
        : keep({ kind: 'pocketLeather', gain: g * 0.85, freq: 85 + 40 * hard(s, p.ref), dur: 0.2 })
    }
  }
  return null
}

/** The cue tip on the cue ball (leather on phenolic) for a stroke of `power` (0..8). */
export function cueVoice(power: number): Voice | null {
  const p = VOICE.cue
  return keep({ kind: 'cue', gain: gainFor(power, p.ref, p.cap, p.exp), freq: 1100 + 900 * hard(power, p.ref), dur: 0.05 })
}

/**
 * The rolling noise's gain for the summed speed (m/s) of the balls rolling on the cloth: soft, monotone, capped.
 * Below 0.02 m/s it is silent.
 */
export function rollGain(speedSum: number): number {
  if (!(speedSum > 0.02) || !Number.isFinite(speedSum)) return 0
  return 0.14 * Math.min(1, Math.sqrt(speedSum / 6))
}

/** The rolling noise's low-pass cut-off (Hz) for the summed speed: faster rolling sounds brighter. */
export const rollCutoff = (speedSum: number) => 180 + 520 * Math.min(1, Math.max(0, speedSum) / 6)

/**
 * The summed horizontal speed (m/s) of the balls rolling on the cloth between two snapshots `step` playback seconds
 * apart: only balls on the cloth (z = 0), not pocketed, present in both under the same index.
 */
export function rollSpeed(a: Snapshot | null, b: Snapshot, step: number): number {
  if (!a || !(step > 0)) return 0
  let sum = 0
  const n = Math.min(a.balls.length, b.balls.length)
  for (let i = 0; i < n; i++) {
    const p = a.balls[i]!
    const q = b.balls[i]!
    if (p.id !== q.id || p.potted || q.potted || p.z > 1e-4 || q.z > 1e-4) continue
    sum += Math.hypot(q.x - p.x, q.y - p.y) / step
  }
  return sum
}

/**
 * The voice limit: at most `max` short voices sound at once. `admit` with a voice's gain and time span returns whether
 * it may play and which running voice (by id) to stop for it — always the quietest; a new voice quieter than every
 * running one is dropped instead. Voices end by themselves at `end` (no callback needed).
 */
export class VoicePool {
  private live: { id: number; gain: number; end: number }[] = []
  private next = 1
  constructor(readonly max = MAX_VOICES) {}

  get size(): number {
    return this.live.length
  }

  /** The gains of the voices running at `now` (tests). */
  gains(now: number): number[] {
    this.prune(now)
    return this.live.map((v) => v.gain)
  }

  /** The ids of the voices running at `now` (the mixer keeps stop handles for exactly these). */
  ids(now: number): number[] {
    this.prune(now)
    return this.live.map((v) => v.id)
  }

  admit(gain: number, now: number, dur: number): { id: number; evict: number | null } | null {
    this.prune(now)
    const v = { id: this.next++, gain, end: now + dur }
    if (this.live.length < this.max) {
      this.live.push(v)
      return { id: v.id, evict: null }
    }
    let q = 0
    for (let i = 1; i < this.live.length; i++) if (this.live[i]!.gain < this.live[q]!.gain) q = i
    if (gain <= this.live[q]!.gain) return null
    const evict = this.live[q]!.id
    this.live[q] = v
    return { id: v.id, evict }
  }

  clear(): void {
    this.live = []
  }

  private prune(now: number): void {
    if (this.live.some((v) => v.end <= now)) this.live = this.live.filter((v) => v.end > now)
  }
}

/**
 * Hands out a playback's events exactly once per pass. `take(pb, t)` returns the events since the last call up to
 * playback time `t`. A new pass starts by itself when the playback changes or time goes back (a replay of the same
 * playback starts at 0) — then the events are given again from the start, once more.
 */
export class EventCursor {
  private pb: Playback | null = null
  private t = -1

  take(pb: Playback, t: number): { events: SimEvent[]; from: number } {
    if (pb !== this.pb || t < this.t) {
      this.pb = pb
      this.t = -1
    }
    const from = this.t
    if (t <= from) return { events: [], from }
    this.t = t
    return { events: pb.events(from, t), from }
  }

  reset(): void {
    this.pb = null
    this.t = -1
  }
}
