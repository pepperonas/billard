import { decide, type Game, type PlayInput } from '../game/game.ts'
import type { EightOption } from '../rules/eightball.ts'
import type { SnookerOption } from '../rules/snooker.ts'
import { LEVELS } from './levels.ts'
import { chooseShot } from './search.ts'
import type { AiLevel } from './types.ts'

export type AiMove =
  | { kind: 'shot'; input: PlayInput; sims: number }
  | { kind: 'decide'; option: EightOption | SnookerOption; sims: number }

type Option = EightOption | SnookerOption
const RERACK: readonly Option[] = ['reRack', 'reBreakSelf', 'reBreakOpponent']
/** A decision option gets a quarter of the level's budget per search. */
const DECISION_SHARE = 4

/**
 * Picks the decision option of the player on turn: each option is applied to a copy; the value
 * is the best stroke value for the AI if it is then on turn, else minus the opponent's (same
 * level). Re-rack options are neutral (0). Ties go to the first option offered.
 */
export function chooseDecision(g: Game, level: AiLevel, seed: number, count?: { sims: number }): Option {
  if (g.rules.phase !== 'decision') throw new Error(`chooseDecision: phase is ${g.rules.phase}`)
  const me = g.rules.turn
  const budget = Math.max(1, Math.floor(LEVELS[level].budget[g.kind] / DECISION_SHARE))
  const options = g.rules.options as Option[]
  let best: Option = options[0]!
  let bestValue = -Infinity
  let sims = 0
  for (const o of options) {
    let value = 0
    if (!RERACK.includes(o)) {
      const copy = structuredClone(g)
      const res = decide(copy, o)
      if (!res.ok) throw new Error(`decision refused: ${res.reason}`)
      const found = chooseShot(copy, level, seed, undefined, budget)
      sims += found.sims
      value = copy.rules.turn === me ? found.value : -found.value
    }
    if (value > bestValue) {
      bestValue = value
      best = o
    }
  }
  if (count) count.sims = sims
  return best
}

/** The computer's single entry point: a decision in the decision phase, else a stroke. Throws when the frame is over. */
export function aiMove(g: Game, level: AiLevel, seed: number): AiMove {
  if (g.rules.phase === 'over') throw new Error('aiMove: the frame is over')
  if (g.rules.phase === 'decision') {
    const c = { sims: 0 }
    const option = chooseDecision(g, level, seed, c)
    return { kind: 'decide', option, sims: c.sims }
  }
  const s = chooseShot(g, level, seed)
  return { kind: 'shot', input: s.input, sims: s.sims }
}
