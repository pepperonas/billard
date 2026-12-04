import { copyWorld, newGame, potsOf, rackPool, rackSnooker, rng, type Game, type GameKind, type PlayInput, type SimEvent, type World } from '../../../shared/game/index.ts'
import { makeTable, type Vec2 } from '../../../shared/sim/index.ts'
import { Playback, recordTraining, type Snapshot } from '../playback.ts'
import type { TrainInput } from '../sim/protocol.ts'
import { freeSpot, placeOk, restBalls } from './placement.ts'
import { lastShotOf, SETTLE_AFTER, type LastShot, type StrikeResult } from './controller.ts'
import { returnFacts } from './return-order.ts'
import type { PotStroke } from './tray.ts'

/** What a training stroke gives back: the world after it, the world just before it (cue ball placed), events, snapshots. */
export type TrainResult = { world: World; before: World; events: SimEvent[]; snaps: Snapshot[] }

/** Simulates a free training stroke (the worker runner, or the main thread). */
export interface TrainRunner {
  train(world: World, input: TrainInput): Promise<TrainResult>
}

/** On the main thread: the same code as the worker (`recordTraining`). Rejects on a simulation timeout. */
export class SyncTrainer implements TrainRunner {
  train(world: World, input: TrainInput): Promise<TrainResult> {
    try {
      return Promise.resolve(recordTraining(world, input))
    } catch (e) {
      return Promise.reject(e)
    }
  }
}

/** Training phases: the cue ball is off the table (`place`, anywhere), a stroke runs, or the cue is aimed. */
export type TrainingPhase = 'place' | 'running' | 'aim'

const CUE = 0
/** Undo steps kept (each a world: a few kB). */
export const UNDO_DEPTH = 50

/**
 * Training: free strokes without rules on one table. The same surface as the `ShotController` where the session
 * uses it (`game`, `phase`, `playback`, `placement`, `snapshot`, `strike`, `finish`, `placeCue`, `onChange`), so aiming,
 * the cue and the playback work unchanged. Rules play no part: `game.rules` stays the opening state and is never
 * read for a stroke; `game.world` is the table. A cue ball that went down is placed anywhere free (`place`). `undo`
 * restores the position before the last stroke or move, `rerack` racks anew, `moveBall` puts any ball elsewhere.
 */
export class TrainingController {
  game: Game
  private pb: Playback | null = null
  private running = false
  private placed: Vec2 | null = null
  private rest: Snapshot | null = null
  private readonly history: World[] = []
  /** The pots list at each undo step (alongside `history`): undo and re-rack take the ball return back with the table. */
  private readonly potHistory: PotStroke[][] = []
  private potList: PotStroke[] = []
  /** Strokes since the controller was made (never reused, unlike `game.shotNo`, which undo does not wind back). */
  private strokes = 0
  private racks = 0
  private last: LastShot | null = null
  private readonly listeners = new Set<() => void>()

  constructor(
    kind: GameKind,
    private readonly seed: number,
    private readonly runner: TrainRunner,
    private worn = false,
  ) {
    this.game = newGame(kind, seed, 0, { worn })
    this.racked()
  }

  setWorn(next: boolean): void {
    this.worn = next
    const kind = this.game.kind === '8ball' ? 'pool' : 'snooker'
    this.game = { ...this.game, world: { ...this.game.world, table: makeTable(kind, next) } }
  }

  /** Restores a saved training table position (page refresh). */
  adopt(game: Game, pots?: readonly PotStroke[]): void {
    this.pb = null
    this.running = false
    this.placed = null
    this.last = null
    this.history.length = 0
    this.potHistory.length = 0
    this.game = { ...game, world: copyWorld(game.world) }
    this.potList = pots ? pots.map((p) => ({ ...p, ids: [...p.ids] })) : []
    this.rest = null
    this.emit()
  }

  get phase(): TrainingPhase {
    if (this.running) return 'running'
    if (this.cueGone() && !this.placed) return 'place'
    return 'aim'
  }

  get playback(): Playback | null {
    return this.pb
  }

  get placement(): Vec2 | null {
    return this.placed ? { ...this.placed } : null
  }

  /** Training has no ball-in-hand zone: a cue ball off the table goes anywhere free. */
  get zone(): 'anywhere' | null {
    return this.cueGone() ? 'anywhere' : null
  }

  /** What each stroke potted, in order (the ball return's order); follows the table through undo and re-rack. */
  get pots(): readonly PotStroke[] {
    return this.potList
  }

  /** Undo steps available. */
  get undoable(): number {
    return this.history.length
  }

  /** The last stroke for the replay; cleared when the position changes by hand (undo, re-rack, a moved ball). */
  get lastShot(): LastShot | null {
    return this.last
  }

  /** The running stroke's playback has ended at playback time `t` (see `ShotController.ended`). */
  ended(t: number): boolean {
    return this.pb !== null && t >= this.pb.duration + SETTLE_AFTER
  }

  snapshot(t: number): Snapshot {
    if (this.pb) return this.pb.sample(t)
    this.rest ??= this.restSnapshot()
    return { t, balls: this.rest.balls }
  }

  /** A stroke's input: the shot and the placed cue ball (if it was off the table). */
  inputFor(shot: PlayInput['shot']): PlayInput {
    return this.placed ? { shot, place: { ...this.placed } } : { shot }
  }

  /** Plays a free stroke; `busy` while one runs, `placementRequired` with the cue ball off the table and not placed. */
  async strike(input: PlayInput): Promise<StrikeResult> {
    if (this.running) return { ok: false, reason: 'busy' }
    if (this.cueGone() && !input.place) return { ok: false, reason: 'placementRequired' }
    this.running = true
    this.emit()
    let out: TrainResult
    try {
      out = await this.runner.train(this.game.world, { shot: input.shot, place: input.place })
    } catch (e) {
      this.running = false
      this.emit()
      throw e
    }
    let pb: Playback
    try {
      pb = new Playback(out.snaps, out.events)
    } catch (e) {
      console.error('training stroke could not be played back', e)
      this.running = false
      this.emit()
      return { ok: false, reason: 'failed' }
    }
    this.remember(out.before)
    const ids = potsOf(out.events)
    const facts = returnFacts(out.events)
    if (facts.drop.length || facts.off.length) this.potList = [...this.potList, { shotNo: this.strokes, shooter: 0, ids, foul: false, ...facts }]
    this.strokes++
    this.game.world = out.world
    this.game.shotNo++
    this.placed = null
    this.rest = null
    this.pb = pb
    this.last = lastShotOf(pb, out.events, out.world)
    this.emit()
    return { ok: true, events: out.events, verdict: { state: this.game.rules, foul: null, continues: true, placements: [], notes: [] } } as StrikeResult
  }

  finish(): void {
    if (!this.running) return
    this.running = false
    this.pb = null
    this.rest = null
    this.emit()
  }

  /** Places the cue ball that went down (anywhere free on the cloth); false otherwise. */
  placeCue(p: Vec2): boolean {
    if (this.running || !this.cueGone() || !placeOk(this.game.world, 'anywhere', p)) return false
    this.placed = { x: p.x, y: p.y }
    this.rest = null
    this.emit()
    return true
  }

  unplace(): boolean {
    if (this.running || !this.placed) return false
    this.placed = null
    this.rest = null
    this.emit()
    return true
  }

  /**
   * Puts ball `id` (on the table, or the cue ball wherever it is) at `p` if the spot is on the cloth and free; the old
   * position goes onto the undo stack. False (nothing changes) for a bad spot, a running stroke or a pocketed object ball.
   */
  moveBall(id: number, p: Vec2): boolean {
    if (this.running) return false
    const w = this.game.world
    const b = w.balls.find((x) => x.id === id)
    if (!b || (b.potted && id !== CUE)) return false
    if (!placeOk(w, 'anywhere', p, id)) return false
    this.remember(copyWorld(w))
    this.last = null
    const next = copyWorld(w)
    const nb = next.balls.find((x) => x.id === id)!
    Object.assign(nb, { p: { x: p.x, y: p.y }, v: { x: 0, y: 0 }, w: { x: 0, y: 0, z: 0 }, z: 0, vz: 0, potted: false })
    this.game.world = next
    if (id === CUE) this.placed = null
    this.rest = null
    this.emit()
    return true
  }

  /** Back to the position before the last stroke or move; false when there is nothing to undo (or a stroke runs). */
  undo(): boolean {
    if (this.running) return false
    const w = this.history.pop()
    if (!w) return false
    this.potList = this.potHistory.pop() ?? []
    this.last = null
    this.game.world = w
    this.placed = null
    this.rest = null
    this.emit()
    return true
  }

  /** A fresh rack (the cue ball where a break starts); the old position can be undone. */
  rerack(): void {
    if (this.running) return
    this.remember(copyWorld(this.game.world))
    this.last = null
    this.racks++
    this.potList = []
    const t = this.game.world.table
    this.game.world = { table: t, balls: this.game.kind === '8ball' ? rackPool(t, rng((this.seed + this.racks) >>> 0)) : rackSnooker(t) }
    this.racked()
    this.emit()
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  /** The cue ball of a fresh rack lies at the zone's natural spot (kitchen / D), on the table, ready to aim. */
  private racked(): void {
    const w = this.game.world
    const zone = this.game.kind === '8ball' ? 'kitchen' : 'd'
    const cue = w.balls.find((b) => b.id === CUE)!
    cue.potted = true // take it off so the suggestion is computed without it
    const p = freeSpot(w, zone) ?? { x: -w.table.length / 4, y: 0 }
    Object.assign(cue, { p, v: { x: 0, y: 0 }, w: { x: 0, y: 0, z: 0 }, z: 0, vz: 0, potted: false })
    this.placed = null
    this.rest = null
  }

  private remember(w: World): void {
    this.history.push(w)
    this.potHistory.push(this.potList)
    if (this.history.length > UNDO_DEPTH) {
      this.history.shift()
      this.potHistory.shift()
    }
  }

  private cueGone(): boolean {
    return this.game.world.balls.find((b) => b.id === CUE)!.potted
  }

  private emit(): void {
    for (const cb of [...this.listeners])
      try {
        cb()
      } catch (e) {
        console.error('TrainingController listener failed', e)
      }
  }

  private restSnapshot(): Snapshot {
    return { t: 0, balls: restBalls(this.game.world, this.placed) }
  }
}
