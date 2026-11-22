import { describe, expect, it, vi } from 'vitest'

// every direction of the cue blocked (ruling R10): the stand-in for a position no real table produces
vi.mock('../../shared/game/index.ts', async (orig) => ({ ...(await orig<typeof import('../../shared/game/index.ts')>()), minElevation: () => Infinity }))

const { newGame } = await import('../../shared/game/index.ts')
const { fallbackMove } = await import('../../client/src/game/ai-fallback.ts')
const { AiTurn } = await import('../../client/src/game/ai-turn.ts')

describe('fallbackMove with every direction blocked', () => {
  it('throws, and the computer\'s turn then releases the position to the person (R9)', async () => {
    const g = newGame('8ball', 1, 0)
    g.rules = { ...g.rules, turn: 1 } as typeof g.rules
    expect(() => fallbackMove(g)).toThrow('blocked')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const ai = new AiTurn({ player: 1, level: 0, minThink: 0.8, runner: { think: () => Promise.resolve(null), cancel: () => {} } })
    for (let i = 0; i < 200; i++) {
      ai.update(1 / 60, { game: g, phase: 'place', blocked: false })
      for (let k = 0; k < 4; k++) await Promise.resolve()
    }
    warn.mockRestore()
    expect(ai.owns({ game: g, phase: 'place' })).toBe(false)
  })
})
