import { describe, expect, it } from 'vitest'
import { padLabel, padLabels, padHintLine, PAD_HELP, padHelpTitle } from '../../client/src/ui/hint.ts'
import { setLang, tf } from '../../client/src/i18n.ts'
import { PadRouter, type PadEnv } from '../../client/src/app/pad-ui.ts'
import { pollGamepads, type PadLike } from '../../client/src/input/gamepad.ts'
import { NO_INTENTS } from '../../client/src/input/intents.ts'

describe('pad glyphs', () => {
  it('PlayStation: ✕ ○ □ △ L1 R1 L2 R2 Options; Xbox: A B X Y LB RB LT RT Menu', () => {
    const order = ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'start'] as const
    expect(order.map((b) => padLabel('playstation', b))).toEqual(['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Options'])
    expect(order.map((b) => padLabel('xbox', b))).toEqual(['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Menu'])
    for (const v of ['playstation', 'xbox'] as const) {
      expect(padLabel(v, 'r3')).toBe('R3')
      expect(['up', 'down', 'left', 'right'].map((d) => padLabel(v, d as 'up'))).toEqual(['↑', '↓', '←', '→'])
    }
    expect(padLabel('playstation', 'ls')).not.toBe(padLabel('xbox', 'ls'))
  })
  it('the help section and the hint line use the vendor glyphs, both languages, no placeholder left, short lines', () => {
    for (const l of ['de', 'en'] as const) {
      setLang(l)
      for (const v of ['playstation', 'xbox'] as const) {
        const lines = PAD_HELP.map((k) => tf(k, padLabels(v)))
        const all = [padHelpTitle(v), ...lines, padHintLine(v)].join(' | ')
        expect(all).not.toMatch(/[{}]/)
        for (const x of lines) expect(x.length, x).toBeLessThanOrEqual(64)
        if (v === 'playstation') {
          for (const g of ['✕', '○', 'Share', '△', 'L1', 'R1', 'L2', 'R2', 'Options', 'R3', 'PlayStation']) expect(all, g).toContain(g)
          // no Xbox glyph written into a text: every button comes from its placeholder
          expect(all).not.toMatch(/\bLB\b|\bRB\b|(^|[\s(])[ABXY]([\s,):]|$)/)
        } else {
          for (const g of ['LB', 'RB', 'LT', 'RT', 'Back', 'Menu', 'R3', 'Xbox']) expect(all, g).toContain(g)
          expect(all).not.toContain('✕')
        }
        expect(padHintLine(v)).toContain(padLabel(v, 'a'))
      }
    }
    setLang('de')
  })
})

describe('PadRouter vendor', () => {
  const pad = (id: string, a: boolean): PadLike & { id: string; index: number; connected: boolean } => ({
    id, index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: a && i === 0, value: a && i === 0 ? 1 : 0 })),
  })
  const env = (pads: () => PadLike[]): PadEnv => ({
    poll: () => pollGamepads(pads()), context: () => 'modal', pause() {}, cycleCam() {}, replay() {}, skipReplay() {}, repick() {},
    placeBy() {}, placeHere() {}, move() {}, activate() {}, back() {}, tableTargets: () => false, focused: () => false, cancelPull() {},
  })
  it('names the vendor of the pad pressed last and whether a pad was used; a forced vendor wins', () => {
    let p = [pad('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', false)]
    const r = new PadRouter(env(() => p))
    r.frame(0)
    expect(r.state().used).toBe(false)
    p = [pad(p[0]!.id, true)]
    r.frame(10)
    expect(r.state()).toMatchObject({ vendor: 'playstation', used: true })
    const f = new PadRouter(env(() => p), { vendor: 'xbox' })
    f.frame(0)
    expect(f.state().vendor).toBe('xbox')
    expect(NO_INTENTS.pull).toBe(false)
  })
})
