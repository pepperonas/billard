import type { Player } from '../rules/types.ts'
import type { SimEvent } from '../sim/simulate.ts'

/**
 * One stroke that potted balls, as the trays need it: the stroke number before it (`Game.shotNo`), who shot, the object
 * balls that went down (in order, once each) and whether the stroke was a foul (a snooker ball potted on a foul scores
 * nothing). The server keeps the frame's list (`start` / `state` carry it); the client keys its log by `shotNo`.
 */
export type PotEntry = { shotNo: number; shooter: Player; ids: number[]; foul: boolean }

/**
 * The most strokes a pots list keeps (the client's `PotLog` and the server's room list alike): older ones are dropped.
 * A frame never comes near it; it bounds memory and the size of `start` / `state` against a frame that never ends.
 */
export const POTS_MAX = 400

/** Drops the oldest entries beyond POTS_MAX, in place. */
export function trimPots<T>(list: T[]): void {
  if (list.length > POTS_MAX) list.splice(0, list.length - POTS_MAX)
}

/** Decisions that rack anew: what was potted before belongs to nobody any more (the trays start afresh). */
export const RERACK_OPTIONS: readonly string[] = ['reRack', 'reBreakSelf', 'reBreakOpponent']

/** The object balls pocketed in a stroke, in the order they went down, once each (not the cue ball, not off the table). */
export function potsOf(events: readonly SimEvent[]): number[] {
  const out: number[] = []
  for (const e of events) if (e.type === 'pocket' && e.a !== 0 && !out.includes(e.a)) out.push(e.a)
  return out
}
