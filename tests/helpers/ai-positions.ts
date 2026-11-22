import { newGame, type Game } from '../../shared/game/index.ts'
import type { EightState } from '../../shared/rules/eightball.ts'
import { potEase } from '../../shared/ai/index.ts'
import { rng } from '../../shared/rng.ts'
import { ball } from './rules.ts'

/**
 * Seeded pool position: 8-ball, player 0 on solids, the cue ball and ball 1 somewhere on the cloth
 * (≥ 3R from every cushion line, ≥ 6R apart), every other ball potted; drawn again until ball 1 has
 * ease > 0 for at least one pocket.
 */
export function potPosition(seed: number): Game {
  const g = newGame('8ball', 1, 0)
  const r = g.rules as EightState
  r.phase = 'groups'
  r.groups = ['solids', 'stripes']
  r.ballInHand = 'none'
  r.turn = 0
  const t = g.world.table
  const R = t.R
  const hx = t.length / 2 - 3 * R
  const hy = t.width / 2 - 3 * R
  const rand = rng((seed * 0x2545f491 + 17) >>> 0)
  for (;;) {
    const cue = { x: (rand() * 2 - 1) * hx, y: (rand() * 2 - 1) * hy }
    const obj = { x: (rand() * 2 - 1) * hx, y: (rand() * 2 - 1) * hy }
    if (Math.hypot(cue.x - obj.x, cue.y - obj.y) < 6 * R) continue
    const balls = [ball(0, cue.x, cue.y), ball(1, obj.x, obj.y)]
    for (let id = 2; id <= 15; id++) balls.push(ball(id, 0, 0, true))
    const w = { table: t, balls }
    if (!t.pockets.some((_, pi) => potEase(w, 0, 1, pi) > 0)) continue
    g.world = w
    g.shotNo = 6
    return g
  }
}

