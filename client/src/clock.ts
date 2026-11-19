/** Longest simulated step per frame (s): a background tab must not resume with a huge dt. */
export const MAX_DT = 0.1

export type Clock = { last: number | null }

/** Advances the clock to `nowMs` and returns the capped step in seconds (0 on the first call). */
export function advance(clock: Clock, nowMs: number): number {
  const dt = clock.last === null ? 0 : Math.min((nowMs - clock.last) / 1000, MAX_DT)
  clock.last = nowMs
  return Math.max(0, dt)
}
