import type { GameKind } from '../game/game.ts'
import type { Shot } from '../sim/cue.ts'
import type { Vec2 } from '../sim/types.ts'

/** 0 beginner, 1 amateur, 2 advanced, 3 pro. */
export type AiLevel = 0 | 1 | 2 | 3

/**
 * `angleSigma` radians (a perpendicular offset of the unit direction), `powerSigma` relative,
 * `spinSigma` absolute on `a`/`b`; `budget` simulations per decision and game kind (a
 * snooker simulation costs about three 8-ball ones: 22 balls instead of 16, longer runs), `samples` noisy runs per
 * candidate, `position` weight of the cue-ball position score, `safety`/`lookahead` switches.
 */
export type LevelParams = {
  angleSigma: number
  powerSigma: number
  spinSigma: number
  budget: Record<GameKind, number>
  samples: number
  position: number
  safety: boolean
  lookahead: boolean
}

/** `ease` 0–1 = geometric estimate of the pot (orders and prunes the candidates). */
export type Candidate = {
  kind: 'pot' | 'bank' | 'safety' | 'break'
  target: number | null
  pocket: number | null
  shot: Shot
  place?: Vec2
  call?: number
  nominate?: number
  ease: number
}
