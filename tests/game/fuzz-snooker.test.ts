import { describe, expect, it } from 'vitest'
import { runGame } from '../helpers/fuzz-bot.ts'

/** Whole-game fuzz (snooker): see `tests/helpers/fuzz-bot.ts`. */
describe('Fuzz Snooker: ganze Partien mit zufälligen Stößen', () => {
  it.each([1, 2, 3, 4, 5])('seed %i: endet ohne Fehler innerhalb der Grenze, deterministisch', (seed) => {
    const a = runGame('snooker', seed)
    if (process.env.FUZZ_STATS) console.log(`FUZZ snooker ${seed} shots=${a.shots} decisions=${a.decisions} winner=${a.winner} scores=${a.scores ?? ''}`)
    expect(a.over).toBe(true)
    expect(a.winner === 0 || a.winner === 1).toBe(true)
    const b = runGame('snooker', seed)
    expect(b).toEqual(a)
  }, 150_000) // two whole frames; the measured cushions (1.8.0) keep balls rolling longer: ~35–47 s under a full suite
})
