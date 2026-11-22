import { aiMove } from '../../../shared/ai/index.ts'
import type { FromAi, ToAi } from './protocol.ts'

/** The computer's move for one request. Pure (no `self`); never throws: a failure answers `{ id, error }`. */
export function handleAi(msg: ToAi): FromAi {
  try {
    return { id: msg.id, move: aiMove(msg.game, msg.level, msg.seed) }
  } catch (e) {
    return { id: msg.id, error: e instanceof Error ? e.message : String(e) }
  }
}
