import { editable } from '../app/hud.ts'
import type { Intents } from './intents.ts'

/**
 * The keyboard: ←/→ aim (Shift: fine), ↑/↓ elevation, W/A/S/D spin, Space held = draw the cue back, released =
 * the stroke, + / − zoom (held: continuously), 0 resets spin and elevation. Not while typing into a field, not with Ctrl/Cmd/Alt; Space on a
 * focused button stays the button's. A focused control that handles arrows itself (the spin disc, the elevation slider)
 * stops them before they get here.
 */
/** Zoom keys by code: + and − on a US layout (=, -), a German one (+ is BracketRight, − is Slash) and the number pad. */
const ZOOM_IN = ['Equal', 'BracketRight', 'NumpadAdd']
const ZOOM_OUT = ['Minus', 'Slash', 'NumpadSubtract']
const RESET = ['Digit0', 'Numpad0']
const KEYS = new Set([...RESET, 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', ...ZOOM_IN, ...ZOOM_OUT])

export function keyIntents(e: { shift: boolean; held: ReadonlySet<string> }): Intents {
  const h = e.held
  const k = (c: string) => (h.has(c) ? 1 : 0)
  return {
    turn: k('ArrowLeft') - k('ArrowRight'),
    elev: k('ArrowUp') - k('ArrowDown'),
    spinX: k('KeyD') - k('KeyA'),
    spinY: k('KeyW') - k('KeyS'),
    pull: h.has('Space'),
    fine: e.shift,
    zoom: (ZOOM_OUT.some((c) => h.has(c)) ? 1 : 0) - (ZOOM_IN.some((c) => h.has(c)) ? 1 : 0),
    reset: RESET.some((c) => h.has(c)),
    power: 0,
    powerStep: 0,
    strike: false,
  }
}

/**
 * Snooker nomination by key: 2–7 name the colour of that value (yellow 2 … black 7, ids 16–21); 1 names a red when a
 * free ball allows one (the first red still on the list). Null when the key names nothing on the list.
 */
export function nominationForKey(key: string, nominatable: readonly number[]): number | null {
  if (!/^[1-7]$/.test(key)) return null
  const n = Number(key)
  const id = n === 1 ? nominatable.find((x) => x >= 1 && x <= 15) : n + 14
  return id !== undefined && nominatable.includes(id) ? id : null
}

export class KeyInput {
  private readonly held = new Set<string>()
  private shift = false
  /** Key 0 went down since the last frame: a tap shorter than a frame still resets (the held set would miss it). */
  private resetTap = false

  constructor(target: Window = window, signal?: AbortSignal) {
    const opt = { signal }
    target.addEventListener('keydown', (e) => {
      this.shift = e.shiftKey
      if (!KEYS.has(e.code) || e.ctrlKey || e.metaKey || e.altKey || editable(e.target)) return
      const t = e.target as HTMLElement | null
      // a top-bar button (menu, replay, camera) keeps no hold on Space: after a click or a dialog it would open again
      // instead of drawing the cue; Enter still activates it
      if (e.code === 'Space' && t?.tagName === 'BUTTON' && t.closest?.('#hud')) t.blur()
      else if (e.code === 'Space' && t?.tagName === 'BUTTON') return
      this.held.add(e.code)
      if (RESET.includes(e.code)) this.resetTap = true
      e.preventDefault()
    }, opt)
    target.addEventListener('keyup', (e) => {
      this.shift = e.shiftKey
      this.held.delete(e.code)
    }, opt)
    // a key released while the window was in the background never sends keyup
    target.addEventListener('blur', () => this.held.clear(), opt)
  }

  /** Forget the held keys (a dialog opened over the table: its keys are not the table's). */
  clear(): void {
    this.held.clear()
    this.resetTap = false
  }

  intents(): Intents {
    const it = keyIntents({ shift: this.shift, held: this.held })
    // a tap reads as held for one frame, then released: the session's edge sees exactly one press
    if (this.resetTap) {
      this.resetTap = false
      return { ...it, reset: true }
    }
    return it
  }
}
