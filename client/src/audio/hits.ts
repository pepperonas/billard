/**
 * The game's hits from recordings: the cue tip on the cue ball, ball against ball, ball against cushion, a ball
 * dropping into a pocket — short CC0 clips (assets/hit/, built by tools/hits/build.mjs), several per kind, recorded at
 * different strengths. A hit plays the clip whose recorded strength matches the impact (a soft touch is a soft
 * recording, not a loud one turned down: the timbre changes with the strength), slightly detuned so repeats never
 * sound the same. Every choice comes from the event itself (`seed`), never from what played before: the offline render
 * that measures each contact's share (renderStroke) renders the stroke twice and must get the same clips both times.
 * A kind without clips (or before they are loaded, or offline before the first visit) is synthesized as before.
 */
export type HitKind = 'cue' | 'ball' | 'cushion' | 'jaw' | 'pocket' | 'pocketSnooker' | 'returnRoll' | 'smash'
export const HIT_KINDS: readonly HitKind[] = ['cue', 'ball', 'cushion', 'jaw', 'pocket', 'pocketSnooker', 'returnRoll', 'smash']
/** files.json: per kind the clips, softest first, each with the level (dB) it was recorded at. */
export type HitFiles = Partial<Record<HitKind, { file: string; level: number }[]>>
/** Detune range (±, as a playback-rate factor): enough that two hits never sound like a loop, too little to hear as pitch. */
export const DETUNE = 0.03
/** The clip's start is put this long (s) before its first sample above a tenth of its peak (MP3 priming is cut off). */
const PRE_ROLL = 0.0015

/** Clips within this many dB of the best match count as alike: the seed picks one of them. */
export const LEVEL_SPREAD = 3

/**
 * Which clip plays for a hit of strength `hard` (0..1, the impact over the kind's reference speed): the one recorded
 * at the matching strength. An impact's sound pressure grows about linearly with its speed, so the wanted level is
 * the loudest clip's level + 20·log10(hard); of the clips within LEVEL_SPREAD dB of the nearest one, `seed` (0..1)
 * picks. `levels` softest first (dB). A negative `hard`: any clip, by `seed` alone. Pure.
 */
export function pickClip(levels: readonly number[], hard: number, seed: number): number {
  const n = levels.length
  if (n <= 1) return 0
  // a negative strength: the clips differ in kind, not loudness (the ball return) — any of them, by the seed
  if (hard < 0) return Math.min(n - 1, Math.floor(Math.max(0, Number.isFinite(seed) ? seed : 0) * n))
  const h = Math.min(1, Math.max(1e-3, Number.isFinite(hard) ? hard : 0))
  const s = Math.min(0.999999, Math.max(0, Number.isFinite(seed) ? seed : 0))
  const want = levels[n - 1]! + 20 * Math.log10(h)
  let best = Infinity
  for (const l of levels) best = Math.min(best, Math.abs(l - want))
  const near: number[] = []
  levels.forEach((l, i) => Math.abs(l - want) <= best + LEVEL_SPREAD && near.push(i))
  return near[Math.floor(s * near.length)]!
}

/** The playback rate for a hit (seed 0..1): 1 ± DETUNE. */
export const detune = (seed: number): number => 1 + DETUNE * (2 * (Number.isFinite(seed) ? ((seed * 7.31) % 1) : 0.5) - 1)

type Clip = { buf: AudioBuffer; offset: number; level: number }

/** Where a clip's hit begins: PRE_ROLL before the first sample above a tenth of its peak. */
export function onsetOf(data: Float32Array, rate: number): number {
  let peak = 0
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]!))
  const thr = peak * 0.1
  let i = 0
  while (i < data.length && Math.abs(data[i]!) < thr) i++
  return Math.max(0, i / rate - PRE_ROLL)
}

export class HitBank {
  private clips = new Map<HitKind, Clip[]>()
  /** The bank's files are loaded (as far as they could be). */
  ready = false

  /** Loads files.json and every clip it lists (decoded once; the AudioBuffers play in any context, also offline). */
  static async load(ctx: BaseAudioContext, load: (url: string) => Promise<ArrayBuffer>, base = 'assets/hit/'): Promise<HitBank> {
    const bank = new HitBank()
    try {
      const files = JSON.parse(new TextDecoder().decode(await load(base + 'files.json'))) as HitFiles
      for (const k of HIT_KINDS) {
        const list = files[k]
        if (!Array.isArray(list) || !list.length) continue
        const got = await Promise.all(
          list.map((f) =>
            load(base + f.file)
              .then((d) => ctx.decodeAudioData(d))
              .then((buf) => ({ buf, offset: onsetOf(buf.getChannelData(0), buf.sampleRate), level: Number(f.level) || 0 }))
              .catch(() => null),
          ),
        )
        // all or nothing per kind: a gap would shift the ranks (a soft hit would get a loud clip)
        if (got.every((c) => c !== null)) bank.clips.set(k, (got as Clip[]).sort((a, b) => a.level - b.level))
      }
    } catch {
      /* no bank: everything is synthesized */
    }
    bank.ready = true
    return bank
  }

  has(k: HitKind): boolean {
    return this.clips.has(k)
  }

  /**
   * Plays a hit of kind `k` at `when` into `out` (the voice's own gain carries the loudness) and returns how long it
   * sounds (s), or 0 when the kind has no clips.
   */
  play(ctx: BaseAudioContext, k: HitKind, when: number, hard: number, seed: number, out: AudioNode, slow = 1): number {
    const list = this.clips.get(k)
    if (!list) return 0
    const c = list[pickClip(list.map((x) => x.level), hard, seed)]!
    const src = ctx.createBufferSource()
    src.buffer = c.buf
    const rate = detune(seed) * slow
    src.playbackRate.value = rate
    src.connect(out)
    src.start(when, c.offset)
    src.onended = () => src.disconnect()
    return (c.buf.duration - c.offset) / rate
  }
}
