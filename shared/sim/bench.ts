import { rng } from '../rng.ts'
import { makeTable } from './table.ts'
import { hashWorld } from './hash.ts'
import { rackPool, rackSnooker } from './racks.ts'
import { simulate } from './simulate.ts'
import { strikeCue } from './cue.ts'
import { respotCue } from './world.ts'
import type { World } from './world.ts'
import type { Ball } from './types.ts'

/** Random unit vector without trigonometry: rejection sampling in the unit disc. */
const randomDir = (r: () => number) => {
  for (;;) {
    const x = 2 * r() - 1
    const y = 2 * r() - 1
    const s = x * x + y * y
    if (s > 1e-6 && s <= 1) {
      const l = Math.sqrt(s)
      return { x: x / l, y: y / l }
    }
  }
}

type Tally = { events: number; kinds: Record<string, number> }

/**
 * One cue stroke per shot. rng draw order per shot (fixed): a, b, elev gate, elev, power,
 * then the direction (rejection sampling, a variable number of draws). a, b in [-0.6, 0.6];
 * elev uniform in [0, 0.3] with probability 0.9, else in [0.5, 0.9] (jumps); power in [0.3, 8].
 * A potted or off-table cue ball is respotted before the next shot. Object balls that left
 * stay gone; with fewer than 2 unpotted balls left the table is racked again (same rng for
 * pool, `rackSnooker` for snooker) so the session keeps producing contacts.
 * `kinds` counts events by type; `kinds.timedOut` counts shots that hit MAX_TIME (should be absent).
 */
const session = (w: World, r: () => number, shots: number, rerack: () => Ball[], tally: Tally) => {
  for (let s = 0; s < shots; s++) {
    if (w.balls.filter((b) => !b.potted).length < 2) w.balls = rerack()
    if (w.balls[0]!.potted) respotCue(w)
    const a = (2 * r() - 1) * 0.6
    const b = (2 * r() - 1) * 0.6
    const jump = r() >= 0.9
    const e = r()
    const elev = jump ? 0.5 + e * 0.4 : e * 0.3
    const power = 0.3 + r() * 7.7
    strikeCue(w, { dir: randomDir(r), power, a, b, elev })
    const res = simulate(w)
    tally.events += res.events.length
    for (const ev of res.events) tally.kinds[ev.type] = (tally.kinds[ev.type] ?? 0) + 1
    if (res.timedOut) tally.kinds.timedOut = (tally.kinds.timedOut ?? 0) + 1
  }
}

/** Deterministic random-shot scenario: `shots` on the pool table, `shots / 10` on snooker. Same result everywhere. */
export function runScenario(seed: number, shots: number): { hash: string; events: number; kinds: Record<string, number> } {
  const r = rng(seed)
  const tally: Tally = { events: 0, kinds: {} }
  const pool = makeTable('pool')
  const wp: World = { table: pool, balls: rackPool(pool, r) }
  session(wp, r, shots, () => rackPool(pool, r), tally)
  const snooker = makeTable('snooker')
  const ws: World = { table: snooker, balls: rackSnooker(snooker) }
  session(ws, r, Math.floor(shots / 10), () => rackSnooker(snooker), tally)
  return { hash: hashWorld(wp) + hashWorld(ws), events: tally.events, kinds: tally.kinds }
}
