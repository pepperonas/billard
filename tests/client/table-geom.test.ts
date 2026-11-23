import { describe, expect, it } from 'vitest'
import { Object3D, Vector3 } from 'three'
import { makeTable } from '../../shared/sim/table.ts'
import type { Segment, Vec2 } from '../../shared/sim/types.ts'
import { simFrame, toThree } from '../../client/src/render/coords.ts'
import {
  bedOutline,
  cushionProfile,
  dropHole,
  platePolygon,
  cushionRows,
  insidePolygon,
  friezeNotches,
  pocketBag,
  pocketOpening,
  pocketRest,
  railHole,
  tableDims,
  tableSides,
  useOldPockets,
} from '../../client/src/render/table-geom.ts'

const TOL = 0.0005 // 0.5 mm

function distToLine(p: Vec2, s: Segment): number {
  const dx = s.b.x - s.a.x
  const dy = s.b.y - s.a.y
  const len = Math.hypot(dx, dy)
  return Math.abs((p.x - s.a.x) * dy - (p.y - s.a.y) * dx) / len
}
/** Parameter of p along the segment (0 at a, 1 at b). */
function along(p: Vec2, s: Segment): number {
  const dx = s.b.x - s.a.x
  const dy = s.b.y - s.a.y
  return ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / (dx * dx + dy * dy)
}

for (const kind of ['pool', 'snooker'] as const) {
  const t = makeTable(kind)
  const sides = tableSides(t)
  describe(`table geometry (${kind})`, () => {
    it('six sides, chained pocket to pocket around the table', () => {
      expect(sides).toHaveLength(6)
      for (let i = 0; i < 6; i++) expect(sides[i]!.endPocket).toBe(sides[(i + 1) % 6]!.startPocket)
      expect(new Set(sides.map((s) => s.startPocket)).size).toBe(6)
    })

    it('the cushion profile tops out exactly at railH, the nose at noseH on the segment line', () => {
      const prof = cushionProfile(t)
      expect(Math.max(...prof.pts.map(([, h]) => h))).toBeCloseTo(t.railH, 12)
      const nose = prof.pts[prof.nose]!
      expect(nose[0]).toBe(0)
      expect(nose[1]).toBeCloseTo(t.physics.noseH, 12)
      // nothing in front of the nose line: no rubber reaches into the playing area
      expect(Math.min(...prof.pts.map(([d]) => d))).toBeGreaterThanOrEqual(0)
    })

    it('the swept cushions top out at railH', () => {
      let top = -Infinity
      for (const s of sides) for (const row of cushionRows(s, cushionProfile(t))) for (const p of row) top = Math.max(top, p.z)
      expect(top).toBeCloseTo(t.railH, 12)
    })

    it('the nose line of the swept cushions lies on the physics segments (< 0.5 mm)', () => {
      const prof = cushionProfile(t)
      const covered = new Set<number>()
      for (const s of sides) {
        const nose = cushionRows(s, prof)[prof.nose]!
        for (let k = 0; k + 1 < nose.length; k++) {
          const a = nose[k]!
          const b = nose[k + 1]!
          expect(a.z).toBeCloseTo(t.physics.noseH, 12)
          // the physics segment this piece of nose belongs to
          const idx = t.cushions.findIndex((seg) => distToLine(a, seg) < TOL && distToLine(b, seg) < TOL &&
            [along(a, seg), along(b, seg)].every((u) => u > -0.01 && u < 1.01))
          expect(idx, `nose piece ${k} of a side has no physics segment`).toBeGreaterThanOrEqual(0)
          const seg = t.cushions[idx]!
          // the piece spans the whole segment (ends within 0.5 mm of a and b)
          const ends = [a, b].map((p) => Math.min(Math.hypot(p.x - seg.a.x, p.y - seg.a.y), Math.hypot(p.x - seg.b.x, p.y - seg.b.y)))
          expect(Math.max(...ends)).toBeLessThan(TOL)
          covered.add(idx)
        }
      }
      // every cushion and every jaw of the physics has its rubber
      expect(covered.size).toBe(t.cushions.length)
    })

    it('every pocket has an opening as wide as the physics mouth', () => {
      for (let p = 0; p < t.pockets.length; p++) {
        const pocket = t.pockets[p]!
        const o = pocketOpening(t, sides, p, 16)
        const a1 = o[0]!
        const a2 = o[o.length - 1]!
        // the opening starts and ends at the cushion ends: its width there is the mouth (= 2 r)
        expect(Math.abs(Math.hypot(a1.x - a2.x, a1.y - a2.y) - 2 * pocket.r)).toBeLessThan(TOL)
        // both ends are cushion ends of the physics
        for (const e of [a1, a2])
          expect(t.cushions.some((s) => s.kind === 'cushion' && Math.min(Math.hypot(e.x - s.a.x, e.y - s.a.y), Math.hypot(e.x - s.b.x, e.y - s.b.y)) < 1e-9)).toBe(true)
        // the pocket centre lies in the opening; the cloth is cut there, the rail is open
        expect(insidePolygon(pocket.c, o)).toBe(true)
        expect(insidePolygon(pocket.c, bedOutline(t, sides, 16))).toBe(false)
        expect(insidePolygon(pocket.c, railHole(t, sides, 16))).toBe(true)
      }
    })

    it('capture contract: every visible drop hole lies inside the capture circle of its pocket', () => {
      for (let p = 0; p < t.pockets.length; p++) {
        const { c, r } = t.pockets[p]!
        const hole = dropHole(t, sides, p, 16)
        for (const q of hole) expect(Math.hypot(q.x - c.x, q.y - c.y)).toBeLessThanOrEqual(r + 1e-9)
        expect(insidePolygon(c, hole)).toBe(true)
      }
    })

    it('plates and lips round a pocket lie on the wood: never over the rubber or the hole', () => {
      const hole = railHole(t, sides, 16)
      const onEdge = (q: Vec2) => hole.some((a, i) => {
        const b = hole[(i + 1) % hole.length]!
        const l = Math.hypot(b.x - a.x, b.y - a.y)
        const u = ((q.x - a.x) * (b.x - a.x) + (q.y - a.y) * (b.y - a.y)) / (l * l)
        return u >= -1e-9 && u <= 1 + 1e-9 && Math.abs((q.x - a.x) * (b.y - a.y) - (q.y - a.y) * (b.x - a.x)) / l < 1e-7
      })
      for (let p = 0; p < t.pockets.length; p++)
        for (const width of [0.007, 0.03]) {
          const poly = platePolygon(t, sides, p, 16, width)
          for (const q of poly) expect(onEdge(q) || !insidePolygon(q, hole)).toBe(true)
          // the middle of each plate edge as well (catches an edge cutting across the rubber)
          poly.forEach((a, i) => {
            const b = poly[(i + 1) % poly.length]!
            const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
            expect(onEdge(m) || !insidePolygon(m, hole)).toBe(true)
          })
        }
    })

    it('the cloth covers the playing area and reaches under the cushions', () => {
      const bed = bedOutline(t, sides, 16)
      expect(insidePolygon({ x: 0, y: 0 }, bed)).toBe(true)
      expect(insidePolygon({ x: t.length / 4, y: t.width / 2 + 0.01 }, bed)).toBe(true) // under a cushion
      expect(insidePolygon({ x: t.length / 4, y: t.width / 2 + 0.2 }, bed)).toBe(false) // beyond the rail
    })
  })
}

describe('sim frame', () => {
  it('maps (x, y, height above cloth) like the ball mapping in coords.ts', () => {
    const R = 0.028575
    const root = new Object3D()
    simFrame(root)
    root.updateMatrixWorld()
    const v = new Vector3(0.7, -0.3, 0.05).applyMatrix4(root.matrixWorld)
    const ref = toThree({ x: 0.7, y: -0.3 }, 0.05 - R, R)
    expect(v.x).toBeCloseTo(ref.x, 12)
    expect(v.y).toBeCloseTo(ref.y, 12)
    expect(v.z).toBeCloseTo(ref.z, 12)
  })
})

describe('snooker net pockets (ball return task 3)', () => {
  const t = makeTable('snooker')
  it('the potted ball rests deep in the net: its bottom more than 15 cm below the cloth in every pocket', () => {
    for (const p of t.pockets) expect(pocketRest('snooker', p.r, t.R)).toBeLessThan(-0.15)
  })
  it('every bag hangs inside its own notch of the frieze, 5 mm clear of its walls, and the notch opens at the outer edge', () => {
    const notches = friezeNotches(t)
    expect(notches).toHaveLength(t.pockets.length)
    const d = tableDims(t)
    const hxo = t.length / 2 + d.rail
    const hyo = t.width / 2 + d.rail
    for (const n of notches) {
      const { c, r } = t.pockets[n.pocket]!
      const wide = Math.max(1, ...pocketBag('snooker').bag.map(([q]) => q)) * r
      expect(c.x - wide).toBeGreaterThan(n.x0 + 0.005)
      expect(c.x + wide).toBeLessThan(n.x1 - 0.005)
      expect(c.y - wide).toBeGreaterThan(n.y0 + 0.005)
      expect(c.y + wide).toBeLessThan(n.y1 - 0.005)
      // open to the outside: the rectangle reaches the rail's outer edge
      expect(Math.max(Math.abs(n.y0), Math.abs(n.y1))).toBeCloseTo(hyo, 9)
      if (t.pockets[n.pocket]!.kind === 'corner') expect(Math.max(Math.abs(n.x0), Math.abs(n.x1))).toBeCloseTo(hxo, 9)
    }
    // no two notches overlap
    for (let i = 0; i < notches.length; i++)
      for (let j = i + 1; j < notches.length; j++) {
        const a = notches[i]!
        const b = notches[j]!
        expect(a.x1 < b.x0 || b.x1 < a.x0 || a.y1 < b.y0 || b.y1 < a.y0).toBe(true)
      }
  })
  it('pool and &oldpocket=1 (the closed flat cup) have no notches; the old cup keeps the ball at cloth level', () => {
    expect(friezeNotches(makeTable('pool'))).toEqual([])
    useOldPockets(true)
    try {
      expect(friezeNotches(t)).toEqual([])
      expect(pocketRest('snooker', t.pockets[0]!.r, t.R)).toBeGreaterThan(-0.06)
    } finally {
      useOldPockets(false)
    }
  })
})
