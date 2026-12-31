/**
 * Quality levels (step-4 constraints) and the automatic choice between them (ported from Netzroller).
 * low: no shadow map (contact shadows only), no post-processing, pixel ratio 1.
 * medium: 1024 shadows, bloom. high: 2048 soft shadows, GTAO, bloom, SMAA. ultra: plus depth of field, 4096 shadows.
 * high draws at pixel ratio 1.5 (ultra 2): at 2 the high chain ran at 60 fps median but p90 33 ms on an M1 Pro, at 1.5
 * steadily 60 (12.8 ms uncapped; e2e/perf.mjs). Automatic quality tops out at high (AUTO_MAX); ultra is opt-in.
 */
export type Quality = 'low' | 'medium' | 'high' | 'ultra'
export const LEVELS: Quality[] = ['low', 'medium', 'high', 'ultra']

export interface QualitySettings {
  name: Quality
  /** Cap on devicePixelRatio. */
  pixelRatio: number
  /** Long side of the shadow map in texels; 0 = no shadow map. */
  shadowMap: number
  /** PCF filter radius in texels (soft shadows from high up). */
  shadowRadius: number
  /** RectAreaLight under the lamp for broad soft highlights on the balls. */
  areaLight: boolean
  bloom: boolean
  /** Ambient occlusion (GTAO). */
  ao: boolean
  smaa: boolean
  /** Depth of field in the spectator camera. */
  dof: boolean
}

export const QUALITY: Record<Quality, QualitySettings> = {
  low: { name: 'low', pixelRatio: 1, shadowMap: 0, shadowRadius: 0, areaLight: false, bloom: false, ao: false, smaa: false, dof: false },
  medium: { name: 'medium', pixelRatio: 1.5, shadowMap: 1024, shadowRadius: 1.5, areaLight: false, bloom: true, ao: false, smaa: false, dof: false },
  high: { name: 'high', pixelRatio: 1.5, shadowMap: 2048, shadowRadius: 5, areaLight: true, bloom: true, ao: true, smaa: true, dof: false },
  ultra: { name: 'ultra', pixelRatio: 2, shadowMap: 4096, shadowRadius: 10, areaLight: true, bloom: true, ao: true, smaa: true, dof: true },
}

/**
 * The highest level automatic quality steps up to. Ultra (depth of field, 4096 shadows, ratio 2) is opt-in only
 * (`?q=ultra`, later a settings menu): on an M1 Pro it ran at 30 fps, so stepping up into it after eight fast seconds
 * only meant stepping back down again, two rebuilds and two hitches per session.
 */
export const AUTO_MAX: Quality = 'high'

const WINDOW = 2
const SLOW = 1 / 45
const FAST = 1 / 58
const UP_AFTER = 8
/** A step down must make frames at least this much faster, or the slowness was a cap. */
const HELPS = 0.85

/**
 * Picks a quality level from measured frame times. It looks at the median frame of two-second windows, so a hitch
 * while textures load does not count. A slow window steps down one level, eight seconds of fast windows step up one.
 * It never steps up past its ceiling (AUTO_MAX, medium on phones). A level that proved too slow is not tried again. If a step down did not make frames faster, the device is capped
 * (a 30 Hz power-saving mode, for instance): the step is undone and the level stays where it was.
 */
export class AutoQuality {
  level: Quality
  private fixed: boolean
  private ceiling: number
  /** The ceiling as constructed (a step down lowers `ceiling`; `pin(null)` restores it). */
  private autoCeiling: number
  /** The level automatic quality steps up to at most (as constructed). */
  get max(): Quality {
    return LEVELS[this.autoCeiling]!
  }
  /** The level is chosen by measuring, not set by hand (nor held because the device is capped). */
  get automatic(): boolean {
    return !this.fixed
  }
  private time = 0
  private frames: number[] = []
  private fast = 0
  /** Median before the last step down, to see whether the step helped. */
  private before: number | null = null

  /**
   * `chosen`: a level set by hand, never changed (it also ignores the ceiling). `start`: where automatic quality begins
   * (by graphics chip). `ceiling`: the highest level it steps up to — AUTO_MAX, `medium` on phones (no ambient
   * occlusion, no depth of field there); a start above it is clamped to it.
   */
  constructor(chosen?: Quality, start: Quality = 'high', ceiling: Quality = AUTO_MAX) {
    this.fixed = chosen !== undefined
    this.ceiling = LEVELS.indexOf(ceiling)
    this.autoCeiling = this.ceiling
    this.level = chosen ?? LEVELS[Math.min(LEVELS.indexOf(start), this.ceiling)]!
  }

  /**
   * The player's setting: a fixed level (`pin('ultra')`: also above the ceiling), or back to automatic (`pin(null)`:
   * from the current level, never above the ceiling). Returns true when the level changed.
   */
  pin(q: Quality | null): boolean {
    const was = this.level
    this.time = 0
    this.frames = []
    this.fast = 0
    this.before = null
    if (q) {
      this.fixed = true
      this.level = q
    } else {
      this.fixed = false
      this.ceiling = this.autoCeiling
      this.level = LEVELS[Math.min(LEVELS.indexOf(this.level), this.ceiling)]!
    }
    return this.level !== was
  }

  /** Feed one frame's duration in seconds. Returns true when the level changed. */
  frame(seconds: number): boolean {
    // A hidden tab or a debugger pause says nothing about the device.
    if (this.fixed || !(seconds > 0) || seconds > 0.5) return false
    this.time += seconds
    this.frames.push(seconds)
    if (this.time < WINDOW) return false
    const sorted = this.frames.sort((a, b) => a - b)
    const median = sorted[Math.floor(sorted.length / 2)]!
    this.time = 0
    this.frames = []
    const i = LEVELS.indexOf(this.level)
    if (this.before !== null) {
      const helped = median < this.before * HELPS
      this.before = null
      if (!helped) {
        this.level = LEVELS[i + 1]!
        this.fixed = true
        return true
      }
    }
    if (median > SLOW) {
      this.fast = 0
      if (i === 0) return false
      this.ceiling = Math.min(this.ceiling, i - 1)
      this.before = median
      this.level = LEVELS[i - 1]!
      return true
    }
    this.fast = median < FAST ? this.fast + WINDOW : 0
    if (this.fast >= UP_AFTER && i < this.ceiling) {
      this.fast = 0
      this.level = LEVELS[i + 1]!
      return true
    }
    return false
  }
}
