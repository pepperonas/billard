import { gameHash, type Game } from '../../../shared/game/index.ts'

/**
 * Whether the server's `server` replaces the local `local` (ruling R5): never an older position; the same position
 * only when it differs (the server decided otherwise — an auto decision, a refused move); a newer one always.
 */
export function shouldAdopt(local: Game, server: Game): boolean {
  if (server.shotNo < local.shotNo) return false
  if (server.shotNo === local.shotNo && gameHash(server) === gameHash(local)) return false
  return true
}

/**
 * The server state waiting for the next moment of rest. A state that comes while a stroke starts or plays is parked
 * here and taken when the table is at rest again — after the playback, and equally after a stroke that failed or was
 * refused (otherwise a parked state would never be applied and the client would drift).
 */
export class AdoptQueue {
  private next: Game | null = null

  /** Parks `g`; a newer (or equal) position replaces an older one waiting. */
  offer(g: Game): void {
    if (!this.next || g.shotNo >= this.next.shotNo) this.next = g
  }

  get pending(): boolean {
    return this.next !== null
  }

  /** The parked state if it should replace `local` (see shouldAdopt), else null; the queue is empty afterwards. */
  take(local: Game): Game | null {
    const g = this.next
    this.next = null
    return g && shouldAdopt(local, g) ? g : null
  }
}
