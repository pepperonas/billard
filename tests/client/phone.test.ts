import { describe, expect, it } from 'vitest'
import { PULL_MAX, TOUCH_PULL_PX, touchPull } from '../../client/src/input/aim.ts'
import { Sharpness } from '../../client/src/render/sharpness.ts'

const full = (pxPerM: number, room: number) => touchPull(pxPerM, room) * PULL_MAX

describe('touchPull: the finger way of a full pull', () => {
  it('is at least 140 px, also where the cue looks short (snooker on a phone)', () => {
    expect(full(130, 260)).toBeCloseTo(TOUCH_PULL_PX, 9)
    expect(full(274, 320)).toBeCloseTo(TOUCH_PULL_PX, 9)
  })
  it('a longer way stays as it is; near the edge the full pull still fits, down to 60 px', () => {
    expect(full(550, 900)).toBeCloseTo(550 * PULL_MAX, 9)
    expect(full(274, 90)).toBeCloseTo(90, 9)
    expect(full(274, 5)).toBeCloseTo(60, 9)
    expect(full(274, Infinity)).toBeCloseTo(TOUCH_PULL_PX, 9)
  })
})

describe('Sharpness', () => {
  /** Runs `seconds` with a frame time per ratio; returns the ratios it went through. */
  const run = (s: Sharpness, cost: (ratio: number) => number, seconds: number, calm = true) => {
    const seen = [s.ratio]
    for (let t = 0; t < seconds; ) {
      const f = cost(s.ratio)
      t += f
      if (s.frame(f, calm)) seen.push(s.ratio)
    }
    return seen
  }
  it('a strong phone climbs to the finest step and stays', () => {
    expect(run(new Sharpness(), () => 1 / 60, 60)).toEqual([1.5, 2, 2.5])
  })
  it('a step that costs frames is taken back and not tried again, also from 120 to 60 Hz', () => {
    const s = new Sharpness()
    expect(run(s, (r) => (r > 2 ? 1 / 60 : 1 / 120), 90)).toEqual([1.5, 2, 2.5, 2])
    const weak = new Sharpness()
    expect(run(weak, (r) => (r > 1.5 ? 1 / 40 : 1 / 60), 90)).toEqual([1.5, 2, 1.5])
    expect(weak.raised).toBe(false)
  })
  it('a slow phone never starts; a phone that grows warm later steps down', () => {
    expect(run(new Sharpness(), () => 1 / 45, 60)).toEqual([1.5])
    const s = new Sharpness()
    run(s, () => 1 / 60, 40)
    expect(run(s, (r) => (r > 2 ? 1 / 35 : 1 / 60), 60)).toEqual([2.5, 2])
  })
  it('changes nothing while balls roll or a finger is down', () => {
    expect(run(new Sharpness(), () => 1 / 60, 60, false)).toEqual([1.5])
  })
})
