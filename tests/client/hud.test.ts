import { describe, expect, it } from 'vitest'
import { newGame, type Game } from '../../shared/game/index.ts'
import { hudModel, playerNames, turnChange } from '../../client/src/ui/hud.ts'
import { setLang } from '../../client/src/i18n.ts'

const ball = (g: Game, id: number) => g.world.balls.find((b) => b.id === id)!
const names: [string, string] = ['Ada', 'Bo']

describe('hud model', () => {
  it('8-ball break: no groups, the breaker at the table, ball in hand behind the head string', () => {
    const g = newGame('8ball', 1, 0)
    const m = hudModel({ mode: 'match', game: g, names })
    expect(m.players.map((p) => [p.name, p.active])).toEqual([['Ada', true], ['Bo', false]])
    expect(m.eight).toEqual({ breakShot: true, open: true })
    expect(m.players[0].group).toBeNull()
    expect(m.players[0].balls).toEqual([])
    expect(m.ballInHand).toBe('kitchen')
    expect(m.over).toBeNull()
  })
  it('8-ball groups: each player sees the balls of his group still on the table; a cleared group shows the 8', () => {
    const g = newGame('8ball', 1, 0)
    g.rules = { ...g.rules, phase: 'groups', groups: ['stripes', 'solids'], turn: 1, ballInHand: 'none' } as Game['rules']
    for (const id of [9, 10, 2]) ball(g, id).potted = true
    const m = hudModel({ mode: 'match', game: g, names })
    expect(m.players[0]).toMatchObject({ group: 'stripes', active: false, balls: [11, 12, 13, 14, 15] })
    expect(m.players[1]).toMatchObject({ group: 'solids', active: true, balls: [1, 3, 4, 5, 6, 7] })
    expect(m.eight?.open).toBe(false)
    for (const id of [1, 3, 4, 5, 6, 7]) ball(g, id).potted = true
    expect(hudModel({ mode: 'match', game: g, names }).players[1].balls).toEqual([8])
  })
  it('snooker: scores, break, points remaining, ball on and free ball', () => {
    const g = newGame('snooker', 2, 1)
    let m = hudModel({ mode: 'match', game: g, names })
    expect(m.snooker).toEqual({ breakPoints: 0, remaining: 147, on: 'red', freeBall: false })
    expect(m.players.map((p) => p.score)).toEqual([0, 0])
    expect(m.players[1].active).toBe(true)
    expect(m.ballInHand).toBe('d')
    ball(g, 1).potted = true
    ball(g, 2).potted = true
    g.rules = { ...g.rules, scores: [12, 9], breakPoints: 5, on: 'colour', ballInHand: 'none' } as Game['rules']
    m = hudModel({ mode: 'match', game: g, names })
    // 13 reds × 8 + 27 + 7 for the colour now on
    expect(m.snooker).toEqual({ breakPoints: 5, remaining: 13 * 8 + 27 + 7, on: 'colour', freeBall: false })
    expect(m.players.map((p) => p.score)).toEqual([12, 9])
    g.rules = { ...g.rules, on: 19, freeBall: true } as Game['rules']
    expect(hudModel({ mode: 'match', game: g, names }).snooker).toMatchObject({ on: 19, freeBall: true })
  })
  it('game over: the winner with his name', () => {
    const g = newGame('8ball', 1, 0)
    g.rules = { ...g.rules, phase: 'over', winner: 1 } as Game['rules']
    expect(hudModel({ mode: 'match', game: g, names }).over).toEqual({ winner: 1, name: 'Bo' })
  })
  it('training: no players, no rules', () => {
    const m = hudModel({ mode: 'training', game: newGame('snooker', 1, 0), names })
    expect(m.mode).toBe('training')
    expect(m.snooker).toBeUndefined()
    expect(m.eight).toBeUndefined()
    expect(m.ballInHand).toBeNull()
  })
  it('turnChange says who comes to the table, only when it changes', () => {
    const a = hudModel({ mode: 'match', game: newGame('8ball', 1, 0), names })
    const g = newGame('8ball', 1, 0)
    g.rules = { ...g.rules, turn: 1 } as Game['rules']
    const b = hudModel({ mode: 'match', game: g, names })
    expect(turnChange(null, a)).toBe('Ada')
    expect(turnChange(a, a)).toBeNull()
    expect(turnChange(a, b)).toBe('Bo')
  })
  it('against the computer: its player shows "Computer (<level>)" on the scoreboard and at the game end', () => {
    setLang('de')
    expect(playerNames(names, { player: 1, level: 3 })).toEqual(['Ada', 'Computer (Profi)'])
    expect(playerNames(names, { player: 1, level: 0 })).toEqual(['Ada', 'Computer (Anfänger)'])
    expect(playerNames(names, null)).toEqual(names)
    setLang('en')
    expect(playerNames(names, { player: 1, level: 2 })).toEqual(['Ada', 'Computer (Advanced)'])
    const g = newGame('8ball', 1, 0)
    g.rules = { ...g.rules, phase: 'over', winner: 1 } as Game['rules']
    expect(hudModel({ mode: 'match', game: g, names: playerNames(names, { player: 1, level: 1 }) }).over).toEqual({ winner: 1, name: 'Computer (Amateur)' })
    setLang('de')
  })
})
