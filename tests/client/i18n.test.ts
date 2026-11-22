import { describe, expect, it } from 'vitest'
import { FOUL_CODES, LANGS, NOTE_CODES, OPTIONS, REASONS, foulText, hasKey, noteText, optionHelp, optionText, reasonText, setLang, t, tf, type Key } from '../../client/src/i18n.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The two dictionaries' key lists, read from the source (the dictionaries themselves are module-private). */
function keysOf(lang: 'de' | 'en'): string[] {
  const src = readFileSync(join(import.meta.dirname, '../../client/src/i18n.ts'), 'utf8')
  const start = src.indexOf(lang === 'de' ? 'const de = {' : 'const en: Record')
  const body = src.slice(start, src.indexOf('\n}\n', start))
  return [...body.matchAll(/^\s+'([^']+)':/gm)].map((m) => m[1]!)
}

describe('i18n', () => {
  it('German and English have the same keys, none twice', () => {
    const de = keysOf('de')
    const en = keysOf('en')
    expect(de.length).toBeGreaterThan(150)
    expect(new Set(de).size).toBe(de.length)
    expect([...en].sort()).toEqual([...de].sort())
  })
  it('every foul, note, option and rejection reason has a non-empty text in both languages', () => {
    for (const l of LANGS) {
      setLang(l)
      for (const c of FOUL_CODES) expect(foulText(c).length, `foul ${c} (${l})`).toBeGreaterThan(3)
      for (const c of NOTE_CODES) expect(noteText(c).length, `note ${c} (${l})`).toBeGreaterThan(2)
      for (const o of OPTIONS) {
        expect(optionText(o).length, `option ${o}`).toBeGreaterThan(3)
        expect(optionHelp(o).length, `help ${o}`).toBeGreaterThan(10)
      }
      for (const r of REASONS) expect(reasonText(r).length, `reason ${r}`).toBeGreaterThan(5)
      for (const id of [16, 17, 18, 19, 20, 21]) expect(t(`ball.${id}` as Key).length).toBeGreaterThan(2)
    }
    setLang('de')
  })
  it('the texts differ between the languages (no copy left untranslated where it matters)', () => {
    setLang('de')
    const de = OPTIONS.map(optionText)
    setLang('en')
    const en = OPTIONS.map(optionText)
    setLang('de')
    expect(de.filter((x, i) => x === en[i])).toEqual([])
  })
  it('fills placeholders and keeps unknown ones', () => {
    setLang('en')
    expect(tf('over.winner', { name: 'Ada' })).toBe('Ada wins!')
    expect(tf('over.winner', {})).toBe('{name} wins!')
    setLang('de')
    expect(tf('call.chosen', { n: 3 })).toBe('Angesagt: Tasche 3')
    expect(hasKey('foul.jumpShot')).toBe(true)
    expect(hasKey('foul.nope')).toBe(false)
  })
})
