import { NO_INTENTS, type Intents } from './intents.ts'

/**
 * A gamepad in the standard mapping: left stick aims (sideways), right stick moves the spin point, LT/RT lower and
 * raise the cue, A held = draw the cue back, released = the stroke; LB (held) aims finely; D-pad up / down zoom in /
 * out (the shoulder buttons are taken: LB fine aim, LT/RT elevation); the right stick pressed (button 11) resets spin
 * and elevation.
 */
export const DEADZONE = 0.15
const dz = (v: number | undefined) => (v === undefined || Math.abs(v) < DEADZONE ? 0 : (v - Math.sign(v) * DEADZONE) / (1 - DEADZONE))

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

/** The first connected standard gamepad's intents (none without the Gamepad API). */
export function pollGamepad(): Intents {
  const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : []
  for (const p of pads) if (p && p.connected && p.mapping === 'standard') return padIntents(p)
  return NO_INTENTS
}
