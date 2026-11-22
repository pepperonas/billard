import { describe, expect, it } from 'vitest'
import { minElevation, newGame, play, type Game } from '../../shared/game/index.ts'
import type { EightState } from '../../shared/rules/eightball.ts'
import { inD, inKitchen } from '../../shared/rules/geometry.ts'
import { baulkX, poolSpots } from '../../shared/rules/spots.ts'
import { aiMove, candidates, ELEV, placements, withCue } from '../../shared/ai/index.ts'
import type { Vec2 } from '../../shared/sim/types.ts'

const SLOW = 180_000

/** The lowest elevation that clears the cue from `place` along `dir` (centre hit). */
const lowest = (g: Game, place: Vec2, dir: Vec2) => minElevation(withCue(g.world, place), 0, dir)

describe('break placement', () => {
  it('8-ball break: the first spot is in the kitchen on the long axis, and its break needs no raised cue', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const g = newGame('8ball', seed, 0)
      const p = placements(g)[0]!
      expect(inKitchen(g.world.table, p)).toBe(true)
      expect(Math.abs(p.y)).toBeLessThan(1e-9)
      expect(p.x).toBeGreaterThan(poolSpots(g.world.table).headX - 0.1)
      const br = candidates(g, p)[0]!
      expect(br.kind).toBe('break')
      expect(lowest(g, p, br.shot.dir)).toBeLessThanOrEqual(ELEV)
    }
  })

  it('snooker break: the first spot is in the D beside the brown, its break needs no raised cue and its path clears the brown', () => {
    const g = newGame('snooker', 1, 0)
    const t = g.world.table
    const p = placements(g)[0]!
    expect(inD(t, p)).toBe(true)
    expect(Math.abs(p.y)).toBeGreaterThan(2 * t.R) // beside the brown, not behind it
    expect(Math.abs(p.y)).toBeLessThan(0.15)
    expect(p.x).toBeGreaterThan(baulkX(t) - 0.2)
    const br = candidates(g, p)[0]!
    expect(lowest(g, p, br.shot.dir)).toBeLessThanOrEqual(ELEV)
    // the brown lies more than two radii off the line of the stroke
    const brown = g.world.balls.find((b) => b.id === 18)!.p
    const d = br.shot.dir
    expect(Math.abs((brown.x - p.x) * d.y - (brown.y - p.y) * d.x)).toBeGreaterThan(2 * t.R)
  })

  it('kitchen ball in hand without a pot line: the natural spot on the long axis, not a corner', () => {
    const g = newGame('8ball', 2, 0)
    g.rules = { ...(g.rules as EightState), phase: 'open', ballInHand: 'kitchen' }
    g.world.balls.find((b) => b.id === 0)!.potted = true
    const ps = placements(g)
    expect(ps.length).toBeGreaterThan(0)
    // no pot line lies in the kitchen for a racked pack, so the natural spot comes first
    const p = ps[0]!
    expect(Math.abs(p.y)).toBeLessThan(1e-9)
    expect(p.x).toBeGreaterThan(poolSpots(g.world.table).headX - 0.1)
    // and the grid's own spot (the last one) runs outward from the zone's centre, not from the corner
    const last = ps[ps.length - 1]!
    expect(Math.abs(last.y)).toBeLessThan(0.1)
    expect(last.x).toBeGreaterThan(-g.world.table.length / 2 + 0.2)
    const apex = g.world.balls.filter((b) => b.id !== 0).reduce((m, b) => (b.p.x < m.p.x ? b : m))
    expect(lowest(g, p, { x: apex.p.x - p.x, y: apex.p.y - p.y })).toBeLessThanOrEqual(ELEV)
  })

  it(
    'the computer\'s break never sends the cue ball off the table (seeds 1–6, levels 0 and 3, both games)',
    () => {
      const offs: string[] = []
      for (const kind of ['8ball', 'snooker'] as const)
        for (const level of [0, 3] as const)
          for (const seed of kind === '8ball' ? [1, 2, 3, 4, 5, 6] : [1, 2, 3]) {
            const g = newGame(kind, seed, 0)
            const m = aiMove(g, level, seed)
            if (m.kind !== 'shot') throw new Error('a break is a stroke')
            // the cue stays low over the bed (spin from the execution error may lift it a little, never to a jump)
            expect(m.input.shot.elev).toBeLessThan(0.2)
            const r = play(g, m.input)
            if (!r.ok) throw new Error(`refused: ${r.reason}`)
            if (r.verdict.foul === 'cueBallOffTable') offs.push(`${kind} level ${level} seed ${seed}`)
          }
      expect(offs).toEqual([])
    },
    SLOW,
  )
})
