import { describe, expect, it } from 'vitest'
import { decide, newGame, play, type Game } from '../../shared/game/index.ts'
import type { EightState } from '../../shared/rules/eightball.ts'
import type { SnookerState } from '../../shared/rules/snooker.ts'
import { aiMove, chooseDecision, chooseShot, LEVELS, rethrowUnlessTimeout } from '../../shared/ai/index.ts'
import { baulkX } from '../../shared/rules/spots.ts'

const SLOW = 180_000

/** Snooker: a stroke that hits nothing → the opponent decides (playOn / putBack / replace …). */
function snookerFoul(): Game {
  const g = newGame('snooker', 9, 0)
  const place = { x: baulkX(g.world.table) - 0.1, y: 0.1 }
  const r = play(g, { shot: { dir: { x: -1, y: 0 }, power: 0.4, a: 0, b: 0, elev: 0.087 }, place })
  if (!r.ok) throw new Error('setup')
  return g
}

function eightDecision(): Game {
  const e = newGame('8ball', 1, 0)
  e.rules = { ...(e.rules as EightState), phase: 'decision', ballInHand: 'none', turn: 1, options: ['acceptTable', 'bihKitchen'] }
  return e
}

describe('aiMove', () => {
  it(
    'snooker foul: a decision from the offered options',
    () => {
      const g = snookerFoul()
      expect(g.rules.phase).toBe('decision')
      const m = aiMove(g, 1, 3)
      expect(m.kind).toBe('decide')
      if (m.kind === 'decide') expect((g.rules as SnookerState).options as string[]).toContain(m.option)
      expect(g.rules.phase).toBe('decision') // the game is untouched
    },
    SLOW,
  )

  it(
    '8-ball illegal break: acceptTable or bihKitchen',
    () => {
      const g = eightDecision()
      const m = aiMove(g, 0, 2)
      expect(m.kind).toBe('decide')
      if (m.kind === 'decide') expect(['acceptTable', 'bihKitchen']).toContain(m.option)
    },
    SLOW,
  )

  it('re-rack options are neutral and need no search', () => {
    const g = eightDecision()
    ;(g.rules as EightState).options = ['reRack']
    const m = aiMove(g, 3, 1)
    expect(m).toEqual({ kind: 'decide', option: 'reRack', sims: 0 })
  })

  it(
    'otherwise a shot that the game accepts, with the placement when ball is in hand',
    () => {
      const g = newGame('8ball', 4, 0)
      const m = aiMove(g, 0, 7)
      expect(m.kind).toBe('shot')
      if (m.kind === 'shot') {
        expect(m.input.place).toBeDefined()
        expect(m.sims).toBeGreaterThan(0)
        expect(play(g, m.input).ok).toBe(true)
      }
    },
    SLOW,
  )

  it(
    'picks the option with the best value for the decider (opponent searches count negative, ties by option order)',
    () => {
      const g = snookerFoul()
      const me = g.rules.turn
      const opts = (g.rules as SnookerState).options as string[]
      const budget = Math.floor(LEVELS[0].budget.snooker / 4)
      const values = opts.map((o) => {
        const c = structuredClone(g)
        decide(c, o as never)
        const v = chooseShot(c, 0, 11, undefined, budget).value
        return c.rules.turn === me ? v : -v
      })
      expect(new Set(opts.map((o) => { const c = structuredClone(g); decide(c, o as never); return c.rules.turn })).size).toBe(2) // both sides can end up at the table
      const best = values.indexOf(Math.max(...values))
      expect(chooseDecision(g, 0, 11)).toBe(opts[best])
    },
    SLOW,
  )

  it('throws when the frame is over', () => {
    const g = newGame('8ball', 1, 0)
    g.rules = { ...(g.rules as EightState), phase: 'over', winner: 1 }
    expect(() => aiMove(g, 0, 1)).toThrow()
    expect(() => chooseDecision(g, 0, 1)).toThrow()
  })

  it('chooseShot refuses the over and decision phases', () => {
    const g = eightDecision()
    expect(() => chooseShot(g, 0, 1)).toThrow()
    g.rules = { ...(g.rules as EightState), phase: 'over', winner: 0 }
    expect(() => chooseShot(g, 0, 1)).toThrow()
  })
})

describe('rethrowUnlessTimeout', () => {
  it('swallows the simulation timeout, rethrows everything else', () => {
    expect(() => rethrowUnlessTimeout(new Error('simulation timed out'))).not.toThrow()
    const other = new Error('invariant broken')
    expect(() => rethrowUnlessTimeout(other)).toThrow(other)
    expect(() => rethrowUnlessTimeout('boom')).toThrow()
  })
})
