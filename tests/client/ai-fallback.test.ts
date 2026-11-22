import { describe, expect, it } from 'vitest'
import { minElevation, needsCall, newGame, play, type Game, type PlayInput } from '../../shared/game/index.ts'
import { withCue } from '../../shared/ai/index.ts'
import { DEFAULT_ELEV } from '../../client/src/input/aim.ts'
import { ball as mk } from '../helpers/rules.ts'
import { fallbackMove, FALLBACK_POWER } from '../../client/src/game/ai-fallback.ts'
import { placeOk } from '../../client/src/game/placement.ts'

const ball = (g: Game, id: number) => g.world.balls.find((b) => b.id === id)!
const shotOf = (g: Game): PlayInput => {
  const m = fallbackMove(g)
  if (m.kind !== 'shot') throw new Error('not a stroke')
  return m.input
}

describe('fallbackMove (ruling R9)', () => {
  it('a decision takes the first option offered', () => {
    const g = newGame('8ball', 1, 0)
    g.rules = { ...g.rules, phase: 'decision', options: ['acceptTable', 'bihKitchen'] } as Game['rules']
    expect(fallbackMove(g)).toEqual({ kind: 'decide', option: 'acceptTable', sims: 0 })
  })

  it('ball in hand: placed on the suggested free spot in the zone, a medium centre hit at the nearest ball on, accepted by the game', () => {
    const g = newGame('8ball', 4, 0)
    const i = shotOf(g)
    expect(i.place).toBeDefined()
    expect(placeOk(g.world, 'kitchen', i.place!)).toBe(true)
    expect(i.shot.power).toBe(FALLBACK_POWER)
    expect([i.shot.a, i.shot.b]).toEqual([0, 0])
    // aimed at the nearest object ball (break: every ball but the 8 is on)
    const near = g.world.balls.filter((b) => b.id !== 0 && b.id !== 8).sort((a, b) => Math.hypot(a.p.x - i.place!.x, a.p.y - i.place!.y) - Math.hypot(b.p.x - i.place!.x, b.p.y - i.place!.y))[0]!
    const d = { x: near.p.x - i.place!.x, y: near.p.y - i.place!.y }
    const l = Math.hypot(d.x, d.y)
    expect(i.shot.dir.x).toBeCloseTo(d.x / l, 12)
    expect(i.shot.dir.y).toBeCloseTo(d.y / l, 12)
    expect(play(g, i).ok).toBe(true)
  })

  it('the 8 on: a call to the pocket nearest the 8, accepted by the game', () => {
    const g = newGame('8ball', 1, 0)
    g.rules = { ...g.rules, phase: 'open', ballInHand: 'none' } as Game['rules']
    ball(g, 0).potted = false
    ball(g, 0).p = { x: -0.6, y: 0 }
    for (const b of g.world.balls) if (b.id !== 0 && b.id !== 8) b.potted = true
    expect(needsCall(g)).toBe(true)
    const i = shotOf(g)
    const e = ball(g, 8).p
    const pk = g.world.table.pockets
    const nearest = pk.map((p, k) => [Math.hypot(p.c.x - e.x, p.c.y - e.y), k] as const).sort((a, b) => a[0] - b[0])[0]![1]
    expect(i.call).toBe(nearest)
    expect(i.place).toBeUndefined()
    expect(play(g, i).ok).toBe(true)
  })

  it('snooker with a colour on: nominates the colour it aims at, accepted by the game', () => {
    const g = newGame('snooker', 1, 0)
    g.rules = { ...g.rules, on: 'colour', ballInHand: 'none', phase: 'play' } as Game['rules']
    ball(g, 0).potted = false
    ball(g, 0).p = { x: -1.1, y: 0.2 }
    const i = shotOf(g)
    expect(i.nominate).toBeGreaterThanOrEqual(16)
    expect(i.nominate).toBeLessThanOrEqual(21)
    const c = ball(g, i.nominate!).p
    const d = { x: c.x + 1.1, y: c.y - 0.2 }
    expect(i.shot.dir.x).toBeCloseTo(d.x / Math.hypot(d.x, d.y), 12)
    expect(play(g, i).ok).toBe(true)
  })

  it('the cue ball frozen on a rail, the ball across: the stroke carries the elevation the controls show', () => {
    const g = newGame('8ball', 1, 0)
    g.rules = { ...g.rules, phase: 'open', ballInHand: 'none' } as Game['rules']
    const t = g.world.table
    for (const b of g.world.balls) if (b.id !== 0 && b.id !== 1) b.potted = true
    ball(g, 0).potted = false
    ball(g, 0).p = { x: 0.3, y: -t.width / 2 + t.R + 1e-5 }
    ball(g, 1).p = { x: 0.3, y: -t.width / 2 + 0.4 }
    const i = shotOf(g)
    const m = minElevation(withCue(g.world, ball(g, 0).p), 0, i.shot.dir)
    expect(m).toBeGreaterThan(DEFAULT_ELEV)
    expect(i.shot.elev).toBe(m)
    expect(i.shot.dir.y).toBeCloseTo(1, 12)
  })

  it('a blocked direction to the nearest ball is skipped: the next ball on that the cue reaches', () => {
    const g = newGame('8ball', 1, 0)
    g.rules = { ...g.rules, phase: 'open', ballInHand: 'none' } as Game['rules']
    const R = g.world.table.R
    for (const b of g.world.balls) if (b.id !== 0 && b.id !== 1 && b.id !== 2) b.potted = true
    const cue = { x: 0, y: 0.3 }
    ball(g, 0).potted = false
    ball(g, 0).p = cue
    ball(g, 1).p = { x: 0.2, y: 0.3 } // nearest, straight along +x
    ball(g, 2).p = { x: 0, y: -0.2 } // farther, along −y
    // a column of balls right behind the cue ball (not a real position): no elevation clears towards +x
    for (const [n, k] of [0, 2, 4, 6, 8, 10, 12, 14].entries()) g.world.balls.push({ ...mk(20 + n, cue.x - 2 * R - 0.001, 0.3), z: k * R })
    expect(minElevation(withCue(g.world, cue), 0, { x: 1, y: 0 })).toBe(Infinity)
    const i = shotOf(g)
    expect(i.shot.dir.x).toBeCloseTo(0, 12)
    expect(i.shot.dir.y).toBeCloseTo(-1, 12)
    expect(i.shot.elev).toBe(Math.max(DEFAULT_ELEV, minElevation(withCue(g.world, cue), 0, i.shot.dir)))
  })
})
