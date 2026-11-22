import { minElevation, needsCall, needsNomination, type EightOption, type Game, type PlayInput, type SnookerOption } from '../../../shared/game/index.ts'
import { ballsOn, withCue, type AiMove } from '../../../shared/ai/index.ts'
import type { Vec2 } from '../../../shared/sim/index.ts'
import { DEFAULT_ELEV } from '../input/aim.ts'
import { nominatable } from './controller.ts'
import { freeSpot } from './placement.ts'

/** Cue tip speed of the fallback stroke: medium. */
export const FALLBACK_POWER = 4
/** Directions round the cue ball tried when no ball can be aimed at. */
const ROUND = 16

/**
 * The computer's deterministic last resort (ruling R9), when its search gave no move twice or the table refused its
 * move twice: a decision takes the first option offered; a stroke is a medium-power centre hit at the ball on
 * nearest the cue ball — from the suggested free spot when the cue ball is in hand — with the call (the pocket
 * nearest that ball) and the nomination (that colour, else the first one allowed) the rules demand. Directions the cue
 * cannot reach (`minElevation` Infinity, ruling R10) are skipped: the next ball on by distance, then 16 directions
 * round the cue ball; the stroke carries the elevation the controls show (max(default, minimum)). Throws when there
 * is nothing to do (a decision without options, a cue ball in hand with no free spot, every direction blocked): the
 * turn then releases the position (R9).
 */
export function fallbackMove(g: Game): AiMove {
  const r = g.rules
  if (r.phase === 'decision') {
    const option = (r.options as (EightOption | SnookerOption)[])[0]
    if (option === undefined) throw new Error('a decision without options')
    return { kind: 'decide', option, sims: 0 }
  }
  const w = g.world
  let place: Vec2 | undefined
  let cue: Vec2
  if (r.ballInHand !== 'none') {
    const at = freeSpot(w, r.ballInHand)
    if (!at) throw new Error('no free spot for the cue ball')
    place = at
    cue = at
  } else cue = w.balls.find((b) => b.id === 0)!.p
  const dist = (id: number) => {
    const b = w.balls.find((x) => x.id === id)!
    return Math.hypot(b.p.x - cue.x, b.p.y - cue.y)
  }
  const on = ballsOn(g)
  const pool = on.length ? on : w.balls.filter((b) => b.id !== 0 && !b.potted).map((b) => b.id)
  const from = withCue(w, cue)
  // the first direction the cue reaches: the balls by distance, then round the cue ball
  const tries: { target: number | undefined; d: { x: number; y: number } }[] = [...pool].sort((a, b) => dist(a) - dist(b) || a - b).map((id) => {
    const p = w.balls.find((x) => x.id === id)!.p
    return { target: id, d: { x: p.x - cue.x, y: p.y - cue.y } }
  })
  for (let k = 0; k < ROUND; k++) tries.push({ target: undefined, d: { x: Math.cos((2 * Math.PI * k) / ROUND), y: Math.sin((2 * Math.PI * k) / ROUND) } })
  let pick: { target: number | undefined; dir: { x: number; y: number }; elev: number } | null = null
  for (const t of tries) {
    const l = Math.hypot(t.d.x, t.d.y)
    if (l < 1e-9) continue
    const dir = { x: t.d.x / l, y: t.d.y / l }
    const m = minElevation(from, 0, dir)
    if (m === Infinity) continue
    pick = { target: t.target, dir, elev: Math.max(DEFAULT_ELEV, m) }
    break
  }
  if (!pick) throw new Error('every direction of the cue is blocked')
  const target = pick.target
  const tb = target !== undefined ? w.balls.find((b) => b.id === target)!.p : null
  const input: PlayInput = { shot: { dir: pick.dir, power: FALLBACK_POWER, a: 0, b: 0, elev: pick.elev } }
  if (place) input.place = place
  // the call and the nomination are judged on the position after placing (the placement changes no ball on)
  if (needsCall(g)) {
    const pk = w.table.pockets
    const from = tb ?? cue
    input.call = pk.map((p, i) => [Math.hypot(p.c.x - from.x, p.c.y - from.y), i] as const).sort((a, b) => a[0] - b[0])[0]![1]
  }
  if (needsNomination(r)) {
    const allowed = nominatable(g)
    const id = target !== undefined && allowed.includes(target) ? target : allowed[0]
    if (id !== undefined) input.nominate = id
  }
  return { kind: 'shot', input, sims: 0 }
}
