import { describe, expect, it } from 'vitest'
import { Film, SOAK_FULL } from '../../client/src/render/beer-film.ts'

const run = (f: Film, s: number, dt = 1 / 120) => {
  for (let t = 0; t < s; t += dt) f.step(dt)
}
const wet = (f: Film, over = 0.0003) => [...f.h].filter((h) => h > over).length

describe('spilled beer', () => {
  it('spreads into a puddle about as deep as surface tension holds it, nothing lost, then lies still', () => {
    const f = new Film({ nx: 120, ny: 120, dx: 0.005 })
    f.add(0.3, 0.3, 6e-5, 0, 0.02)
    run(f, 8)
    expect(f.volume).toBeCloseTo(6e-5, 8)
    const depth = 6e-5 / (wet(f) * 0.005 ** 2)
    expect(depth).toBeGreaterThan(0.0007)
    expect(depth).toBeLessThan(0.0028)
    run(f, 12)
    expect(f.awake).toBe(false)
  })
  it('has an outline of its own, not a circle, the same one every time', () => {
    const make = () => {
      const f = new Film({ nx: 120, ny: 120, dx: 0.005, grain: 3 })
      f.add(0.3, 0.3, 6e-5, 0, 0.02)
      run(f, 6)
      return f
    }
    const f = make()
    const r: number[] = []
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * 2 * Math.PI
      let d = 0
      while (f.h[Math.round(60 + (d * Math.cos(a)) / 0.005) + 120 * Math.round(60 + (d * Math.sin(a)) / 0.005)]! > 0.0003) d += 0.002
      r.push(d)
    }
    expect(Math.max(...r) / Math.min(...r)).toBeGreaterThan(1.25)
    expect(make().h).toEqual(f.h)
  })
  it('runs downhill and over the open edge; what is left behind is a thin coat', () => {
    const f = new Film({ nx: 60, ny: 20, dx: 0.004, open: true, fall: () => -0.06 })
    f.add(0.12, 0.05, 4e-5, 0, 0.012)
    run(f, 10)
    const over = f.over.reduce((a, b) => a + b, 0)
    expect(over).toBeGreaterThan(1e-5)
    expect(f.volume).toBeCloseTo(4e-5, 8)
  })
  it('a drop alone stays a drop', () => {
    const f = new Film({ nx: 40, ny: 40, dx: 0.005 })
    f.add(0.1, 0.1, 5e-8, 0, 0.003)
    run(f, 3)
    expect(wet(f, 0)).toBeLessThan(30)
  })
  it('cloth drinks it: no puddle stands there, the stain grows a little and stays', () => {
    const f = new Film({ nx: 60, ny: 60, dx: 0.004, cloth: () => true })
    f.add(0.12, 0.12, 8e-6, 0.5, 0.01)
    run(f, 6)
    expect(Math.max(...f.h)).toBeLessThan(0.0004) // (the coat, where the cloth is full)
    expect(Math.max(...f.soak)).toBeLessThanOrEqual(SOAK_FULL + 1e-9)
    expect([...f.soak].filter((s) => s > 1e-5).length).toBeGreaterThan(200)
    expect(f.volume).toBeCloseTo(8e-6, 9)
  })
  it('the head drifts along and dies within a minute or two', () => {
    const f = new Film({ nx: 80, ny: 80, dx: 0.005 })
    f.add(0.2, 0.2, 3e-5, 0.8, 0.02)
    run(f, 1)
    expect(Math.max(...f.foam)).toBeGreaterThan(0.0003)
    run(f, 90, 1 / 30)
    expect(f.foaming).toBe(false)
  })
})
