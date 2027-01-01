import type { SimEvent } from '../../../shared/sim/simulate.ts'
import { makeTable } from '../../../shared/sim/table.ts'
import type { Playback, Snapshot } from '../playback.ts'

/**
 * The sound's pure part (no Web Audio here, testable in Node): which voice a simulation event gets, how loud and how
 * high, the voice limit and the cursor that hands every event of a playback out exactly once per pass.
 *
 * Loudness and brightness depend only on the event's `speed` (m/s), never on the playback rate: slow motion stretches
 * when events arrive, the pitch stays. A ball-ball contact is a phenolic clack: a short burst of filtered noise through
 * two low-Q resonances fixed per ball pair (a knock band near 2.1 kHz and a body near 900 Hz), no sustained tone — a
 * ring of high sine partials is what made it sound like glass beads. A harder hit is louder, brighter (the knock band
 * comes up, the transient's low-pass opens) and snappier (shorter attack), never higher.
 */
export type TableKind = 'pool' | 'snooker'
export type VoiceKind = 'ball' | 'jaw' | 'cushion' | 'land' | 'pocketNet' | 'pocketLeather' | 'cue' | 'returnRoll' | 'thud' | 'glass' | 'smash' | 'splash'

/**
 * The ball clack's synthesis parameters (all from the pair and the hit speed, see `clackFor`): the knock band `hi`
 * and the body `lo` (Hz, band-pass centres) with their Q, levels and decay time constants (s); the onset `attack` (s);
 * the broadband transient (`snap` level, low-pass `cut` Hz, decay `tauSnap`); an optional faint inharmonic tone
 * (`tone` level, 0 = none, at `toneHz`, decay `tauTone`). Levels are relative to each other; the voice gain scales all.
 */
export type Clack = {
  hi: number
  lo: number
  qHi: number
  qLo: number
  hiLevel: number
  loLevel: number
  tauHi: number
  tauLo: number
  attack: number
  snap: number
  cut: number
  tauSnap: number
  tone: number
  toneHz: number
  tauTone: number
}

/**
 * A voice to synthesize: `gain` linear (0..1, before the master volume), `freq` its main frequency (Hz), `dur` (s),
 * `cut` (ball, jaw) the low-pass cut-off (Hz) of its noise transient — how bright the hit is; `clack` (ball only) the
 * clack's parameters.
 */
export type Voice = { kind: VoiceKind; gain: number; freq: number; dur: number; cut?: number; clack?: Clack; hard?: number; seed?: number; /** A recording played slower (slow motion). */ rate?: number }

/** A value 0..1 from an event alone (the pair and its time): picks and detunes a recorded hit the same way in every render. */
export function eventSeed(a: number, b: number, t: number): number {
  return pairHash(a, b, Math.round((Number.isFinite(t) ? t : 0) * 10000) | 0)
}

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

/**
 * The voice parameters per kind: reference speed (full loudness), cap, exponent of the gain curve. The ball curve is
 * flat enough (exponent 0.9 up to 4 m/s) that a 0.4 m/s touch sits ~18 dB under a full hit: heard in a break.
 */
export const VOICE = {
  ball: { ref: 4, cap: 0.5, exp: 0.9 },
  jaw: { ref: 4, cap: 0.4, exp: 0.9 },
  cushion: { ref: 4, cap: 0.42, exp: 1.1 },
  land: { ref: 2.5, cap: 0.45, exp: 1 },
  pocket: { ref: 3, cap: 0.5, exp: 0.8 },
  cue: { ref: 8, cap: 0.45, exp: 0.9 },
  thud: { ref: 3, cap: 0.3, exp: 1 },
} as const

const keep = (v: Voice): Voice | null => (v.gain >= HEAR ? v : null)

/**
 * The clack's two resonances: the knock band and the wooden body (Hz), each pair within ± `spread` of them. Phenolic
 * resin clacks with its energy around 1.5–3 kHz and a body of 0.6–1.2 kHz; nothing rings as a pure tone.
 */
export const CLACK = { hi: 2100, lo: 900, spread: 0.05, qHi: 2, qLo: 2.5 } as const

/** A pair hash spread evenly over 0..1 (order does not matter); `salt` gives an independent second value. */
function pairHash(a: number, b: number, salt: number): number {
  const lo = Math.min(a, b)
  const hi = Math.max(a, b)
  let h = Math.imul(lo + 1, 0x9e3779b1) ^ Math.imul(hi + 7, 0x85ebca77) ^ Math.imul(salt, 0x27d4eb2f)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}

/**
 * The fixed resonances (Hz) of a ball pair, from the two ids only (order does not matter): the knock band around
 * 2.1 kHz and the body around 900 Hz, each spread by its own hash over ± 5 %. A ball against nothing known uses −1.
 */
export function pairResonances(a: number, b: number): { hi: number; lo: number } {
  const k = CLACK.spread
  return { hi: CLACK.hi * (1 + k * (2 * pairHash(a, b, 0) - 1)), lo: CLACK.lo * (1 + k * (2 * pairHash(a, b, 1) - 1)) }
}

/** The transient's low-pass: 1.5 kHz for the softest touch (a dull tock), 7 kHz from the ball reference speed on. */
export const CUT_SOFT = 1500
export const CUT_HARD = 7000
/** The ball (and jaw) transient's low-pass cut-off (Hz) for a hit at `speed`: opens with the hit, monotone. */
export const transientCut = (speed: number) => CUT_SOFT + (CUT_HARD - CUT_SOFT) * Math.sqrt(hard(speed, VOICE.ball.ref))

/**
 * The clack of a ball pair (`a`, `b`) meeting at `speed`, continuous in speed. With `x = √(speed / ref)` (0 soft, 1 from
 * 4 m/s on): the knock band rises from 0.2 to 1.2 of the body (soft = a dull tock under 1.5 kHz, hard = a sharp clack),
 * the onset shortens from 3 ms to 0.4 ms, the broadband snap comes up and its low-pass opens 1.5 → 7 kHz. The bodies
 * decay with τ 4–6.5 ms (−40 dB ≈ 30 ms). The faint tone at 2.44 kHz ± 2 % per pair (inharmonic to both resonances
 * for every pair: never within 8 % of a whole multiple) sits 24 dB under the loudest band and is gone in under 15 ms:
 * a hint of hard material, no ring.
 */
export function clackFor(speed: number, a: number, b: number): Clack {
  const x = Math.sqrt(hard(speed, VOICE.ball.ref))
  const r = pairResonances(a, b)
  const hiLevel = 0.2 + 1.0 * x
  const loLevel = 1
  return {
    hi: r.hi,
    lo: r.lo,
    qHi: CLACK.qHi,
    qLo: CLACK.qLo,
    hiLevel,
    loLevel,
    tauHi: 0.005 - 0.001 * x,
    tauLo: 0.0065 - 0.0005 * x,
    attack: 0.003 - 0.0026 * x,
    snap: 0.15 + 0.85 * x,
    cut: transientCut(speed),
    tauSnap: 0.0012,
    tone: 0.063 * Math.max(hiLevel, loLevel),
    toneHz: 2440 * (1 + 0.02 * (2 * pairHash(a, b, 2) - 1)),
    tauTone: 0.0025,
  }
}

/** Per table kind: which cushion segments are pocket jaws (built once from the table geometry). */
const jaws = new Map<TableKind, boolean[]>()
function isJaw(table: TableKind, seg: number | undefined): boolean {
  if (seg === undefined) return false
  let j = jaws.get(table)
  if (!j) jaws.set(table, (j = makeTable(table).cushions.map((c) => c.kind === 'jaw')))
  return j[seg] === true
}

/** The voice of a simulation event (null: below the hearing threshold). Pockets differ by table: net or leather. */
export function voiceFor(e: SimEvent, table: TableKind): Voice | null {
  const s = e.speed
  switch (e.type) {
    case 'ball': {
      const p = VOICE.ball
      // phenolic clack: filtered noise through the pair's resonances, brighter and snappier (not higher) when harder
      const c = clackFor(s, e.a, e.b ?? -1)
      return keep({ kind: 'ball', gain: gainFor(s, p.ref, p.cap, p.exp), freq: c.hi, dur: 0.06, cut: c.cut, clack: c, hard: hard(s, p.ref), seed: eventSeed(e.a, e.b ?? -1, e.t) })
    }
    case 'cushion': {
      if (isJaw(table, e.seg)) {
        // a ball against a pocket jaw: a harder knock (rubber facing, wood behind) — the click before a pot
        const p = VOICE.jaw
        return keep({ kind: 'jaw', gain: gainFor(s, p.ref, p.cap, p.exp), freq: 1900, dur: 0.1, cut: transientCut(s), hard: hard(s, p.ref), seed: eventSeed(e.a, -2 - (e.seg ?? 0), e.t) })
      }
      const p = VOICE.cushion
      // dull rubber: the low-pass cut-off opens a little with the hit
      return keep({ kind: 'cushion', gain: gainFor(s, p.ref, p.cap, p.exp), freq: 260 + 700 * hard(s, p.ref), dur: 0.14, hard: hard(s, p.ref), seed: eventSeed(e.a, -2 - (e.seg ?? 0), e.t) })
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
      const h = hard(s, p.ref)
      const seed = eventSeed(e.a, -100, e.t)
      return table === 'pool'
        ? keep({ kind: 'pocketNet', gain: g, freq: 110 + 60 * h, dur: 0.75, hard: h, seed })
        : keep({ kind: 'pocketLeather', gain: g * 0.85, freq: 85 + 40 * h, dur: 0.25, hard: h, seed })
    }
  }
  return null
}

/** The cue tip on the cue ball (leather on phenolic) for a stroke of `power` (0..8). */
export function cueVoice(power: number): Voice | null {
  const p = VOICE.cue
  return keep({ kind: 'cue', gain: gainFor(power, p.ref, p.cap, p.exp), freq: 1100 + 900 * hard(power, p.ref), dur: 0.05, hard: hard(power, p.ref), seed: eventSeed(0, -200, power) })
}

/**
 * A potted ball inside the pocket: against the back of the pocket or landing at the bottom of the hole (`soft`: in a
 * snooker net, quieter and lower) at `speed` m/s — a low, short, dull knock (a low tone under 200 Hz and a little
 * low-passed noise under 600 Hz), louder with the speed.
 */
export function thudVoice(speed: number, soft: boolean): Voice | null {
  const p = VOICE.thud
  const g = gainFor(speed, p.ref, p.cap, p.exp) * (soft ? 0.55 : 1)
  const h = hard(speed, p.ref)
  return keep({ kind: 'thud', gain: g, freq: (soft ? 85 : 120) + 40 * h, dur: soft ? 0.1 : 0.08, cut: (soft ? 300 : 420) + 150 * h })
}

/**
 * What a potted ball knocks against on its computed way (render/pocket-world.ts): the leather, the boot under the
 * pocket (deeper, hollow), a net, the wood of the ball return, another ball in there (a clack, muffled by distance).
 */
export function knockVoice(kind: 'leather' | 'boot' | 'net' | 'ball' | 'board', speed: number): Voice | null {
  if (kind === 'ball') {
    const v = voiceFor({ t: speed, type: 'ball', a: 1, b: 2, speed: speed * 0.8 }, 'pool')
    return v && keep({ ...v, gain: v.gain * 0.6 })
  }
  const v = thudVoice(speed, kind === 'net')
  if (!v) return null
  if (kind === 'boot') return { ...v, freq: v.freq * 0.82, dur: 0.12 }
  if (kind === 'board') return { ...v, freq: v.freq * 1.6, cut: 1100 }
  return v
}

/**
 * The tavern's pint (render/pint-world.ts): the cue or the rail against the glass (a ringing knock), beer running out,
 * the glass bursting on the floor (a recording when the bank has one).
 */
export function glassVoice(kind: 'touch' | 'knock' | 'spill' | 'smash' | 'chink', speed: number, slow = 1): Voice | null {
  // in slow motion everything is drawn out and deeper — not as much as the picture, or nothing would be left of it
  const r = slow < 0.9 ? 0.34 + 0.4 * Math.min(1, slow / 0.5) : 1
  // a piece of it on the boards: thin and high, each its own note
  if (kind === 'chink') return keep({ kind: 'glass', gain: 0.015 + 0.03 * Math.min(1, speed / 3), freq: (3300 + 2600 * ((speed * 13.7) % 1)) * r, dur: 0.1 / r })
  if (kind === 'smash') return keep({ kind: 'smash', gain: 0.62, freq: 3100 * r, dur: 1.6 / r, hard: -1, seed: (speed * 7.31) % 1, ...(r < 1 ? { rate: r } : {}) })
  if (kind === 'spill') return keep({ kind: 'splash', gain: 0.14, freq: 620 * r, dur: 0.8 / r })
  const h = Math.min(1, Math.max(0, speed) / 1.6)
  return keep({ kind: 'glass', gain: 0.05 + 0.24 * Math.sqrt(h), freq: (kind === 'touch' ? 2350 : 1720) * r, dur: (0.12 + 0.25 * h) / r })
}

/** Level of the rumble under the table: `gully` = the summed speed inside the cabinet, `tray` in the open return. */
export function underGain(gully: number, tray: number): number {
  const s = Math.max(0, gully) + 0.7 * Math.max(0, tray)
  return s > 0.03 && Number.isFinite(s) ? 0.16 * Math.min(1, Math.sqrt(s / 3)) : 0
}
/** Its low-pass (Hz): dull inside the cabinet, brighter once a ball rolls in the open tray. */
export const underCutoff = (gully: number, tray: number) => 170 + 110 * Math.min(1, gully / 1.5) + 260 * Math.min(1, tray)

/** Seconds the recorded drop into the channel lasts (synthesized without a recording). */
const RETURN_ROLL = 1.0

/**
 * A ball rolling down the ball return under the table: a quiet roll that dies away (a recording when the bank has
 * one, `seed` 0..1 picks which; else a muffled synthesized roll).
 */
export function returnVoice(seed = 0.5): Voice | null {
  // the clips differ in how the ball drops and rolls, not in loudness (the gain is fixed): any of them, by the seed
  return keep({ kind: 'returnRoll', gain: RETURN_GAIN, freq: 220, dur: RETURN_ROLL, hard: -1, seed })
}
/** The ball return's level: the recording (inside a pool table, the drop into the channel and the roll) is peaky. */
export const RETURN_GAIN = 0.08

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
