import { describe, expect, it } from 'vitest'
import { newGame, type Game } from '../../shared/game/index.ts'
import type { EightState } from '../../shared/rules/eightball.ts'
import type { SnookerState } from '../../shared/rules/snooker.ts'
import { defaultAim } from '../../client/src/input/aim.ts'
import { ball, poolWorld } from '../helpers/rules.ts'

const CUE = { x: -0.5, y: 0 }
/** An 8-ball game with groups set, player `turn` on, the given balls at the given spots (the rest potted). */
function eight(pos: Record<number, { x: number; y: number }>, groups: EightState['groups'], turn: 0 | 1, phase: EightState['phase'] = 'groups'): Game {
  const g = newGame('8ball', 1, 0)
  const r = g.rules as EightState
  Object.assign(r, { phase, groups, turn, ballInHand: 'none' })
  const w = poolWorld([], {})
  w.balls = [ball(0, CUE.x, CUE.y)]
  for (let id = 1; id <= 15; id++) {
    const p = pos[id]
    w.balls.push(p ? ball(id, p.x, p.y) : ball(id, 0, 0, true))
  }
  g.world = w
  return g
}
const at = (dir: { x: number; y: number }, p: { x: number; y: number }) => {
  const d = Math.hypot(p.x - CUE.x, p.y - CUE.y)
  return Math.abs(dir.x - (p.x - CUE.x) / d) < 1e-9 && Math.abs(dir.y - (p.y - CUE.y) / d) < 1e-9
}

describe('defaultAim: the player on turn is aimed at a ball they may hit first', () => {
  const near = { x: -0.3, y: 0.05 } // a stripe, close
  const far = { x: 0.4, y: -0.3 } // a solid, further
  it('8-ball with groups: the solids player is aimed at a solid, not the nearer stripe; the stripes player at the stripe', () => {
    const pos = { 9: near, 1: far, 8: { x: 0.6, y: 0.4 } }
    expect(at(defaultAim(eight(pos, ['solids', 'stripes'], 0), CUE), far)).toBe(true)
    expect(at(defaultAim(eight(pos, ['solids', 'stripes'], 1), CUE), near)).toBe(true)
  })
  it('the 8 when it is on: the player whose group is cleared is aimed at the 8', () => {
    const eightP = { x: 0.6, y: 0.4 }
    expect(at(defaultAim(eight({ 9: near, 8: eightP }, ['solids', 'stripes'], 0), CUE), eightP)).toBe(true)
  })
  it('open table: any group ball but not the 8, even when the 8 is nearest', () => {
    const g = eight({ 8: near, 3: far }, [null, null], 0, 'open')
    expect(at(defaultAim(g, CUE), far)).toBe(true)
  })
  it('a legal ball behind another loses to a legal one the cue ball sees', () => {
    const hidden = { x: 0.2, y: 0 } // solid 1 straight behind solid 2
    const blocker = { x: -0.2, y: 0 } // stripe 9 in the way
    const seen = { x: 0.3, y: 0.4 } // solid 2 in sight, further
    const g = eight({ 1: hidden, 9: blocker, 2: seen }, ['solids', 'stripes'], 0)
    expect(at(defaultAim(g, CUE), seen)).toBe(true)
  })
  it('snooker with a colour on: never a red, even the nearest', () => {
    const g = newGame('snooker', 1, 0)
    const r = g.rules as SnookerState
    r.on = 'colour'
    const cue = g.world.balls.find((b) => b.id === 0)!.p
    const reds = g.world.balls.filter((b) => b.id >= 1 && b.id <= 15)
    // a red right next to the cue ball
    reds[0]!.p = { x: cue.x + 0.1, y: cue.y }
    const d = defaultAim(g, cue)
    const target = g.world.balls.filter((b) => b.id !== 0).reduce((best, b) => {
      const u = { x: (b.p.x - cue.x) / Math.hypot(b.p.x - cue.x, b.p.y - cue.y), y: (b.p.y - cue.y) / Math.hypot(b.p.x - cue.x, b.p.y - cue.y) }
      return Math.abs(u.x - d.x) + Math.abs(u.y - d.y) < 1e-9 ? b.id : best
    }, -1)
    expect(target).toBeGreaterThanOrEqual(16)
  })
})
