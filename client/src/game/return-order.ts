import type { PotEntry, SimEvent } from '../../../shared/game/index.ts'
import type { PotLog } from './tray.ts'

/**
 * What a stroke did to the ball return (client only; the shared `PotEntry` stays as the server keeps it): `drop` = every
 * ball pocketed, the cue ball included, in the order they went down, once each; `off` = the balls that left the table
 * (they never reach the return: on a coin-op table such a ball is put back by hand or is out of play).
 */
export type ReturnFacts = { drop: number[]; off: number[] }

export function returnFacts(events: readonly SimEvent[]): ReturnFacts {
  const drop: number[] = []
  const off: number[] = []
  for (const e of events) {
    if (e.type === 'pocket' && !drop.includes(e.a)) drop.push(e.a)
    else if (e.type === 'offTable' && !off.includes(e.a)) off.push(e.a)
  }
  return { drop, off }
}

/** A logged stroke as the return reads it: `drop`/`off` when the page saw the stroke, else only the server's `ids`. */
export type ReturnStroke = PotEntry & Partial<ReturnFacts>

/**
 * The ids that lie in the ball return now: every potted id in the order the log names them (by `shotNo`, then the
 * order within the stroke — `drop`, which knows the cue ball, where the page saw the stroke, else the server's `ids`; an
 * id named twice counts where it is named last). A ball whose last word in the log is that it left the table is not in
 * the return. Potted ids the log does not know at all (a log that does not reach back: a reload, a resync) follow in
 * ascending order. Ids no longer potted are left out.
 */
export function returnOrder(log: PotLog | readonly ReturnStroke[], potted: ReadonlySet<number>): number[] {
  const entries: readonly ReturnStroke[] = Array.isArray(log) ? log : (log as PotLog).strokes
  const order: number[] = []
  const gone = new Set<number>()
  const sorted = [...entries].sort((a, b) => a.shotNo - b.shotNo)
  for (const e of sorted) {
    // within one stroke a ball is pocketed or leaves the table, never both: the order of the two lists does not matter
    for (const id of e.off ?? []) {
      const k = order.indexOf(id)
      if (k >= 0) order.splice(k, 1)
      gone.add(id)
    }
    for (const id of e.drop ?? e.ids) {
      const k = order.indexOf(id)
      if (k >= 0) order.splice(k, 1)
      gone.delete(id)
      order.push(id)
    }
  }
  const out = order.filter((id) => potted.has(id))
  const rest = [...potted].filter((id) => !order.includes(id) && !gone.has(id)).sort((a, b) => a - b)
  return [...out, ...rest]
}
