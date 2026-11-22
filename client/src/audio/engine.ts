import type { SimEvent } from '../../../shared/sim/simulate.ts'
import { FADE, Mixer } from './mixer.ts'
import { cueVoice, rollCutoff, rollGain, rollSpeed, voiceFor, type TableKind, type Voice } from './voices.ts'
import type { Playback } from '../playback.ts'

/**
 * The synthesized sound (no files): every voice is built from oscillators and noise on the fly, parameters from
 * voices.ts. `Synth` works on any `BaseAudioContext` — the live one (`createAudio`) and an `OfflineAudioContext`
 * (`renderShot`, the break render of the e2e audio script) run the same code.
 *
 * Live rules: the `AudioContext` is made at Play or at the first quiet moment after a gesture, never before; it is
 * suspended while the tab is hidden; the noise buffers are made once at that unlock, so nothing is generated when a
 * stroke is released. The session feeds the sink: the events of each playback window (scheduled within the frame they
 * fall in — slow motion stretches their timing, the pitch stays), the cue tip when the cue reaches the ball, the
 * rolling balls' summed speed.
 */

/** What the session tells the sound (all optional to listen to; cheap when nothing is unlocked). */
export interface SoundSink {
  /** Events of the playback window (from, to] (playback seconds; from < 0 = the first window), `dt` = the real frame. */
  events(evs: readonly SimEvent[], from: number, to: number, dt: number): void
  /** The cue tip reached the cue ball with this power (0..8). Not called for a replay. */
  strike(power: number): void
  /** The summed speed (m/s) of the balls rolling on the cloth this frame. */
  roll(speedSum: number): void
}

/** Events are scheduled this far ahead (s) so a whole frame's worth can be spread over the frame. */
const LOOKAHEAD = 0.03

type Noise = { white: AudioBuffer; brown: AudioBuffer }

/** Noise buffers (made once): 1 s white, 2 s brown (integrated white, for rolling and the room). A fixed LCG seed. */
export function makeNoise(ctx: BaseAudioContext): Noise {
  const sr = ctx.sampleRate
  const white = ctx.createBuffer(1, sr, sr)
  const brown = ctx.createBuffer(1, 2 * sr, sr)
  let s = 0x2545f491
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2147483648 - 1
  }
  const w = white.getChannelData(0)
  for (let i = 0; i < w.length; i++) w[i] = rnd()
  const b = brown.getChannelData(0)
  let last = 0
  for (let i = 0; i < b.length; i++) {
    last = (last + 0.02 * rnd()) / 1.02
    b[i] = last * 3.5
  }
  // the loop seam of the brown buffer: fade both ends a little so it does not tick
  const seam = Math.floor(sr * 0.01)
  for (let i = 0; i < seam; i++) {
    const k = i / seam
    b[i]! *= k
    b[b.length - 1 - i]! *= k
  }
  return { white, brown }
}

export class Synth {
  private rollSrc: AudioBufferSourceNode | null = null
  private rollLp: BiquadFilterNode | null = null
  private lastRoll = -1

  constructor(
    readonly ctx: BaseAudioContext,
    readonly mix: Mixer,
    readonly noise: Noise,
  ) {}

  /** An envelope gain: 0 → peak in `attack`, exponential down to silence over `decay`. */
  private env(peak: number, when: number, attack: number, decay: number): GainNode {
    const g = this.ctx.createGain()
    g.gain.setValueAtTime(0, when)
    g.gain.linearRampToValueAtTime(peak, when + attack)
    g.gain.exponentialRampToValueAtTime(1e-4, when + attack + decay)
    return g
  }

  private osc(type: OscillatorType, freq: number, when: number, end: number, out: AudioNode, peak: number, attack: number, decay: number, glide = 1): void {
    const o = this.ctx.createOscillator()
    o.type = type
    o.frequency.setValueAtTime(freq, when)
    if (glide !== 1) o.frequency.exponentialRampToValueAtTime(freq * glide, when + attack + decay)
    o.connect(this.env(peak, when, attack, decay)).connect(out)
    o.start(when)
    o.stop(end)
  }

  /** A noise burst through a filter. `buf` white or brown; the start offset varies so bursts never repeat exactly. */
  private burst(buf: AudioBuffer, filter: BiquadFilterType, freq: number, q: number, when: number, end: number, out: AudioNode, peak: number, attack: number, decay: number): AudioBufferSourceNode {
    const src = this.ctx.createBufferSource()
    src.buffer = buf
    src.loop = true
    const f = this.ctx.createBiquadFilter()
    f.type = filter
    f.frequency.value = freq
    f.Q.value = q
    src.connect(f).connect(this.env(peak, when, attack, decay)).connect(out)
    src.start(when, ((when * 7919) % 1) * (buf.duration - 0.05))
    src.stop(end)
    return src
  }

  /** Plays a voice at `when` (context seconds) through the voice limit. */
  play(v: Voice, when: number): void {
    if (this.mix.silent) return
    const end = when + v.dur + 0.03
    let out: GainNode | null = null
    const stop = (at: number) => {
      if (!out) return
      const t = Math.max(at, when)
      out.gain.cancelScheduledValues(t)
      out.gain.setTargetAtTime(0, t, FADE / 4)
    }
    // the voice limit first: a dropped voice costs no node at all
    if (!this.mix.admit(v.gain, when, v.dur, stop)) return
    out = this.ctx.createGain()
    out.gain.value = v.gain
    out.connect(this.mix.voices)
    const { white, brown } = this.noise
    const f = v.freq
    switch (v.kind) {
      case 'ball':
        // phenolic: damped inharmonic sines round 3–5 kHz plus a noise transient
        this.osc('sine', f, when, end, out, 0.7, 0.0005, 0.032)
        this.osc('sine', f * 1.52, when, end, out, 0.35, 0.0005, 0.022)
        this.osc('sine', f * 2.27, when, end, out, 0.18, 0.0005, 0.014)
        this.burst(white, 'highpass', 2500, 0.7, when, end, out, 0.55, 0.0003, 0.006)
        break
      case 'cushion':
        // dull rubber: low-passed noise and a soft low thump
        this.burst(brown, 'lowpass', f, 0.7, when, end, out, 1, 0.003, 0.11)
        this.osc('sine', 95, when, end, out, 0.6, 0.003, 0.08, 0.8)
        break
      case 'land':
        // a knock on slate: a falling low tone and a short hard click
        this.osc('sine', f, when, end, out, 0.9, 0.001, 0.07, 0.8)
        this.burst(white, 'bandpass', 1400, 1.5, when, end, out, 0.4, 0.0005, 0.012)
        break
      case 'pocketNet': {
        // the drop (a thump) and the ball rolling down the net: band-passed noise, trembling, dying away
        this.osc('sine', f, when, end, out, 0.8, 0.002, 0.1, 0.7)
        const am = this.ctx.createGain()
        am.gain.value = 0.6
        const lfo = this.ctx.createOscillator()
        lfo.frequency.value = 17
        const depth = this.ctx.createGain()
        depth.gain.value = 0.4
        lfo.connect(depth).connect(am.gain)
        lfo.start(when)
        lfo.stop(end)
        am.connect(out)
        this.burst(white, 'bandpass', 900, 0.9, when + 0.04, end, am, 0.35, 0.06, v.dur - 0.12)
        break
      }
      case 'pocketLeather':
        // a leather pocket catches the ball: a muffled thud, nothing rolls
        this.burst(brown, 'lowpass', 500, 0.7, when, end, out, 0.9, 0.003, 0.09)
        this.osc('sine', f, when, end, out, 0.8, 0.003, 0.12, 0.85)
        break
      case 'cue':
        // leather tip on phenolic: a short band-passed tick, a tone and a little body
        this.burst(white, 'bandpass', f * 1.6, 1.2, when, end, out, 0.8, 0.0005, 0.008)
        this.osc('sine', f, when, end, out, 0.5, 0.0005, 0.018)
        this.osc('sine', 220, when, end, out, 0.4, 0.001, 0.03)
        break
    }
  }

  /** Plays the voices of simulation events, each at `at(e)` (context seconds). */
  events(evs: readonly SimEvent[], table: TableKind, at: (e: SimEvent) => number): void {
    if (this.mix.silent) return
    for (const e of evs) {
      const v = voiceFor(e, table)
      if (v) this.play(v, at(e))
    }
  }

  /** Starts the rolling noise (looped brown noise through a low-pass; its level is `mix.roll`, 0 at rest). */
  startRoll(when = 0): void {
    const src = this.ctx.createBufferSource()
    src.buffer = this.noise.brown
    src.loop = true
    const lp = this.ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = rollCutoff(0)
    lp.Q.value = 0.5
    this.mix.roll.gain.value = 0
    src.connect(lp).connect(this.mix.roll)
    src.start(when)
    this.rollSrc = src
    this.rollLp = lp
  }

  /** The rolling level for the summed speed, glided (updated only when it changes noticeably). */
  setRoll(speedSum: number, at: number): void {
    if (!this.rollLp) return
    const g = rollGain(speedSum)
    if (Math.abs(g - this.lastRoll) < 0.002) return
    this.lastRoll = g
    this.mix.roll.gain.setTargetAtTime(g, at, 0.05)
    this.rollLp.frequency.setTargetAtTime(rollCutoff(speedSum), at, 0.05)
  }

  /**
   * The room: a quiet club murmur (band-passed brown noise, slowly swelling) and a faint chatter band. Governed by the
   * master volume like everything else. `clink` plays a glass clink (the live engine calls it now and then).
   */
  startRoom(when = 0): void {
    const ctx = this.ctx
    const layer = (buf: AudioBuffer, freq: number, q: number, level: number, swell: number, rate: number) => {
      const src = ctx.createBufferSource()
      src.buffer = buf
      src.loop = true
      const f = ctx.createBiquadFilter()
      f.type = 'bandpass'
      f.frequency.value = freq
      f.Q.value = q
      const g = ctx.createGain()
      g.gain.value = level
      const lfo = ctx.createOscillator()
      lfo.frequency.value = rate
      const d = ctx.createGain()
      d.gain.value = swell
      lfo.connect(d).connect(g.gain)
      src.connect(f).connect(g).connect(this.mix.room)
      src.start(when)
      lfo.start(when)
    }
    layer(this.noise.brown, 420, 0.6, 0.05, 0.018, 0.13)
    layer(this.noise.white, 1700, 2.2, 0.0035, 0.0015, 0.29)
  }

  /** A glass clink (two glasses touching): inharmonic high partials, ringing briefly. */
  clink(when: number, level = 0.012): void {
    if (this.mix.silent) return
    const out = this.ctx.createGain()
    out.gain.value = level
    out.connect(this.mix.room)
    for (const [t, base] of [[0, 2380], [0.07, 2610]] as const) {
      const end = when + t + 0.5
      this.osc('sine', base, when + t, end, out, 1, 0.001, 0.4)
      this.osc('sine', base * 1.58, when + t, end, out, 0.5, 0.001, 0.28)
      this.osc('sine', base * 2.23, when + t, end, out, 0.3, 0.001, 0.18)
    }
  }

  /** Stops every voice and the rolling (a new game). */
  hush(at: number): void {
    this.mix.stopAll(at)
    this.lastRoll = -1
    this.mix.roll.gain.cancelScheduledValues(at)
    this.mix.roll.gain.setTargetAtTime(0, at, FADE / 3)
  }

  dispose(): void {
    this.rollSrc?.stop()
  }
}

/** The live sound's settings: the table (for the pocket voice), the volume and on/off. */
export type AudioDeps = {
  table: () => TableKind
  volume: number
  on: boolean
  win?: Window & typeof globalThis
  /** True when the (~280 ms) context construction may run now: no stroke, no playback, no pointer down. Default: always. */
  quiet?: () => boolean
  /** Milliseconds clock (default `performance.now`). */
  now?: () => number
}

/** A gesture's deferred unlock is given up after this long without a quiet moment (the next gesture tries again). */
export const UNLOCK_WINDOW_MS = 4000

/**
 * The live engine. Nothing is created before a gesture: `unlockNow()` (called inside a user gesture, e.g. the menu's
 * Play) makes the context at once; otherwise a pointerdown/keydown anywhere only records its time and `tick()` makes the
 * context at the first quiet moment within `UNLOCK_WINDOW_MS` of it (the construction is one ~280 ms task, so never in
 * the middle of a pull or a playback). Before that the sink does nothing. Hidden tab = suspended context.
 */
export function createAudio(o: AudioDeps) {
  const win = o.win ?? window
  let volume = o.volume
  let on = o.on
  let ctx: AudioContext | null = null
  let synth: Synth | null = null
  let pendingRoll = 0
  let clinkTimer: ReturnType<typeof setTimeout> | null = null

  function scheduleClink(): void {
    clinkTimer = setTimeout(() => {
      if (ctx && synth && ctx.state === 'running' && !win.document.hidden) synth.clink(ctx.currentTime + 0.02, 0.008 + 0.008 * Math.random())
      scheduleClink()
    }, 6000 + 14000 * Math.random())
  }

  const quiet = o.quiet ?? (() => true)
  const now = o.now ?? (() => performance.now())
  let gestureAt: number | null = null

  function create(): void {
    if (ctx) return
    const Ctor = win.AudioContext ?? (win as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return
    try {
      ctx = new Ctor({ latencyHint: 'interactive' })
    } catch (e) {
      console.warn('no audio', e)
      return
    }
    const mix = new Mixer(ctx)
    synth = new Synth(ctx, mix, makeNoise(ctx))
    synth.startRoll()
    synth.startRoom()
    mix.setLevel(volume, on)
    void ctx.resume()
    if (win.document.hidden) void ctx.suspend()
    scheduleClink()
  }
  /** A gesture: remember when (the context is made at the next quiet frame); a suspended context is resumed. */
  function gesture(): void {
    if (ctx) {
      if (ctx.state === 'suspended' && !win.document.hidden) void ctx.resume()
      return
    }
    gestureAt = now()
  }
  win.addEventListener('pointerdown', gesture, true)
  win.addEventListener('keydown', gesture, true)
  const onVisibility = () => {
    if (!ctx) return
    if (win.document.hidden) void ctx.suspend()
    else void ctx.resume()
  }
  win.document.addEventListener('visibilitychange', onVisibility)

  const sink: SoundSink = {
    events(evs, from, to, dt) {
      if (!ctx || !synth || ctx.state !== 'running') return
      const now = ctx.currentTime + LOOKAHEAD
      const t0 = Math.max(0, from)
      const span = to - t0
      synth.events(evs, o.table(), (e) => now + (span > 0 ? Math.min(1, Math.max(0, (e.t - t0) / span)) : 0) * Math.max(0, dt))
    },
    strike(power) {
      if (!ctx || !synth || ctx.state !== 'running') return
      const v = cueVoice(power)
      if (v) synth.play(v, ctx.currentTime + 0.005)
    },
    roll(speedSum) {
      pendingRoll = speedSum
    },
  }

  return {
    sink,
    /** Once a frame after the session: applies the rolling level told this frame (none told = 0). */
    tick(): void {
      if (!ctx && gestureAt !== null) {
        if (now() - gestureAt > UNLOCK_WINDOW_MS) gestureAt = null
        else if (quiet()) {
          gestureAt = null
          create()
        }
      }
      if (ctx && synth && ctx.state === 'running') synth.setRoll(pendingRoll, ctx.currentTime)
      pendingRoll = 0
    },
    /** Makes the context now (idempotent). Only inside a user gesture, or the browser keeps it suspended. */
    unlockNow(): void {
      gestureAt = null
      create()
    },
    setLevel(v: number, enabled: boolean): void {
      volume = v
      on = enabled
      synth?.mix.setLevel(volume, on)
    },
    /** A new game, the main menu: no voice or rolling of the old game goes on. */
    reset(): void {
      if (ctx && synth) synth.hush(ctx.currentTime)
    },
    /** For the debug hook and the e2e check. */
    state: () => ({ unlocked: ctx !== null, context: ctx?.state ?? null, voices: ctx && synth ? synth.mix.pool.ids(ctx.currentTime).length : 0, silent: synth?.mix.silent ?? true, master: synth?.mix.master.gain.value ?? 0 }),
    dispose(): void {
      win.removeEventListener('pointerdown', gesture, true)
      win.removeEventListener('keydown', gesture, true)
      win.document.removeEventListener('visibilitychange', onVisibility)
      if (clinkTimer) clearTimeout(clinkTimer)
      synth?.dispose()
      void ctx?.close()
    },
  }
}
export type Audio = ReturnType<typeof createAudio>

/** One stroke for the offline render: its events, the rolling speed over time, the cue's power. */
export type ShotSound = { events: readonly SimEvent[]; roll: readonly { t: number; speed: number }[]; power: number; table: TableKind; duration: number }

/**
 * Renders a stroke offline (mono, through the same mixer and limiter, volume 1, the room on, one clink): the cue tip
 * at 0.1 s, the playback 0.09 s later (the forward stroke). Returns the samples.
 */
export async function renderShot(s: ShotSound, sampleRate = 48000): Promise<Float32Array> {
  const start = 0.1
  const play0 = start + 0.09
  const len = Math.ceil((play0 + s.duration + 1.2) * sampleRate)
  const ctx = new OfflineAudioContext(1, len, sampleRate)
  const mix = new Mixer(ctx)
  mix.master.gain.value = 1
  mix.silent = false
  const synth = new Synth(ctx, mix, makeNoise(ctx))
  synth.startRoll()
  synth.startRoom()
  const v = cueVoice(s.power)
  if (v) synth.play(v, start)
  synth.events(s.events, s.table, (e) => play0 + e.t)
  for (const r of s.roll) synth.setRoll(r.speed, play0 + r.t)
  synth.setRoll(0, play0 + s.duration)
  synth.clink(play0 + Math.min(1.5, s.duration * 0.6))
  const buf = await ctx.startRendering()
  return buf.getChannelData(0)
}

/** A 16-bit PCM mono WAV of the samples (clamped to ±1). */
export function wav(samples: Float32Array, sampleRate = 48000): Uint8Array {
  const n = samples.length
  const out = new Uint8Array(44 + 2 * n)
  const v = new DataView(out.buffer)
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + 2 * n, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, 2 * sampleRate, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, 2 * n, true)
  for (let i = 0; i < n; i++) v.setInt16(44 + 2 * i, Math.round(Math.max(-1, Math.min(1, samples[i]!)) * 32767), true)
  return out
}

/** Debug: a stroke rendered offline (mono 48 kHz) — its peak, clipped samples, length and a WAV as base64. */
export async function renderStroke(l: { playback: Playback; power: number } | null, table: TableKind): Promise<{ peak: number; clipped: number; seconds: number; wav: string } | null> {
  if (!l) return null
  const pb = l.playback
  const snaps = pb.snapshots
  const roll: { t: number; speed: number }[] = []
  for (let i = 1; i < snaps.length; i++) {
    const a = snaps[i - 1]!
    const b = snaps[i]!
    if (b.t - (roll.at(-1)?.t ?? 0) >= 0.015) roll.push({ t: b.t, speed: rollSpeed(a, b, b.t - a.t) })
  }
  const samples = await renderShot({ events: pb.events(-1, pb.duration), roll, power: l.power, table, duration: pb.duration })
  let peak = 0
  let clipped = 0
  for (const x of samples) {
    const a = Math.abs(x)
    if (a > peak) peak = a
    if (a >= 1) clipped++
  }
  const bytes = wav(samples)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { peak, clipped, seconds: samples.length / 48000, wav: btoa(bin) }
}
