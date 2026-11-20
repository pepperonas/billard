import {
  decide,
  inD,
  inKitchen,
  needsCall,
  needsNomination,
  newGame,
  placementFree,
  type DecideResult,
  type EightOption,
  type Game,
  type GameKind,
  type PlayInput,
  type PlayResult,
  type SnookerOption,
} from '../../../shared/game/index.ts'
import type { Vec2 } from '../../../shared/sim/index.ts'
import { Playback, recordSnaps, type Snapshot } from '../playback.ts'

/**
 * What the table waits for. Derived from the rules state, in this order: `over` (the game is finished), `running`
 * (a stroke is being simulated or played back), `decide` (a decision after a foul / the break is open), `place`
 * (ball in hand and the cue ball not placed yet), `call` (8-ball: the 8 is on, a pocket must be called),
 * `nominate` (snooker: a colour is on, it must be nominated), else `aim`. The call and the nomination travel with
 * the stroke (`PlayInput`); the phase only says that they are due.
 */
export type ShotPhase = 'aim' | 'place' | 'call' | 'nominate' | 'decide' | 'running' | 'over'

/**
 * The client's own rejections on top of the game layer's reasons. Client-only — they never come from `shared`, a
 * server never sees them:
 * - `busy`: a stroke (or decision) while one is running (a double click, a key held during the playback);
 * - `failed`: the runner answered, but its answer could not be played back (no snapshots); the controller is back at
 *   rest. A runner that throws instead rejects the promise.
 */
export type ClientReason = 'busy' | 'failed'
export type StrikeResult = PlayResult | { ok: false; reason: ClientReason }
export type ControllerDecideResult = DecideResult | { ok: false; reason: 'busy' }

/** Simulates one stroke. `game` is the controller's; the runner may return the same object or a new one. */
export interface ShotRunner {
  run(game: Game, input: PlayInput): Promise<{ result: PlayResult; snaps: Snapshot[]; game: Game }>
}

/** Simulates on the main thread (the old `recordShot`); the game advances in place. A worker runner follows in task 2. */
export class SyncRunner implements ShotRunner {
  run(game: Game, input: PlayInput): Promise<{ result: PlayResult; snaps: Snapshot[]; game: Game }> {
    try {
      const { result, snaps } = recordSnaps(game, input)
      return Promise.resolve({ result, snaps, game })
    } catch (e) {
      return Promise.reject(e)
    }
  }
}

const CUE = 0

/**
 * One game at the table and its strokes. Owns the game, the running stroke's playback and the cue ball placed
 * for ball in hand; the frame loop asks it for the picture (`snapshot`) and tells it when the playback is over
 * (`finish`). Never strikes twice: a second `strike` before `finish` is refused as `busy`.
 */
export class ShotController {
  game: Game
  private pb: Playback | null = null
  private running = false
  private placed: Vec2 | null = null
  private rest: Snapshot | null = null
  private readonly listeners = new Set<() => void>()

  constructor(
    kind: GameKind,
    seed: number,
    private readonly runner: ShotRunner,
  ) {
    this.game = newGame(kind, seed, 0)
  }

  get phase(): ShotPhase {
    const g = this.game
    const r = g.rules
    if (r.phase === 'over') return 'over'
    if (this.running) return 'running'
    if (r.phase === 'decision') return 'decide'
    if (r.ballInHand !== 'none' && !this.placed) return 'place'
    if (needsCall(g)) return 'call'
    if (needsNomination(r)) return 'nominate'
    return 'aim'
  }

  /** The running (or just finished, until `finish`) stroke's playback. */
  get playback(): Playback | null {
    return this.pb
  }

  /** Where the cue ball was placed for ball in hand (pass it as `place` with the stroke), or null. */
  get placement(): Vec2 | null {
    return this.placed ? { ...this.placed } : null
  }

  /**
   * The balls at time t of the stroke's playback; at rest the game's position (the placed cue ball shown). At rest
   * the ball list is shared between calls (cached until the game or the placement changes) and frozen: read-only.
   */
  snapshot(t: number): Snapshot {
    if (this.pb) return this.pb.sample(t)
    this.rest ??= this.restSnapshot()
    return { t, balls: this.rest.balls }
  }

  /**
   * Plays a stroke. Refused (`busy`) while another one runs, before anything else; otherwise the game layer's
   * result. On success the controller stays `running` until `finish`. A runner that throws (simulation timeout)
   * rejects the promise with the controller back at rest and the game unchanged by the stroke.
   */
  async strike(input: PlayInput): Promise<StrikeResult> {
    if (this.running) return { ok: false, reason: 'busy' }
    this.running = true
    this.emit()
    let out: Awaited<ReturnType<ShotRunner['run']>>
    try {
      out = await this.runner.run(this.game, input)
    } catch (e) {
      this.toRest()
      throw e
    }
    if (!out.result.ok) {
      this.toRest()
      return out.result
    }
    // build everything first, commit after: a bad answer must not leave a half-adopted stroke or `running` stuck.
    // (The SyncRunner advances the game in place, so for it the game has already moved on; a worker runner's
    // game is only adopted here.)
    let pb: Playback
    try {
      pb = new Playback(out.snaps, out.result.events)
    } catch (e) {
      console.error('stroke could not be played back', e)
      this.toRest()
      return { ok: false, reason: 'failed' }
    }
    this.game = out.game
    this.placed = null
    this.rest = null
    this.pb = pb
    this.emit()
    return out.result
  }

  private toRest(): void {
    this.running = false
    this.emit()
  }

  /** The playback is over: back to the rules' phase, the balls at rest. */
  finish(): void {
    if (!this.running) return
    this.running = false
    this.pb = null
    this.rest = null
    this.emit()
  }

  /** Applies a decision; refused as `busy` (client reason) while a stroke runs. */
  decide(o: EightOption | SnookerOption): ControllerDecideResult {
    if (this.running) return { ok: false, reason: 'busy' }
    const r = decide(this.game, o)
    if (r.ok) {
      this.placed = null
      this.rest = null
      this.emit()
    }
    return r
  }

  /** Places the cue ball for ball in hand where the rules allow it (zone and a free spot); false otherwise. */
  placeCue(p: Vec2): boolean {
    const g = this.game
    const zone = g.rules.ballInHand
    if (this.running || zone === 'none' || g.rules.phase === 'over' || g.rules.phase === 'decision') return false
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return false
    const t = g.world.table
    if (zone === 'kitchen' && !inKitchen(t, p)) return false
    if (zone === 'd' && !inD(t, p)) return false
    if (!placementFree(g.world, CUE, p)) return false
    this.placed = { x: p.x, y: p.y }
    this.rest = null
    this.emit()
    return true
  }

  /** A new game of the same kind (after the end, or after a stroke that could not be simulated). */
  reset(seed: number): void {
    this.game = newGame(this.game.kind, seed, 0)
    this.running = false
    this.pb = null
    this.placed = null
    this.rest = null
    this.emit()
  }

  /** Called on every change of the game, the phase or the placement; returns the unsubscribe function. */
  onChange(cb: () => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  /** A listener that throws is reported and skipped: the controller's state is already committed, the others still run. */
  private emit(): void {
    for (const cb of [...this.listeners])
      try {
        cb()
      } catch (e) {
        console.error('ShotController listener failed', e)
      }
  }

  private restSnapshot(): Snapshot {
    const p = this.game.rules.ballInHand !== 'none' ? this.placed : null
    const balls = this.game.world.balls.map((b) => {
      const at = b.id === CUE && p ? p : b.p
      return Object.freeze({ id: b.id, x: at.x, y: at.y, z: b.z, wx: 0, wy: 0, wz: 0, potted: b.id === CUE && p ? false : b.potted, out: false })
    })
    return { t: 0, balls: Object.freeze(balls) as Snapshot['balls'] }
  }
}
