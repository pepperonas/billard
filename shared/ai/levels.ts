import type { AiLevel, LevelParams } from './types.ts'

/**
 * Tuned in step 6 / Task 5 (balance test `tests/ai/balance.test.ts`, think time `npm run ai:bench`).
 * Strength comes only from the execution noise and the search breadth/depth; every numeric field
 * is monotone across the levels. `budget` per game kind: a snooker simulation costs about three
 * 8-ball ones (measured 20.7 vs 7.0 ms in a Chromium worker on the M1), so level 3 gets a third of
 * the simulations there to stay within the think-time limit (median ≤ 1.5 s, max ≤ 4 s).
 *
 * Levels 1 and 2 are capped by the search split (`chooseShot`: `floor(budget / samples)` clean runs at most, then
 * `ceil(budget / 3 / samples)` finalists × `samples`) before they reach their nominal budget: at most 68 of 80 and 88
 * of 130 simulations in 8-ball, 25 of 30 and 30 of 45 in snooker. Level 0 uses its full budget; level 3's split leaves
 * 105 of 180 (35 of 60) and the lookahead spends the rest.
 */
export const LEVELS: Record<AiLevel, LevelParams> = {
  0: { angleSigma: 0.032, powerSigma: 0.22, spinSigma: 0.2, budget: { '8ball': 24, snooker: 10 }, samples: 1, position: 0, safety: false, lookahead: false },
  1: { angleSigma: 0.011, powerSigma: 0.11, spinSigma: 0.11, budget: { '8ball': 56, snooker: 20 }, samples: 2, position: 0.2, safety: true, lookahead: false },
  2: { angleSigma: 0.005, powerSigma: 0.055, spinSigma: 0.055, budget: { '8ball': 96, snooker: 32 }, samples: 3, position: 0.45, safety: true, lookahead: false },
  3: { angleSigma: 0.002, powerSigma: 0.03, spinSigma: 0.03, budget: { '8ball': 140, snooker: 48 }, samples: 4, position: 0.75, safety: true, lookahead: true },
}
