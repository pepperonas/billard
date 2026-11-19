import { describe, expect, it } from 'vitest'
import { makeTable } from '../../shared/sim/table.ts'
import { dot, len, sub } from '../../shared/sim/vec.ts'
import type { Segment, Vec2 } from '../../shared/sim/types.ts'

const mid = (s: Segment): Vec2 => ({ x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 })

describe('table', () => {
  it('pool: 6 Taschen, 4 Ecken + 2 Mitte', () => {
    const t = makeTable('pool')
    expect(t.pockets.length).toBe(6)
    expect(t.pockets.filter((p) => p.kind === 'corner').length).toBe(4)
    expect(t.pockets.filter((p) => p.kind === 'middle').length).toBe(2)
    for (const sx of [-1, 1])
      for (const sy of [-1, 1])
        expect(
          t.pockets.some(
            (p) => p.kind === 'corner' && Math.abs(p.c.x - sx * 1.27) < 0.05 && Math.abs(p.c.y - sy * 0.635) < 0.05,
          ),
        ).toBe(true)
  })

  it('snooker: Maße und Kugel', () => {
    const t = makeTable('snooker')
    expect(t.length).toBe(3.569)
    expect(t.width).toBe(1.778)
    expect(t.R).toBe(0.02625)
    expect(t.m).toBe(0.142)
    expect(t.physics.muRoll).toBe(0.008)
    expect(makeTable('pool').physics.muRoll).toBe(0.01)
  })

  it('Normalen zeigen nach innen', () => {
    for (const kind of ['pool', 'snooker'] as const) {
      const t = makeTable(kind)
      const cush = t.cushions.filter((s) => s.kind === 'cushion')
      expect(cush.length).toBe(6)
      expect(t.cushions.filter((s) => s.kind === 'jaw').length).toBe(12)
      for (const s of t.cushions) expect(Math.abs(len(s.n) - 1)).toBeLessThan(1e-12)
      for (const s of cush) expect(dot(s.n, sub({ x: 0, y: 0 }, mid(s)))).toBeGreaterThan(0)
    }
  })

  it('Backen liegen ausserhalb der Spielflaeche', () => {
    for (const kind of ['pool', 'snooker'] as const) {
      const t = makeTable(kind)
      for (const s of t.cushions.filter((q) => q.kind === 'jaw'))
        for (const k of [0, 0.25, 0.5, 0.75, 1]) {
          const x = s.a.x + (s.b.x - s.a.x) * k
          const y = s.a.y + (s.b.y - s.a.y) * k
          expect(Math.abs(x) < t.length / 2 && Math.abs(y) < t.width / 2).toBe(false)
        }
    }
  })

  it('Backen verengen die Mitteltasche, Kugel passt noch durch', () => {
    const mouth = { pool: { corner: 0.116, middle: 0.13 }, snooker: { corner: 0.089, middle: 0.105 } }
    for (const kind of ['pool', 'snooker'] as const) {
      const t = makeTable(kind)
      const jaws = t.cushions.filter((s) => s.kind === 'jaw')
      t.pockets.forEach((p, i) => {
        const tips = jaws.slice(2 * i, 2 * i + 2).map((s) => s.b)
        const d = len(sub(tips[0]!, tips[1]!))
        expect(d).toBeGreaterThan(2 * t.R + 0.01)
        if (p.kind === 'middle') expect(d).toBeLessThan(mouth[kind].middle)
        else expect(d).toBeLessThanOrEqual(mouth[kind].corner + 1e-9)
        for (const s of jaws.slice(2 * i, 2 * i + 2)) expect(dot(s.n, sub(p.c, s.a))).toBeGreaterThan(0)
      })
    }
  })

  it('Mündungsbreite', () => {
    const mouth = { pool: { corner: 0.116, middle: 0.13 }, snooker: { corner: 0.089, middle: 0.105 } }
    for (const kind of ['pool', 'snooker'] as const) {
      const t = makeTable(kind)
      const ends = t.cushions.filter((s) => s.kind === 'cushion').flatMap((s) => [s.a, s.b])
      for (const p of t.pockets) {
        const [e1, e2] = [...ends].sort((u, v) => len(sub(u, p.c)) - len(sub(v, p.c))).slice(0, 2) as [Vec2, Vec2]
        expect(Math.abs(len(sub(e1, e2)) - mouth[kind][p.kind])).toBeLessThan(1e-9)
        expect(Math.abs(p.r - mouth[kind][p.kind] / 2)).toBeLessThan(1e-12)
      }
    }
  })
})
