import { recordSnaps } from '../playback.ts'
import { packSnaps, type FromWorker, type ToWorker } from './protocol.ts'

/**
 * One stroke on the received game (the clone advances in place; it goes back as the new game state). Pure, no
 * `self`: the worker only wires it to `onmessage`, and tests call it directly. Never throws: a simulation timeout
 * or any other failure answers `{ id, error }`.
 */
export function handle(msg: ToWorker): FromWorker {
  try {
    const { result, snaps } = recordSnaps(msg.game, msg.input)
    return { id: msg.id, result, snaps: packSnaps(snaps), game: msg.game }
  } catch (e) {
    return { id: msg.id, error: e instanceof Error ? e.message : String(e) }
  }
}
