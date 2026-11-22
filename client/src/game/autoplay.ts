import { baulkX, decide, inD, inKitchen, needsCall, needsNomination, newGame, placementFree, poolSpots, type Game, type PlayInput } from '../../../shared/game/index.ts'
import type { Shot, Vec2 } from '../../../shared/sim/index.ts'
import type { ShotController, ShotPhase } from './controller.ts'

/**
 * TEMPORARY (replaced by Task 5, the real ball-in-hand / call / nomination / decision UI): everything the rules ask
 * for before a stroke is picked automatically — the cue ball in hand goes on a free spot, an 8-ball call takes the
 * pocket nearest the 8, a snooker nomination the first colour still on the table, a pending decision its first
 * option, a finished game is replaced by a new one. The stroke itself comes from the cue controls (input/aim.ts).
 */
const CUE = 0

/** The game layer's placement rule (zone + free spot), with a millimetre of air so the stroke never starts in a contact. */
function fits(g: Game, p: Vec2): boolean {
  const t = g.world.table
  const zone = g.rules.ballInHand
  if (zone === 'kitchen' && !inKitchen(t, p)) return false
  if (zone === 'd' && !inD(t, p)) return false
  if (!placementFree(g.world, CUE, p)) return false
  const min = 2 * t.R + 0.001
  return g.world.balls.every((b) => b.id === CUE || b.potted || (b.p.x - p.x) ** 2 + (b.p.y - p.y) ** 2 >= min * min)
}

/**
 * A free, valid spot for the cue ball when the rules give ball in hand: where it lies now if that is allowed,
 * else the natural spot of the zone (behind the head string / in the D / the baulk end), else the nearest free
 * point of a 1 cm grid round it. Null when no ball in hand is due (or, in theory, nothing is free).
 */
export function freeSpot(g: Game): Vec2 | null {
  if (g.rules.ballInHand === 'none') return null
  const t = g.world.table
  const cue = g.world.balls.find((b) => b.id === CUE)
  if (cue && !cue.potted && fits(g, cue.p)) return { ...cue.p }
  const zone = g.rules.ballInHand
  const want = zone === 'kitchen' ? { x: poolSpots(t).headX - 0.06, y: 0 } : zone === 'd' ? { x: baulkX(t) - 0.12, y: 0.08 } : { x: -t.length / 4, y: 0 }
  if (fits(g, want)) return want
  let best: Vec2 | null = null
  let bestD = Infinity
  const step = 0.01
  for (let x = -t.length / 2; x <= t.length / 2; x += step)
    for (let y = -t.width / 2; y <= t.width / 2; y += step) {
      const d = (x - want.x) ** 2 + (y - want.y) ** 2
      if (d < bestD && fits(g, { x, y })) {
        best = { x, y }
        bestD = d
      }
    }
  return best
}

/** The stroke input with whatever the rules require, picked automatically. */
export function autoInput(g: Game, shot: Shot, place?: Vec2 | null): PlayInput {
  const input: PlayInput = { shot }
  if (g.rules.ballInHand !== 'none') input.place = place ?? freeSpot(g) ?? undefined
  if (needsCall(g)) {
    // the pocket nearest the 8
    const eight = g.world.balls.find((b) => b.id === 8)!
    let best = 0
    g.world.table.pockets.forEach((pk, i) => {
      const a = g.world.table.pockets[best]!.c
      if (Math.hypot(pk.c.x - eight.p.x, pk.c.y - eight.p.y) < Math.hypot(a.x - eight.p.x, a.y - eight.p.y)) best = i
    })
    input.call = best
  }
  if (needsNomination(g.rules)) {
    // the first colour still on the table (yellow, green, … black)
    const colour = g.world.balls.filter((b) => b.id >= 16 && b.id <= 21 && !b.potted).sort((a, b) => a.id - b.id)[0]
    input.nominate = colour?.id ?? 16
  }
  return input
}

/** Ready for a stroke: a pending decision takes its first option; a finished game is replaced by a new one. */
export function ready(g: Game): Game {
  if (g.rules.phase === 'over') return newGame(g.kind, (g.seed + 1) >>> 0, 0)
  if (g.rules.phase === 'decision') {
    const first = g.rules.options[0]
    if (first !== undefined) decide(g, first)
  }
  return g
}

/**
 * `ready` on the controller, before a stroke and after one: a pending decision takes its first option, a finished
 * game is replaced by a new one (next seed), and a cue ball in hand is placed on its free spot.
 */
export function prepare(c: ShotController): void {
  const g = c.game
  if (g.rules.phase === 'over') c.reset((g.seed + 1) >>> 0)
  else if (g.rules.phase === 'decision') {
    const first = g.rules.options[0]
    if (first !== undefined) c.decide(first)
  }
  const spot = freeSpot(c.game)
  if (spot) c.placeCue(spot)
}

/**
 * Phases in which the cue can be aimed while autoplay answers the rest: `aim`, and `call` / `nominate` (the call and
 * the nomination travel with the stroke and are picked by `autoInput`). TEMPORARY with the rest of this module.
 */
export function aimable(phase: ShotPhase): boolean {
  return phase === 'aim' || phase === 'call' || phase === 'nominate'
}
