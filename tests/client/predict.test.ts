import { describe, expect, it } from 'vitest'
import { makeTable } from '../../shared/sim/index.ts'
import type { Vec2 } from '../../shared/sim/index.ts'
import { firstContact, guideLines } from '../../client/src/aim/predict.ts'

const table = makeTable('pool')
const R = table.R
const ball = (id: number, x: number, y: number, potted = false) => ({ id, p: { x, y }, potted })
const world = (...balls: ReturnType<typeof ball>[]) => ({ balls })
const X: Vec2 = { x: 1, y: 0 }
const len = (v: Vec2) => Math.hypot(v.x, v.y)

describe('firstContact', () => {
  it('a straight hit: the ghost ball is 2R in front of the object ball', () => {
    const c = firstContact(world(ball(0, -0.5, 0), ball(1, 0.2, 0)), table, 0, X)
    expect(c).toMatchObject({ kind: 'ball', id: 1 })
    if (c?.kind !== 'ball') throw new Error()
    expect(c.ghost.x).toBeCloseTo(0.2 - 2 * R, 9)
    expect(c.ghost.y).toBeCloseTo(0, 9)
    expect(c.t).toBeCloseTo(0.7 - 2 * R, 9)
  })

  it('a half-ball hit sends the object ball 30° off the stroke direction', () => {
    const c = firstContact(world(ball(0, -0.5, 0), ball(1, 0.2, R)), table, 0, X)
    if (c?.kind !== 'ball') throw new Error()
    const g = guideLines({ x: -0.5, y: 0 }, c, X)
    const o = g.objectDir!
    expect(len(o)).toBeCloseTo(0.25, 9)
    expect(Math.acos(o.x / len(o)) * (180 / Math.PI)).toBeCloseTo(30, 6)
    expect(o.y).toBeGreaterThan(0) // up, away from the line
    // the cue ball goes the other way, at right angles to the object ball
    const a = g.cueAfter!
    expect(a.x * o.x + a.y * o.y).toBeCloseTo(0, 9)
    expect(a.y).toBeLessThan(0)
  })

  it('a ball whose distance from the line is above 2R is missed (the cushion is hit instead)', () => {
    const c = firstContact(world(ball(0, -0.5, 0), ball(1, 0.2, 2 * R + 0.001)), table, 0, X)
    expect(c?.kind).toBe('cushion')
    const just = firstContact(world(ball(0, -0.5, 0), ball(1, 0.2, 2 * R - 0.001)), table, 0, X)
    expect(just?.kind).toBe('ball')
  })

  it('potted balls and balls behind the cue ball are ignored', () => {
    expect(firstContact(world(ball(0, 0, 0), ball(1, 0.3, 0, true)), table, 0, X)?.kind).toBe('cushion')
    expect(firstContact(world(ball(0, 0, 0), ball(1, -0.3, 0)), table, 0, X)?.kind).toBe('cushion')
  })

  it('a cushion hit mirrors the direction (angle in = angle out)', () => {
    const dir = { x: Math.SQRT1_2, y: Math.SQRT1_2 }
    const from = { x: 0, y: 0 }
    const c = firstContact(world(ball(0, 0, 0)), table, 0, dir)
    if (c?.kind !== 'cushion') throw new Error()
    expect(table.cushions[c.seg]!.kind).toBe('cushion')
    // contact: the cue ball centre stops R from the rail
    expect(c.point.y).toBeCloseTo(table.width / 2, 6)
    const g = guideLines(from, c, dir)
    expect(g.cuePath).toHaveLength(3)
    const [, hit, out] = g.cuePath as [Vec2, Vec2, Vec2]
    expect(hit.y).toBeCloseTo(table.width / 2 - R, 6)
    expect(len({ x: out.x - hit.x, y: out.y - hit.y })).toBeCloseTo(0.4, 9)
    expect((out.x - hit.x) / 0.4).toBeCloseTo(Math.SQRT1_2, 9)
    expect((out.y - hit.y) / 0.4).toBeCloseTo(-Math.SQRT1_2, 9)
  })

  it('the cue ball touching another ball and aimed at it: contact at t = 0', () => {
    const c = firstContact(world(ball(0, 0, 0), ball(1, 2 * R, 0)), table, 0, X)
    expect(c).toMatchObject({ kind: 'ball', id: 1, t: 0 })
    const away = firstContact(world(ball(0, 0, 0), ball(1, 2 * R, 0)), table, 0, { x: -1, y: 0 })
    expect(away?.kind).toBe('cushion')
  })

  it('a pocket jaw is hit like a cushion, and so is a segment endpoint', () => {
    // aim a ball just off the middle pocket's jaw: find a jaw and shoot at its end point from straight above
    const jaw = table.cushions.find((s) => s.kind === 'jaw')!
    const tip = jaw.a
    const from = { x: tip.x + jaw.n.x * 0.3, y: tip.y + jaw.n.y * 0.3 }
    // aim exactly at the end point, along the jaw's normal
    const dir = { x: -jaw.n.x, y: -jaw.n.y }
    const c = firstContact(world(ball(0, from.x, from.y)), table, 0, dir)
    expect(c?.kind).toBe('cushion')
    if (c?.kind !== 'cushion') return
    expect(table.cushions[c.seg]).toBeDefined()
    // the ball centre ends up at distance R from the jaw (line or end point), never inside it
    const g = { x: from.x + dir.x * c.t, y: from.y + dir.y * c.t }
    const d = Math.min(...table.cushions.map((s) => distToSeg(g, s.a, s.b)))
    expect(d).toBeGreaterThan(R - 1e-6)
    expect(d).toBeLessThan(R + 1e-6)
  })

  it('the endpoint case: a shot that grazes only the end of a segment reflects off the radial normal', () => {
    // a synthetic table with one short segment, so only its end can be hit
    const seg = { a: { x: 0, y: 0 }, b: { x: 0, y: 1 }, n: { x: -1, y: 0 }, kind: 'jaw' as const }
    const t2 = { ...table, cushions: [seg] }
    // moving along +y below the segment, at x = 0.5 R: hits the end point (0, 0)
    const c = firstContact(world(ball(0, 0.5 * R, -1)), t2, 0, { x: 0, y: 1 })
    if (c?.kind !== 'cushion') throw new Error('expected a cushion contact')
    expect(c.t).toBeCloseTo(1 - Math.sqrt(R * R - 0.25 * R * R), 9)
    expect(len(c.normal)).toBeCloseTo(1, 9)
    expect(c.normal.x).toBeGreaterThan(0)
    expect(c.normal.y).toBeLessThan(0)
  })

  it('a stroke straight into a full ball: the cue ball stops (no cueAfter)', () => {
    const c = firstContact(world(ball(0, -0.5, 0), ball(1, 0.2, 0)), table, 0, X)
    if (c?.kind !== 'ball') throw new Error()
    const g = guideLines({ x: -0.5, y: 0 }, c, X)
    expect(g.cueAfter).toBeUndefined()
    expect(g.objectDir!.x).toBeCloseTo(0.25, 9)
    expect(g.cuePath).toHaveLength(2)
  })
})

function distToSeg(p: Vec2, a: Vec2, b: Vec2): number {
  const abx = b.x - a.x
  const aby = b.y - a.y
  const k = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / (abx * abx + aby * aby)))
  return Math.hypot(p.x - (a.x + abx * k), p.y - (a.y + aby * k))
}

describe('no line is drawn through a rail', () => {
  const inside = (p: { x: number; y: number }) => Math.abs(p.x) <= table.length / 2 - table.R + 1e-6 && Math.abs(p.y) <= table.width / 2 - table.R + 1e-6
  it('the lines after a hit end where the ball would meet the cushion', () => {
    // the object ball near the long rail, cut towards it (field report: a white dash on the floor beside the table)
    const y = table.width / 2 - 0.09
    const world = { balls: [{ id: 0, p: { x: 0.2, y: y - 0.01 }, potted: false }, { id: 1, p: { x: 0.5, y: y - 0.035 }, potted: false }] }
    const from = world.balls[0]!.p
    const c = firstContact(world, table, 0, { x: 1, y: 0 })!
    const g = guideLines(from, c, { x: 1, y: 0 }, 3, table)
    expect(c.kind).toBe('ball')
    const end = (p: { x: number; y: number }, v?: { x: number; y: number }) => ({ x: p.x + (v?.x ?? 0), y: p.y + (v?.y ?? 0) })
    expect(inside(end(c.ghost, g.cueAfter))).toBe(true)
    expect(inside(end(world.balls[1]!.p, g.objectDir))).toBe(true)
    const free = guideLines(from, c, { x: 1, y: 0 })
    expect(inside(end(c.ghost, free.cueAfter))).toBe(false)
  })
  it('nor the bounce in a corner', () => {
    const from = { x: 0.9, y: 0.3 }
    const world = { balls: [{ id: 0, p: from, potted: false }] }
    for (let a = 0.1; a < 1.5; a += 0.1) {
      const dir = { x: Math.cos(a), y: Math.sin(a) }
      const c = firstContact(world, table, 0, dir)
      if (c?.kind !== 'cushion' || table.cushions[c.seg]?.kind !== 'cushion') continue
      const last = guideLines(from, c, dir, 3, table).cuePath.at(-1)!
      expect(Math.abs(last.x), `${a}`).toBeLessThan(table.length / 2 + 0.05)
      expect(Math.abs(last.y), `${a}`).toBeLessThan(table.width / 2 + 0.05)
    }
  })
})
