import { describe, expect, it } from 'vitest'
import { AUTO_MAX, AutoQuality, LEVELS, QUALITY, type Quality } from '../../client/src/render/quality.ts'
import { startLevel } from '../../client/src/render/gpu.ts'

/** A device whose frame time depends on the level it is asked to draw. */
const run = (q: AutoQuality, cost: Record<Quality, number>, seconds: number) => {
  for (let t = 0; t < seconds; ) {
    const f = cost[q.level]
    q.frame(f)
    t += f
  }
}

const feed = (q: AutoQuality, frameSeconds: number, seconds: number) => {
  for (let t = 0; t < seconds; t += frameSeconds) q.frame(frameSeconds)
}

describe('quality levels', () => {
  it('match the step-4 constraints', () => {
    const { low, medium, high, ultra } = QUALITY
    // low: no shadow map, no post-processing, pixel ratio 1
    expect(low).toMatchObject({ pixelRatio: 1, shadowMap: 0, bloom: false, ao: false, smaa: false, dof: false })
    // medium: 1024 shadows, bloom, no SSAO, no depth of field
    expect(medium).toMatchObject({ shadowMap: 1024, bloom: true, ao: false, dof: false })
    // high: 2048 soft shadows, GTAO, bloom, SMAA
    expect(high).toMatchObject({ shadowMap: 2048, bloom: true, ao: true, smaa: true, dof: false })
    expect(high.shadowRadius).toBeGreaterThan(medium.shadowRadius)
    // ultra: plus depth of field, 4096 shadows
    expect(ultra).toMatchObject({ shadowMap: 4096, bloom: true, ao: true, smaa: true, dof: true })
    expect(ultra.shadowRadius).toBeGreaterThanOrEqual(high.shadowRadius)
    // the broad ball highlights (RectAreaLight) from high up
    expect(LEVELS.map((l) => QUALITY[l].areaLight)).toEqual([false, false, true, true])
  })

  it('levels get cheaper from ultra to low', () => {
    for (let i = 1; i < LEVELS.length; i++) {
      const a = QUALITY[LEVELS[i - 1]!]
      const b = QUALITY[LEVELS[i]!]
      expect(a.pixelRatio).toBeLessThanOrEqual(b.pixelRatio)
      expect(a.shadowMap).toBeLessThan(b.shadowMap)
    }
    for (const l of LEVELS) expect(QUALITY[l].name).toBe(l)
  })
})

describe('automatic quality', () => {
  it('starts at high and steps down after about two seconds of slow frames, as far as that helps', () => {
    const q = new AutoQuality()
    expect(q.level).toBe('high')
    const device = { ultra: 1 / 15, high: 1 / 30, medium: 1 / 50, low: 1 / 60 }
    run(q, device, 1.5)
    expect(q.level).toBe('high')
    run(q, device, 1)
    expect(q.level).toBe('medium')
    run(q, device, 30)
    expect(q.level).toBe('medium')
  })

  it('a slow device goes all the way down while each step still helps', () => {
    const q = new AutoQuality()
    run(q, { ultra: 1 / 10, high: 1 / 20, medium: 1 / 28, low: 1 / 40 }, 20)
    expect(q.level).toBe('low')
  })

  it('a frame-rate cap (30 Hz power saving) is not load: the level comes back and stays', () => {
    const q = new AutoQuality()
    run(q, { ultra: 1 / 30, high: 1 / 30, medium: 1 / 30, low: 1 / 30 }, 40)
    expect(q.level).toBe('high')
  })

  it('hitches (loading, a hidden tab) do not count, even two in one window', () => {
    const q = new AutoQuality()
    for (let i = 0; i < 20; i++) {
      feed(q, 1 / 60, 1)
      q.frame(0.4)
      q.frame(0.4)
    }
    expect(q.level).toBe('high')
  })

  it('steps up only after eight fast seconds, and settles instead of oscillating', () => {
    const q = new AutoQuality(undefined, 'low')
    feed(q, 1 / 60, 7)
    expect(q.level).toBe('low')
    feed(q, 1 / 60, 2)
    expect(q.level).toBe('medium')
    for (let t = 0; t < 100; ) {
      const f = q.level === 'high' ? 1 / 30 : 1 / 60
      q.frame(f)
      t += f
    }
    expect(q.level).toBe('medium')
  })

  it('never steps up into ultra by itself: automatic quality tops out at high', () => {
    const q = new AutoQuality()
    let changes = 0
    for (let t = 0; t < 120; t += 1 / 120) if (q.frame(1 / 120)) changes++
    expect(q.level).toBe('high')
    expect(changes).toBe(0)
    expect(AUTO_MAX).toBe('high')
  })

  it('a phone (ceiling medium) never climbs past medium, however fast its frames are', () => {
    const q = new AutoQuality(undefined, 'medium', 'medium')
    let changes = 0
    for (let t = 0; t < 120; t += 1 / 120) if (q.frame(1 / 120)) changes++
    expect(q.level).toBe('medium')
    expect(changes).toBe(0)
    // from low it climbs to the ceiling and stops there
    const low = new AutoQuality(undefined, 'low', 'medium')
    feed(low, 1 / 120, 120)
    expect(low.level).toBe('medium')
  })

  it('a start above the ceiling is clamped to the ceiling', () => {
    expect(new AutoQuality(undefined, 'high', 'medium').level).toBe('medium')
  })

  it('ultra only when chosen (?q=ultra), and then it stays', () => {
    const q = new AutoQuality('ultra')
    feed(q, 1 / 20, 30)
    expect(q.level).toBe('ultra')
  })

  it('a chosen level is never changed', () => {
    const q = new AutoQuality('low')
    feed(q, 1 / 60, 30)
    expect(q.level).toBe('low')
  })
})

describe('starting level from the graphics chip', () => {
  it('integrated Intel graphics start at medium', () => {
    expect(startLevel('ANGLE (Intel Inc., Intel(R) Iris(TM) Graphics 6100, OpenGL 4.1)', false)).toBe('medium')
    expect(startLevel('ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)', false)).toBe('medium')
  })
  it('software rendering starts at low', () => {
    expect(startLevel('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))', false)).toBe('low')
    expect(startLevel('llvmpipe (LLVM 15.0.7, 256 bits)', false)).toBe('low')
  })
  it('phones start at medium, strong chips at high, unknown at medium', () => {
    expect(startLevel('Apple GPU', true)).toBe('medium')
    expect(startLevel('ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro)', false)).toBe('high')
    expect(startLevel('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060)', false)).toBe('high')
    expect(startLevel('unknown', false)).toBe('medium')
  })
  it('automatic quality can start where the chip suggests', () => {
    expect(new AutoQuality(undefined, 'medium').level).toBe('medium')
  })
})
