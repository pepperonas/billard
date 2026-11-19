import { describe, expect, it } from 'vitest'
import { fromThree, toThree } from '../../client/src/render/coords.ts'

const R = 0.028575
describe('coords', () => {
  it('round trip is the identity', () => {
    for (const [x, y, z] of [[0.3, -0.7, 0], [-1.2, 0.5, 0.04], [0, 0, 0]] as const) {
      const v = toThree({ x, y }, z, R)
      const r = fromThree(v, R)
      expect(r.p).toEqual({ x, y })
      expect(r.z).toBeCloseTo(z, 12)
    }
  })
  it('sim.y = +0.5 maps to three.z = -0.5', () => {
    expect(toThree({ x: 0, y: 0.5 }, 0, R).z).toBe(-0.5)
  })
  it('a resting ball has three.y = R', () => {
    expect(toThree({ x: 1, y: 1 }, 0, R).y).toBe(R)
  })
})
