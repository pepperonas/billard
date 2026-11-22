import { describe, expect, it } from 'vitest'
import { finishChoice, menuShows, type MenuChoice } from '../../client/src/ui/menu.ts'

describe('start menu', () => {
  it('two players: both name fields, no level segment', () => {
    expect(menuShows('match')).toEqual({ names: true, name1: true, level: false, help: false })
  })
  it('against the computer: the level segment shows, the second name field hides', () => {
    expect(menuShows('ai')).toEqual({ names: true, name1: false, level: true, help: false })
  })
  it('training: the help text, no names, no level', () => {
    expect(menuShows('training')).toEqual({ names: false, name1: false, level: false, help: true })
  })
  it('the choice carries the level and the cleaned names; against the computer the second name stays as it was', () => {
    const c: MenuChoice = { kind: '8ball', mode: 'ai', names: ['', 'Bo'], level: 3 }
    expect(finishChoice(c, ['  Ada  ', 'typed over'])).toEqual({ kind: '8ball', mode: 'ai', names: ['Ada', 'Bo'], level: 3 })
    expect(finishChoice({ ...c, mode: 'match', level: 0 }, ['Ada', ' Cy '])).toEqual({ kind: '8ball', mode: 'match', names: ['Ada', 'Cy'], level: 0 })
  })
})
