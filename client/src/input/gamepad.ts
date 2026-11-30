import { mergeIntents, NO_INTENTS, type Intents } from './intents.ts'

/**
 * A gamepad in the standard mapping, as raw intents: left stick sideways aims, up / down sets the power (`power`: only
 * while the vertical part is the larger one, so aiming sideways does not move the power); right stick moves the spin
 * point, LT/RT lower and raise the cue, LB (held) aims finely, the right stick pressed (button 11) resets spin and
 * elevation. `pull` (A held) and `zoom` (D-pad up / down) are the raw buttons: the router (app/pad-ui.ts) turns A into
 * a tap that strikes with the set power, the D-pad into power steps, and LB + D-pad into the zoom.
 */
export const DEADZONE = 0.15
export const dz = (v: number | undefined) => (v === undefined || Math.abs(v) < DEADZONE ? 0 : (v - Math.sign(v) * DEADZONE) / (1 - DEADZONE))

/** Minimal shape of a Gamepad (a stub in tests). */
export type PadLike = { mapping: string; axes: readonly number[]; buttons: readonly { pressed: boolean; value: number }[] }

export function padIntents(p: PadLike | null): Intents {
  if (!p || p.mapping !== 'standard') return NO_INTENTS
  const b = (i: number) => p.buttons[i]?.value ?? 0
  return {
    turn: -dz(p.axes[0]),
    elev: b(7) - b(6),
    spinX: dz(p.axes[2]),
    spinY: -dz(p.axes[3]),
    pull: p.buttons[0]?.pressed ?? false,
    fine: p.buttons[4]?.pressed ?? false,
    zoom: b(13) - b(12),
    reset: p.buttons[11]?.pressed ?? false,
    power: vertical(p.axes[0], p.axes[1]),
    powerStep: 0,
    strike: false,
  }
}
/** The left stick's power rate (+ = up = more): its vertical part, only when larger than the sideways one. */
function vertical(x: number | undefined, y: number | undefined): number {
  const v = dz(y)
  return v !== 0 && Math.abs(y ?? 0) > Math.abs(x ?? 0) ? -v : 0
}

/** A slot of `navigator.getGamepads()`: null, or a pad that may be disconnected. */
export type PadSlot = (PadLike & { connected?: boolean; id?: string; index?: number }) | null
type PadSource = readonly PadSlot[] | (() => readonly PadSlot[])
const browserPads = (): readonly PadSlot[] => (typeof navigator !== 'undefined' && navigator.getGamepads ? (navigator.getGamepads() as unknown as PadSlot[]) : [])

/**
 * Every connected standard gamepad, and their intents merged (rates add up, clamped; pull and the rest if either):
 * two players can share one pad or hold one each. Non-standard pads are ignored; a browser that refuses the Gamepad API
 * (it throws in some contexts) reads as no pad.
 */
export function pollGamepads(src: PadSource = browserPads): { intents: Intents; pads: PadLike[] } {
  let list: readonly PadSlot[]
  try {
    list = typeof src === 'function' ? src() : src
  } catch {
    return NO_PADS
  }
  const pads: PadLike[] = []
  let intents = NO_INTENTS
  for (const p of list ?? []) {
    if (!p || p.connected === false || p.mapping !== 'standard') continue
    pads.push(p)
    intents = mergeIntents(intents, padIntents(p))
  }
  return pads.length ? { intents, pads } : NO_PADS
}
/** The result without a pad, shared (no allocation per frame without a controller). */
const NO_PADS: { intents: Intents; pads: PadLike[] } = Object.freeze({ intents: NO_INTENTS, pads: Object.freeze([]) as unknown as PadLike[] })

/** The connected standard gamepads' intents, merged. */
export function pollGamepad(): Intents {
  return pollGamepads().intents
}
