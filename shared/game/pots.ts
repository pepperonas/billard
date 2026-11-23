import type { Player } from '../rules/types.ts'
import type { SimEvent } from '../sim/simulate.ts'

/**
 * One stroke that potted balls, as the trays need it: the stroke number before it (`Game.shotNo`), who shot, the object
 * balls that went down (in order, once each) and whether the stroke was a foul (a snooker ball potted on a foul scores
 * nothing). The server keeps the frame's list (`start` / `state` carry it); the client keys its log by `shotNo`.
 */
export type PotEntry = { shotNo: number; shooter: Player; ids: number[]; foul: boolean }

/** Decisions that rack anew: what was potted before belongs to nobody any more (the trays start afresh). */
export const RERACK_OPTIONS: readonly string[] = ['reRack', 'reBreakSelf', 'reBreakOpponent']

/** The object balls pocketed in a stroke, in the order they went down, once each (not the cue ball, not off the table). */
export function potsOf(events: readonly SimEvent[]): number[] {
  const out: number[] = []
  for (const e of events) if (e.type === 'pocket' && e.a !== 0 && !out.includes(e.a)) out.push(e.a)
  return out
}
