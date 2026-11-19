import type { Vec2 } from '../sim/types.ts'

export type Player = 0 | 1

/**
 * What happened in one shot, derived from the simulation events (see `factsFrom`).
 * Ball ids: 0 = cue ball, everything else = object balls.
 */
export type ShotFacts = {
  /** Object ball touched first by the cue ball (lowest id if several at the same `t`); null = none. */
  firstHit: number | null
  /** All object balls first touched at that same `t`, ascending (empty if no contact). */
  firstHitTie: number[]
  /** A cushion event at or after the first contact, or any ball potted (WPA). False without contact. */
  railAfterContact: boolean
  /** Number of distinct object balls that touched a cushion. */
  railBallsOnBreak: number
  /** Object balls potted (not the cue ball), by `t`, then id; `pocket` = index into `table.pockets`. */
  potted: { id: number; pocket: number }[]
  /** Object balls that left the table, ascending. */
  offTable: number[]
  /** The cue ball was potted or left the table. */
  cueGone: boolean
  /** The cue ball landed (`land` event) before it touched any ball. */
  cueLandedBeforeContact: boolean
}

export type Placement = { id: number; p: Vec2 }

export type FoulCode =
  | 'cueBallPotted'
  | 'cueBallOffTable'
  | 'noBallHit'
  | 'wrongBallFirst'
  | 'noRailAfterContact'
  | 'objectBallOffTable'
  | 'eightOnFoul'
  | 'eightWrongPocket'
  | 'eightEarly'
  | 'kitchenViolation'
  | 'colourPotted'
  | 'wrongColour'
  | 'jumpShot'
