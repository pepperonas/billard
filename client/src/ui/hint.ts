import type { Game } from '../../../shared/game/index.ts'
import { t, tf, type Key } from '../i18n.ts'
import type { PadButton, PadVendor } from '../input/pad-nav.ts'

/**
 * The aiming hint on a phone covered the table (round 2, task 7). On a coarse pointer it shows only until the person
 * has struck twice — counted per device in localStorage, so a later visit starts without it; a mouse keeps a short
 * one-line hint. What it used to say lives in the pause menu's controls help (`CONTROLS_HELP`).
 */
export const HINT_KEY = 'billard-hint-seen'
/** Own strokes after which a coarse pointer no longer shows the hint. */
export const HINT_STROKES = 2

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void }

/** The stored count of own strokes, 0…HINT_STROKES; anything unreadable (garbage, blocked storage) is 0. */
export function readHintStrokes(s: Pick<Store, 'getItem'> | null): number {
  try {
    const n = Number.parseInt(s?.getItem(HINT_KEY) ?? '', 10)
    return Number.isFinite(n) ? Math.min(HINT_STROKES, Math.max(0, n)) : 0
  } catch {
    return 0
  }
}

/** Whether the hint shows: the frame asks for it, and on a coarse pointer the person has not struck twice yet. */
export function hintShown(o: { wanted: boolean; coarse: boolean; strokes: number }): boolean {
  return o.wanted && (!o.coarse || o.strokes < HINT_STROKES)
}

/** The count for this page: read once, raised by each own stroke and written back (a blocked storage counts in memory). */
export class HintMemory {
  strokes: number
  constructor(private readonly store: Store | null) {
    this.strokes = readHintStrokes(store)
  }
  stroke(): void {
    if (this.strokes >= HINT_STROKES) return
    this.strokes++
    try {
      this.store?.setItem(HINT_KEY, String(this.strokes))
    } catch {
      // private mode / blocked storage: counted for this visit only
    }
  }
}

/**
 * The compact „long-press to move the cue ball“ pill (round 2, task 6 fix). A person learns it from the first two ball
 * in hand situations of their own; after that it stays away (counted per device in localStorage). The break is ball
 * in hand in the kitchen / the D on every frame: the first placement of a frame (`shotNo` 0) never shows it.
 */
export const REPICK_KEY = 'billard-repick-seen'
/** Own ball-in-hand situations in which the pill is shown. */
export const REPICK_SHOWN = 2

/**
 * The ball in hand is the break placement: an 8-ball frame in its `break` phase (the first break, and the re-break after
 * a re-rack decision, which keeps `shotNo`), a snooker frame before its first stroke.
 */
export function isBreakPlacement(g: Pick<Game, 'rules' | 'shotNo'>): boolean {
  return g.rules.kind === '8ball' ? g.rules.phase === 'break' : g.shotNo === 0
}

export class RepickMemory {
  seen: number
  /** The situation the pill is shown for now (a game's `shotNo` key), or null. */
  private showing: string | null = null
  /** The last situation already judged (shown or not), so a re-pick in it is not counted again. */
  private judged: string | null = null
  constructor(private readonly store: Store | null) {
    let n = 0
    try {
      n = Number.parseInt(store?.getItem(REPICK_KEY) ?? '', 10)
    } catch {
      n = 0
    }
    this.seen = Number.isFinite(n) ? Math.min(REPICK_SHOWN, Math.max(0, n)) : 0
  }
  /**
   * Whether the pill shows now. `movable`: the person's placed cue ball can still be picked up; `situation`: a key of
   * the ball-in-hand situation (game and stroke number); `breakPlacement`: the frame's break placement
   * (`isBreakPlacement`: also a re-break after a re-rack). A new situation is counted once, when it is first seen
   * movable; `always` (debug counter) ignores the break and the count.
   */
  want(o: { movable: boolean; situation: string; breakPlacement: boolean; always?: boolean }): boolean {
    if (!o.movable) return false
    if (o.always) return true
    if (o.breakPlacement) return false
    if (o.situation !== this.judged) {
      this.judged = o.situation
      this.showing = null
      if (this.seen < REPICK_SHOWN) {
        this.seen++
        this.showing = o.situation
        try {
          this.store?.setItem(REPICK_KEY, String(this.seen))
        } catch {
          // private mode / blocked storage: counted for this visit only
        }
      }
    }
    return this.showing === o.situation
  }
}

/** The controls help card (pause menu → „Bedienung“): sections of short lines. */
export const CONTROLS_HELP: { title: Key; lines: Key[] }[] = [
  { title: 'help.mouse', lines: ['help.aim', 'help.pull', 'help.mouseFine', 'help.mouseZoom'] },
  { title: 'help.touchOnly', lines: ['help.touchAim', 'help.touchPull', 'help.touchFine', 'help.zoom'] },
  { title: 'help.keys', lines: ['help.keyAim', 'help.keyElev', 'help.keySpin', 'help.keyPull', 'help.keyCam', 'help.keyZoom', 'help.keyCall', 'help.keyTraining', 'help.keyMenus'] },
  { title: 'help.combo', lines: ['help.comboStrike', 'help.comboFine', 'help.comboMove'] },
  { title: 'help.bih', lines: ['help.bihPlace', 'help.bihAgain', 'help.bihHold', 'help.bihKeys', 'help.bihButton'] },
]

/**
 * The controller's glyphs (the pad pressed last decides: Sony's ✕ ○ □ △ or Microsoft's A B X Y). `ls`/`rs` the sticks,
 * `r3` the right stick pressed, `lt`/`rt` the triggers; the D-pad directions are arrows on both.
 */
export type PadGlyph = PadButton | 'lt' | 'rt' | 'ls' | 'rs' | 'r3'
const GLYPHS: Record<PadVendor, Record<PadGlyph, string>> = {
  playstation: { a: '✕', b: '○', x: '□', y: '△', lb: 'L1', rb: 'R1', lt: 'L2', rt: 'R2', select: 'Share', start: 'Options', ls: 'L-Stick', rs: 'R-Stick', r3: 'R3', up: '↑', down: '↓', left: '←', right: '→' },
  xbox: { a: 'A', b: 'B', x: 'X', y: 'Y', lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT', select: 'Back', start: 'Menu', ls: 'LS', rs: 'RS', r3: 'R3', up: '↑', down: '↓', left: '←', right: '→' },
}
export function padLabel(vendor: PadVendor, b: PadGlyph): string {
  return GLYPHS[vendor][b]
}
/** Every glyph of a vendor, as the `{a}`, `{ls}` … placeholders of the help and hint texts. */
export function padLabels(vendor: PadVendor): Record<PadGlyph, string> {
  return GLYPHS[vendor]
}
/** The controls help's controller section (lines with glyph placeholders), for the active vendor. */
export const PAD_HELP: Key[] = ['help.padAim', 'help.padPower', 'help.padPull', 'help.padZoom', 'help.padSpin', 'help.padButtons', 'help.padMenu', 'help.padPlace', 'help.padCall']
export const padHelpTitle = (v: PadVendor): string => tf('help.pad', { name: v === 'playstation' ? 'PlayStation' : 'Xbox' })
/** The short line under the table once a pad was used. */
export const padHintLine = (v: PadVendor): string => tf('hint.pad', padLabels(v))

type BadgeSpec = { text: string; cls: string; mouse?: boolean }
type BarItem = { badges: BadgeSpec[]; label: string }

/** The desktop legend: what the mouse does and what the keys do, side by side for each action (both work together). */
export type DesktopBarItem = BarItem
export function desktopBarItems(guideLabel: string): BarItem[] {
  return [
    { badges: [{ text: t('bar.drag'), cls: 'kbd-mouse', mouse: true }, { text: '← →', cls: 'kbd-key' }], label: t('bar.aim') },
    { badges: [{ text: t('bar.pullBack'), cls: 'kbd-mouse', mouse: true }, { text: t('bar.space'), cls: 'kbd-key' }], label: t('bar.strike') },
    { badges: [{ text: 'Shift', cls: 'kbd-key' }], label: t('bar.fine') },
    { badges: [{ text: 'WASD', cls: 'kbd-key' }], label: t('bar.spin') },
    { badges: [{ text: '↑ ↓', cls: 'kbd-key' }], label: t('bar.elev') },
    { badges: [{ text: t('bar.wheel'), cls: 'kbd-mouse', mouse: true }, { text: '+ −', cls: 'kbd-key' }], label: t('bar.zoom') },
    { badges: [{ text: 'C', cls: 'kbd-key' }], label: t('bar.cam') },
    { badges: [{ text: 'G', cls: 'kbd-key' }], label: guideLabel },
    { badges: [{ text: 'H', cls: 'kbd-key' }], label: t('bar.help') },
  ]
}

const MOUSE_SVG = '<svg viewBox="0 0 12 16" aria-hidden="true"><rect x="1" y="1" width="10" height="14" rx="5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6 1v5M1.2 6h9.6" stroke="currentColor" stroke-width="1.2"/><rect x="1.7" y="1.7" width="3.6" height="3.8" rx="1.6" fill="currentColor" opacity=".75"/></svg>'

/**
 * Renders the sleek bottom control legend with authentic PlayStation / Xbox controller icons when a pad is connected,
 * or matching dark-frosted keycaps for keyboard & mouse when no pad is connected.
 */
export function renderControlBar(
  el: HTMLElement,
  o: { vendor: PadVendor | ''; coarse: boolean; guideLabel: string },
): void {
  el.replaceChildren()
  if (o.coarse && !o.vendor) {
    el.classList.remove('ctrl-bar')
    el.textContent = t('hint.aimTouch')
    return
  }
  el.classList.add('ctrl-bar')
  const items: BarItem[] = o.vendor
    ? o.vendor === 'playstation'
      ? [
          { badges: [{ text: 'L', cls: 'kbd-stick' }], label: t('bar.aim') },
          { badges: [{ text: 'R', cls: 'kbd-stick' }], label: t('bar.power') },
          { badges: [{ text: 'R1', cls: 'kbd-bumper' }, { text: 'R', cls: 'kbd-stick' }], label: t('bar.spin') },
          { badges: [{ text: 'L1', cls: 'kbd-bumper' }], label: t('bar.fine') },
          { badges: [{ text: '✕', cls: 'kbd-btn ps-x' }], label: t('bar.strike') },
          { badges: [{ text: 'L2', cls: 'kbd-bumper' }, { text: 'R2', cls: 'kbd-bumper' }], label: t('bar.elev') },
          { badges: [{ text: '○', cls: 'kbd-btn ps-o' }], label: t('bar.reset') },
          { badges: [{ text: '↑↓', cls: 'kbd-dpad' }], label: t('bar.zoom') },
          { badges: [{ text: 'Share', cls: 'kbd-pill' }], label: t('bar.cam') },
        ]
      : [
          { badges: [{ text: 'LS', cls: 'kbd-stick' }], label: t('bar.aim') },
          { badges: [{ text: 'RS', cls: 'kbd-stick' }], label: t('bar.power') },
          { badges: [{ text: 'RB', cls: 'kbd-bumper' }, { text: 'RS', cls: 'kbd-stick' }], label: t('bar.spin') },
          { badges: [{ text: 'LB', cls: 'kbd-bumper' }], label: t('bar.fine') },
          { badges: [{ text: 'A', cls: 'kbd-btn xb-a' }], label: t('bar.strike') },
          { badges: [{ text: 'LT', cls: 'kbd-bumper' }, { text: 'RT', cls: 'kbd-bumper' }], label: t('bar.elev') },
          { badges: [{ text: 'B', cls: 'kbd-btn xb-b' }], label: t('bar.reset') },
          { badges: [{ text: '↑↓', cls: 'kbd-dpad' }], label: t('bar.zoom') },
          { badges: [{ text: 'Back', cls: 'kbd-pill' }], label: t('bar.cam') },
        ]
    : desktopBarItems(o.guideLabel)

  const frag = document.createDocumentFragment()
  for (const item of items) {
    const grp = document.createElement('span')
    grp.className = 'ctrl-item'
    for (const b of item.badges) {
      const k = document.createElement('kbd')
      k.className = b.cls
      // a fixed inline icon of this module (never text from outside)
      if (b.mouse) k.innerHTML = MOUSE_SVG
      k.append(b.text)
      grp.append(k)
    }
    const lbl = document.createElement('span')
    lbl.className = 'ctrl-lbl'
    lbl.textContent = item.label
    grp.append(lbl)
    frag.append(grp)
  }
  el.append(frag)
}
