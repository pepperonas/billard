import { describe, expect, it } from 'vitest'
import { promptFor } from '../../client/src/ui/table-ui.ts'
import { HINT_KEY, HINT_STROKES, HintMemory, hintShown, readHintStrokes, CONTROLS_HELP } from '../../client/src/ui/hint.ts'
import { setLang, t } from '../../client/src/i18n.ts'

/** A storage stub (a Map), or one whose every call throws (private mode, blocked storage). */
const store = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init))
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), map: m }
}
const broken = { getItem: (): string | null => { throw new Error('blocked') }, setItem: (): void => { throw new Error('blocked') } }

describe('aiming hint', () => {
  it('desktop keeps it whatever the count; nothing shows when the frame does not ask for it', () => {
    for (const strokes of [0, 1, 2, 9]) expect(hintShown({ wanted: true, coarse: false, strokes })).toBe(true)
    expect(hintShown({ wanted: false, coarse: false, strokes: 0 })).toBe(false)
    expect(hintShown({ wanted: false, coarse: true, strokes: 0 })).toBe(false)
  })
  it('a coarse pointer shows it until the person has struck twice', () => {
    expect(HINT_STROKES).toBe(2)
    expect(hintShown({ wanted: true, coarse: true, strokes: 0 })).toBe(true)
    expect(hintShown({ wanted: true, coarse: true, strokes: 1 })).toBe(true)
    expect(hintShown({ wanted: true, coarse: true, strokes: 2 })).toBe(false)
    expect(hintShown({ wanted: true, coarse: true, strokes: 7 })).toBe(false)
  })
  it('the stored count: missing, garbage, negative and fractional values read as a sane number', () => {
    expect(HINT_KEY).toBe('billard-hint-seen')
    expect(readHintStrokes(store())).toBe(0)
    expect(readHintStrokes(store({ [HINT_KEY]: 'abc' }))).toBe(0)
    expect(readHintStrokes(store({ [HINT_KEY]: '-3' }))).toBe(0)
    expect(readHintStrokes(store({ [HINT_KEY]: '1' }))).toBe(1)
    expect(readHintStrokes(store({ [HINT_KEY]: '1.7' }))).toBe(1)
    expect(readHintStrokes(store({ [HINT_KEY]: '99' }))).toBe(HINT_STROKES)
    expect(readHintStrokes(broken)).toBe(0)
    expect(readHintStrokes(null)).toBe(0)
  })
  it('memory: each own stroke counts and is stored; a later visit starts from the stored count', () => {
    const s = store()
    const m = new HintMemory(s)
    expect(m.strokes).toBe(0)
    m.stroke()
    expect(m.strokes).toBe(1)
    expect(s.map.get(HINT_KEY)).toBe('1')
    m.stroke()
    m.stroke()
    expect(m.strokes).toBe(HINT_STROKES)
    expect(s.map.get(HINT_KEY)).toBe(String(HINT_STROKES))
    expect(new HintMemory(s).strokes).toBe(HINT_STROKES)
  })
  it('memory: a blocked storage still counts for this visit and never throws', () => {
    const m = new HintMemory(broken)
    expect(() => m.stroke()).not.toThrow()
    m.stroke()
    expect(m.strokes).toBe(2)
    expect(hintShown({ wanted: true, coarse: true, strokes: m.strokes })).toBe(false)
  })
  it('the controls help names every gesture the hint used to say and the ball-in-hand pick-up, short lines, both languages', () => {
    for (const l of ['de', 'en'] as const) {
      setLang(l)
      const lines = CONTROLS_HELP.flatMap((s) => s.lines.map((k) => t(k)))
      expect(lines.length).toBeGreaterThanOrEqual(10)
      for (const x of lines) expect(x.length, x).toBeLessThanOrEqual(64)
      const all = lines.join(' | ')
      // aim, fine aim, the pull-back stroke, the guides, ball in hand: long press, Alt-drag, key M, the button
      for (const w of l === 'de' ? ['zielen', 'fein', 'Stoß', 'Zielhilfe', 'Lang drücken', 'Alt', 'M', 'Ball neu setzen'] : ['aim', 'fine', 'strike', 'guide', 'Hold', 'Alt', 'M', 'Move cue ball'])
        expect(all, w).toContain(w)
    }
    setLang('de')
  })
})

describe('prompt for a placed cue ball that can still be moved', () => {
  const base = { phase: 'aim', zone: 'kitchen' as const, call: null, nomination: null, nominate: false, free: false, callOrder: [0, 1, 2, 3, 4, 5] }
  it('says how to pick it up again: touch the long press, a mouse also M; nothing once it can no longer move', () => {
    setLang('de')
    expect(promptFor({ ...base, coarse: true, replace: true })).toBe('Lang drücken, um den Spielball neu zu setzen')
    expect(promptFor({ ...base, coarse: false, replace: true })).toContain('M')
    expect(promptFor({ ...base, coarse: true, replace: false })).toBeNull()
    setLang('en')
    expect(promptFor({ ...base, coarse: true, replace: true })).toBe('Long-press to move the cue ball')
    setLang('de')
  })
  it('the placing, call and nomination prompts keep priority', () => {
    expect(promptFor({ ...base, phase: 'place', coarse: true, replace: true })).toContain('Ball in Hand')
    expect(promptFor({ ...base, phase: 'call', coarse: true, replace: true })).toBe(t('call.prompt'))
    expect(promptFor({ ...base, nominate: true, coarse: true, replace: true })).toContain(t('nominate.help'))
  })
})
