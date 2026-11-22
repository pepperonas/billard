import type { Game, PlayInput, PlayResult } from '../../../shared/game/index.ts'
import { SyncRunner, type ShotRunner } from '../game/controller.ts'
import type { Snapshot } from '../playback.ts'
import { SyncTrainer, type TrainResult, type TrainRunner } from '../game/training.ts'
import { unpackSnaps, type FromWorker, type ToWorker, type TrainInput } from './protocol.ts'
import type { World } from '../../../shared/game/index.ts'

/** The part of a `Worker` the runner uses (a stub in tests). */
export interface WorkerLike {
  postMessage(msg: ToWorker): void
  terminate(): void
  onmessage: ((e: { data: FromWorker }) => void) | null
  onerror: ((e: unknown) => void) | null
}
/** Client-side hints (not rules notes): the runner fell back to the main thread. */
export type RunnerNote = 'workerFallback'
export const WORKER_TIMEOUT_MS = 5000

/** Main-thread cost of the last stroke in ms (debug): handing it to the worker, and taking the answer. */
export interface SimStats {
  mode: 'worker' | 'sync'
  sendMs: number
  receiveMs: number
  fallbacks: number
}

/**
 * Simulates in a worker so the release never blocks the page. Falls back to the main thread (`SyncRunner`, the same
 * code, the same result) when there is no worker, when it answers with an error, or when it does not answer within
 * `timeoutMs`; the late answer of a timed-out worker is ignored (its request id is no longer pending) and the
 * worker is replaced, so the next stroke tries the worker again. The game is never touched while the worker has it:
 * a failed attempt leaves the controller's game as it was, and the fallback simulates on it.
 */
export class WorkerRunner implements ShotRunner, TrainRunner {
  readonly stats: SimStats = { mode: 'worker', sendMs: 0, receiveMs: 0, fallbacks: 0 }
  private worker: WorkerLike | null = null
  private nextId = 1
  private readonly sync = new SyncRunner()
  private readonly syncTrain = new SyncTrainer()

  constructor(
    private readonly create: () => WorkerLike | null,
    private readonly onNote: (n: RunnerNote) => void = () => {},
    private readonly timeoutMs = WORKER_TIMEOUT_MS,
  ) {}

  /** Not reentrant (one request at a time; the controller's `busy` guard guarantees it). */
  async run(game: Game, input: PlayInput): Promise<{ result: PlayResult; snaps: Snapshot[]; game: Game }> {
    const w = this.ensure()
    if (!w) return this.fallback(game, input, false)
    let reply: FromWorker
    try {
      reply = await this.ask(w, { id: 0, game, input })
    } catch {
      // infrastructure failure (timeout, crash, postMessage failed): the worker is replaced, the stroke runs here
      this.drop(w)
      return this.fallback(game, input, true)
    }
    // a game-level error (what `play` threw in the worker, e.g. a simulation timeout) would throw here too: reject
    // like SyncRunner would, no second simulation, no note
    if ('error' in reply) throw new Error(reply.error)
    if (!('result' in reply)) throw new Error('worker answered a game stroke with a training answer')
    const t0 = performance.now()
    const snaps = unpackSnaps(reply.snaps)
    this.stats.receiveMs = performance.now() - t0
    this.stats.mode = 'worker'
    return { result: reply.result, snaps, game: reply.game }
  }

  /** A free training stroke in the worker, with the same fallback to the main thread as `run`. */
  async train(world: World, input: TrainInput): Promise<TrainResult> {
    const w = this.ensure()
    if (!w) return this.trainHere(world, input, false)
    let reply: FromWorker
    try {
      reply = await this.ask(w, { id: 0, train: world, input })
    } catch {
      this.drop(w)
      return this.trainHere(world, input, true)
    }
    if ('error' in reply) throw new Error(reply.error)
    if (!('trained' in reply)) throw new Error('worker answered a training stroke with a game answer')
    const t0 = performance.now()
    const snaps = unpackSnaps(reply.snaps)
    this.stats.receiveMs = performance.now() - t0
    this.stats.mode = 'worker'
    return { ...reply.trained, snaps }
  }

  private trainHere(world: World, input: TrainInput, note: boolean): Promise<TrainResult> {
    this.stats.mode = 'sync'
    this.stats.sendMs = 0
    if (note) {
      this.stats.fallbacks++
      this.onNote('workerFallback')
    }
    return this.syncTrain.train(world, input)
  }

  private ensure(): WorkerLike | null {
    if (this.worker) return this.worker
    try {
      this.worker = this.create()
    } catch {
      this.worker = null
    }
    const w = this.worker
    if (w) {
      // one handler per worker, dispatching answers by request id: a late answer, or an old request's timeout, never
      // touches a newer request
      w.onmessage = (e) => {
        const p = this.pending.get(e.data.id)
        if (!p || p.worker !== w) return // a late answer of a request that already timed out
        this.settle(e.data.id)
        p.resolve(e.data)
      }
      // permanent: a crash while idle drops the worker now, so the next stroke does not wait for the timeout
      w.onerror = () => this.drop(w, new Error('worker error'))
    }
    return w
  }

  /** Requests in flight: id → their worker, resolve, reject and timer. */
  private readonly pending = new Map<number, { worker: WorkerLike; resolve: (r: FromWorker) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>()

  private settle(id: number): void {
    const p = this.pending.get(id)
    if (!p) return
    clearTimeout(p.timer)
    this.pending.delete(id)
  }

  /** Terminates a worker; every request still waiting on it is rejected (each then falls back on its own). */
  private drop(w: WorkerLike, why: Error = new Error('worker dropped')): void {
    if (this.worker === w) this.worker = null
    for (const [id, p] of [...this.pending]) {
      if (p.worker !== w) continue
      this.settle(id)
      p.reject(why)
    }
    try {
      w.onmessage = null
      w.onerror = null
      w.terminate()
    } catch {
      /* already gone */
    }
  }

  private fallback(game: Game, input: PlayInput, note: boolean) {
    this.stats.mode = 'sync'
    this.stats.sendMs = 0
    if (note) {
      this.stats.fallbacks++
      this.onNote('workerFallback')
    }
    return this.sync.run(game, input)
  }

  /** Sends one request; resolves with the matching answer, rejects on a crash, a failed send or its own timeout. */
  private ask(w: WorkerLike, msg: ToWorker): Promise<FromWorker> {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.settle(id)
        reject(new Error('worker timeout'))
      }, this.timeoutMs)
      this.pending.set(id, { worker: w, resolve, reject, timer })
      const t0 = performance.now()
      try {
        w.postMessage({ ...msg, id })
      } catch (e) {
        this.settle(id)
        reject(e instanceof Error ? e : new Error(String(e)))
        return
      }
      this.stats.sendMs = performance.now() - t0
    })
  }
}
/** A real module worker; null where there is no `Worker`. */
export function browserWorker(): WorkerLike | null {
  if (typeof Worker === 'undefined') return null
  return new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike
}
