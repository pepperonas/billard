/**
 * The drawing resolution on a phone. Medium draws at pixel ratio 1.5, a phone's screen has 2.6 to 3.75: a strong one can
 * show the balls sharper. The ratio steps up while frames are quick and is taken back when a step costs frames — measured
 * against the same phone just before (a 120 Hz screen falling to 60 counts), so it needs no list of devices. A step that
 * did not hold is not tried again. At the lowest step it changes nothing and automatic quality has the say.
 */
export const RATIOS = [1.5, 2, 2.5] as const

const WINDOW = 2
/** Quick enough to try the next step: a steady 60 Hz or better. */
const FAST = 1 / 58
const UP_AFTER = 6
/** Frames right after a change say nothing: buffers are being made. */
const SETTLE = 0.5
/** A step may make the median frame this much longer; later (a warm phone) this much, twice in a row. */
const STEP_COST = 1.15
const LATER_COST = 1.3

export class Sharpness {
  private i = 0
  private top: number = RATIOS.length - 1
  private frames: number[] = []
  private time = 0
  private fast = 0
  private settle = 0
  /** Median frame before the first step: what this phone does without the extra pixels. */
  private base = 0
  private trying = false
  private slow = 0

  get ratio(): number {
    return RATIOS[this.i]!
  }
  /** Drawing finer than the level asks for: slow frames are this class's to cure first. */
  get raised(): boolean {
    return this.i > 0
  }

  /** Back to the level's own ratio (a quality set by hand, a new level); what did not hold stays known. */
  reset(): void {
    this.i = 0
    this.fast = this.slow = this.time = 0
    this.frames = []
    this.trying = false
  }

  /** One frame (seconds). `calm`: nothing moves and nothing is held, so the change may cost a frame. True = new ratio. */
  frame(seconds: number, calm: boolean): boolean {
    if (!(seconds > 0) || seconds > 0.5) return false
    if (this.settle > 0) {
      this.settle -= seconds
      return false
    }
    this.time += seconds
    this.frames.push(seconds)
    if (this.time < WINDOW || !calm) {
      // a long stroke: keep the newest window only
      if (this.time >= WINDOW * 2) {
        this.time = 0
        this.frames = []
      }
      return false
    }
    const s = this.frames.sort((a, b) => a - b)
    const median = s[Math.floor(s.length / 2)]!
    this.time = 0
    this.frames = []
    if (this.i > 0) {
      const over = median > this.base * (this.trying ? STEP_COST : LATER_COST)
      this.slow = over ? this.slow + 1 : 0
      if (this.slow >= (this.trying ? 1 : 2)) return this.go(this.i - 1, true)
      if (!over) this.trying = false
    }
    this.fast = median < FAST ? this.fast + WINDOW : 0
    if (this.fast < UP_AFTER || this.i >= this.top) return false
    if (this.i === 0) this.base = median
    return this.go(this.i + 1, false)
  }

  private go(to: number, back: boolean): boolean {
    this.i = to
    if (back) this.top = to
    this.trying = !back
    this.fast = this.slow = 0
    this.settle = SETTLE
    return true
  }
}
