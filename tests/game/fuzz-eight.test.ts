import { describe, expect, it } from 'vitest'
import { runGame } from '../helpers/fuzz-bot.ts'

/** Whole-game fuzz (8ball): see `tests/helpers/fuzz-bot.ts`. */
describe('Fuzz 8-Ball: ganze Partien mit zufälligen Stößen', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])('seed %i: endet ohne Fehler innerhalb der Grenze, deterministisch', (seed) => {
    const a = runGame('8ball', seed)
    if (process.env.FUZZ_STATS) console.log(`FUZZ 8ball ${seed} shots=${a.shots} decisions=${a.decisions} winner=${a.winner} scores=${a.scores ?? ''}`)
    expect(a.over).toBe(true)
    expect(a.winner === 0 || a.winner === 1).toBe(true)
    const b = runGame('8ball', seed)
    expect(b).toEqual(a)
  })
})

describe('Fuzz 8-Ball Kneipenregeln', () => {
  it.each([1, 2])('seed %i: endet, deterministisch, die Variante bleibt bis zum Ende', (seed) => {
    const a = runGame('8ball', seed, { eightRules: 'pub' })
    expect(a.over).toBe(true)
    expect(a.winner === 0 || a.winner === 1).toBe(true)
    expect(a.hash).toContain('"variant":"pub"')
    expect(runGame('8ball', seed, { eightRules: 'pub' })).toEqual(a)
  })
})
