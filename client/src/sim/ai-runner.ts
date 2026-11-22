import type { Game } from '../../../shared/game/index.ts'
import type { AiLevel, AiMove } from '../../../shared/ai/index.ts'
import { handleAi } from './ai-handle.ts'
import type { FromAi, ToAi } from './protocol.ts'

/** The part of a `Worker` the computer's runner uses (a stub in tests). */
export interface AiWorkerLike {
  postMessage(msg: ToAi): void
  terminate(): void
  onmessage: ((e: { data: FromAi }) => void) | null
  onerror: ((e: unknown) => void) | null
}

type Pending = { msg: ToAi; resolve: (m: AiMove | null) => void; reject: (e: Error) => void }

/**
 * The computer's search in a worker of its own (the stroke worker stays free). One worker, one handler dispatching
 * answers by request id. `cancel()` resolves every pending request to `null` (dropped) and terminates the worker, so
 * a search nobody waits for stops at once; the next request makes a new one. Without a worker, or when it crashes,
 * the search runs on the main thread (the same code, the same move), after the current frame. A worker that failed
 * (it could not be made, or it raised an error — e.g. its module did not load) is not made again: every later search
 * runs on the main thread, and `onNote('aiFallback')` tells the player once.
 */
export class AiRunner {
  private worker: AiWorkerLike | null = null
  private nextId = 1
  private readonly pending = new Map<number, Pending>()
  /** The worker failed once: no new one, the main thread from now on. */
  private broken = false

  constructor(
    private readonly create: () => AiWorkerLike | null,
    private readonly onNote: (n: 'aiFallback') => void = () => {},
  ) {}

  /** Searches run on the main thread now (a worker failed). */
  get fallen(): boolean {
    return this.broken
  }

  think(game: Game, level: AiLevel, seed: number): Promise<AiMove | null> {
    const msg: ToAi = { id: this.nextId++, game, level, seed }
    return new Promise((resolve, reject) => {
      this.pending.set(msg.id, { msg, resolve, reject })
      const w = this.ensure()
      if (!w) return this.here(msg.id)
      try {
        w.postMessage(msg)
      } catch {
        this.here(msg.id)
      }
    })
  }

  /** Every pending request resolves to null; a running search is stopped (the worker is terminated). */
  cancel(): void {
    const all = [...this.pending.values()]
    this.pending.clear()
    if (all.length && this.worker) this.kill(this.worker)
    for (const p of all) p.resolve(null)
  }

  dispose(): void {
    this.cancel()
    if (this.worker) this.kill(this.worker)
  }

  /** Requests in flight (debug, tests). */
  get busy(): number {
    return this.pending.size
  }

  private ensure(): AiWorkerLike | null {
    if (this.worker) return this.worker
    if (this.broken) return null
    try {
      this.worker = this.create()
    } catch {
      this.worker = null
    }
    // no worker (none in this environment, or creating one threw): a failed create, the main thread from now on
    if (!this.worker) {
      this.breaks()
      return null
    }
    const w = this.worker
    {
      w.onmessage = (e) => {
        if (w !== this.worker) return
        const p = this.pending.get(e.data.id)
        if (!p) return // cancelled
        this.pending.delete(e.data.id)
        if ('move' in e.data) p.resolve(e.data.move)
        else p.reject(new Error(e.data.error))
      }
      // a crash: the worker is dropped, its requests are answered on the main thread
      w.onerror = () => {
        if (w !== this.worker) return
        this.kill(w)
        this.breaks()
        for (const id of [...this.pending.keys()]) this.here(id)
      }
    }
    return w
  }

  /** Called only while not yet broken (a failed `create`, or an error of the live worker): the note comes once. */
  private breaks(): void {
    this.broken = true
    this.onNote('aiFallback')
  }

  private kill(w: AiWorkerLike): void {
    if (this.worker === w) this.worker = null
    try {
      w.onmessage = null
      w.onerror = null
      w.terminate()
    } catch {
      /* already gone */
    }
  }

  /** Answers request `id` on the main thread, after the current frame (unless it was cancelled meanwhile). */
  private here(id: number): void {
    setTimeout(() => {
      const p = this.pending.get(id)
      if (!p) return
      this.pending.delete(id)
      const r = handleAi(p.msg)
      if ('move' in r) p.resolve(r.move)
      else p.reject(new Error(r.error))
    }, 0)
  }
}

/** A real module worker for the computer's search; null where there is no `Worker`. */
export function browserAiWorker(): AiWorkerLike | null {
  if (typeof Worker === 'undefined') return null
  return new Worker(new URL('./ai-worker.ts', import.meta.url), { type: 'module' }) as unknown as AiWorkerLike
}
