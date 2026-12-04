import { makeTable } from '../../../shared/sim/index.ts'
import {
  decide,
  needsCall,
  needsNomination,
  newGame,
  RERACK_OPTIONS,
  type DecideResult,
  type EightRules,
  type EightOption,
  type Game,
  type GameKind,
  type PlayInput,
  type PlayResult,
  type Player,
  type SnookerOption,
} from '../../../shared/game/index.ts'
import type { Vec2 } from '../../../shared/sim/index.ts'
import { Playback, recordSnaps, type Snapshot } from '../playback.ts'
import { placeOk, restBalls } from './placement.ts'
import { isClose, slowWindow, stopTime, type Moment, type SlowWindow } from './replay.ts'
import { returnFacts } from './return-order.ts'
import { PotLog, potsOf } from './tray.ts'
import type { PotEntry, Shot } from '../../../shared/game/index.ts'
import type { NetError } from '../../../shared/net/index.ts'

/**
 * What the table waits for. Derived from the rules state, in this order: `over` (the game is finished), `running`
 * (a stroke is being simulated or played back), `decide` (a decision after a foul / the break is open), `place`
 * (ball in hand and the cue ball not placed yet), `call` (8-ball: the 8 is on, a pocket must be called),
 * `nominate` (snooker: a colour is on and none is nominated yet — optional: the cue can be aimed, without a choice
 * the first colour touched counts), else `aim`. The UI stores the call (`setCall`) and the nomination
 * (`setNomination`) here; `inputFor(shot)` puts them, and the placed cue ball, into the stroke's `PlayInput`.
 */
export type ShotPhase = 'aim' | 'place' | 'call' | 'nominate' | 'decide' | 'running' | 'over'

/**
 * The client's own rejections on top of the game layer's reasons. Client-only — they never come from `shared`, a
 * server never sees them:
 * - `busy`: a stroke (or decision) while one is running (a double click, a key held during the playback);
 * - `failed`: the runner answered, but its answer could not be played back (no snapshots); the controller is back at
 *   rest. A runner that throws instead rejects the promise.
 * - `lost`: online, the stroke never reached the server (the socket was not open, or the resumed state shows it
 *   missing); nothing was played, the player may strike again.
 */
export type ClientReason = 'busy' | 'failed' | 'lost'
/** A runner's answer: the game layer's result, or (online) the server's refusal or a client reason. */
export type RunResult = PlayResult | { ok: false; reason: NetError | ClientReason }
export type StrikeResult = RunResult
export type ControllerDecideResult = DecideResult | { ok: false; reason: 'busy' }

/** Simulates one stroke. `game` is the controller's; the runner may return the same object or a new one. */
export interface ShotRunner {
  run(game: Game, input: PlayInput): Promise<{ result: RunResult; snaps: Snapshot[]; game: Game }>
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
/** Decisions that rack the balls anew. */
const RERACK = RERACK_OPTIONS

/** Seconds the end of a shot stays as it was before the rest position (with a cue ball in hand) is shown. */
export const SETTLE_AFTER = 0.5

/** The last stroke, kept for its replay: its playback, its close moment and the slow motion planned round it, if any. */
export type LastShot = { playback: Playback; close: Moment | null; slow: SlowWindow | null }

/** The last shot of a stroke's answer: the playback, the first close moment and its slow window (see replay.ts). */
export function lastShotOf(playback: Playback, events: Parameters<typeof isClose>[0], world: Parameters<typeof isClose>[1]): LastShot {
  const close = isClose(events, world, (id) => stopTime(playback.snapshots, id))
  return { playback, close, slow: slowWindow(close, playback) }
}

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
  private called: number | null = null
  private nominated: number | null = null
  private rest: Snapshot | null = null
  private last: LastShot | null = null
  private readonly listeners = new Set<() => void>()
  /** Who potted what in this game's strokes (the tray of potted balls; the game state does not know the shooter). */
  readonly pots = new PotLog()

  constructor(
    kind: GameKind,
    seed: number,
    private readonly runner: ShotRunner,
    /** Who breaks (also after `reset`). */
    private readonly first: Player = 0,
    /** The 8-ball rules (also after `reset`); ignored for snooker. */
    private readonly eightRules: EightRules = 'wpa',
    /** Worn Rocker-Kneipe table physics (subtle cloth hollows & dead cushion spots). */
    private worn = false,
  ) {
    this.game = newGame(kind, seed, first, { eightRules, worn })
  }

  setWorn(next: boolean): void {
    this.worn = next
    const kind = this.game.kind === '8ball' ? 'pool' : 'snooker'
    this.game = { ...this.game, world: { ...this.game.world, table: makeTable(kind, next) } }
  }

  get phase(): ShotPhase {
    const g = this.game
    const r = g.rules
    if (r.phase === 'over') return 'over'
    if (this.running) return 'running'
    if (r.phase === 'decision') return 'decide'
    if (r.ballInHand !== 'none' && !this.placed) return 'place'
    if (needsCall(g) && this.called === null) return 'call'
    if (needsNomination(r) && this.nominated === null) return 'nominate'
    return 'aim'
  }

  /** The running (or just finished, until `finish`) stroke's playback. */
  get playback(): Playback | null {
    return this.pb
  }

  /** The last stroke (its playback and close moment) for the replay; kept after `finish`, cleared by `reset`. */
  get lastShot(): LastShot | null {
    return this.last
  }

  /**
   * The playback of the running stroke has ended at playback time `t`: past its last snapshot and the hold after it
   * (`SETTLE_AFTER`). The controller owns this, so a cue ball in hand appears only once the playback is over.
   */
  ended(t: number): boolean {
    return this.pb !== null && t >= this.pb.duration + SETTLE_AFTER
  }

  /** Where the cue ball was placed for ball in hand (pass it as `place` with the stroke), or null. */
  get placement(): Vec2 | null {
    return this.placed ? { ...this.placed } : null
  }

  /** The called pocket (index into `table.pockets`) or null. */
  get call(): number | null {
    return this.called
  }

  /** The nominated colour (16–21) or null. */
  get nomination(): number | null {
    return this.nominated
  }

  /** The colours the shooter may nominate now (none when no nomination is due): see `nominatable`. */
  get nominatable(): number[] {
    return nominatable(this.game)
  }

  /** Calls a pocket for the 8 (only when a call is due); false for anything else. */
  setCall(pocket: number | null): boolean {
    if (this.running || !needsCall(this.game)) return false
    if (pocket !== null && !(Number.isInteger(pocket) && pocket >= 0 && pocket < this.game.world.table.pockets.length)) return false
    this.called = pocket
    this.emit()
    return true
  }

  /** Nominates a colour (only when a nomination is due and the colour may be chosen); null clears it. */
  setNomination(id: number | null): boolean {
    if (this.running) return false
    if (id !== null && !this.nominatable.includes(id)) return false
    if (id !== null && !needsNomination(this.game.rules)) return false
    this.nominated = id
    this.emit()
    return true
  }

  /** The stroke's input: the shot plus the placed cue ball, the call and the nomination where the rules want them. */
  inputFor(shot: Shot): PlayInput {
    const input: PlayInput = { shot }
    if (this.game.rules.ballInHand !== 'none' && this.placed) input.place = { ...this.placed }
    if (needsCall(this.game) && this.called !== null) input.call = this.called
    if (needsNomination(this.game.rules) && this.nominated !== null) input.nominate = this.nominated
    return input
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
    const shooter = this.game.rules.turn
    const shotNo = this.game.shotNo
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
    this.pots.add({ shotNo, shooter, ids: potsOf(out.result.events), foul: out.result.verdict.foul !== null, ...returnFacts(out.result.events) })
    this.clearChoices()
    this.pb = pb
    this.last = lastShotOf(pb, out.result.events, this.game.world)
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
      // a new rack: what was potted before belongs to nobody any more (the trays start afresh)
      if (RERACK.includes(o)) this.pots.clear()
      this.clearChoices()
      this.emit()
    }
    return r
  }

  /** Places the cue ball for ball in hand where the rules allow it (zone and a free spot); false otherwise. */
  placeCue(p: Vec2): boolean {
    const g = this.game
    const zone = g.rules.ballInHand
    if (this.running || zone === 'none' || g.rules.phase === 'over' || g.rules.phase === 'decision') return false
    if (!placeOk(g.world, zone, p)) return false
    this.placed = { x: p.x, y: p.y }
    this.rest = null
    this.emit()
    return true
  }

  /**
   * Replaces the game with `game` (online: the server's state) when at rest; refused (false) while a stroke runs. The
   * placement, call and nomination go; the last stroke stays for the replay only when `game` is the same position
   * (`shotNo` matches), else it is dropped (it would replay a stroke the new position does not follow from). `pots`
   * (online: the server's list of the frame's potting strokes) seeds the trays' log, complete, whatever the position.
   */
  adopt(game: Game, pots?: readonly PotEntry[]): boolean {
    if (this.running) return false
    if (game.shotNo !== this.game.shotNo) this.last = null
    if (pots) this.pots.seed(pots)
    // a new frame (online: a rematch) starts its tray afresh
    else if (game.shotNo === 0 || game.shotNo < this.game.shotNo) this.pots.clear()
    // a position the log did not see (a reload, a resync mid-frame): the trays show nothing rather than partial counts
    else if (game.shotNo !== this.game.shotNo) this.pots.forget()
    this.game = game
    this.pb = null
    this.clearChoices()
    this.emit()
    return true
  }

  /** The rest picture is built anew (the game was changed from outside: debug hooks). */
  invalidate(): void {
    this.rest = null
    this.emit()
  }

  /** Takes a placed cue ball back into the hand (to place it anew); false when nothing was placed. */
  unplace(): boolean {
    if (this.running || !this.placed) return false
    this.placed = null
    this.rest = null
    this.emit()
    return true
  }

  /** The zone of a cue ball in hand now, or null (no ball in hand). */
  get zone(): 'anywhere' | 'kitchen' | 'd' | null {
    const z = this.game.rules.ballInHand
    return z === 'none' ? null : z
  }

  /**
   * A new game of the same kind ("again", or after a stroke that could not be simulated): nothing of the old one stays —
   * no playback, no placement, no call or nomination, the running flag down.
   */
  reset(seed: number): void {
    this.game = newGame(this.game.kind, seed, this.first, { eightRules: this.eightRules, worn: this.worn })
    this.running = false
    this.pb = null
    this.last = null
    this.pots.clear()
    this.clearChoices()
    this.emit()
  }

  private clearChoices(): void {
    this.placed = null
    this.called = null
    this.nominated = null
    this.rest = null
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
    return { t: 0, balls: restBalls(this.game.world, this.game.rules.ballInHand !== 'none' ? this.placed : null) }
  }
}

/**
 * The colours (16–21) the shooter may nominate: with a colour on (after a red) every colour still on the table; as a
 * free ball any colour that is not the ball on (a numeric `on`), in the colours sequence any colour on the table other
 * than it. Empty in 8-ball and when no nomination is due.
 */
export function nominatable(g: Game): number[] {
  const r = g.rules
  if (!needsNomination(r) || r.kind !== 'snooker') return []
  const onTable = g.world.balls.filter((b) => b.id >= 16 && b.id <= 21 && !b.potted).map((b) => b.id)
  if (r.freeBall) return onTable.filter((id) => id !== r.on)
  return onTable
}
