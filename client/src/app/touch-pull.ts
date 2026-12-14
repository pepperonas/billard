import { CANCEL_PULL, PULL_MAX } from '../input/aim.ts'

/** What releasing the Android cue bar does (pure; the session carries it out). */
export type TouchRelease = { kind: 'cancel' } | { kind: 'deepest' } | { kind: 'at'; pull: number }

/** Float slack for the bar's smallest ratio, CANCEL_PULL / PULL_MAX, which reaches us rounded. */
const RATIO_SLACK = 1e-6

/**
 * Releasing a touch pull. With a ratio (the cue bar): strike with that pull, as the bar shows it — under the engine's
 * minimum it cancels, the bar's own smallest ratio is lifted onto the minimum. Without (the browser rail): the deepest
 * pull, as before. A player who may not aim (the turn moved on) only cancels.
 */
export function touchRelease(canAim: boolean, ratio?: number): TouchRelease {
  if (!canAim) return { kind: 'cancel' }
  if (ratio === undefined) return { kind: 'deepest' }
  const r = Math.min(1, Math.max(0, ratio))
  if (r < CANCEL_PULL / PULL_MAX - RATIO_SLACK) return { kind: 'cancel' }
  return { kind: 'at', pull: Math.max(CANCEL_PULL, r * PULL_MAX) }
}

/** The fine wheel may turn the aim only for the person on turn, aiming, with no pull in hand. */
export function mayTurn(s: { interactive: boolean; canAim: boolean; touchLocked: boolean }): boolean {
  return s.interactive && s.canAim && !s.touchLocked
}
