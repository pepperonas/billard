import { mergeIntents, NO_INTENTS, type Intents } from './intents.ts'

/**
 * A gamepad in the standard mapping: left stick aims (sideways), right stick moves the spin point, LT/RT lower and
 * raise the cue, A held = draw the cue back, released = the stroke; LB (held) aims finely; D-pad up / down zoom in /
 * out (the shoulder buttons are taken: LB fine aim, LT/RT elevation); the right stick pressed (button 11) resets spin
 * and elevation.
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
  }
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
