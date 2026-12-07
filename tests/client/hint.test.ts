import { describe, expect, it } from 'vitest'
import { promptFor } from '../../client/src/ui/table-ui.ts'
import { HINT_KEY, HINT_STROKES, HintMemory, hintShown, readHintStrokes, CONTROLS_HELP, REPICK_KEY, REPICK_SHOWN, RepickMemory, isBreakPlacement } from '../../client/src/ui/hint.ts'
import { setLang, t } from '../../client/src/i18n.ts'
import { newGame, type Game } from '../../shared/game/index.ts'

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
      for (const w of l === 'de' ? ['zielen', 'fein', 'Stoß', 'Ziellinie', 'Lang drücken', 'Alt', 'M', 'Ball neu setzen'] : ['aim', 'fine', 'strike', 'guide', 'Hold', 'Alt', 'M', 'Move cue ball'])
        expect(all, w).toContain(w)
    }
    setLang('de')
  })
})

describe('the move-the-cue-ball pill (compact, first two own ball-in-hand situations, never the break)', () => {
  const mem = () => {
    const m = new Map<string, string>()
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }
  }
  const at = (shotNo: number, movable = true) => ({ movable, situation: `8ball:1:${shotNo}`, breakPlacement: shotNo === 0 })
  it('never at the break placement (shotNo 0), and that does not count', () => {
    const s = mem()
    const r = new RepickMemory(s)
    expect(r.want(at(0))).toBe(false)
    expect(r.seen).toBe(0)
    expect(s.m.get(REPICK_KEY)).toBeUndefined()
  })
  it('shown in the first two situations (re-picks in one count once), not in the third; stored and read back', () => {
    const s = mem()
    const r = new RepickMemory(s)
    expect(r.want(at(3))).toBe(true)
    expect(r.want(at(3))).toBe(true) // the same situation: still shown, not counted again
    expect(r.want(at(3, false))).toBe(false) // struck / not movable
    expect(r.seen).toBe(1)
    expect(r.want(at(5))).toBe(true)
    expect(r.want(at(8))).toBe(false)
    expect(r.seen).toBe(REPICK_SHOWN)
    expect(s.m.get(REPICK_KEY)).toBe('2')
    // a later visit: nothing more
    expect(new RepickMemory(s).want(at(11))).toBe(false)
    // one situation left from an earlier visit
    s.m.set(REPICK_KEY, '1')
    const r2 = new RepickMemory(s)
    expect([r2.want(at(4)), r2.want(at(6))]).toEqual([true, false])
  })
  it('blocked or garbage storage: counted for the visit only, never throws', () => {
    const bad = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } }
    const r = new RepickMemory(bad)
    expect([r.want(at(1)), r.want(at(2)), r.want(at(3))]).toEqual([true, true, false])
    const g = mem()
    g.m.set(REPICK_KEY, 'x')
    expect(new RepickMemory(g).seen).toBe(0)
    expect(new RepickMemory(null).want(at(2))).toBe(true)
  })
  it('a re-break after an 8-ball re-rack is a break placement too (shotNo kept), and does not count', () => {
    const g = newGame('8ball', 1, 0)
    expect(isBreakPlacement(g)).toBe(true)
    g.shotNo = 3
    g.rules = { ...g.rules, phase: 'break', ballInHand: 'kitchen' } as Game['rules']
    expect(isBreakPlacement(g)).toBe(true)
    const r = new RepickMemory(mem())
    expect(r.want({ movable: true, situation: '8ball:1:3', breakPlacement: isBreakPlacement(g) })).toBe(false)
    expect(r.seen).toBe(0)
    // an ordinary ball in hand later in the frame is not
    g.rules = { ...g.rules, phase: 'open', ballInHand: 'anywhere' } as Game['rules']
    expect(isBreakPlacement(g)).toBe(false)
    // snooker: only before the first stroke (the D after a scratch is not the break)
    const s = newGame('snooker', 1, 0)
    expect(isBreakPlacement(s)).toBe(true)
    s.shotNo = 4
    expect(isBreakPlacement(s)).toBe(false)
  })
  it('the debug counter shows it always, the break too', () => {
    const r = new RepickMemory(mem())
    expect(r.want({ ...at(0), always: true })).toBe(true)
    expect(r.want({ ...at(0, false), always: true })).toBe(false)
  })
  it('the prompt line no longer says it (no big box); placing, call and nomination keep their prompts', () => {
    const base = { phase: 'aim', zone: 'kitchen' as const, call: null, nomination: null, nominate: false, free: false, callOrder: [0, 1, 2, 3, 4, 5] }
    expect(promptFor({ ...base, coarse: true })).toBeNull()
    expect(promptFor({ ...base, phase: 'place', coarse: true })).toContain('Ball in Hand')
    expect(promptFor({ ...base, phase: 'call', coarse: true })).toBe(t('call.prompt'))
    setLang('de')
    expect(t('place.again')).toBe('Spielball lang drücken: neu setzen')
  })
})
