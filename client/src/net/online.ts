import { eightRulesOf, gameHash, RERACK_OPTIONS, type EightRules, type Game, type GameKind, type PlayInput, type Player } from '../../../shared/game/index.ts'
import type { AiLevel, AiMove } from '../../../shared/ai/index.ts'
import type { Clock, LivePose, NetError, Option, RoomLocation, ServerMsg } from '../../../shared/net/index.ts'
import type { PotEntry } from '../../../shared/game/index.ts'
import { BUILD } from './version.ts'
import type { RunResult, ShotRunner } from '../game/controller.ts'
import type { AiThinker } from '../game/ai-turn.ts'
import type { Snapshot } from '../playback.ts'
import type { Connection, ConnStatus } from './connection.ts'

export type RunOut = { result: RunResult; snaps: Snapshot[]; game: Game }
export type Intent = { t: 'create'; kind: GameKind; name: string; eightRules?: EightRules; location?: RoomLocation } | { t: 'join'; code: string; name: string }

/** What the page hears from the room (the session and the flow listen). */
export type OnlineEvent =
  | { t: 'room' }
  | { t: 'start'; game: Game }
  /** A server state no stroke in flight was waiting for: adopt it (resume, or a resync). */
  | { t: 'state'; game: Game }
  | { t: 'over' }
  | { t: 'away' }
  | { t: 'back' }
  | { t: 'rematch'; seat: Player }
  | { t: 'left' }
  | { t: 'live'; pose: LivePose | null }
  | { t: 'error'; reason: NetError }
  | { t: 'status'; status: ConnStatus }
  /** The room is gone (`noRoom` / `badToken` after the frame began): every wait ended, the room forgotten. */
  | { t: 'gone' }

/** A move as the server sent it: a stroke (with its input) or a decision, with the hash after it. */
type ServerMove =
  | { kind: 'shot'; shotNo: number; seat: Player; input: PlayInput; hash: string; auto: boolean }
  | { kind: 'decide'; shotNo: number; seat: Player; option: Option; hash: string; auto: boolean }

/** What an own stroke in flight ends on: the server's `shot`, a `state`, or nothing (the room gone, or no answer at all). */
type Answer = { t: 'shot'; move: ServerMove & { kind: 'shot' } } | { t: 'state'; game: Game } | { t: 'lost' }

/** A wait for the server (an own stroke's answer, the state after a mismatch) sends `sync` again after this long … */
export const SERVER_WAIT_MS = 10_000
/** … and after this many timeouts ends as `lost` (the stroke is not shown; the next `state` is adopted at rest). */
export const SERVER_WAIT_TRIES = 3
/** How long the server waits for a dropped player (server/rooms.ts AWAY_MS): the away countdown never shows more. */
export const AWAY_MAX_MS = 60_000
/** A fresh shot / decision clock when only a resumed state tells its rest (server/rooms.ts SHOT_MS, DECIDE_MS). */
const CLOCK_FULL = { shot: 300_000, decide: 300_000 } as const
/** Errors about the room, not about a move: no `sync` for them. */
const ROOM_ERRORS: ReadonlySet<string> = new Set(['noRoom', 'roomFull', 'badToken', 'tooMany', 'badMessage', 'version'])
/**
 * A hello (create / join / resume) answered `badMessage`: a server older than this page (the deploy's switch window,
 * the old process still running, which does not know `v`). The hello is sent again after these waits (3, 6, 12 s);
 * refused once more after the last, the page shows the reload message.
 */
export const UPDATE_RETRY_MS: readonly number[] = [3000, 6000, 12000]
/** Errors that mean the room is gone (after the frame began): every wait ends, the room is forgotten. */
const GONE: ReadonlySet<string> = new Set(['noRoom', 'badToken'])

/** A position: the stroke number and whether a decision or a stroke is due. */
const posKey = (shotNo: number, kind: 'shot' | 'decide') => `${shotNo}|${kind === 'decide' ? 'd' : 's'}`
const keyOfGame = (g: Game) => posKey(g.shotNo, g.rules.phase === 'decision' ? 'decide' : 'shot')

/**
 * One room of the online duel, as the page sees it: the seat, the names, the clock, the opponent away or back, the
 * end. It is the session's `ShotRunner`: an own stroke (the game's `rules.turn` is this seat) is sent as `shot` and
 * answered by the server's `shot` with the hash after it; the stroke is simulated here at the same time (the worker,
 * the same deterministic path) and the hashes compared. An opponent's stroke is not sent: it is simulated from the
 * input the server sent and checked the same way. On a mismatch nothing more is sent; the client asks for the state
 * (`sync`), plays its own picture of the stroke and ends on the server's game. `opponent` is the move source for the
 * computer-turn machinery: it answers with the other seat's move once the server sends it.
 *
 * Ruling R5, „when in doubt, sync“: whatever the client cannot apply to its game — an error (errors are not tied to a
 * request), an own-seat move it did not send (the server's auto move after the clock ran out), a mismatch — makes it
 * send `sync`; the `state` that follows is adopted at the next moment of rest (the session's AdoptQueue). Every wait
 * for the server times out (SERVER_WAIT_MS, `sync` again, `lost` after SERVER_WAIT_TRIES), so a stroke never hangs.
 */
export class OnlineGame implements ShotRunner {
  seat: Player | null = null
  code: string | null = null
  kind: GameKind | null = null
  /** The room's 8-ball rules as the server told them (`room`, `start`); null before, and in a snooker room. */
  eightRules: EightRules | null = null
  /** The host's room/table location (`room`, `start`, `state`), so both players share the same room & table. */
  location: RoomLocation | null = null
  names: [string, string] = ['', '']
  clock: Clock = null
  opponentAway: { until: number } | null = null
  over: { winner: Player; forfeit: boolean } | null = null
  /** The opponent asked for another frame. */
  rematchAsked = false
  /** The server's game as last sent (`start` / `state`). */
  game: Game | null = null
  started = false
  /** Hash mismatches so far (debug). */
  mismatches = 0
  /** The room is gone (refused resume after the frame began): the table is locked, nothing more is sent. */
  gone = false
  /** The page's create / join was refused before a frame began (the code unknown, the room full, too many rooms). */
  refused: 'noRoom' | 'roomFull' | 'tooMany' | 'badToken' | null = null
  /** The other player left the room after the frame (no rematch with them). */
  opponentLeft = false
  /** The opponent's latest live aim/placement pose while it is their turn (cleared on shot/state/over). */
  opponentLive: LivePose | null = null
  /**
   * The server is another build: `updating` — a hello was refused as `badMessage` (an older server still running during
   * a deploy), retried after each wait of UPDATE_RETRY_MS; `reload` — the server said `version` (or every retry failed too): the
   * page must be reloaded, nothing more is played. null while the versions agree.
   */
  versionState: 'updating' | 'reload' | null = null
  /** The clock's length when it started (its bar's full width). */
  clockFull = 0
  readonly opponent: AiThinker
  /** When the clock was received (the page's monotonic time). It never stands still: it runs while a seat is away. */
  private clockAt = 0
  /** The away countdown: what was left at receipt and when (the page's monotonic time). */
  private awayLeftMs = 0
  private awayAt = 0
  /** A resume went out on this socket and is not answered yet: a refusal then means „send the page's wish instead“. */
  private resumePending = false
  /** The page's create / join went out and is not answered yet. */
  private helloOut = false
  /** Retries after a `badMessage` hello used so far (reset when a hello is answered). */
  private retries = 0
  private retryTimer: unknown = null
  /** The pots list of the last `start` / `state`, with the position it belongs to (the trays of a reload). */
  private lastPots: { shotNo: number; list: PotEntry[] | null } | null = null
  private readonly version: string

  /** The server's moves by position; positions below `floor` are past and dropped (a late duplicate is ignored). */
  private moves = new Map<string, ServerMove>()
  private floor = 0
  /** Who waits for a move of a position (the opponent source, a remote run). */
  private moveWaiters = new Map<string, Set<{ resolve: (m: ServerMove | null) => void; think: boolean }>>()
  /** The own stroke sent and not answered yet. */
  private ownAnswer: { shotNo: number; resolve: (a: Answer) => void; errored: NetError | null } | null = null
  /** Runs waiting for the server's state after a mismatch (null: given up, the room gone). */
  private stateWaiters = new Set<(g: Game | null) => void>()
  /** Own or replayed decisions waiting for the server's hash: position → the local hash after it. */
  private decided = new Map<string, string>()
  private intent: Intent | null = null
  private readonly cbs = new Set<(e: OnlineEvent) => void>()
  private readonly offs: (() => void)[] = []
  private readonly runner: ShotRunner
  private readonly warn: (...a: unknown[]) => void
  private readonly setT: (fn: () => void, ms: number) => unknown
  private readonly clearT: (h: unknown) => void
  private readonly now: () => number
  private readonly wallNow: () => number
  private readonly checkHash: boolean

  constructor(
    readonly conn: Connection,
    o: {
      runner: ShotRunner
      warn?: (...a: unknown[]) => void
      setTimeout?: (fn: () => void, ms: number) => unknown
      clearTimeout?: (h: unknown) => void
      /** Monotonic ms (the countdowns); default `performance.now`. */
      now?: () => number
      /** Wall clock ms, compared with the server's `away.until`; default `Date.now`. */
      wallNow?: () => number
      /** Debug only (`&nohash=1`, the e2e counter variant): false never compares the hashes. */
      checkHash?: boolean
      /** The build version sent with create / join (default: this page's; debug `&fakev=`). */
      version?: string
    },
  ) {
    this.version = o.version ?? BUILD
    this.runner = o.runner
    this.now = o.now ?? (() => performance.now())
    this.wallNow = o.wallNow ?? (() => Date.now())
    this.checkHash = o.checkHash ?? true
    this.warn = o.warn ?? ((...a) => console.warn(...a))
    this.setT = o.setTimeout ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearT = o.clearTimeout ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
    this.offs.push(conn.on((m) => this.message(m)))
    this.offs.push(
      conn.onStatus((s) => {
        // the connection sent `resume` on this open if it holds a room; otherwise the page's wish goes out
        if (s === 'open') {
          this.resumePending = conn.room !== null
          if (this.intent && !conn.room) this.sendIntent()
        }
        this.emit({ t: 'status', status: s })
      }),
    )
    const self = this
    this.opponent = {
      think(game: Game, _level: AiLevel, _seed: number): Promise<AiMove | null> {
        return self.moveFor(keyOfGame(game), game.shotNo, true).then((m) => (m ? toAiMove(m) : null))
      },
      cancel(): void {
        self.cancelWaiters()
      },
    }
  }

  /** The shot clock's time left now (ms), counting down also while its player is away; null without a clock. */
  clockLeft(): number | null {
    const c = this.clock
    if (!c) return null
    return Math.max(0, c.leftMs - (this.now() - this.clockAt))
  }

  /** How long the room still waits for the dropped opponent (ms), counted down from the receipt; null if not away. */
  awayLeft(): number | null {
    if (!this.opponentAway) return null
    return Math.max(0, this.awayLeftMs - (this.now() - this.awayAt))
  }

  private setClock(c: Clock, fresh: boolean): void {
    this.clock = c
    this.clockAt = this.now()
    if (c) this.clockFull = fresh ? c.leftMs : Math.max(c.leftMs, CLOCK_FULL[c.kind])
  }

  /** Server moves kept for positions not reached yet (debug, tests). */
  get buffered(): number {
    return this.moves.size
  }

  /** The server already sent the move for this position (an opponent's stroke not played back here yet). */
  hasMoveFor(game: Game): boolean {
    return this.moves.has(keyOfGame(game))
  }

  /** The code the page asked to join (null for a create), for the menu after a refusal. */
  get intentCode(): string | null {
    return this.intent?.t === 'join' ? this.intent.code : null
  }

  get status(): ConnStatus {
    return this.conn.status
  }

  /** Create or join (sent once the socket is open; a stored room is resumed instead, and a refused resume falls back to it). */
  begin(intent: Intent): void {
    this.intent = intent
    // another room than the one this tab holds: that one is not resumed
    const held = this.conn.room
    if (intent.t === 'join' && held && held.code !== intent.code) this.conn.forget()
    if (this.conn.status === 'open' && !this.conn.room) this.sendIntent()
  }

  /** The page's create / join with this page's version. */
  private sendIntent(): void {
    if (!this.intent || this.versionState === 'reload') return
    this.helloOut = this.conn.send({ ...this.intent, v: this.version })
  }

  /** The stroke stored by the server for the frame's trays, if the last `start` / `state` was at `shotNo`. */
  potsFor(shotNo: number): PotEntry[] | undefined {
    return this.lastPots && this.lastPots.shotNo === shotNo ? (this.lastPots.list ?? undefined) : undefined
  }

  on(cb: (e: OnlineEvent) => void): () => void {
    this.cbs.add(cb)
    return () => this.cbs.delete(cb)
  }

  rematch(): void {
    this.conn.send({ t: 'rematch' })
  }

  /** Leaves the room on purpose (a forfeit while the frame runs) and forgets it. */
  leave(): void {
    this.conn.send({ t: 'leave' })
    this.conn.forget()
  }

  /** Closes the connection for good (another table or mode). */
  close(): void {
    if (this.retryTimer !== null) this.clearT(this.retryTimer)
    this.retryTimer = null
    for (const off of this.offs) off()
    this.cancelWaiters(true)
    this.conn.close()
    this.cbs.clear()
  }

  /** Asks the server for its state (a local stroke that could not be simulated); it arrives as a `state` event. */
  resync(): void {
    this.conn.send({ t: 'sync' })
  }

  /** Sends an own decision; false when the socket is down (then it must not be applied locally: the resume state follows). */
  decide(shotNo: number, option: Option): boolean {
    if (this.gone || this.versionState === 'reload') return false
    const sent = this.conn.send({ t: 'decide', shotNo, option })
    if (sent) this.reracked(shotNo, option)
    return sent
  }

  /**
   * A re-rack keeps `shotNo`, so a `start` / `state` of that same position (a reload or resync while the decision was
   * open) still holds the pots of the old rack: the trays of the new rack are empty.
   */
  private reracked(shotNo: number, option: Option): void {
    // a late duplicate of an older position must not wipe the list of a newer one
    if (RERACK_OPTIONS.includes(option) && shotNo >= (this.lastPots?.shotNo ?? 0)) this.lastPots = { shotNo, list: [] }
  }

  /** The local game after a decision at `shotNo` has hash `local`: compared with the server's when both are there. */
  verifyDecision(shotNo: number, local: string): void {
    const key = posKey(shotNo, 'decide')
    const m = this.moves.get(key)
    if (m) this.compareDecision(m, local)
    else this.decided.set(key, local)
  }

  /** `ShotRunner`: an own stroke goes through the server, an opponent's is replayed from the server's input. */
  run(game: Game, input: PlayInput): Promise<RunOut> {
    if (this.seat === null) return Promise.reject(new Error('not seated'))
    if (this.gone || this.versionState === 'reload') return Promise.resolve({ result: { ok: false, reason: 'lost' }, snaps: [], game })
    return game.rules.turn === this.seat ? this.shoot(input, game) : this.replay(game)
  }

  /**
   * An own stroke: `shot` to the server, simulated here meanwhile, hash compared. Never sent twice. An error while it
   * is out may be about something else (errors carry no request): it asks for the state and keeps waiting — the
   * stroke's own answer or the state decides.
   */
  async shoot(input: PlayInput, game: Game = this.game!): Promise<RunOut> {
    const shotNo = game.shotNo
    const lost = (): RunOut => ({ result: { ok: false, reason: 'lost' }, snaps: [], game })
    if (this.ownAnswer || this.gone || this.versionState === 'reload') return { result: { ok: false, reason: this.gone ? 'lost' : 'busy' }, snaps: [], game }
    let local = this.simulate(game, input)
    if (!this.conn.send({ t: 'shot', shotNo, input })) return lost()
    let errored: NetError | null = null
    const a = await this.wait<Answer>(
      (done) => {
        const own = { shotNo, errored: null as NetError | null, resolve: (x: Answer) => ((errored = own.errored), done(x)) }
        this.ownAnswer = own
        return () => {
          errored = own.errored
          if (this.ownAnswer === own) this.ownAnswer = null
        }
      },
      () => ({ t: 'lost' }),
    )
    if (a.t === 'lost') return lost()
    if (a.t === 'state') {
      // the connection dropped with the stroke out, or the server answered an error: the state is the truth
      if (a.game.shotNo === shotNo) {
        this.emit({ t: 'state', game: a.game })
        return { result: { ok: false, reason: errored ?? 'lost' }, snaps: [], game }
      }
      return this.endOn(await local, a.game)
    }
    // the server played its own move for this seat (the clock ran out): that one is shown
    if (a.move.auto) local = this.simulate(game, a.move.input)
    return this.check(await local, a.move)
  }

  /**
   * Waits for the server: `arm` registers the waiter (returns its removal). Every SERVER_WAIT_MS without an answer
   * sends `sync`; after SERVER_WAIT_TRIES timeouts it ends with `giveUp()`.
   */
  private wait<T>(arm: (done: (v: T) => void) => () => void, giveUp: () => T): Promise<T> {
    return new Promise<T>((resolve) => {
      let finished = false
      let timer: unknown = null
      let tries = 0
      let disarm: () => void = () => {}
      const done = (v: T) => {
        if (finished) return
        finished = true
        if (timer !== null) this.clearT(timer)
        disarm()
        resolve(v)
      }
      const tick = () => {
        timer = null
        if (finished) return
        if (++tries >= SERVER_WAIT_TRIES) return done(giveUp())
        this.conn.send({ t: 'sync' })
        timer = this.setT(tick, SERVER_WAIT_MS)
      }
      disarm = arm(done)
      if (!finished) timer = this.setT(tick, SERVER_WAIT_MS)
    })
  }

  /** The server's state (after a mismatch), or null once the wait gave up or the room is gone. */
  private waitState(): Promise<Game | null> {
    return this.wait<Game | null>(
      (done) => {
        this.stateWaiters.add(done)
        return () => this.stateWaiters.delete(done)
      },
      () => null,
    )
  }

  /** An opponent's stroke: from the server's input (the one passed in is the cue as shown), nothing sent. */
  private async replay(game: Game): Promise<RunOut> {
    const m = await this.moveFor(posKey(game.shotNo, 'shot'), game.shotNo)
    // only `close` or the room gone end this wait without a move
    if (!m || m.kind !== 'shot') return { result: { ok: false, reason: 'lost' }, snaps: [], game }
    return this.check(await this.simulate(game, m.input), m)
  }

  /** The local stroke against the server's hash: the local game on a match, else (one warning) the server's state. */
  private async check(local: RunOut | { error: unknown }, m: ServerMove & { kind: 'shot' }): Promise<RunOut> {
    if (!('error' in local) && local.result.ok) {
      const h = gameHash(local.game)
      if (h === m.hash || !this.checkHash) {
        this.passed(local.game.shotNo)
        return local
      }
      this.mismatch(h, m.hash, m.shotNo)
    } else this.mismatch('error' in local ? `(local stroke failed: ${String(local.error)})` : `(local stroke refused: ${local.result.ok ? '' : local.result.reason})`, m.hash, m.shotNo)
    const server = await this.waitState()
    if (!server) return { result: { ok: false, reason: 'lost' }, snaps: [], game: 'error' in local ? this.game! : local.game }
    return this.endOn(local, server)
  }

  /**
   * The local picture of the stroke, ending on the server's game. When the two games differ, the local verdict is not
   * the server's (its foul or notes would describe another stroke): the result is neutral — the picture's events, no
   * foul, no notes — and the scoreboard follows the server's game the controller adopts with it.
   */
  private endOn(local: RunOut | { error: unknown }, server: Game): RunOut {
    this.passed(server.shotNo)
    if ('error' in local || !local.result.ok) {
      // nothing to show: the controller stays at rest, the session adopts the state
      this.emit({ t: 'state', game: server })
      return { result: { ok: false, reason: 'failed' }, snaps: [], game: server }
    }
    if (gameHash(local.game) === gameHash(server)) return { ...local, game: server }
    const r = local.result
    return { ...local, result: { ...r, verdict: { ...r.verdict, foul: null, notes: [] } }, game: server }
  }

  private mismatch(local: string, server: string, shotNo: number): void {
    this.mismatches++
    this.warn(`online: hash mismatch at shotNo ${shotNo}: local ${local}, server ${server}; adopting the server state`)
    this.conn.send({ t: 'sync' })
  }

  private compareDecision(m: ServerMove, local: string): void {
    this.decided.delete(posKey(m.shotNo, 'decide'))
    if (local === m.hash || !this.checkHash) return
    // the server decided for this seat itself (the clock ran out) and chose otherwise: not a divergence, just adopt it
    if (m.auto && m.seat === this.seat) this.conn.send({ t: 'sync' })
    else this.mismatch(local, m.hash, m.shotNo)
  }

  /** The room is gone: every wait ends (strokes as `lost`), the room is forgotten, the page told. */
  private roomGone(): void {
    if (this.gone) return
    this.gone = true
    this.conn.forget()
    this.ownAnswer?.resolve({ t: 'lost' })
    for (const w of [...this.stateWaiters]) w(null)
    this.cancelWaiters(true)
    this.emit({ t: 'gone' })
  }

  /** Another build answered: the page must reload. Every wait ends (strokes as `lost`); the room is kept for the reload. */
  private outdated(): void {
    if (this.retryTimer !== null) this.clearT(this.retryTimer)
    this.retryTimer = null
    this.versionState = 'reload'
    this.helloOut = false
    this.resumePending = false
    this.ownAnswer?.resolve({ t: 'lost' })
    for (const w of [...this.stateWaiters]) w(null)
    this.cancelWaiters(true)
  }

  /** The one retry of a hello refused as `badMessage` (the old server may be gone by now). */
  private retryHello(): void {
    this.retryTimer = null
    if (this.versionState !== 'updating') return
    if (this.conn.room) this.resumePending = this.conn.resume()
    else this.sendIntent()
  }

  /** The stroke simulated on a copy (a main-thread fallback must not move the controller's game); errors as a value. */
  private simulate(game: Game, input: PlayInput): Promise<RunOut | { error: unknown }> {
    let p: Promise<RunOut>
    try {
      p = this.runner.run(structuredClone(game), input)
    } catch (e) {
      return Promise.resolve({ error: e })
    }
    return p.then((r) => r, (e: unknown) => ({ error: e }))
  }

  /** The client has moved on to `shotNo`: older positions are dropped. */
  private passed(shotNo: number): void {
    if (shotNo <= this.floor) return
    this.floor = shotNo
    for (const k of [...this.moves.keys()]) if (Number(k.split('|')[0]) < shotNo) this.moves.delete(k)
  }

  /**
   * The server's move for position `key`, now or once it comes. `think`: the opponent source's wait, which `cancel`
   * ends with null; a stroke's replay waiting for its input is never cancelled that way (only by `close`).
   */
  private moveFor(key: string, shotNo: number, think = false): Promise<ServerMove | null> {
    if (shotNo > this.floor) this.passed(shotNo)
    const m = this.moves.get(key)
    if (m) return Promise.resolve(m)
    return new Promise((resolve) => {
      let set = this.moveWaiters.get(key)
      if (!set) this.moveWaiters.set(key, (set = new Set()))
      set.add({ resolve, think })
    })
  }

  private cancelWaiters(all = false): void {
    for (const [key, set] of [...this.moveWaiters]) {
      for (const w of [...set])
        if (all || w.think) {
          set.delete(w)
          w.resolve(null)
        }
      if (!set.size) this.moveWaiters.delete(key)
    }
  }

  /** Sends our live aim/placement pose to the opponent (fire-and-forget, never authoritative). */
  sendLive(pose: LivePose): void {
    if (!this.started || this.gone || this.over || this.conn.status !== 'open') return
    this.conn.send({ t: 'live', pose })
  }

  private emit(e: OnlineEvent): void {
    for (const cb of [...this.cbs])
      try {
        cb(e)
      } catch (err) {
        console.error('online listener failed', err)
      }
  }

  private take(m: ServerMove): void {
    // a late one of a position already past (on one socket messages keep their order, so a new frame's `start`, which
    // resets the floor, is never overtaken by a move of the old frame)
    if (m.shotNo < this.floor) return
    const key = posKey(m.shotNo, m.kind)
    // a duplicate of a position: the first one counts
    if (this.moves.has(key)) return
    this.moves.set(key, m)
    if (m.seat === this.seat && !(m.kind === 'decide' && this.decided.has(key))) {
      // an own-seat move this page did not send (the server's auto move after the clock ran out, or an answer to a
      // stroke no longer waited on): the server's position is fetched and adopted at rest
      this.conn.send({ t: 'sync' })
      return
    }
    const waiters = this.moveWaiters.get(key)
    if (waiters) {
      this.moveWaiters.delete(key)
      for (const w of waiters) w.resolve(m)
    }
    if (m.kind === 'decide') {
      const local = this.decided.get(key)
      if (local !== undefined) this.compareDecision(m, local)
    }
  }

  private adoptState(game: Game, names: [string, string], seat: Player, clock: Clock, fresh: boolean): void {
    this.game = game
    this.names = names
    this.seat = seat
    this.setClock(clock, fresh)
    if (game.rules.phase === 'over' && game.rules.winner !== null && !this.over) this.over = { winner: game.rules.winner, forfeit: false }
  }

  private message(m: ServerMsg): void {
    if (m.t === 'room' || m.t === 'start' || m.t === 'state') {
      // the hello was answered: the server speaks this page's version
      this.helloOut = false
      if (this.versionState === 'updating') this.versionState = null
      this.retries = 0
      if (this.retryTimer !== null) this.clearT(this.retryTimer)
      this.retryTimer = null
    }
    if (m.t === 'start' || m.t === 'state') this.lastPots = { shotNo: m.game.shotNo, list: cleanPots(m.pots) }
    switch (m.t) {
      case 'room':
        this.resumePending = false
        this.refused = null
        this.code = m.code
        this.seat = m.seat
        this.kind = m.kind
        this.eightRules = m.eightRules ?? null
        if (m.location) this.location = m.location
        this.emit({ t: 'room' })
        return
      case 'start': {
        // a new frame (also a rematch): the old frame's positions mean nothing any more, and every wait of the old
        // frame ends — a stroke replay, the own stroke's answer, a state after a mismatch (a leftover state waiter
        // would swallow the next state)
        this.moves.clear()
        this.decided.clear()
        this.cancelWaiters(true)
        this.ownAnswer?.resolve({ t: 'lost' })
        for (const w of [...this.stateWaiters]) w(null)
        this.floor = 0
        this.over = null
        this.rematchAsked = false
        // a new frame: away and left are of the old one (an away that still holds follows the start)
        this.opponentAway = null
        this.opponentLeft = false
        this.opponentLive = null
        this.refused = null
        this.started = true
        this.kind = m.game.kind
        // the server is the authority: the rules are the ones its game was built with
        this.eightRules = m.game.rules.kind === '8ball' ? eightRulesOf(m.game.rules) : null
        if (m.location) this.location = m.location
        this.adoptState(m.game, m.names, m.seat, m.clock, true)
        this.emit({ t: 'start', game: m.game })
        return
      }
      case 'state': {
        this.opponentLive = null
        this.resumePending = false
        this.started = true
        this.kind = m.game.kind
        this.eightRules = m.game.rules.kind === '8ball' ? eightRulesOf(m.game.rules) : null
        if (m.location) this.location = m.location
        this.adoptState(m.game, m.names, m.seat, m.clock, false)
        if (this.ownAnswer) return this.ownAnswer.resolve({ t: 'state', game: m.game })
        if (this.stateWaiters.size) {
          for (const r of [...this.stateWaiters]) r(m.game)
          return
        }
        this.passed(m.game.shotNo)
        this.emit({ t: 'state', game: m.game })
        return
      }
      case 'shot':
      case 'decided': {
        this.opponentLive = null
        this.setClock(m.clock, true)
        const mv: ServerMove =
          m.t === 'shot'
            ? { kind: 'shot', shotNo: m.shotNo, seat: m.seat, input: m.input, hash: m.hash, auto: m.auto }
            : { kind: 'decide', shotNo: m.shotNo, seat: m.seat, option: m.option, hash: m.hash, auto: m.auto }
        if (mv.kind === 'decide') this.reracked(mv.shotNo, mv.option)
        const own = this.ownAnswer
        if (mv.kind === 'shot' && own && mv.seat === this.seat && mv.shotNo === own.shotNo) return own.resolve({ t: 'shot', move: mv })
        this.take(mv)
        return
      }
      case 'away':
        if (m.seat !== this.seat) {
          // the server's deadline against this page's wall clock (an offset between the two only skews the countdown)
          this.awayLeftMs = Math.min(AWAY_MAX_MS, Math.max(0, m.until - this.wallNow()))
          this.awayAt = this.now()
          this.opponentAway = { until: m.until }
          this.opponentLive = null
        }
        this.emit({ t: 'away' })
        return
      case 'back':
        if (m.seat !== this.seat) {
          this.opponentAway = null
        }
        this.emit({ t: 'back' })
        return
      case 'live':
        if (m.seat !== this.seat) {
          this.opponentLive = m.pose
          this.emit({ t: 'live', pose: m.pose })
        }
        return
      case 'over':
        this.opponentLive = null
        this.over = { winner: m.winner, forfeit: m.forfeit }
        this.clock = null
        // no move of this frame comes any more (a forfeit ends it between strokes): the opponent source stops waiting
        this.cancelWaiters(true)
        this.emit({ t: 'over' })
        return
      case 'rematch':
        if (m.seat !== this.seat) this.rematchAsked = true
        this.emit({ t: 'rematch', seat: m.seat })
        return
      case 'left':
        if (m.seat !== this.seat) {
          this.opponentLeft = true
          this.rematchAsked = false
        }
        this.emit({ t: 'left' })
        return
      case 'error':
        if (m.reason === 'version') {
          this.outdated()
        } else if (m.reason === 'badMessage' && (this.helloOut || this.resumePending) && this.versionState !== 'reload') {
          // a hello the server could not read: an older server during a deploy — once more in a moment, then reload
          this.helloOut = false
          this.resumePending = false
          const wait = UPDATE_RETRY_MS[this.retries]
          if (wait === undefined) this.outdated()
          else {
            this.retries++
            this.versionState = 'updating'
            this.retryTimer = this.setT(() => this.retryHello(), wait)
          }
        } else if (GONE.has(m.reason)) {
          this.helloOut = false
          // a refused resume before the frame began: the page's own wish (create / join) goes out instead — once; the
          // wish itself refused is kept for the page (sending it again would loop); after the frame began, the room is gone
          if (!this.started) {
            if (this.resumePending && this.intent) {
              this.resumePending = false
              this.sendIntent()
            } else this.refused = m.reason as 'noRoom' | 'badToken'
          } else this.roomGone()
        } else if (!this.started && !this.code && (m.reason === 'roomFull' || m.reason === 'tooMany')) {
          this.helloOut = false
          this.refused = m.reason
        } else if (!ROOM_ERRORS.has(m.reason)) {
          // about some move (maybe the stroke in flight, maybe not — errors carry no request): the server's position is
          // fetched; a stroke in flight keeps waiting for its answer or the state, and reports this reason if refused
          if (this.ownAnswer) this.ownAnswer.errored ??= m.reason
          this.conn.send({ t: 'sync' })
        }
        this.emit({ t: 'error', reason: m.reason })
        return
    }
  }
}

/**
 * The server's pots list as far as it is well formed (null for anything else: the trays then fall back to the page's
 * own log). Seeded as the truth, so a malformed entry drops the whole list rather than counting part of it.
 */
function cleanPots(v: unknown): PotEntry[] | null {
  if (!Array.isArray(v)) return null
  const out: PotEntry[] = []
  for (const e of v) {
    if (!e || typeof e !== 'object') return null
    const { shotNo, shooter, ids, foul } = e as Record<string, unknown>
    if (!Number.isSafeInteger(shotNo) || (shooter !== 0 && shooter !== 1) || typeof foul !== 'boolean') return null
    if (!Array.isArray(ids) || !ids.every((id) => Number.isSafeInteger(id))) return null
    out.push({ shotNo: shotNo as number, shooter, ids: [...(ids as number[])], foul })
  }
  return out
}

function toAiMove(m: ServerMove): AiMove {
  return m.kind === 'shot' ? { kind: 'shot', input: m.input, sims: 0 } : { kind: 'decide', option: m.option, sims: 0 }
}
