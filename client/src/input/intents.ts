/**
 * What the held keys / gamepad want this frame, as rates in −1…1 (the session scales them by time): `turn` (+ =
 * counter-clockwise from above, i.e. to the left), `elev` (+ = raise), `spinX` / `spinY` (+ = right / up), `pull`
 * (held = the cue is drawn back gradually, released = the stroke), `fine` (fine aim), `zoom` (+ = out, − = in), `reset` (held: spin and elevation back to the defaults, once per press). The pad's power
 * control (app/pad-ui.ts): `power` (rate, + = draw the set pull further back), `powerStep` (whole 1 % steps this frame,
 * the D-pad), `strike` (A tapped this frame: strike with the set pull). The keys never set these three.
 */
export type Intents = {
  turn: number; elev: number; spinX: number; spinY: number; pull: boolean; fine: boolean; zoom: number; reset: boolean
  power: number; powerStep: number; strike: boolean
}
export const NO_INTENTS: Intents = { turn: 0, elev: 0, spinX: 0, spinY: 0, pull: false, fine: false, zoom: 0, reset: false, power: 0, powerStep: 0, strike: false }

const c1 = (x: number) => Math.max(-1, Math.min(1, x))
/** Two sources together (keys and a gamepad): rates add (clamped), pull and fine if either. */
export function mergeIntents(a: Intents, b: Intents): Intents {
  return {
    turn: c1(a.turn + b.turn), elev: c1(a.elev + b.elev), spinX: c1(a.spinX + b.spinX), spinY: c1(a.spinY + b.spinY), pull: a.pull || b.pull, fine: a.fine || b.fine,
    zoom: c1(a.zoom + b.zoom), reset: a.reset || b.reset, power: c1(a.power + b.power), powerStep: a.powerStep + b.powerStep, strike: a.strike || b.strike,
  }
}
