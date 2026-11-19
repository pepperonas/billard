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
      expect(t.cushions.length).toBe(6 + 12)
      for (const s of t.cushions) expect(Math.abs(len(s.n) - 1)).toBeLessThan(1e-12)
      for (const s of t.cushions.slice(0, 6)) expect(dot(s.n, sub({ x: 0, y: 0 }, mid(s)))).toBeGreaterThan(0)
      // jaw normals face the pocket they belong to
      t.cushions.slice(6).forEach((s, i) => {
        const p = t.pockets[Math.floor(i / 2)]!
        expect(dot(s.n, sub(p.c, s.a))).toBeGreaterThan(0)
        expect(Math.abs(len(sub(s.b, s.a)) - 0.05)).toBeLessThan(1e-12)
      })
    }
  })

  it('Mündungsbreite', () => {
    const mouth = { pool: { corner: 0.116, middle: 0.13 }, snooker: { corner: 0.089, middle: 0.105 } }
    for (const kind of ['pool', 'snooker'] as const) {
      const t = makeTable(kind)
      const ends = t.cushions.slice(0, 6).flatMap((s) => [s.a, s.b])
      for (const p of t.pockets) {
        const [e1, e2] = [...ends].sort((u, v) => len(sub(u, p.c)) - len(sub(v, p.c))).slice(0, 2) as [Vec2, Vec2]
        expect(Math.abs(len(sub(e1, e2)) - mouth[kind][p.kind])).toBeLessThan(1e-9)
        expect(Math.abs(p.r - mouth[kind][p.kind] / 2)).toBeLessThan(1e-12)
      }
    }
  })
})
