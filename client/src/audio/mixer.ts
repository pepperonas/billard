import { MAX_VOICES, VoicePool } from './voices.ts'

/**
 * The mixing graph on any `BaseAudioContext` (the live one, or an `OfflineAudioContext` for the break render):
 *
 *   voices ─┐
 *   roll ───┼─> master (volume · on) ─> limiter (compressor, fast, ratio 20) ─> trim (−1.5 dB) ─> destination
 *   room ───┘                                                     ─> ceiling (soft clip, never above −1.2 dBFS)
 *
 * The master gain follows the settings (volume 0 or sound off = silent; the room is governed by the volume too). The
 * limiter catches the break, where a dozen clicks land within milliseconds; the trim and a soft-clip ceiling keep
 * its overshoot (a 1 ms attack lets the first millisecond through) under −1 dBFS whatever arrives: the ceiling's curve is
 * the identity up to 0.7 and bends smoothly towards 0.88; its input is clamped to ±1, so the output never exceeds
 * `ceilingCurve(1)` ≈ 0.867 (−1.24 dBFS).
 * `pool` = the voice limit (24, the quietest drops); `stop` is how an evicted voice is faded out.
 */
export const TRIM = 0.84 // ≈ −1.5 dB
/** The limiter's threshold (dB): low enough that a break's clacks are held together, soft hits keep their place. */
export const LIMIT_DB = -3
/** Fade for a level change or an evicted voice (s): short enough to follow, long enough not to click. */
export const FADE = 0.02
/** The fade of the background sounds (switch in the settings), seconds. */
export const AMBIENCE_FADE = 0.2

/** The ceiling's transfer curve at input `x` (−1..1): identity below 0.7, then a tanh knee towards 0.88. */
export function ceiling(x: number): number {
  const a = Math.abs(x)
  return a <= 0.7 ? x : Math.sign(x) * (0.7 + 0.18 * Math.tanh((a - 0.7) / 0.18))
}

export class Mixer {
  readonly master: GainNode
  readonly voices: GainNode
  readonly roll: GainNode
  readonly room: GainNode
  readonly pool = new VoicePool(MAX_VOICES)
  private readonly stops = new Map<number, (at: number) => void>()
  /** The master level the settings asked for is 0: no voice need be made. */
  silent = true
  /** Voices refused by the limit (quieter than all running ones) and running voices evicted for a louder one (renders). */
  dropped = 0
  evicted = 0

  constructor(readonly ctx: BaseAudioContext) {
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = LIMIT_DB
    limiter.knee.value = 4
    limiter.ratio.value = 20
    limiter.attack.value = 0.001
    limiter.release.value = 0.12
    const trim = ctx.createGain()
    trim.gain.value = TRIM
    const clip = ctx.createWaveShaper()
    const n = 2049
    const curve = new Float32Array(n)
    for (let i = 0; i < n; i++) curve[i] = ceiling((2 * i) / (n - 1) - 1)
    clip.curve = curve
    clip.oversample = 'none' // oversampling filters could overshoot the ceiling again
    this.master = ctx.createGain()
    this.master.gain.value = 0
    this.voices = ctx.createGain()
    this.roll = ctx.createGain()
    this.room = ctx.createGain()
    this.voices.connect(this.master)
    this.roll.connect(this.master)
    this.room.connect(this.master)
    this.master.connect(limiter).connect(trim).connect(clip).connect(ctx.destination)
  }

  /** The background sounds on or off: only the room bus, faded over about 0.2 s (3 time constants), never a click. */
  setAmbience(on: boolean, at = this.ctx.currentTime, immediate = false): void {
    if (immediate) this.room.gain.value = on ? 1 : 0 // at context creation: a scheduled fade would let the room sound for its first 0.1–0.2 s
    this.room.gain.cancelScheduledValues(at)
    this.room.gain.setTargetAtTime(on ? 1 : 0, at, AMBIENCE_FADE / 3)
  }

  /** The settings: `volume` 0..1, `on` = sound switched on. Faded, never a click. */
  setLevel(volume: number, on: boolean, at = this.ctx.currentTime): void {
    const v = on && Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 0
    this.silent = v === 0
    this.master.gain.cancelScheduledValues(at)
    this.master.gain.setTargetAtTime(v, at, FADE / 3)
  }

  /**
   * Asks the voice limit for a place: `null` = dropped (quieter than all 24 running). Evicts the quietest running voice
   * (faded out) when the limit is full. `stop` is kept to evict this voice later.
   */
  admit(gain: number, when: number, dur: number, stop: (at: number) => void): boolean {
    const r = this.pool.admit(gain, when, dur)
    if (!r) {
      this.dropped++
      return false
    }
    if (r.evict !== null) {
      this.evicted++
      this.stops.get(r.evict)?.(when)
      this.stops.delete(r.evict)
    }
    this.stops.set(r.id, stop)
    // forget the stop functions of voices that have ended, never of one still running: a long voice (the pocket) must
    // stay evictable and stoppable however many short ones came after it (insertion order is no measure of that)
    if (this.stops.size > 2 * MAX_VOICES) {
      const live = new Set(this.pool.ids(when))
      for (const id of this.stops.keys()) if (!live.has(id)) this.stops.delete(id)
    }
    return true
  }

  /** Stops every running voice at once (a new game, the main menu). */
  stopAll(at = this.ctx.currentTime): void {
    for (const s of this.stops.values()) s(at)
    this.stops.clear()
    this.pool.clear()
  }
}
