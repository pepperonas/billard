import type { AiLevel, LevelParams } from './types.ts'

/** Start values (tuned in Task 5). */
export const LEVELS: Record<AiLevel, LevelParams> = {
  0: { angleSigma: 0.02, powerSigma: 0.15, spinSigma: 0.15, budget: 40, samples: 1, position: 0, safety: false, lookahead: false },
  1: { angleSigma: 0.008, powerSigma: 0.08, spinSigma: 0.08, budget: 120, samples: 2, position: 0.3, safety: true, lookahead: false },
  2: { angleSigma: 0.003, powerSigma: 0.04, spinSigma: 0.04, budget: 240, samples: 3, position: 0.6, safety: true, lookahead: false },
  3: { angleSigma: 0.0012, powerSigma: 0.02, spinSigma: 0.02, budget: 400, samples: 4, position: 1, safety: true, lookahead: true },
}
