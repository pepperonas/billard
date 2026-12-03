/**
 * The background sounds from recordings: calm stretches of three bars (assets/amb/room-<n>.mp3, all at the same
 * loudness and band, see tools/ambience/build.mjs) played as an endless random mix, each piece cross-fading into the
 * next with an equal-power curve over `XFADE` seconds, so no seam and no gap is heard; and real glass clinks
 * (clink-<n>.mp3). Files are fetched one by one when they are needed (the next piece is fetched while the current one
 * plays) and kept for the session. Everything goes into the mixer's room bus, so the background-sounds switch and the
 * master volume govern it like the synthetic room it replaces.
 */

/** Length of every room piece the build writes (s). */
export const PIECE_S = 40
/** The cross-fade between two pieces (s). */
export const XFADE = 6
/** The first piece fades in over this (s). */
export const FIRST_FADE = 3
/** A piece plays at least this long (fades included) and at most the whole file. */
export const MIN_LEN = 20
/** Gain of a piece into the room bus: the pieces are at −24 LUFS, the room sits at about −38 LUFS. */
export const AMB_LEVEL = 0.2
/** Clinks (normalised to −20 LUFS): quiet and far away, a random level in this range. */
export const CLINK_LEVEL: readonly [number, number] = [0.05, 0.12]
/** How far ahead pieces are scheduled (s); the planner runs every second. */
export const AHEAD = 10

/** Music mode (nightclub): play full pieces sequentially per song, smooth dip-fade with minimal beat overlap. */
export const MUSIC_FADE_IN = 4.5
export const MUSIC_FADE_OUT = 5.5
export const MUSIC_OVERLAP = 1.5

export type AmbFiles = { rooms: string[]; clinks: number; mode?: 'murmur' | 'music' }
export type Piece = { file: number; offset: number; length: number }

/** Next piece in music mode: continue to the next part of the same song if available, else start a different song at part 1. */
export function nextMusicPiece(rand: () => number, rooms: readonly string[], last: number | null, ready: (i: number) => boolean = () => true): Piece | null {
  if (last !== null && last + 1 < rooms.length && rooms[last + 1] === rooms[last] && ready(last + 1)) {
    return { file: last + 1, offset: 0, length: PIECE_S }
  }
  // Pick the first part of a different recording (never repeating the same song immediately)
  const lastRec = last !== null ? rooms[last] : null
  const starts: number[] = []
  const seen = new Set<string>()
  for (let i = 0; i < rooms.length; i++) {
    const rec = rooms[i]!
    if (seen.has(rec)) continue
    seen.add(rec)
    if (rec !== lastRec && ready(i)) starts.push(i)
  }
  if (!starts.length) {
    for (let i = 0; i < rooms.length; i++) if (ready(i) && (i !== last || rooms.length === 1)) starts.push(i)
  }
  if (!starts.length) return null
  const file = starts[Math.min(starts.length - 1, Math.floor(rand() * starts.length))]!
  return { file, offset: 0, length: PIECE_S }
}

/** Asset directory for a location's recorded room ambience (clinks are shared in `assets/amb/`). */
export function ambienceBase(location: string): string {
  return location === 'miami' || location === 'dive' ? `assets/amb/${location}/` : 'assets/amb/'
}

/**
 * The next piece: a recording chosen evenly from all of them (so a recording with fewer files plays as often), then one
 * of its files, never the file just played (unless there is only one), a random stretch of MIN_LEN…PIECE_S seconds.
 * `ready` limits the choice to loaded files (none ready → null). Pure: `rand` returns [0, 1).
 */
export function nextPiece(rand: () => number, rooms: readonly string[], last: number | null, ready: (i: number) => boolean = () => true): Piece | null {
  const usable = rooms.map((_, i) => i).filter((i) => ready(i) && (i !== last || rooms.length === 1))
  if (!usable.length) return null
  const recs = [...new Set(usable.map((i) => rooms[i]!))]
  const rec = recs[Math.min(recs.length - 1, Math.floor(rand() * recs.length))]!
  const files = usable.filter((i) => rooms[i] === rec)
  const file = files[Math.min(files.length - 1, Math.floor(rand() * files.length))]!
  const length = MIN_LEN + rand() * (PIECE_S - MIN_LEN)
  const offset = rand() * (PIECE_S - length)
  return { file, offset, length }
}

/** Equal-power fade curves (sin/cos quarter wave): two uncorrelated pieces fading against each other keep their sum. */
export function fadeCurve(up: boolean, n = 64): Float32Array {
  const c = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * (Math.PI / 2)
    c[i] = up ? Math.sin(x) : Math.cos(x)
  }
  return c
}

type Load = (url: string) => Promise<ArrayBuffer>

/** The player. `start` fetches the file list; `fill(until)` schedules pieces up to that time from the loaded files. */
export class Ambience {
  private files: AmbFiles | null = null
  private rooms = new Map<number, AudioBuffer | Promise<AudioBuffer | null> | null>()
  private clinkBufs: AudioBuffer[] = []
  private clinksLoading = false
  /** When the next piece starts (context time), the file of the piece playing. */
  private nextAt: number | null = null
  private last: number | null = null
  /** The file chosen for the next piece, fetched in advance. */
  private planned: number | null = null
  private sources: { src: AudioScheduledSourceNode; gain: GainNode }[] = []
  failed = false
  /** The file list and the first piece are loaded: the recorded room plays. */
  ok = false

  constructor(
    private ctx: BaseAudioContext,
    private out: AudioNode,
    private load: Load,
    private base = 'assets/amb/',
    private rand: () => number = Math.random,
    private clinkBase = base,
  ) {}

  /** Fetches the file list and the first piece; false when that is not possible (offline before the first visit). */
  async start(): Promise<boolean> {
    try {
      this.files = JSON.parse(new TextDecoder().decode(await this.load(this.base + 'files.json'))) as AmbFiles
      if (!Array.isArray(this.files.rooms) || !this.files.rooms.length) throw new Error('no rooms')
    } catch {
      this.failed = true
      return false
    }
    const isMusic = this.files.mode === 'music'
    const first = (isMusic ? nextMusicPiece : nextPiece)(this.rand, this.files.rooms, null)!
    this.planned = first.file
    const ok = (await this.room(first.file)) !== null
    if (!ok) this.failed = true
    this.ok = ok
    return ok
  }

  /** Loads every file now (the offline render). */
  async loadAll(): Promise<void> {
    if (!this.files) return
    await Promise.all(this.files.rooms.map((_, i) => this.room(i)))
    await this.loadClinks()
  }

  private room(i: number): Promise<AudioBuffer | null> {
    const have = this.rooms.get(i)
    if (have instanceof Promise) return have
    if (have !== undefined) return Promise.resolve(have)
    const p = this.decode(`room-${i + 1}.mp3`).then((b) => (this.rooms.set(i, b), b))
    this.rooms.set(i, p)
    return p
  }

  private decode(name: string, base = this.base): Promise<AudioBuffer | null> {
    return this.load(base + name)
      .then((data) => this.ctx.decodeAudioData(data))
      .catch(() => null)
  }

  private ready = (i: number) => {
    const b = this.rooms.get(i)
    return b !== undefined && b !== null && !(b instanceof Promise)
  }

  /** Schedules pieces until `until` (context time). Nothing is scheduled before a file is loaded. */
  fill(until: number): void {
    if (!this.files) return
    const isMusic = this.files.mode === 'music'
    const pick = isMusic ? nextMusicPiece : nextPiece
    const now = this.ctx.currentTime
    // the room was off or the tab slept: start fresh, fading in
    let fresh = this.nextAt === null || this.nextAt < now
    if (fresh) this.nextAt = now + 0.05
    while (this.nextAt! < until) {
      const want = this.planned
      const p =
        want !== null && this.ready(want)
          ? isMusic
            ? { file: want, offset: 0, length: PIECE_S }
            : { ...nextPiece(this.rand, [this.files.rooms[want]!], null)!, file: want }
          : pick(this.rand, this.files.rooms, this.last, this.ready)
      if (!p) {
        if (want !== null) void this.room(want)
        return
      }
      const buf = this.rooms.get(p.file) as AudioBuffer
      const at = this.nextAt!
      const fadeIn = isMusic ? MUSIC_FADE_IN : fresh ? FIRST_FADE : XFADE
      const fadeOut = isMusic ? MUSIC_FADE_OUT : XFADE
      const overlap = isMusic ? MUSIC_OVERLAP : XFADE
      const length = isMusic ? buf.duration : Math.min(p.length, buf.duration - p.offset)
      this.play(buf, at, isMusic ? 0 : p.offset, length, fadeIn, fadeOut)
      this.last = p.file
      this.nextAt = at + length - overlap
      fresh = false
      this.planned = pick(this.rand, this.files.rooms, p.file)!.file
      void this.room(this.planned)
      if (!this.clinksLoading) void this.loadClinks()
    }
  }

  private play(buf: AudioBuffer, at: number, offset: number, length: number, fadeIn: number, fadeOut: number): void {
    const src = this.ctx.createBufferSource()
    src.buffer = buf
    const g = this.ctx.createGain()
    g.gain.value = 0
    g.gain.setValueCurveAtTime(fadeCurve(true).map((v) => v * AMB_LEVEL), at, Math.min(fadeIn, length / 2))
    g.gain.setValueCurveAtTime(fadeCurve(false).map((v) => v * AMB_LEVEL), at + length - Math.min(fadeOut, length / 2), Math.min(fadeOut, length / 2))
    src.connect(g).connect(this.out)
    src.start(at, offset, length)
    const entry = { src, gain: g }
    src.onended = () => {
      src.disconnect()
      g.disconnect()
      this.sources = this.sources.filter((s) => s !== entry)
    }
    this.sources.push(entry)
  }

  private async loadClinks(): Promise<void> {
    if (this.clinksLoading || !this.files) return
    this.clinksLoading = true
    for (let i = 1; i <= this.files.clinks; i++) {
      const b = await this.decode(`clink-${i}.mp3`, this.clinkBase)
      if (b) this.clinkBufs.push(b)
    }
  }

  get hasClinks(): boolean {
    return this.clinkBufs.length > 0
  }

  /** A real glass clink at `when`, slightly detuned so a repeat never sounds the same. False if none is loaded. */
  clink(when: number): boolean {
    if (!this.clinkBufs.length) return false
    const buf = this.clinkBufs[Math.floor(this.rand() * this.clinkBufs.length)]!
    const src = this.ctx.createBufferSource()
    src.buffer = buf
    src.playbackRate.value = 0.94 + 0.12 * this.rand()
    const g = this.ctx.createGain()
    g.gain.value = CLINK_LEVEL[0] + (CLINK_LEVEL[1] - CLINK_LEVEL[0]) * this.rand()
    src.connect(g).connect(this.out)
    src.start(when)
    src.onended = () => {
      src.disconnect()
      g.disconnect()
    }
    return true
  }

  /** Stops every piece (optionally fading out smoothly over `fadeOut` seconds on a live location switch). */
  stop(fadeOut = 0): void {
    const now = this.ctx.currentTime
    for (const { src, gain } of this.sources) {
      try {
        if (fadeOut > 0 && typeof gain.gain.cancelScheduledValues === 'function') {
          const cur = Math.max(0.0001, gain.gain.value || AMB_LEVEL)
          gain.gain.cancelScheduledValues(now)
          gain.gain.setValueAtTime(cur, now)
          gain.gain.linearRampToValueAtTime(0, now + fadeOut)
          src.stop(now + fadeOut + 0.05)
        } else {
          src.stop()
        }
      } catch {
        /* not started yet */
      }
    }
    this.sources = []
    this.nextAt = null
  }
}
