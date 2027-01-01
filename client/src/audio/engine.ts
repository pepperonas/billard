import { HIT_KINDS, HitBank, type HitKind } from './hits.ts'
import type { SimEvent } from '../../../shared/sim/simulate.ts'
import { FADE, Mixer } from './mixer.ts'
import type { PintEvent } from '../render/pint-world.ts'
import { CUT_HARD, CUT_SOFT, cueVoice, glassVoice, returnVoice, rollCutoff, rollGain, rollSpeed, knockVoice, underCutoff, underGain, voiceFor, type Clack, type TableKind, type Voice } from './voices.ts'
import type { KnockKind } from '../render/pocket-world.ts'
import type { Playback } from '../playback.ts'
import { AHEAD as AMB_AHEAD, Ambience, ambienceBase } from './ambience.ts'
import type { Location } from '../render/room.ts'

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
  /** A potted ball knocks against something at `speed` m/s (`gully`: it sets off through the cabinet). */
  knock(kind: KnockKind, speed: number): void
  /** The tavern's pint: touched, knocked against something, spilling, burst on the floor. */
  /** `slow`: how slowly time runs in the picture (1: as ever) — the sound is drawn out and sinks with it. */
  glass(kind: PintEvent['kind'], speed: number, slow?: number): void
  /** The summed speeds of the balls rolling inside the cabinet and in the open ball return this frame. */
  under(gully: number, tray: number): void
}

/** Events are scheduled this far ahead (s) so a whole frame's worth can be spread over the frame. */
const LOOKAHEAD = 0.03

type Noise = { white: AudioBuffer; brown: AudioBuffer }

/**
 * The gain that makes white noise (uniform ±1, RMS 0.577) filtered to a band `bw` Hz wide peak near 1: its RMS is
 * 0.577·√(bw / (sr/2)), its peaks about 3 × the RMS.
 */
export const bandNorm = (bw: number, sr: number) => 1 / (3 * 0.577 * Math.sqrt(Math.min(1, bw / (sr / 2))))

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

/** Which recorded hit a voice kind plays (none: always synthesized). */
const HIT_OF: Partial<Record<Voice['kind'], HitKind>> = { cue: 'cue', smash: 'smash', ball: 'ball', cushion: 'cushion', jaw: 'jaw', pocketNet: 'pocket', pocketLeather: 'pocketSnooker', returnRoll: 'returnRoll' }

export class Synth {
  private rollSrc: AudioBufferSourceNode | null = null
  private rollLp: BiquadFilterNode | null = null
  private lastRoll = -1
  private under: { lp: BiquadFilterNode; g: GainNode } | null = null
  private lastUnder = 0
  /** Recorded hits (assets/hit); a kind without clips is synthesized. Set once the bank has loaded. */
  hits: HitBank | null = null
  /** When set (offline renders), every voice that got a place is noted here. */
  log: { kind: Voice['kind']; gain: number; when: number }[] | null = null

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

  /**
   * A ringing partial: 0 → peak in `attack`, then an exponential fall with time constant `tau` (s) — −20 dB after
   * 2.3 τ, −40 dB after 4.6 τ. (An exponential ramp to 1e-4 over a short decay rang a phenolic clack out in 16 ms.)
   */
  private ring(freq: number, when: number, end: number, out: AudioNode, peak: number, attack: number, tau: number): void {
    const o = this.ctx.createOscillator()
    o.frequency.setValueAtTime(freq, when)
    const g = this.ctx.createGain()
    g.gain.setValueAtTime(0, when)
    g.gain.linearRampToValueAtTime(peak, when + attack)
    g.gain.setTargetAtTime(0, when + attack, tau)
    o.connect(g).connect(out)
    o.start(when)
    o.stop(end)
  }

  /** The contact transient: white noise, high-passed at 1.2 kHz and low-passed at `cut` (soft = dull, hard = bright). */
  private click(cut: number, when: number, end: number, out: AudioNode, peak: number, tau: number): void {
    const src = this.ctx.createBufferSource()
    src.buffer = this.noise.white
    src.loop = true
    const hp = this.ctx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.value = 1200
    hp.Q.value = 0.7
    const lp = this.ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = cut
    lp.Q.value = 0.7
    const g = this.ctx.createGain()
    g.gain.setValueAtTime(0, when)
    g.gain.linearRampToValueAtTime(peak, when + 0.0002)
    g.gain.setTargetAtTime(0, when + 0.0002, tau)
    src.connect(hp).connect(lp).connect(g).connect(out)
    src.start(when, ((when * 7919) % 1) * (this.noise.white.duration - 0.05))
    src.stop(end)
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

  /**
   * The phenolic clack (9 nodes + the voice's own gain = 10; the old ring of sine partials and click took 13): ONE white-noise source
   * through ONE low-pass at `cut` feeds the knock band (band-pass at `hi`), the body (band-pass at `lo`) and the
   * broadband snap (the low-passed noise itself), each with its own envelope — linear onset over `attack`, then an exponential fall with its τ. Plus, when `tone` > 0,
   * a faint inharmonic sine. The noise paths are scaled by `bandNorm` so a level of 1 peaks near 1, like a sine of
   * amplitude 1: the levels of `Clack` (and the tone's −24 dB) are what is heard.
   */
  private clack(c: Clack, when: number, end: number, out: AudioNode): void {
    const ctx = this.ctx
    const src = ctx.createBufferSource()
    src.buffer = this.noise.white
    src.loop = true
    // the shared low-pass: everything the clack makes passes it, so a soft touch is dull (1.5 kHz) and a hard hit
    // bright (7 kHz) — a band-pass alone falls only 6 dB per octave and lets white noise's wide top through
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = c.cut
    lp.Q.value = 0.7
    src.connect(lp)
    const env = (from: AudioNode, peak: number, tau: number) => {
      const g = ctx.createGain()
      g.gain.setValueAtTime(0, when)
      g.gain.linearRampToValueAtTime(peak, when + c.attack)
      g.gain.setTargetAtTime(0, when + c.attack, tau)
      from.connect(g).connect(out)
    }
    const band = (freq: number, q: number) => {
      const f = ctx.createBiquadFilter()
      f.type = 'bandpass'
      f.frequency.value = freq
      f.Q.value = q
      lp.connect(f)
      return f
    }
    const sr = ctx.sampleRate
    env(band(c.hi, c.qHi), c.hiLevel * bandNorm(c.hi / c.qHi, sr), c.tauHi)
    env(band(c.lo, c.qLo), c.loLevel * bandNorm(c.lo / c.qLo, sr), c.tauLo)
    env(lp, c.snap * bandNorm(c.cut, sr), c.tauSnap)
    src.start(when, ((when * 7919) % 1) * (this.noise.white.duration - 0.05))
    src.stop(end)
    if (c.tone > 0) this.ring(c.toneHz, when, end, out, c.tone, c.attack, c.tauTone)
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
    this.log?.push({ kind: v.kind, gain: v.gain, when })
    out = this.ctx.createGain()
    out.gain.value = v.gain
    out.connect(this.mix.voices)
    // a recorded hit where the bank has one for this kind (the voice's gain carries the loudness)
    const hk = HIT_OF[v.kind]
    if (hk && this.hits?.has(hk) && this.hits.play(this.ctx, hk, when, v.hard ?? 0.5, v.seed ?? 0.5, out, v.rate) > 0) return
    const { white, brown } = this.noise
    const f = v.freq
    switch (v.kind) {
      case 'ball':
        if (v.clack) this.clack(v.clack, when, end, out)
        break
      case 'jaw': {
        // a ball against a pocket jaw: a woody knock with a short ring, its transient, and a little rubber under it
        const b = Math.min(1, Math.max(0, ((v.cut ?? CUT_SOFT) - CUT_SOFT) / (CUT_HARD - CUT_SOFT)))
        this.ring(f, when, end, out, 0.6, 0.0004, 0.007)
        this.ring(f * 1.61, when, end, out, 0.25 * (0.4 + 0.6 * b), 0.0004, 0.004)
        this.ring(240, when, end, out, 0.35, 0.001, 0.012)
        this.click(v.cut ?? CUT_SOFT, when, end, out, 0.45 + 0.25 * b, 0.0012)
        this.burst(brown, 'lowpass', 700, 0.7, when, end, out, 0.4, 0.002, 0.05)
        break
      }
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
        // the drop: a short thud as the ball hits the pocket's lip and liner, then the ball rolling down the net:
        // band-passed noise, trembling, dying away
        this.burst(brown, 'lowpass', 320, 0.7, when, end, out, 0.9, 0.002, 0.05)
        this.ring(150, when, end, out, 0.6, 0.002, 0.014)
        this.osc('sine', f, when + 0.05, end, out, 0.7, 0.002, 0.1, 0.7)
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
        this.burst(white, 'bandpass', 900, 0.9, when + 0.08, end, am, 0.35, 0.06, v.dur - 0.16)
        break
      }
      case 'pocketLeather':
        // the drop: a short thud, then the leather pocket catches the ball — a muffled thud, nothing rolls
        this.burst(brown, 'lowpass', 380, 0.7, when, end, out, 0.7, 0.002, 0.04)
        this.ring(170, when, end, out, 0.5, 0.002, 0.012)
        this.burst(brown, 'lowpass', 500, 0.7, when + 0.04, end, out, 0.9, 0.003, 0.09)
        this.osc('sine', f, when + 0.04, end, out, 0.8, 0.003, 0.12, 0.85)
        break
      case 'returnRoll':
        // a ball rolling down the return channel inside the cabinet: muffled brown noise, trembling a little, dying
        // away as it slows to its slot
        this.burst(brown, 'lowpass', f, 0.7, when, end, out, 1, 0.06, v.dur)
        this.osc('sine', f / 2, when, end, out, 0.25, 0.06, v.dur * 0.8)
        break
      case 'thud':
        // a ball knocking inside the pocket: a short low tone falling a little, under a puff of low-passed noise
        this.osc('sine', f, when, end, out, 0.9, 0.0015, 0.035, 0.75)
        this.burst(brown, 'lowpass', v.cut ?? 400, 0.7, when, end, out, 0.6, 0.002, 0.03)
        break
      case 'glass':
        // a full tumbler, damped by the beer in it: a few inharmonic partials over a short tick
        this.osc('sine', f, when, end, out, 0.8, 0.0006, v.dur * 0.42)
        this.osc('sine', f * 1.57, when, end, out, 0.5, 0.0005, v.dur * 0.3)
        this.osc('sine', f * 2.81, when, end, out, 0.35, 0.0004, v.dur * 0.18)
        this.burst(white, 'bandpass', 5200, 1.1, when, end, out, 0.35, 0.0004, 0.008)
        break
      case 'splash': {
        // a gush: gurgling low-passed noise
        const am = this.ctx.createGain()
        am.gain.value = 0.65
        const lfo = this.ctx.createOscillator()
        lfo.frequency.value = 11
        const depth = this.ctx.createGain()
        depth.gain.value = 0.35
        lfo.connect(depth).connect(am.gain)
        lfo.start(when)
        lfo.stop(end)
        am.connect(out)
        this.burst(white, 'bandpass', f, 0.7, when, end, am, 0.8, 0.09, v.dur)
        this.burst(white, 'highpass', 3800, 0.6, when, end, am, 0.12, 0.05, v.dur * 0.7)
        break
      }
      case 'smash':
        // without the recording: a crack, then splinters ringing on for a moment
        this.burst(white, 'highpass', 2200, 0.7, when, end, out, 1, 0.0005, 0.09)
        this.burst(brown, 'lowpass', 500, 0.7, when, end, out, 0.7, 0.001, 0.06)
        for (let i = 0; i < 16; i++) {
          const at = when + 0.015 + 0.55 * ((i * 0.618034) % 1) ** 1.6
          this.osc('sine', f * (0.8 + 1.7 * ((i * 0.7548) % 1)), at, end, out, 0.22 * (1 - i / 22), 0.0005, 0.09)
        }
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
    this.startUnder(when)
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

  /** The rumble under the table: the same noise, duller, with the cabinet's wooden body (`mix.voices`, 0 at rest). */
  private startUnder(when: number): void {
    const src = this.ctx.createBufferSource()
    src.buffer = this.noise.brown
    src.loop = true
    src.playbackRate.value = 0.83
    const lp = this.ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = underCutoff(0, 0)
    const body = this.ctx.createBiquadFilter()
    body.type = 'peaking'
    body.frequency.value = 138
    body.Q.value = 2.2
    body.gain.value = 8
    const g = this.ctx.createGain()
    g.gain.value = 0
    src.connect(lp).connect(body).connect(g).connect(this.mix.voices)
    src.start(when)
    this.under = { lp, g }
  }

  setUnder(gully: number, tray: number, at: number): void {
    if (!this.under) return
    const v = underGain(gully, tray)
    if (Math.abs(v - this.lastUnder) < 0.002 && (v > 0 || this.lastUnder === 0)) return
    this.lastUnder = v
    this.under.g.gain.setTargetAtTime(v, at, 0.07)
    this.under.lp.frequency.setTargetAtTime(underCutoff(gully, tray), at, 0.07)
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
  /** The background sounds (room, clinks); default on. */
  ambience?: boolean
  /** Active room location (selects the matching recorded ambience). */
  location?: Location
  /** Debug only (`&ambkeep=1`): the setting is ignored, the room always plays (the e2e counter variant). */
  ignoreAmbience?: boolean
  win?: Window & typeof globalThis
  /** True when the (~280 ms) context construction may run now: no pull, no stroke, no playback, no pointer down. Default: always. */
  quiet?: () => boolean
  /** Debug only (`&synthhits=1`): the recorded hits are not used, every hit is synthesized (A/B and the e2e counter). */
  synthHits?: boolean
}

/** The recorded hits, loaded once per page (their AudioBuffers play in the live context and in offline renders alike). */
let bank: Promise<HitBank> | null = null
export function sharedHits(ctx: BaseAudioContext, win: Window & typeof globalThis = window): Promise<HitBank> | null {
  const fetchFn = win.fetch?.bind(win)
  if (!fetchFn || typeof ctx.decodeAudioData !== 'function') return null
  bank ??= HitBank.load(ctx, (url) => fetchFn(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status))))))
  return bank
}


/**
 * The live engine. Nothing is created before a gesture: `unlockNow()` (called inside a user gesture, e.g. the menu's
 * Play) makes the context at once; otherwise a pointerdown/keydown anywhere only records its time and `tick()` makes the
 * context at the first quiet frame after it, however long that takes (the construction is one ~280 ms task, so never in
 * the middle of a pull or a playback; a browser that leaves it suspended gets `resume()` at the next gesture). Before that the sink does nothing. Hidden tab = suspended context.
 */
export function createAudio(o: AudioDeps) {
  const win = o.win ?? window
  let volume = o.volume
  let on = o.on
  let ambience = o.ignoreAmbience ? true : (o.ambience ?? true)
  let location: Location = o.location ?? 'club'
  let ctx: AudioContext | null = null
  let synth: Synth | null = null
  let pendingRoll = 0
  let pendingGully = 0
  let pendingTray = 0
  let returns = 0
  let clinkTimer: ReturnType<typeof setTimeout> | null = null
  let ambTimer: ReturnType<typeof setInterval> | null = null
  /** The recorded room per location (assets/amb[/<loc>]); null where it cannot run, the synthetic room then plays. */
  const ambCache = new Map<Location, Ambience>()
  let amb: Ambience | null = null

  function scheduleClink(): void {
    clinkTimer = setTimeout(() => {
      if (ambience && on && ctx && synth && ctx.state === 'running' && !win.document.hidden) {
        const at = ctx.currentTime + 0.02
        if (!amb?.clink(at)) synth.clink(at, 0.008 + 0.008 * Math.random())
      }
      scheduleClink()
    }, 6000 + 14000 * Math.random())
  }

  /** Starts or switches the recorded room for `location`; falls back to the synthetic room when offline before first visit. */
  function startAmbience(c: AudioContext, s: Synth, loc: Location = location): void {
    const fetchFn = win.fetch?.bind(win)
    if (!fetchFn || typeof c.decodeAudioData !== 'function') {
      s.startRoom()
      return
    }
    const plan = () => {
      if (ambience && on && c.state === 'running' && !win.document.hidden) amb?.fill(c.currentTime + AMB_AHEAD)
    }
    const cached = ambCache.get(loc)
    if (cached && cached.ok) {
      amb = cached
      plan()
      if (!ambTimer) ambTimer = setInterval(plan, 1000)
      return
    }
    const load = (url: string) => fetchFn(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
    const next = new Ambience(c, s.mix.room, load, ambienceBase(loc), Math.random, 'assets/amb/')
    ambCache.set(loc, next)
    amb = next
    void next.start().then((ok) => {
      if (ctx !== c || location !== loc) return
      if (!ok) {
        s.startRoom()
        return
      }
      plan()
      if (!ambTimer) ambTimer = setInterval(plan, 1000)
    })
  }

  const quiet = o.quiet ?? (() => true)
  let gestureAt: true | null = null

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
    if (!o.synthHits) {
      const c = ctx
      void sharedHits(c, win)?.then((b) => {
        if (ctx === c && synth) synth.hits = b
      })
    }
    synth.startRoll()
    mix.setAmbience(ambience, undefined, true) // before startRoom: the room never sounds while the setting is off
    startAmbience(ctx, synth)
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
    gestureAt = true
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
    knock(kind, speed) {
      if (!ctx || !synth || ctx.state !== 'running') return
      let v: Voice | null
      if (kind === 'gully') {
        returns = (returns + 0.618034) % 1 // a different clip each time, evenly spread
        v = returnVoice(returns)
      } else v = knockVoice(kind, speed)
      if (v) synth.play(v, ctx.currentTime + 0.005)
    },
    glass(kind, speed, slow = 1) {
      if (!ctx || !synth || ctx.state !== 'running') return
      const v = glassVoice(kind, speed, slow)
      if (v) synth.play(v, ctx.currentTime + 0.005)
    },
    under(gully, tray) {
      pendingGully = gully
      pendingTray = tray
    },
  }

  return {
    sink,
    /** Once a frame after the session: applies the rolling level told this frame (none told = 0). */
    tick(): void {
      if (!ctx && gestureAt !== null) {
        if (quiet()) {
          gestureAt = null
          create()
        }
      }
      if (ctx && synth && ctx.state === 'running') {
        synth.setRoll(pendingRoll, ctx.currentTime)
        synth.setUnder(pendingGully, pendingTray, ctx.currentTime)
      }
      pendingRoll = pendingGully = pendingTray = 0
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
    /** The background sounds on or off (live): the room fades, no clink is played while off. */
    setAmbience(enabled: boolean): void {
      if (o.ignoreAmbience) return
      ambience = enabled
      synth?.mix.setAmbience(ambience)
    },
    /** Switches the recorded background ambience live with a smooth cross-fade when the location changes. */
    setLocation(next: Location): void {
      if (next === location) return
      amb?.stop(1.2)
      location = next
      if (ctx && synth) startAmbience(ctx, synth, location)
    },
    /** A new game, the main menu: no voice or rolling of the old game goes on. */
    reset(): void {
      if (ctx && synth) synth.hush(ctx.currentTime)
    },
    /** For the debug hook and the e2e check. */
    state: () => ({ unlocked: ctx !== null, context: ctx?.state ?? null, voices: ctx && synth ? synth.mix.pool.ids(ctx.currentTime).length : 0, silent: synth?.mix.silent ?? true, master: synth?.mix.master.gain.value ?? 0, ambience, room: synth?.mix.room.gain.value ?? 0, recorded: amb?.ok ?? false, clinks: amb?.hasClinks ?? false, hits: synth?.hits ? HIT_KINDS.filter((k) => synth!.hits!.has(k)) : [] }),
    dispose(): void {
      win.removeEventListener('pointerdown', gesture, true)
      win.removeEventListener('keydown', gesture, true)
      win.document.removeEventListener('visibilitychange', onVisibility)
      if (clinkTimer) clearTimeout(clinkTimer)
      if (ambTimer) clearInterval(ambTimer)
      amb?.stop()
      synth?.dispose()
      void ctx?.close()
    },
  }
}
export type Audio = ReturnType<typeof createAudio>

/** One stroke for the offline render: its events, the rolling speed over time, the cue's power. `room` false = no room, no clink, no cue (the demo); `skip` = index of an event left out (to measure its share). */
/** `synth`: synthesize every hit (no recordings) — the debug A/B. */
export type ShotSound = { events: readonly SimEvent[]; roll: readonly { t: number; speed: number }[]; power: number; table: TableKind; duration: number; room?: boolean; skip?: number; synth?: boolean }

/** What an offline render gives: the samples and what the voice limit did (`played` = every voice that got a place). */
export type Rendered = { samples: Float32Array; played: { kind: Voice['kind']; gain: number; when: number }[]; dropped: number; evicted: number }

/**
 * Renders a stroke offline (mono, through the same mixer and limiter, volume 1, the room on, one clink): the cue tip
 * at 0.1 s, the playback 0.09 s later (the forward stroke). Returns the samples and the voice limit's log.
 */
export async function renderShot(s: ShotSound, sampleRate = 48000): Promise<Rendered> {
  const room = s.room ?? true
  const start = 0.1
  const play0 = start + 0.09
  const len = Math.ceil((play0 + s.duration + 1.2) * sampleRate)
  const ctx = new OfflineAudioContext(1, len, sampleRate)
  const mix = new Mixer(ctx)
  mix.master.gain.value = 1
  mix.silent = false
  const synth = new Synth(ctx, mix, makeNoise(ctx))
  if (!s.synth) synth.hits = (await sharedHits(ctx)) ?? null
  synth.log = []
  synth.startRoll()
  if (room) synth.startRoom()
  const v = room ? cueVoice(s.power) : null
  if (v) synth.play(v, start)
  synth.events(s.skip === undefined ? s.events : s.events.filter((_, i) => i !== s.skip), s.table, (e) => play0 + e.t)
  for (const r of s.roll) synth.setRoll(r.speed, play0 + r.t)
  synth.setRoll(0, play0 + s.duration)
  if (room) synth.clink(play0 + Math.min(1.5, s.duration * 0.6))
  const buf = await ctx.startRendering()
  return { samples: buf.getChannelData(0), played: synth.log, dropped: mix.dropped, evicted: mix.evicted }
}

/**
 * The listening demo (pool table, no room): a soft kiss, a medium hit, a hard hit, a cushion thump, then a ball that
 * touches a jaw and drops into the pocket — 0.6 s apart. Event times are playback seconds (the render adds 0.19 s).
 */
export const DEMO_EVENTS: readonly SimEvent[] = [
  { t: 0.2, type: 'ball', a: 1, b: 2, speed: 0.25 },
  { t: 0.8, type: 'ball', a: 1, b: 3, speed: 1.5 },
  { t: 1.4, type: 'ball', a: 0, b: 1, speed: 6 },
  { t: 2.0, type: 'cushion', a: 1, seg: 0, speed: 2.5 },
  { t: 2.6, type: 'cushion', a: 1, seg: 6, speed: 1.2 },
  { t: 2.68, type: 'pocket', a: 1, pocket: 0, speed: 1.0 },
]

/** Renders the demo (see `DEMO_EVENTS`). */
export async function renderDemo(): Promise<Rendered> {
  return renderShot({ events: DEMO_EVENTS, roll: [], power: 0, table: 'pool', duration: 3.4, room: false })
}

/** A rendered result for the debug hook: peak, clipped samples, length, the limit's counts and a WAV as base64. */
function report(r: Rendered, extra: Record<string, unknown> = {}) {
  let peak = 0
  let clipped = 0
  for (const x of r.samples) {
    const a = Math.abs(x)
    if (a > peak) peak = a
    if (a >= 1) clipped++
  }
  const bytes = wav(r.samples)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { peak, clipped, seconds: r.samples.length / 48000, dropped: r.dropped, evicted: r.evicted, played: r.played.length, ...extra, wav: btoa(bin) }
}

/** A 16-bit PCM WAV of the samples (clamped to ±1; `channels` 2 = interleaved stereo). */
export function wav(samples: Float32Array, sampleRate = 48000, channels = 1): Uint8Array {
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
  v.setUint16(22, channels, true)
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, 2 * channels * sampleRate, true)
  v.setUint16(32, 2 * channels, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, 2 * n, true)
  for (let i = 0; i < n; i++) v.setInt16(44 + 2 * i, Math.round(Math.max(-1, Math.min(1, samples[i]!)) * 32767), true)
  return out
}

/**
 * Debug: a stroke rendered offline (mono 48 kHz) — its peak, clipped samples, length, the voice limit's counts, the
 * ball-ball contacts (all, and those that played within 30 dB of the loudest contact) and a WAV as base64.
 */
export async function renderStroke(l: { playback: Playback; power: number } | null, table: TableKind) {
  if (!l) return null
  const pb = l.playback
  const snaps = pb.snapshots
  const roll: { t: number; speed: number }[] = []
  for (let i = 1; i < snaps.length; i++) {
    const a = snaps[i - 1]!
    const b = snaps[i]!
    if (b.t - (roll.at(-1)?.t ?? 0) >= 0.015) roll.push({ t: b.t, speed: rollSpeed(a, b, b.t - a.t) })
  }
  const events = pb.events(-1, pb.duration)
  const shot = { events, roll, power: l.power, table, duration: pb.duration }
  const r = await renderShot(shot)
  // each ball-ball contact's share of the mix: the full render minus the render without it (limiter and voice limit
  // included), its peak over the contact's 0.15 s; a contact counts when that is within 30 dB of the loudest contact's
  const share: number[] = []
  for (let i = 0; i < events.length; i++) {
    if (events[i]!.type !== 'ball') continue
    const alt = (await renderShot({ ...shot, skip: i })).samples
    const a = Math.floor((0.19 + events[i]!.t) * 48000)
    let m = 0
    for (let k = a; k < a + 0.15 * 48000 && k < alt.length; k++) m = Math.max(m, Math.abs(r.samples[k]! - alt[k]!))
    share.push(m)
  }
  const loudest = Math.max(0, ...share)
  const contacts = share.length
  const within30 = share.filter((x) => x > 0 && x >= loudest * 10 ** (-30 / 20)).length
  const ballVoices = r.played.filter((p) => p.kind === 'ball').length
  return report(r, { contacts, within30, ballVoices, sharesDb: share.map((x) => Math.round(20 * Math.log10(x / loudest))) })
}

/** Debug: the listening demo rendered offline. */
export async function renderDemoReport() {
  return report(await renderDemo())
}

/**
 * Debug: `seconds` of the recorded room, rendered offline in stereo through the real player and mixer (volume 1, a
 * clink every 7 s), with a seeded random mix: the piece list, the peak and a stereo WAV as base64.
 */
export async function renderAmbience(seconds = 90, seed = 1) {
  const rate = 48000
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * rate), rate)
  const mix = new Mixer(ctx)
  mix.master.gain.value = 1
  mix.silent = false
  let x = seed >>> 0
  const rand = () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 4294967296)
  const load = (url: string) => fetch(url).then((r) => r.arrayBuffer())
  const amb = new Ambience(ctx, mix.room, load, 'assets/amb/', rand)
  if (!(await amb.start())) return null
  await amb.loadAll()
  amb.fill(seconds)
  for (let t = 4; t < seconds; t += 7) amb.clink(t)
  const buf = await ctx.startRendering()
  const l = buf.getChannelData(0)
  const r = buf.getChannelData(1)
  const inter = new Float32Array(l.length * 2)
  let peak = 0
  for (let i = 0; i < l.length; i++) {
    inter[2 * i] = l[i]!
    inter[2 * i + 1] = r[i]!
    peak = Math.max(peak, Math.abs(l[i]!), Math.abs(r[i]!))
  }
  const bytes = wav(inter, rate, 2)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { peak, seconds, wav: btoa(bin) }
}
