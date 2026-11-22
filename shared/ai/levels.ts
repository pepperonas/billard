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
  0: { angleSigma: 0.02, powerSigma: 0.15, spinSigma: 0.15, budget: { '8ball': 40, snooker: 15 }, samples: 1, position: 0, safety: false, lookahead: false },
  1: { angleSigma: 0.008, powerSigma: 0.08, spinSigma: 0.08, budget: { '8ball': 80, snooker: 30 }, samples: 2, position: 0.3, safety: true, lookahead: false },
  2: { angleSigma: 0.003, powerSigma: 0.04, spinSigma: 0.04, budget: { '8ball': 130, snooker: 45 }, samples: 3, position: 0.6, safety: true, lookahead: false },
  3: { angleSigma: 0.0006, powerSigma: 0.02, spinSigma: 0.02, budget: { '8ball': 180, snooker: 60 }, samples: 4, position: 1, safety: true, lookahead: true },
}
