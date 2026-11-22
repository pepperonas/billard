import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, SETTINGS_KEY, defaults, loadSettings, saveSettings, validSettings, type Settings } from '../../client/src/ui/settings.ts'

/** A Storage stand-in. */
function store(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init))
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    map: m,
  }
}

describe('settings', () => {
  it('nothing stored: the defaults, language from the browser', () => {
    expect(loadSettings(store(), 'de-DE')).toEqual({ ...DEFAULT_SETTINGS, lang: 'de' })
    expect(loadSettings(store(), 'en-GB').lang).toBe('en')
    expect(loadSettings(store(), '').lang).toBe('en')
    expect(DEFAULT_SETTINGS.guides).toBe('ghost')
    expect(DEFAULT_SETTINGS.quality).toBe('auto')
  })
  it('round-trips what was saved', () => {
    const s = store()
    const v: Settings = { quality: 'ultra', guides: 'line', volume: 0.35, sound: false, lang: 'en', names: ['Ada', ''] }
    saveSettings(v, s)
    expect(JSON.parse(s.map.get(SETTINGS_KEY)!)).toEqual(v)
    expect(loadSettings(s, 'de')).toEqual(v)
  })
  it('invalid stored values fall back to the default, field by field', () => {
    const bad = [
      ['quality', 'extreme'], ['quality', 3], ['guides', 'laser'], ['guides', null], ['volume', 2], ['volume', -0.1],
      ['volume', 'loud'], ['volume', Number.NaN], ['sound', 'yes'], ['sound', 1], ['lang', 'fr'], ['lang', {}],
    ] as const
    for (const [k, v] of bad) {
      const s = store({ [SETTINGS_KEY]: JSON.stringify({ ...DEFAULT_SETTINGS, lang: 'en', guides: 'off', [k]: v }) })
      const got = loadSettings(s, 'de')
      expect(got[k], `${k}=${String(v)}`).toEqual(defaults('de')[k])
      // the other fields keep what was stored
      if (k !== 'guides') expect(got.guides).toBe('off')
    }
  })
  it('garbage and throwing storage give the defaults, never an exception', () => {
    expect(loadSettings(store({ [SETTINGS_KEY]: '{not json' }), 'de')).toEqual(defaults('de'))
    expect(loadSettings(store({ [SETTINGS_KEY]: '[1,2]' }), 'de')).toEqual(defaults('de'))
    expect(loadSettings(store({ [SETTINGS_KEY]: 'null' }), 'de')).toEqual(defaults('de'))
    const throwing = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } }
    expect(loadSettings(throwing, 'de')).toEqual(defaults('de'))
    expect(() => saveSettings(DEFAULT_SETTINGS, throwing)).not.toThrow()
    expect(loadSettings(null, 'de')).toEqual(defaults('de'))
  })
  it('names: trimmed, whitespace collapsed, capped at 16; anything else falls back to empty names', () => {
    const v = (names: unknown) => validSettings({ names }, 'de').names
    expect(v(['  Ada   Lovelace ', 'Bo'])).toEqual(['Ada Lovelace', 'Bo'])
    expect(v(['x'.repeat(40), ''])).toEqual(['x'.repeat(16), ''])
    expect(v([1, 'Bo'])).toEqual(['', 'Bo'])
    expect(v(['Ada'])).toEqual(['', ''])
    expect(v('Ada')).toEqual(['', ''])
    expect(v(null)).toEqual(['', ''])
  })
  it('validSettings repairs an object (unknown keys dropped)', () => {
    expect(validSettings({ quality: 'low', extra: 1 }, 'de')).toEqual({ ...defaults('de'), quality: 'low' })
  })
})
