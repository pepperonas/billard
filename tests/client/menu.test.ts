import { describe, expect, it } from 'vitest'
import { cleanCode, finishChoice, menuShows, rulesShown, type MenuChoice } from '../../client/src/ui/menu.ts'

describe('start menu', () => {
  it('two players: both name fields, no level segment', () => {
    expect(menuShows('match')).toEqual({ names: true, name1: true, level: false, help: false, room: false, code: false })
  })
  it('against the computer: the level segment shows, the second name field hides', () => {
    expect(menuShows('ai')).toEqual({ names: true, name1: false, level: true, help: false, room: false, code: false })
  })
  it('training: the help text, no names, no level', () => {
    expect(menuShows('training')).toEqual({ names: false, name1: false, level: false, help: true, room: false, code: false })
  })
  it('the choice carries the level and the cleaned names; against the computer the second name stays as it was', () => {
    const c: MenuChoice = { kind: '8ball', mode: 'ai', names: ['', 'Bo'], level: 3 }
    expect(finishChoice(c, ['  Ada  ', 'typed over'])).toEqual({ kind: '8ball', mode: 'ai', names: ['Ada', 'Bo'], level: 3 })
    expect(finishChoice({ ...c, mode: 'match', level: 0 }, ['Ada', ' Cy '])).toEqual({ kind: '8ball', mode: 'match', names: ['Ada', 'Cy'], level: 0 })
  })
  it('online: the own name and the room choice; the code field only for "Beitreten"', () => {
    expect(menuShows('online', 'create')).toEqual({ names: true, name1: false, level: false, help: false, room: true, code: false })
    expect(menuShows('online', 'join')).toEqual({ names: true, name1: false, level: false, help: false, room: true, code: true })
    expect(menuShows('match', 'join').code).toBe(false)
  })
  it('the room code as typed: upper case, only the code alphabet, at most 6 characters', () => {
    expect(cleanCode(' ab0o1cd2 ')).toBe('ABCD2')
    expect(cleanCode('abc234xyz')).toBe('ABC234')
    expect(cleanCode('ilLI10Oo')).toBe('')
    expect(cleanCode('äb-c d')).toBe('BCD')
  })
  it('online: the choice keeps the room action and the cleaned code; the second name stays as it was', () => {
    const c: MenuChoice = { kind: 'snooker', mode: 'online', names: ['', 'Bo'], level: 1, online: { action: 'join', code: '' } }
    expect(finishChoice(c, [' Ada ', 'x'], ' abc234 ')).toEqual({ ...c, names: ['Ada', 'Bo'], online: { action: 'join', code: 'ABC234' } })
  })
})


describe('start menu offline', () => {
  it('a chosen „Online“ falls back to two players while offline; online it stays, other modes never change', async () => {
    const { modeWhenOffline } = await import('../../client/src/ui/menu.ts')
    expect(modeWhenOffline('online', true)).toBe('match')
    expect(modeWhenOffline('online', false)).toBe('online')
    for (const m of ['match', 'ai', 'training'] as const) expect(modeWhenOffline(m, true)).toBe(m)
  })
})

describe('start menu: 8-ball rules', () => {
  it('the rules segment only for 8-ball, and not in training or when joining (the creator picks)', () => {
    expect(rulesShown('8ball', 'match')).toBe(true)
    expect(rulesShown('8ball', 'ai')).toBe(true)
    expect(rulesShown('8ball', 'online', 'create')).toBe(true)
    expect(rulesShown('8ball', 'online', 'join')).toBe(false)
    expect(rulesShown('8ball', 'training')).toBe(false)
    for (const m of ['match', 'ai', 'training', 'online'] as const) expect(rulesShown('snooker', m)).toBe(false)
  })
  it('the choice carries the rules through finishChoice', () => {
    const c: MenuChoice = { kind: '8ball', mode: 'ai', names: ['', ''], level: 1, eightRules: 'pub' }
    expect(finishChoice(c, ['Ada', '']).eightRules).toBe('pub')
  })
})
