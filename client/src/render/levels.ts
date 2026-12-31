import type { Quality } from './quality.ts'

/**
 * Changing the quality level without a flicker: the new stage (table, lighting, room, balls of the new level) is
 * built beside the old one, the old one stays on screen until the new one is ready (textures loaded, ball numbers
 * painted), then `tick` swaps them (`onSwap` puts the new one into the scene) and only then frees the old one.
 * A new request while one is pending frees the pending stage; asking for the level on screen cancels it.
 */
export class LevelSwap<S> {
  current: S
  level: Quality
  private next: { q: Quality; stage: S } | null = null

  constructor(
    start: Quality,
    /** `atOnce`: it goes on screen without waiting for `ready`. */
    private readonly build: (q: Quality, atOnce?: boolean) => S,
    private readonly ready: (s: S) => boolean,
    private readonly dispose: (old: S, keep: S | null, alsoKeep?: S | null) => void,
  ) {
    this.level = start
    this.current = build(start)
  }

  get pending(): boolean {
    return this.next !== null
  }

  /** The stage being prepared (to keep it in step with the playback while it loads). */
  get preparing(): S | null {
    return this.next?.stage ?? null
  }

  request(q: Quality): void {
    if (this.next?.q === q) return
    if (this.next) {
      this.dispose(this.next.stage, this.current)
      this.next = null
    }
    if (q === this.level) return
    this.next = { q, stage: this.build(q) }
  }

  /**
   * A new stage for the level on screen (after a lost WebGL context: everything on the GPU is gone). Frees a pending
   * stage and the old one (keeping what the new one shares with it) and returns the new one; the caller puts it into
   * the scene.
   */
  reset(): S {
    if (this.next) {
      this.dispose(this.next.stage, this.current)
      this.next = null
    }
    const old = this.current
    this.current = this.build(this.level, true)
    this.dispose(old, this.current)
    return this.current
  }

  /**
   * Frees every stage (a pending one and the current one), keeping what `keep` (the next table's stage) shares with
   * them. The switcher is dead afterwards.
   */
  disposeAll(keep: S | null, alsoKeep?: S | null): void {
    if (this.next) {
      this.dispose(this.next.stage, keep, alsoKeep)
      this.next = null
    }
    this.dispose(this.current, keep, alsoKeep)
  }

  /** Swaps when the pending stage is ready; true when it did. */
  tick(onSwap: (stage: S, q: Quality) => void): boolean {
    if (!this.next || !this.ready(this.next.stage)) return false
    const old = this.current
    const { q, stage } = this.next
    this.next = null
    this.current = stage
    this.level = q
    onSwap(stage, q)
    this.dispose(old, stage)
    return true
  }
}
