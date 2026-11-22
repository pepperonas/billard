/**
 * What the held keys / gamepad want this frame, as rates in −1…1 (the session scales them by time): `turn` (+ =
 * counter-clockwise from above, i.e. to the left), `elev` (+ = raise), `spinX` / `spinY` (+ = right / up), `pull`
 * (held = the cue is drawn back gradually, released = the stroke), `fine` (fine aim).
 */
export type Intents = { turn: number; elev: number; spinX: number; spinY: number; pull: boolean; fine: boolean }
export const NO_INTENTS: Intents = { turn: 0, elev: 0, spinX: 0, spinY: 0, pull: false, fine: false }

const c1 = (x: number) => Math.max(-1, Math.min(1, x))
/** Two sources together (keys and a gamepad): rates add (clamped), pull and fine if either. */
export function mergeIntents(a: Intents, b: Intents): Intents {
  return { turn: c1(a.turn + b.turn), elev: c1(a.elev + b.elev), spinX: c1(a.spinX + b.spinX), spinY: c1(a.spinY + b.spinY), pull: a.pull || b.pull, fine: a.fine || b.fine }
}
