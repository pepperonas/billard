import type { Table } from '../../../shared/sim/index.ts'
import { baulkX, newGame, type GameKind } from '../../../shared/game/index.ts'
import { recordShot, type Playback } from '../playback.ts'
import type { Demo } from '../params.ts'

/** Seconds the demo rests at its end before it plays again. */
export const PAUSE = 2.5

/**
 * The demo shot, recorded once (seed 1). Break: cue ball behind the head string (pool) or in the D (snooker), centred
 * hit at power 8 into the rack. Jump (pool): elevated cue (0.6) at power 6, 45° towards the near long cushion, the cue
 * ball leaves the table. Throws when it cannot be played (the page falls back to the sandbox).
 */
export function demoShot(demo: Demo, kind: GameKind, table: Table): Playback {
  const g = newGame(kind, 1, 0)
  if (demo === 'jump') {
    const r = recordShot(g, { shot: { dir: { x: 1, y: -1 }, power: 6, a: 0, b: 0, elev: 0.6 }, place: { x: -table.length / 4 - 0.05, y: 0 } })
    if (!r.playback || !r.result.ok || !r.result.events.some((e) => e.type === 'offTable')) throw new Error('demo jump: no ball left the table')
    return r.playback
  }
  const pool = kind === '8ball'
  const place = pool ? { x: -table.length / 4 - 0.05, y: -0.2 } : { x: baulkX(table) - 0.1, y: 0.06 }
  const apex = pool ? { x: table.length / 4, y: 0 } : { x: table.length / 4 + 2 * table.R, y: 0 }
  const dir = { x: apex.x - place.x, y: apex.y - place.y }
  const r = recordShot(g, { shot: { dir, power: 8, a: 0, b: 0, elev: 0.087 }, place })
  if (!r.playback) throw new Error('demo break rejected')
  return r.playback
}
