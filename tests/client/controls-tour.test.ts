import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { clipOf, pickDevice, posterOf, stepText, stepTextKey, stepTitleKey, TOUR_DEVICES, TOUR_STEPS, tourSeen, markTourSeen, TOUR_SEEN_KEY } from '../../client/src/ui/controls-tour.ts'
import { hasKey, setLang, t } from '../../client/src/i18n.ts'
import { desktopBarItems, CONTROLS_HELP } from '../../client/src/ui/hint.ts'

const PUB = join(import.meta.dirname, '../../client/public')

describe('controls help („So spielst du“)', () => {
  it('opens on the device in use: a controller, else touch, else the mouse', () => {
    expect(pickDevice({ coarse: false, pad: false })).toBe('mouse')
    expect(pickDevice({ coarse: true, pad: false })).toBe('touch')
    expect(pickDevice({ coarse: true, pad: true })).toBe('pad')
    expect(pickDevice({ coarse: false, pad: true })).toBe('pad')
  })

  it('every device has the same five steps, each with a recorded clip and a poster that exist', () => {
    expect(TOUR_STEPS).toEqual(['aim', 'strike', 'spin', 'camera', 'place'])
    for (const d of TOUR_DEVICES)
      for (const s of TOUR_STEPS) {
        const clip = join(PUB, clipOf(d, s))
        expect(existsSync(clip), clip).toBe(true)
        // small enough for a phone: every clip under 400 KB
        expect(statSync(clip).size).toBeLessThan(400 * 1024)
        expect(existsSync(join(PUB, posterOf(d, s))), posterOf(d, s)).toBe(true)
      }
  })

  it('every step has a title and a sentence in German and English; the controller names the pad in use', () => {
    for (const d of TOUR_DEVICES)
      for (const s of TOUR_STEPS) {
        expect(hasKey(stepTitleKey(d, s))).toBe(true)
        expect(hasKey(stepTextKey(d, s))).toBe(true)
      }
    for (const lang of ['de', 'en'] as const) {
      setLang(lang)
      for (const d of TOUR_DEVICES)
        for (const s of TOUR_STEPS) {
          const w = stepText(d, s, 'playstation')
          expect(w.title.length).toBeGreaterThan(2)
          expect(w.text.length).toBeGreaterThan(20)
          expect(w.text).not.toMatch(/\{\w+\}/)
        }
    }
    setLang('de')
    expect(stepText('pad', 'strike', 'playstation').text).toContain('✕')
    expect(stepText('pad', 'strike', 'xbox').text).toContain('A')
  })

  it('names no hidden feature anywhere (no cheat, lens, vibration or trajectory preview)', () => {
    const forbidden = /cheat|linse|lens|vibrat|rumble|trajektor|trajector|schummel/i
    for (const lang of ['de', 'en'] as const) {
      setLang(lang)
      for (const d of TOUR_DEVICES) for (const s of TOUR_STEPS) expect(JSON.stringify(stepText(d, s, 'xbox'))).not.toMatch(forbidden)
      expect(t('tour.tip.combo')).not.toMatch(forbidden)
      for (const sec of CONTROLS_HELP) for (const k of [sec.title, ...sec.lines]) expect(t(k)).not.toMatch(forbidden)
      expect(JSON.stringify(desktopBarItems('Zielhilfe'))).not.toMatch(forbidden)
    }
    setLang('de')
  })

  it('opens by itself only once: remembered on the device', () => {
    const m = new Map<string, string>()
    const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
    expect(tourSeen(s)).toBe(false)
    markTourSeen(s)
    expect(m.get(TOUR_SEEN_KEY)).toBe('1')
    expect(tourSeen(s)).toBe(true)
  })
})

describe('the desktop control bar names mouse and keyboard together', () => {
  it('aim, strike and zoom show the mouse and the keys; H opens the help', () => {
    setLang('de')
    const items = desktopBarItems('Zielhilfe')
    const of = (label: string) => items.find((i) => i.label === label)!
    expect(of(t('bar.aim')).badges.map((b) => b.cls)).toEqual(['kbd-mouse', 'kbd-key'])
    expect(of(t('bar.strike')).badges.map((b) => b.text)).toEqual([t('bar.pullBack'), t('bar.space')])
    expect(of(t('bar.zoom')).badges.some((b) => b.mouse)).toBe(true)
    expect(of(t('bar.help')).badges[0]!.text).toBe('H')
  })
  it('the controls card has separate mouse, touch, keyboard and mouse + keyboard sections', () => {
    expect(CONTROLS_HELP.map((s) => s.title)).toEqual(['help.mouse', 'help.touchOnly', 'help.keys', 'help.combo', 'help.bih'])
  })
})
