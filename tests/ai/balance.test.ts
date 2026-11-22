import { appendFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { decide, newGame, play, type GameKind } from '../../shared/game/index.ts'
import type { SnookerState } from '../../shared/rules/snooker.ts'
import { aiMove, type AiLevel } from '../../shared/ai/index.ts'
import { potPosition } from '../helpers/ai-positions.ts'
import { CAP } from '../helpers/fuzz-bot.ts'

/**
 * Ordered strengths. The pot set runs in `npm test`; the whole matches are behind `AI_BALANCE=1`
 * (`npm run test:ai`). Every seed is fixed: the numbers are reproducible and recorded in CLAUDE.md.
 */

const LV: AiLevel[] = [0, 1, 2, 3]
const log = (s: string) => {
  if (process.env.AIBAL_LOG) appendFileSync(process.env.AIBAL_LOG, s + '\n')
}

const POT_SEEDS = Array.from({ length: 40 }, (_, k) => k + 1)

/** Share of first strokes that pot legally (no foul, an object ball in a pocket), per level. */
function potRates(): number[] {
  return LV.map((lv) => {
    let pots = 0
    let sims = 0
    for (const s of POT_SEEDS) {
      const g = potPosition(s)
      const m = aiMove(g, lv, 1000 + s)
      if (m.kind !== 'shot') throw new Error('pot set: expected a stroke')
      sims += m.sims
      const res = play(g, m.input)
      if (!res.ok) throw new Error(`pot set: shot refused (${res.reason})`)
      if (res.verdict.foul === null && res.events.some((e) => e.type === 'pocket' && e.a !== 0)) pots++
    }
    log(`POTSET level=${lv} pots=${pots}/${POT_SEEDS.length} sims/move=${(sims / POT_SEEDS.length).toFixed(1)}`)
    return pots / POT_SEEDS.length
  })
}

describe('Balance: pot set (40 seeded positions, first stroke)', () => {
  it('rates are ordered with gaps ≥ 0.05, level 3 ≥ 0.85, level 0 ≤ 0.65', () => {
    const rate = potRates()
    log(`POTSET rates ${rate.join(' ')}`)
    for (let k = 0; k < 3; k++) expect(rate[k + 1]! - rate[k]!, `rate(${k + 1}) − rate(${k}) of ${rate.join(', ')}`).toBeGreaterThanOrEqual(0.05)
    expect(rate[3]!).toBeGreaterThanOrEqual(0.85)
    expect(rate[0]!).toBeLessThanOrEqual(0.65)
  }, 300_000)
})

type Match = { winner: 0 | 1 | null; scores: [number, number]; shots: number }

/** One whole game, `lv[p]` plays for player p; `first` breaks. Ends at the game end or the shot cap. */
function match(kind: GameKind, seed: number, first: 0 | 1, lv: [AiLevel, AiLevel]): Match {
  const g = newGame(kind, seed, first)
  let shots = 0
  let n = 0
  let decisions = 0
  while (g.rules.phase !== 'over' && shots < CAP[kind]) {
    const m = aiMove(g, lv[g.rules.turn], (seed * 7919 + n++) >>> 0)
    if (m.kind === 'decide') {
      if (!decide(g, m.option).ok) throw new Error('decision refused')
      if (++decisions > 10 * CAP[kind]) throw new Error('decision loop')
    } else {
      const res = play(g, m.input)
      if (!res.ok) throw new Error(`shot refused: ${res.reason}`)
      shots++
    }
  }
  const winner = g.rules.phase === 'over' ? (g.rules.winner as 0 | 1) : null
  const scores: [number, number] = g.rules.kind === 'snooker' ? [(g.rules as SnookerState).scores[0], (g.rules as SnookerState).scores[1]] : [0, 0]
  return { winner, scores, shots }
}

const SEEDS6 = [1, 2, 3, 4, 5, 6]
const SLOW = 3_600_000

describe.skipIf(!process.env.AI_BALANCE)('Balance: matches (gated: npm run test:ai)', () => {
  /**
   * The breaker alternates with the seed (player 1 on odd seeds), independent of the side: `strong` plays as player 1
   * on seeds 1, 2, 5, 6 and as player 0 on 3, 4, so it breaks on seeds 1, 4, 5 — each side breaks 3 of 6. (With the
   * breaker split 3/3, the strong side cannot also be player 0 exactly 3 times and break exactly 3 times.)
   */
  function series(strong: AiLevel, weak: AiLevel): number {
    let wins = 0
    for (const s of SEEDS6) {
      const strongP = (((s + 1) >> 1) & 1) as 0 | 1
      const lv: [AiLevel, AiLevel] = strongP === 0 ? [strong, weak] : [weak, strong]
      const first = (s & 1) as 0 | 1
      const m = match('8ball', s, first, lv)
      if (m.winner === strongP) wins++
      log(`MATCH 8ball ${strong}v${weak} seed=${s} strongAs=${strongP} breaker=${first} winner=${m.winner} shots=${m.shots}`)
    }
    return wins
  }

  it('8-ball: level 3 beats level 0 in ≥ 5 of 6', () => {
    expect(series(3, 0)).toBeGreaterThanOrEqual(5)
  }, SLOW)

  it('8-ball: level 2 beats level 1 in ≥ 4 of 6', () => {
    expect(series(2, 1)).toBeGreaterThanOrEqual(4)
  }, SLOW)

  it('snooker: level 3 scores more than level 0 in both of 2 frames', () => {
    for (const s of [1, 2]) {
      const strongP = (s & 1) as 0 | 1
      const lv: [AiLevel, AiLevel] = strongP === 0 ? [3, 0] : [0, 3]
      const m = match('snooker', s, (s >> 1) as 0 | 1, lv)
      log(`MATCH snooker 3v0 seed=${s} strongAs=${strongP} scores=${m.scores.join(':')} winner=${m.winner} shots=${m.shots}`)
      expect(m.scores[strongP]).toBeGreaterThan(m.scores[1 - strongP]!)
    }
  }, SLOW)
})
