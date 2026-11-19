import { rng } from '../rng.ts'
import { makeTable } from './table.ts'
import { hashWorld } from './hash.ts'
import { rackPool, rackSnooker } from './racks.ts'
import { simulate } from './simulate.ts'
import { respotCue, strike } from './world.ts'
import type { World } from './world.ts'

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

const session = (w: World, r: () => number, shots: number) => {
  let events = 0
  for (let s = 0; s < shots; s++) {
    if (w.balls[0]!.potted) respotCue(w)
    const dir = randomDir(r)
    strike(w, dir, 0.5 + r() * 9.5)
    events += simulate(w).events.length
  }
  return events
}

/** Deterministic random-shot scenario: `shots` on the pool table, `shots / 10` on snooker. Same result everywhere. */
export function runScenario(seed: number, shots: number): { hash: string; events: number } {
  const r = rng(seed)
  const pool = makeTable('pool')
  const wp: World = { table: pool, balls: rackPool(pool, r) }
  const ep = session(wp, r, shots)
  const snooker = makeTable('snooker')
  const ws: World = { table: snooker, balls: rackSnooker(snooker) }
  const es = session(ws, r, Math.floor(shots / 10))
  return { hash: hashWorld(wp) + hashWorld(ws), events: ep + es }
}
