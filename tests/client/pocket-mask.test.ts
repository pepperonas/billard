import { describe, expect, it } from 'vitest'
import { pocketHoles, maskCss, HOLE_SCALE } from '../../client/src/ui/pocket-mask.ts'

const box = { left: 100, top: 10, width: 300, height: 80 }

describe('scoreboard window over pockets', () => {
  it('a pocket outside the box gives no hole', () => {
    expect(pocketHoles(box, [{ x: 50, y: 300, r: 20 }, { x: 600, y: 50, r: 20 }])).toEqual([])
  })
  it('a pocket overlapping a corner gives one hole in box-local px', () => {
    // centre 10 px left of and above the corner: local (-10, -5), the circle still reaches into the box
    const h = pocketHoles(box, [{ x: 90, y: 5, r: 20 }])
    expect(h).toHaveLength(1)
    expect(h[0]!.x).toBeCloseTo(-10)
    expect(h[0]!.y).toBeCloseTo(-5)
  })
  it('the radius is 1.6 times the pocket radius', () => {
    expect(HOLE_SCALE).toBe(1.6)
    expect(pocketHoles(box, [{ x: 200, y: 50, r: 25 }])[0]!.r).toBeCloseTo(40)
  })
  it('a pocket touching the box only by its own circle (not by the hole) is not enough', () => {
    // 20 px radius, centre 25 px beyond the left edge: the pocket itself does not reach the box
    expect(pocketHoles(box, [{ x: 75, y: 50, r: 20 }])).toEqual([])
  })
  it('the css: one gradient layer per hole, intersected; no holes, no mask', () => {
    expect(maskCss([])).toBeNull()
    const css = maskCss([{ x: 10, y: 20, r: 40 }, { x: 200, y: 20, r: 30 }])!
    expect(css.image.match(/radial-gradient/g)).toHaveLength(2)
    expect(css.image).toContain('circle at 10px 20px')
    expect(css.image).toContain('transparent 28px')
    expect(css.image).toContain('black 40px')
    expect(css.composite).toBe('intersect')
  })
})
