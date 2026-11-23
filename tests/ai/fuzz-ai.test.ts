import { appendFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { decide, gameHash, newGame, play, type GameKind, type NewGameOptions } from '../../shared/game/index.ts'
import { aiMove, type AiLevel } from '../../shared/ai/index.ts'
import { CAP } from '../helpers/fuzz-bot.ts'

/** AI vs AI whole games through the public game API; `budget` overrides are not available via aiMove, so levels are real. */
function runAi(kind: GameKind, seed: number, lv: [AiLevel, AiLevel], opts: NewGameOptions = {}) {
  const g = newGame(kind, seed, (seed & 1) as 0 | 1, opts)
  let shots = 0
  let decisions = 0
  let n = 0
  while (g.rules.phase !== 'over' && shots < CAP[kind]) {
    const m = aiMove(g, lv[g.rules.turn], (seed * 31 + n++) >>> 0)
    if (m.kind === 'decide') {
      const res = decide(g, m.option)
      if (!res.ok) throw new Error(`decision refused: ${res.reason}`)
      if (++decisions > 10 * CAP[kind]) throw new Error('decision loop')
    } else {
      const res = play(g, m.input)
      if (!res.ok) throw new Error(`shot refused: ${res.reason} (shot ${shots})`)
      shots++
    }
  }
  return { hash: gameHash(g), shots, decisions, over: g.rules.phase === 'over', rules: g.rules }
}

const MATCHUPS: [AiLevel, AiLevel][] = [[3, 0], [1, 2]]
const KINDS: GameKind[] = ['8ball', 'snooker']

describe.skipIf(!process.env.AI_BALANCE)('Fuzz AI vs AI (gated: npm run test:ai)', () => {
  for (const kind of KINDS)
    for (const lv of MATCHUPS)
      for (const seed of [1, 2])
        it(
          `${kind} ${lv[0]} vs ${lv[1]} seed ${seed}: ends within the cap, deterministic`,
          () => {
            const a = runAi(kind, seed, lv)
            if (process.env.AIFUZZ_LOG) appendFileSync(process.env.AIFUZZ_LOG, `AIFUZZ ${kind} ${lv.join('v')} seed=${seed} shots=${a.shots} decisions=${a.decisions}\n`)
            expect(a.over).toBe(true)
            expect(runAi(kind, seed, lv)).toEqual(a)
          },
          1_800_000,
        )
})

describe('AI vs AI smoke', () => {
  it('level 0 vs 0, one 8-ball game: every move accepted, a bounded number of moves', () => {
    const g = newGame('8ball', 3, 1)
    let moves = 0
    // a handful of moves is enough for the smoke; the full games are in the gated fuzz
    while (g.rules.phase !== 'over' && moves < 6) {
      const m = aiMove(g, 0, 100 + moves)
      const res = m.kind === 'decide' ? decide(g, m.option) : play(g, m.input)
      expect(res.ok).toBe(true)
      moves++
    }
    expect(moves).toBeGreaterThan(0)
  }, 120_000)
})

describe('AI vs AI, Kneipenregeln', () => {
  // the AI judges through the game layer (play on copies): the variant of the game it plays is the one it searches with.
  // One game ungated (the variant kept, ends); the determinism repeat and the second seed are in the gated run.
  it('8-ball pub, level 0 vs 0, seed 1: ends within the cap, the variant kept', () => {
    const a = runAi('8ball', 1, [0, 0], { eightRules: 'pub' })
    expect(a.over).toBe(true)
    expect(a.rules).toMatchObject({ variant: 'pub' })
  }, 600_000)
})

describe.skipIf(!process.env.AI_BALANCE)('AI vs AI, Kneipenregeln (gated: npm run test:ai)', () => {
  for (const seed of [1, 2])
    it(`8-ball pub, level 0 vs 0, seed ${seed}: ends within the cap, deterministic, the variant kept`, () => {
      const a = runAi('8ball', seed, [0, 0], { eightRules: 'pub' })
      expect(a.over).toBe(true)
      expect(a.rules).toMatchObject({ variant: 'pub' })
      expect(runAi('8ball', seed, [0, 0], { eightRules: 'pub' })).toEqual(a)
    }, 600_000)
})
