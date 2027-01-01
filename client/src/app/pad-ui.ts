import { dz, pollGamepads, type PadLike } from '../input/gamepad.ts'
import { NO_INTENTS, type Intents } from '../input/intents.ts'
import { besideGroup, leftStick, PadEdges, padVendor, pickFocus, type Dir, type PadButton, type PadVendor, type Rect } from '../input/pad-nav.ts'
import { rumblePads, StealthComboDetector, triggerPressed, type RumbleEffect } from '../input/stealth-cheat.ts'
import { dismissTop, topModal } from '../ui/dialogs.ts'

/**
 * The controller beyond aiming: every connected pad drives whoever is on turn (one shared pad or one each; online only
 * the own seat, against the computer only the person — the table is locked for the pad exactly as for the keys).
 *
 * Per frame the router reads the pads once, works out the context and routes the presses:
 * - `modal` (a menu or dialog open): D-pad / left stick move the focus inside the top dialog, A activates, B and
 *   Start go back (as Escape: a rule decision stays);
 * - `replay`: any press skips it and does nothing else;
 * - `call` (the 8-ball call's hotspots): directions move between them, A calls, B leaves the focus;
 * - `place` (ball in hand): the left stick moves the cue ball at a rate, the D-pad steps (as the arrows), A places;
 * - `table`: Start pauses, X the camera, Y the replay, RB picks a placed cue ball up again; the D-pad ←/→ reaches the
 *   nomination bar (the stick aims), A on a focused colour nominates. Otherwise the power control: the left stick
 *   up / down changes the set power at a rate (gamepad.ts), D-pad ↑/↓ steps it by 1 % (again after 400 ms, then every
 *   60 ms), LB + D-pad ↑/↓ zooms, and an A tap strikes with the set power (`strike`, one per press; holding means
 *   nothing). `hold` (debug `&padhold=1`, the old control): A held draws the cue back, the D-pad zooms, no power.
 * A press counts only for the context it started in (`PadEdges.swallow` at every change), and an A the UI used
 * (activate, place, skip) is not a pull until it is let go: a dialog's A never becomes a stroke.
 */
export type PadContext = 'off' | 'modal' | 'replay' | 'call' | 'place' | 'table'
/** `call`: the hotspots, `table`: the nomination bar — both with the table's own buttons (bottom left) and the update toast. */
export type FocusScope = 'modal' | 'call' | 'table'

/** The pad moves the cue ball in hand at this rate at full deflection (m/s); LB (fine) a quarter of it. */
export const PLACE_RATE = 0.5
/** One D-pad step while placing (m), as an arrow key; LB (fine) as Shift. */
export const PLACE_STEP = 0.02
export const PLACE_FINE = 0.005
/** A D-pad ↑/↓ held at the table steps the power again after this long (ms), then every `POWER_REPEAT_EVERY` ms. */
export const POWER_REPEAT_AFTER = 400
export const POWER_REPEAT_EVERY = 60

export interface PadEnv {
  poll(): { intents: Intents; pads: PadLike[] }
  context(): PadContext
  pause(): void
  cycleCam(): void
  /** Starts the replay (or skips one running): key R. */
  replay(): void
  skipReplay(): void
  /** Picks a placed cue ball up again: key M (the session checks it may). */
  repick(): void
  /** Takes a called 8-ball pocket back to re-select it (X / □ while aiming). */
  recall?: () => void
  /** Cycles through the 6 pocket hotspots in order (LB = −1, RB = +1). */
  cycleCall?: (step: -1 | 1) => void
  /** Ensures a pocket hotspot is highlighted as soon as the 8-ball call opens with a pad. */
  ensureCallFocus?: () => void
  /** Secret full-trajectory preview toggle (LB + Select). */
  toggleCheat?: () => void
  /** Secret stealth haptic cheat activation (3× LT + RT together). */
  activateStealthCheat?: () => void
  placeBy(dx: number, dy: number): void
  /** Places the cue ball where it waits: Enter. */
  placeHere(): void
  /** A hold-to-open target in a modal (e.g. holding A/✕ on Settings for 3 s opens hidden stealth settings). */
  holdTarget?(): boolean
  triggerHold?(): void
  move(scope: FocusScope, dir: Dir): void
  activate(scope: FocusScope): void
  back(scope: FocusScope): void
  /** Something at the table takes the pad's focus: the nomination bar, a bottom-left button, the update toast. */
  tableTargets(): boolean
  /** The focus sits on one of them. */
  focused(): boolean
  /** Drops a pull in progress without a stroke (its pad left). */
  cancelPull(): void
}

export class PadRouter {
  private readonly edges = new PadEdges()
  private ctx: PadContext = 'off'
  private last: number | null = null
  /** A was used by the UI and is still held: not a pull. */
  private aUsed = false
  private prevPull = false
  private prevCount = 0
  private prevCheatCombo = false
  private readonly stealthCombo = new StealthComboDetector()
  private lastPads: readonly PadLike[] = []
  /** RB held at table: if released quickly without moving the right stick for spin, it triggers repick. */
  private rbAt: number | null = null
  private rbSpun = false
  /** A/✕ held on a modal hold-target (Settings button): 3 s opens hidden settings, shorter tap activates normally. */
  private modalHoldAt: number | null = null
  private out: Intents = NO_INTENTS
  private vendor: PadVendor = 'xbox'
  private lastButton: PadButton | null = null
  /** The D-pad ↑/↓ held for the power steps (+1 up, −1 down, 0 none), when it steps next (ms), steps this frame. */
  private powerDir = 0
  private powerNext = Infinity
  private steps = 0
  /** A tapped at the table this frame (the new control): the stroke with the set power. */
  private strikeNow = false
  /** B / ○ tapped at the table without a focused button: resets spin & cue elevation. */
  private resetNow = false
  /** Whether at least one standard gamepad is currently connected. */
  private connected = false
  /** `state()`'s object, rebuilt only when a field changes (the HUD asks every resting frame). */
  private st: { vendor: PadVendor; lastButton: PadButton | null; context: PadContext; used: boolean; connected: boolean } | null = null

  /**
   * `vendor`: the glyphs forced whatever pad is pressed (debug `&padvendor=`, the e2e counter variant); `hold`: the old
   * control, A held draws the cue back (debug `&padhold=1`, the counter of the power checks).
   */
  constructor(
    private readonly env: PadEnv,
    private readonly opts: { vendor?: PadVendor; hold?: boolean } = {},
  ) {
    if (opts.vendor) this.vendor = opts.vendor
  }

  frame(now: number): void {
    const { intents, pads } = this.env.poll()
    const ctx = this.env.context()
    if (ctx !== this.ctx) {
      this.edges.swallow()
      this.modalHoldAt = null
      this.ctx = ctx
    }
    const dt = this.last === null ? 0 : Math.min(0.1, Math.max(0, (now - this.last) / 1000))
    this.last = now
    const presses = this.edges.update(pads, now)
    this.lastPads = pads
    this.connected = pads.length > 0
    if (this.edges.lastId && !this.opts.vendor) this.vendor = padVendor(this.edges.lastId)
    else if (pads.length > 0 && !this.opts.vendor) {
      const id = (pads[0] as PadLike & { id?: string })?.id
      if (id) this.vendor = padVendor(id)
    }
    if (ctx === 'call' && (pads.length > 0 || this.lastButton !== null)) this.env.ensureCallFocus?.()
    if (!intents.pull) this.aUsed = false
    this.strikeNow = false
    this.resetNow = false
    const hold = this.opts.hold === true
    // D-pad ↑/↓ at the table zooms directly (when no table button/nomination has focus); the power stays on the right stick
    this.steps = 0
    this.powerDir = 0
    this.powerNext = Infinity
    // a pad that leaves while its A draws the cue back: the pull is dropped, no stroke from a lost controller
    if (this.prevPull && !intents.pull && pads.length < this.prevCount) this.env.cancelPull()
    const cheatCombo = ctx === 'table' && pads.some((p) => (p.buttons[4]?.pressed ?? false) && (p.buttons[8]?.pressed ?? false))
    if (cheatCombo && !this.prevCheatCombo) this.env.toggleCheat?.()
    this.prevCheatCombo = cheatCombo
    const stealthAllowed = ctx === 'table' || ctx === 'place' || ctx === 'call'
    if (this.stealthCombo.update(pads, now, stealthAllowed)) this.env.activateStealthCheat?.()
    const bothTriggers = stealthAllowed && pads.some((p) => triggerPressed(p, 6) && triggerPressed(p, 7))
    // RB held + right stick = spin; short RB tap without spin = repick (ball in hand)
    const rbDown = ctx === 'table' && pads.some((p) => p.buttons[5]?.pressed ?? false)
    if (rbDown) {
      if (this.rbAt === null) {
        this.rbAt = now
        this.rbSpun = false
      }
      if (intents.spinX !== 0 || intents.spinY !== 0) this.rbSpun = true
    } else if (this.rbAt !== null) {
      if (ctx === 'table' && !this.rbSpun && now - this.rbAt <= 320) this.env.repick()
      this.rbAt = null
      this.rbSpun = false
    }
    for (const b of presses) {
      this.lastButton = b
      if (b === 'select' && (cheatCombo || intents.fine)) continue
      if (ctx === 'modal' && b === 'a' && this.env.holdTarget?.()) {
        this.aUsed = true
        this.modalHoldAt = now
        continue
      }
      this.route(ctx, b, intents.fine)
    }
    // Check 3 s controller hold on Settings button (short release falls back to normal activate)
    if (this.modalHoldAt !== null) {
      if (ctx !== 'modal' || !this.env.holdTarget?.()) {
        this.modalHoldAt = null
      } else if (!intents.pull) {
        this.modalHoldAt = null
        this.env.activate('modal')
      } else if (now - this.modalHoldAt >= 3000) {
        this.modalHoldAt = null
        this.env.triggerHold?.()
      }
    }
    if (ctx === 'place' && dt > 0) {
      const s = leftStick(pads, dz)
      if (s.x || s.y) {
        const k = PLACE_RATE * dt * (intents.fine ? 0.25 : 1)
        // the stick's y is down-positive on screen; +y on the table is away from the player as the arrow up
        this.env.placeBy(s.x * k, -s.y * k)
      }
    }
    // the D-pad moves the focus in the call (and at the table while a table button has it), steps the ball while placing,
    // skips a replay: no zoom there. At the table without a focused button, D-pad ↑/↓ zooms directly.
    const pull = hold && intents.pull && !this.aUsed
    const zoom =
      ctx === 'call' || ctx === 'place' || ctx === 'replay' || (ctx === 'table' && intents.zoom !== 0 && this.env.focused()) ? 0 : intents.zoom
    const power = hold || ctx !== 'table' ? 0 : intents.power
    const powerStep = this.steps
    const strike = this.strikeNow
    const reset = intents.reset || this.resetNow
    const elev = bothTriggers ? 0 : intents.elev
    // nothing masked: the pads' own intents (no new object per frame)
    this.out =
      pull === intents.pull && zoom === intents.zoom && power === intents.power && powerStep === intents.powerStep && strike === intents.strike && reset === intents.reset && elev === intents.elev
        ? intents
        : { ...intents, pull, zoom, power, powerStep, strike, reset, elev }
    this.prevPull = this.out.pull
    this.prevCount = pads.length
  }

  private route(ctx: PadContext, b: PadButton, fine: boolean): void {
    const e = this.env
    const dir = b === 'up' || b === 'down' || b === 'left' || b === 'right' ? b : null
    const stick = dir !== null && this.edges.viaStick.has(dir)
    if (ctx === 'off') return
    if (ctx === 'replay') {
      // the stick may still be off centre from aiming: only a button or the D-pad skips
      if (stick) return
      if (b === 'a') this.aUsed = true
      e.skipReplay()
      return
    }
    if (ctx === 'modal') {
      if (dir) e.move('modal', dir)
      else if (b === 'a') {
        this.aUsed = true
        e.activate('modal')
      } else if (b === 'b' || b === 'start') e.back('modal')
      return
    }
    // the table's buttons (call, place and aim alike)
    if (b === 'start') return e.pause()
    if (b === 'select') return e.cycleCam()
    if (b === 'y') return e.replay()
    if (ctx === 'call') {
      if (dir) e.move('call', dir)
      else if (b === 'lb') e.cycleCall?.(-1)
      else if (b === 'rb') e.cycleCall?.(1)
      else if (b === 'a') {
        this.aUsed = true
        e.activate('call')
      } else if (b === 'b') e.back('call')
      return
    }
    if (b === 'rb') {
      if (ctx !== 'table') e.repick()
      return
    }
    if (ctx === 'place') {
      const st = fine ? PLACE_FINE : PLACE_STEP
      if (dir && !stick) e.placeBy(dir === 'left' ? -st : dir === 'right' ? st : 0, dir === 'up' ? st : dir === 'down' ? -st : 0)
      else if (b === 'a') {
        this.aUsed = true
        e.placeHere()
      }
      return
    }
    // table: X/□ re-opens pocket selection if a pocket was already called; the D-pad's ←/→ reaches the nomination bar,
    // the bottom-left buttons and the toast (the stick aims, ↑/↓ step power); once one has the focus every D-pad
    // direction moves it. A activates only a focused one, else it is the strike.
    if (b === 'x') return e.recall?.()
    const has = e.focused()
    if (dir && !stick && (has || ((dir === 'left' || dir === 'right') && e.tableTargets()))) e.move('table', dir)
    else if (b === 'a' && has) {
      this.aUsed = true
      e.activate('table')
    } else if (b === 'a' && !this.opts.hold) this.strikeNow = true
    else if (b === 'b' && has) e.back('table')
    else if (b === 'b') this.resetNow = true
  }

  /** The pads' aim intents for the session: an A the UI used is no pull, the D-pad does not zoom during the call. */
  intents(): Intents {
    return this.out
  }

  /** Triggers a short haptic rumble on the currently connected gamepad(s). Returns true if rumble was accepted. */
  rumble(effect: RumbleEffect): boolean {
    return this.lastPads.length > 0 ? rumblePads(this.lastPads, effect) : false
  }

  /** `used`: a pad button or direction was pressed on this page; `connected`: a standard pad is connected right now. */
  state(): { vendor: PadVendor; lastButton: PadButton | null; context: PadContext; used: boolean; connected: boolean } {
    const st = this.st
    if (st && st.vendor === this.vendor && st.lastButton === this.lastButton && st.context === this.ctx && st.connected === this.connected) return st
    return (this.st = { vendor: this.vendor, lastButton: this.lastButton, context: this.ctx, used: this.lastButton !== null, connected: this.connected })
  }
}

/** D-pad ↑/↓ over every pad: +1 up, −1 down, 0 neither or both. */
function dpadVertical(pads: readonly PadLike[]): number {
  let up = false
  let down = false
  for (const p of pads) {
    if (p.buttons[12]?.pressed) up = true
    if (p.buttons[13]?.pressed) down = true
  }
  return up === down ? 0 : up ? 1 : -1
}

// --- the page --------------------------------------------------------------------------------------------------------

export interface PadSession {
  readonly interactive: boolean
  readonly replaying: boolean
  toggleReplay(): void
  replace(): void
  recall?(): void
  placing(): boolean
  calling(): boolean
  placeBy(dx: number, dy: number): void
  placeHere(): void
  cancelPull(): void
}
export interface PadUiDeps {
  /** A film runs over the table: any press ends it and does nothing else. */
  film?: () => { on: boolean; skip(): void }
  session: () => PadSession
  /** Something other than a dialog keeps the table off (the start menu before its dialog, the online lobby wait). */
  off: () => boolean
  pause(): void
  cycleCam(): void
  toggleCheat?: () => void
  activateStealthCheat?: () => void
  poll?: () => { intents: Intents; pads: PadLike[] }
  /** Debug (`&nopadfocus=1`, the e2e counter): the pad moves and activates no focus (menus, dialogs, call, nomination). */
  noFocus?: boolean
  /** Debug (`&padvendor=`): the glyphs forced whatever pad is pressed. */
  vendor?: PadVendor
  /** Debug (`&padhold=1`): the old control, A held draws the cue back. */
  hold?: boolean
}

const SPOTS = '#pocket-spots'
const NOMS = '#prompt .nominate'
/** The table's buttons beside the bar and the hotspots: bottom left (undo, re-rack, move the ball, call again), the toast. */
const TABLE_BTNS = '#actions button, #update-toast'
const TABLE_ROOTS = `${NOMS}, #actions, #update-toast`

/** Shown and usable: laid out, not `visibility: hidden` (class `off`), not disabled. */
function usable(el: HTMLElement): boolean {
  if ((el as HTMLButtonElement).disabled) return false
  if (!el.getClientRects().length) return false
  return getComputedStyle(el).visibility === 'visible'
}

function candidates(scope: FocusScope): HTMLElement[] {
  if (scope === 'modal') {
    const m = topModal()
    if (!m) return []
    // links and the guide's section heads (`<summary>`) too: the about dialog, the guide and the start menu's legal
    // links (they open Datenschutz and Impressum as dialogs) are fully usable by pad.
    return [...m.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], summary')].filter(usable)
  }
  const root = document.querySelector<HTMLElement>(scope === 'call' ? SPOTS : NOMS)
  const own = !root || root.classList.contains('off') || root.classList.contains('gone') ? [] : [...root.querySelectorAll<HTMLElement>('button')]
  // During the 8-ball pocket call, keep focus strictly on the 6 pocket hotspots (never jump off onto bottom-left buttons)
  if (scope === 'call') return own.filter(usable)
  return [...own, ...document.querySelectorAll<HTMLElement>(TABLE_BTNS)].filter(usable)
}

/**
 * ↑/↓ in a scrollable dialog: scrolls the panel by about two thirds of its height when the next focus target lies
 * beyond what is visible (or there is none and the panel can still move that way). True if it scrolled.
 */
function scrollStep(panel: HTMLElement | null, dir: 'up' | 'down', next: HTMLElement | null): boolean {
  if (!panel || panel.scrollHeight <= panel.clientHeight + 1) return false
  const box = panel.getBoundingClientRect()
  const step = Math.max(80, Math.round(panel.clientHeight * 0.66))
  const room = dir === 'down' ? panel.scrollHeight - panel.clientHeight - panel.scrollTop : panel.scrollTop
  if (room <= 1) return false
  if (next) {
    const r = next.getBoundingClientRect()
    // a sticky button row (the guide, the changelog) covers the panel's bottom: the text ends above it
    const row = panel.querySelector<HTMLElement>('.modal-buttons')
    const bottom = row && !row.contains(next) && getComputedStyle(row).position === 'sticky' ? Math.min(box.bottom, row.getBoundingClientRect().top) : box.bottom
    if (dir === 'down' ? r.bottom <= bottom : r.top >= box.top) return false
  }
  panel.scrollBy({ top: dir === 'down' ? step : -step, behavior: 'auto' })
  return true
}

let lastPadFocus: HTMLElement | null = null
let padFocusClearBound = false

function clearPadFocus(): void {
  if (lastPadFocus) {
    lastPadFocus.classList.remove('pad-focus')
    lastPadFocus = null
  }
}

function focusEl(el: HTMLElement): void {
  if (!padFocusClearBound && typeof window !== 'undefined') {
    padFocusClearBound = true
    window.addEventListener('pointerdown', clearPadFocus, { passive: true })
  }
  clearPadFocus()
  lastPadFocus = el
  el.classList.add('pad-focus')
  el.focus({ focusVisible: true } as FocusOptions)
}

const rectOf = (el: HTMLElement): Rect => {
  const r = el.getBoundingClientRect()
  return { left: r.left, top: r.top, width: r.width, height: r.height }
}

/** ←/→ on a focused radio or slider: what the keyboard does (the next radio of the group is chosen, the slider steps); past a
 * group's last radio on to what lies beside the group. */
function sideways(el: HTMLElement, dir: Dir, scope: HTMLElement[]): boolean {
  if (!(el instanceof HTMLInputElement) || (dir !== 'left' && dir !== 'right')) return false
  const step = dir === 'right' ? 1 : -1
  if (el.type === 'range') {
    if (step > 0) el.stepUp()
    else el.stepDown()
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  }
  // cards (the start menu's game, room and opponents) are walked freely in all directions, A chooses: passing over a
  // room must not change it
  if (el.type === 'radio' && el.closest('.cards')) return false
  if (el.type === 'radio' && el.name) {
    const group = scope.filter((x): x is HTMLInputElement => x instanceof HTMLInputElement && x.type === 'radio' && x.name === el.name)
    const i = group.indexOf(el)
    if (group.length < 2 || i < 0) return false
    if (i + step < 0 || i + step >= group.length) {
      const out = besideGroup(rectOf(el), group.map(rectOf), dir, scope.filter((x) => !group.includes(x as HTMLInputElement)).map((x) => ({ el: x, r: rectOf(x) })))
      if (out) return focusEl(out), true
    }
    const next = group[(i + step + group.length) % group.length]!
    focusEl(next)
    next.click()
    return true
  }
  return false
}

export function createPadUi(d: PadUiDeps): PadRouter {
  const active = (scope: FocusScope): HTMLElement | null => {
    const a = document.activeElement as HTMLElement | null
    return a && candidates(scope).includes(a) ? a : null
  }
  const env: PadEnv = {
    poll: d.poll ?? (() => pollGamepads()),
    context() {
      if (topModal()) return 'modal'
      const s = d.session()
      if (d.film?.().on) return 'replay'
      if (d.off() || !s.interactive) return 'off'
      if (s.replaying) return 'replay'
      // a class test only: this runs every frame (no style read while the hotspots move)
      if (s.calling() && document.querySelector(SPOTS)?.classList.contains('off') === false) return 'call'
      if (s.placing()) return 'place'
      return 'table'
    },
    pause: d.pause,
    cycleCam: d.cycleCam,
    replay: () => d.session().toggleReplay(),
    skipReplay: () => {
      const s = d.session()
      if (d.film?.().on) d.film().skip()
      else if (s.replaying) s.toggleReplay()
    },
    repick: () => d.session().replace(),
    recall: () => d.session().recall?.(),
    cycleCall(step) {
      if (d.noFocus) return
      const all = candidates('call')
      if (!all.length) return
      const cur = active('call')
      const idx = cur ? all.indexOf(cur) : -1
      const next = idx < 0 ? (step > 0 ? all[0] : all[all.length - 1]) : all[(idx + step + all.length) % all.length]
      if (next) focusEl(next)
    },
    ensureCallFocus() {
      if (d.noFocus) return
      if (active('call')) return
      const first = candidates('call')[0]
      if (first) focusEl(first)
    },
    toggleCheat: d.toggleCheat,
    activateStealthCheat: d.activateStealthCheat,
    placeBy: (dx, dy) => d.session().placeBy(dx, dy),
    placeHere: () => d.session().placeHere(),
    holdTarget: () => active('modal')?.dataset.stealthHold === '1',
    triggerHold: () => {
      active('modal')?.dispatchEvent(new CustomEvent('stealth-hold'))
    },
    move(scope, dir) {
      if (d.noFocus) return
      const all = candidates(scope)
      const cur = active(scope)
      if (cur && sideways(cur, dir, all)) return
      let next = pickFocus(cur ? rectOf(cur) : null, dir, all.filter((x) => x !== cur).map((el) => ({ el, r: rectOf(el) })))
      // In pocket selection, wrap smoothly around the 6 pockets when pressing past an edge
      if (!next && scope === 'call' && all.length > 1) {
        const idx = cur ? all.indexOf(cur) : -1
        const step = dir === 'right' || dir === 'down' ? 1 : -1
        next = all[(idx + step + all.length) % all.length] ?? all[0] ?? null
      }
      // a long dialog (the guide, the changelog): ↑/↓ read it — the panel scrolls a step while the next target is
      // still out of sight, and at its ends; the focus jumps once the target is in view
      if (scope === 'modal' && (dir === 'up' || dir === 'down') && scrollStep(topModal(), dir, next)) return
      if (next) focusEl(next)
    },
    activate(scope) {
      if (d.noFocus) return
      const cur = active(scope)
      if (!cur) {
        const first = candidates(scope)[0]
        if (first) {
          focusEl(first)
          if (scope === 'call' && first instanceof HTMLButtonElement) first.click()
        }
        return
      }
      if (cur instanceof HTMLButtonElement || cur instanceof HTMLAnchorElement || cur.tagName === 'SUMMARY' || (cur instanceof HTMLInputElement && (cur.type === 'radio' || cur.type === 'checkbox'))) cur.click()
      // a nomination or a table button leaves the focus: the next A is the pull
      if (scope === 'table') {
        clearPadFocus()
        ;(document.activeElement as HTMLElement | null)?.blur()
      }
    },
    back(scope) {
      if (scope === 'modal') return void dismissTop()
      if (scope === 'call') return
      clearPadFocus()
      active(scope)?.blur()
    },
    tableTargets: () => candidates('table').length > 0,
    // a cheap test first: every table A asks this, and `active` reads the style of every candidate
    focused: () => !!(document.activeElement as HTMLElement | null)?.closest?.(TABLE_ROOTS) && active('table') !== null,
    cancelPull: () => d.session().cancelPull(),
  }
  if (!d.noFocus && typeof window !== 'undefined') bindKeyNav(env)
  return new PadRouter(env, { ...(d.vendor ? { vendor: d.vendor } : {}), ...(d.hold ? { hold: true } : {}) })
}

// --- the keyboard as a pad: menus, dialogs, the pocket call and the table's shortcuts ---------------------------------

export type KeyFocus = { typing: boolean; sideways: boolean; checkable: boolean }
export type KeyNavAction =
  | { t: 'move'; scope: FocusScope; dir: Dir }
  | { t: 'activate'; scope: FocusScope }
  | { t: 'pause' }
  | { t: 'recall' }
  | { t: 'click'; id: 'undo-btn' | 'rerack-btn' }
  | null

const ARROWS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }

/**
 * What a key does beyond aiming (pure, the DOM part is `bindKeyNav`):
 * - a dialog / menu: the arrows move the focus like the D-pad (←/→ stay the field's own in a text field, a segment or a
 *   slider: they choose the next option or step it), Enter on a segment option chooses it (buttons and links take
 *   Enter themselves);
 * - the 8-ball call: the arrows walk the pocket hotspots, Enter / Space call the focused one (keys 1–6 call directly);
 * - at the table: P pauses (as Esc), Q takes a called pocket back, Z / Backspace undo and N re-racks in training.
 */
export function keyNavAction(ctx: PadContext, key: string, f: KeyFocus, repeat = false): KeyNavAction {
  const dir = ARROWS[key]
  if (ctx === 'modal') {
    if (dir) {
      if ((f.typing || f.sideways) && (dir === 'left' || dir === 'right')) return null
      return { t: 'move', scope: 'modal', dir }
    }
    return key === 'Enter' && f.checkable ? { t: 'activate', scope: 'modal' } : null
  }
  if (f.typing || ctx === 'off' || ctx === 'replay') return null
  if (ctx === 'call') {
    if (dir) return { t: 'move', scope: 'call', dir }
    if (key === 'Enter' || key === ' ') return { t: 'activate', scope: 'call' }
  }
  if (repeat) return null
  const k = key.length === 1 ? key.toLowerCase() : key
  if (k === 'p') return { t: 'pause' }
  if (ctx === 'call') return null
  if (k === 'q') return { t: 'recall' }
  if (k === 'z' || k === 'Backspace') return { t: 'click', id: 'undo-btn' }
  if (k === 'n') return { t: 'click', id: 'rerack-btn' }
  return null
}

function keyFocus(): KeyFocus {
  const a = document.activeElement
  const input = a instanceof HTMLInputElement ? a : null
  const typing = a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement || (input !== null && !['radio', 'checkbox', 'range', 'button', 'submit'].includes(input.type))
  return { typing, sideways: input !== null && (input.type === 'radio' || input.type === 'range'), checkable: input !== null && (input.type === 'radio' || input.type === 'checkbox') }
}

/** Lets the keyboard drive everything the pad drives (see `keyNavAction`). */
export function bindKeyNav(env: PadEnv, target: Window = window): void {
  // capture: before the table's own key listener (it takes the arrows for aiming, also under a dialog)
  target.addEventListener('keydown', (e) => {
    // a shortcut of the browser, or an open dropdown (it walks its own items)
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
    if ((document.activeElement as HTMLElement | null)?.closest?.('.dd')) return
    const ctx = env.context()
    const act = keyNavAction(ctx, e.key, keyFocus(), e.repeat)
    if (!act) return
    if (act.t === 'move') {
      if (act.scope === 'call') env.ensureCallFocus?.()
      env.move(act.scope, act.dir)
    } else if (act.t === 'activate') env.activate(act.scope)
    else if (act.t === 'pause') env.pause()
    else if (act.t === 'recall') env.recall?.()
    else {
      const el = document.getElementById(act.id)
      if (!el || el.hidden || !usable(el)) return
      el.click()
    }
    e.preventDefault()
  }, true)
}
