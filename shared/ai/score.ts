import { play, type Game, type PlayInput } from '../game/game.ts'
import type { Player } from '../rules/types.ts'
import { ballsOn, placements, withCue } from './candidates.ts'
import { potEase } from './geometry.ts'
import type { LevelParams } from './types.ts'

/**
 * What one stroke did, from the shooter's view. `legalPot` = no foul and an object ball potted;
 * `points` = the shooter's snooker score increase (0 in 8-ball); `frameWon`/`frameLost` = the
 * frame is over with the shooter as winner / loser; `after` = the game after the stroke.
 */
export type Outcome = { legalPot: boolean; continues: boolean; foul: boolean; frameLost: boolean; frameWon: boolean; points: number; after: Game }

/** The simulation timeout is the one expected failure of `play`; anything else is a bug and propagates. */
export function rethrowUnlessTimeout(e: unknown): void {
  if (e instanceof Error && e.message === 'simulation timed out') return
  throw e
}

/**
 * Plays `input` on a deep copy of `g` (no `onFrame`). A rejected input (`ok: false`) and a
 * simulation that throws (timeout) count as a foul with `after` = the unchanged copy.
 */
export function simulateMove(g: Game, input: PlayInput): Outcome {
  const after = structuredClone(g)
  const shooter = g.rules.turn
  const foul: Outcome = { legalPot: false, continues: false, foul: true, frameLost: false, frameWon: false, points: 0, after }
  let res
  try {
    res = play(after, input)
  } catch (e) {
    rethrowUnlessTimeout(e)
    return { ...foul, after: structuredClone(g) }
  }
  if (!res.ok) return foul
  const v = res.verdict
  const isFoul = v.foul !== null
  const over = after.rules.phase === 'over'
  const points = g.rules.kind === 'snooker' && after.rules.kind === 'snooker' ? after.rules.scores[shooter] - g.rules.scores[shooter] : 0
  return {
    legalPot: !isFoul && res.events.some((e) => e.type === 'pocket' && e.a !== 0),
    continues: v.continues,
    foul: isFoul,
    frameWon: over && after.rules.winner === shooter,
    frameLost: over && after.rules.winner !== shooter,
    points,
    after,
  }
}

/**
 * Best `potEase` (0–1) `forPlayer` would have from the cue ball's rest spot (ball in hand: from
 * the best of `placements`); the balls on are those of `forPlayer` (rules seen with him to play).
 * 0 when the frame is over.
 */
export function positionValue(g: Game, forPlayer: Player): number {
  if (g.rules.phase === 'over') return 0
  const view: Game = { ...g, rules: { ...g.rules, turn: forPlayer } }
  const on = ballsOn(view)
  const t = g.world.table
  const cue = g.world.balls.find((b) => b.id === 0)
  const starts = g.rules.ballInHand !== 'none' || !cue || cue.potted ? placements(view) : [cue.p]
  let best = 0
  for (const s of starts) {
    const w = withCue(g.world, s)
    for (const id of on) for (let pi = 0; pi < t.pockets.length; pi++) best = Math.max(best, potEase(w, 0, id, pi))
  }
  return best
}

/**
 * Value of an outcome for `me`: won 10, lost −10, foul −1 − the opponent's position, a continued
 * turn 1 + points/10 + `position`·my position, a miss −the opponent's position (with `safety`;
 * without, a flat −0.5).
 */
export function score(o: Outcome, me: Player, p: LevelParams): number {
  const opp: Player = me === 0 ? 1 : 0
  if (o.frameWon) return 10
  if (o.frameLost) return -10
  if (o.foul) return -1 - positionValue(o.after, opp)
  if (o.continues) return 1 + o.points / 10 + p.position * positionValue(o.after, me)
  return p.safety ? -positionValue(o.after, opp) : -0.5
}
