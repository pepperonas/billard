import type { PotEntry } from '../../../shared/game/index.ts'
import type { PotLog } from './tray.ts'

/**
 * The ids that lie in the ball return now: every potted id in the order the log names them (by `shotNo`, then the
 * order within the stroke; an id named twice counts where it is named last), then potted ids the log does not know in ascending order. Ids no longer potted are left out.
 */
export function returnOrder(log: PotLog | readonly PotEntry[], potted: ReadonlySet<number>): number[] {
  const entries: readonly PotEntry[] = Array.isArray(log) ? log : (log as PotLog).strokes
  const out: number[] = []
  for (const e of [...entries].sort((a, b) => a.shotNo - b.shotNo)) {
    // a ball potted again (the cue ball after a scratch, placed and potted later) sits where it fell LAST
    for (const id of e.ids) {
      if (!potted.has(id)) continue
      const k = out.indexOf(id)
      if (k >= 0) out.splice(k, 1)
      out.push(id)
    }
  }
  const rest = [...potted].filter((id) => !out.includes(id)).sort((a, b) => a - b)
  return [...out, ...rest]
}
