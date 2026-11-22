import { gameHash, type Game, type GameKind, type PlayInput, type Player } from '../../../shared/game/index.ts'
import type { AiLevel, AiMove } from '../../../shared/ai/index.ts'
import type { Clock, NetError, Option, ServerMsg } from '../../../shared/net/index.ts'
import type { RunResult, ShotRunner } from '../game/controller.ts'
import type { AiThinker } from '../game/ai-turn.ts'
import type { Snapshot } from '../playback.ts'
import type { Connection, ConnStatus } from './connection.ts'

export type RunOut = { result: RunResult; snaps: Snapshot[]; game: Game }
export type Intent = { t: 'create'; kind: GameKind; name: string } | { t: 'join'; code: string; name: string }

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
  | { t: 'error'; reason: NetError }
  | { t: 'status'; status: ConnStatus }

/** A move as the server sent it: a stroke (with its input) or a decision, with the hash after it. */
type ServerMove =
  | { kind: 'shot'; shotNo: number; seat: Player; input: PlayInput; hash: string; auto: boolean }
  | { kind: 'decide'; shotNo: number; seat: Player; option: Option; hash: string; auto: boolean }

type Answer = { t: 'shot'; move: ServerMove & { kind: 'shot' } } | { t: 'error'; reason: NetError } | { t: 'state'; game: Game }

/** Errors that mean the client's position is not the server's: it asks for the state. */
const RESYNC: ReadonlySet<string> = new Set(['staleShot', 'notYourTurn', 'over'])
/** Errors about the room, not about a move. */
const ROOM_ERRORS: ReadonlySet<string> = new Set(['noRoom', 'roomFull', 'badToken', 'tooMany', 'badMessage'])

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
 */
export class OnlineGame implements ShotRunner {
  seat: Player | null = null
  code: string | null = null
  kind: GameKind | null = null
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
  readonly opponent: AiThinker

  /** The server's moves by position; positions below `floor` are past and dropped (a late duplicate is ignored). */
  private moves = new Map<string, ServerMove>()
  private floor = 0
  /** Who waits for a move of a position (the opponent source, a remote run). */
  private moveWaiters = new Map<string, Set<{ resolve: (m: ServerMove | null) => void; think: boolean }>>()
  /** The own stroke sent and not answered yet. */
  private ownAnswer: { shotNo: number; resolve: (a: Answer) => void } | null = null
  /** Runs waiting for the server's state after a mismatch. */
  private stateWaiters: ((g: Game) => void)[] = []
  /** Own or replayed decisions waiting for the server's hash: position → the local hash after it. */
  private decided = new Map<string, string>()
  private intent: Intent | null = null
  private readonly cbs = new Set<(e: OnlineEvent) => void>()
  private readonly offs: (() => void)[] = []
  private readonly runner: ShotRunner
  private readonly warn: (...a: unknown[]) => void

  constructor(
    readonly conn: Connection,
    o: { runner: ShotRunner; warn?: (...a: unknown[]) => void },
  ) {
    this.runner = o.runner
    this.warn = o.warn ?? ((...a) => console.warn(...a))
    this.offs.push(conn.on((m) => this.message(m)))
    this.offs.push(
      conn.onStatus((s) => {
        if (s === 'open' && this.intent && !conn.room) conn.send(this.intent)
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

  get status(): ConnStatus {
    return this.conn.status
  }

  /** Create or join (sent once the socket is open; a stored room is resumed instead, and a refused resume falls back to it). */
  begin(intent: Intent): void {
    this.intent = intent
    if (this.conn.status === 'open' && !this.conn.room) this.conn.send(intent)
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
    for (const off of this.offs) off()
    this.cancelWaiters(true)
    this.conn.close()
    this.cbs.clear()
  }

  /** Asks the server for its state (a local stroke that could not be simulated); it arrives as a `state` event. */
  resync(): void {
    this.conn.send({ t: 'sync' })
  }

  /** Sends an own decision (the local game already applied it). */
  decide(shotNo: number, option: Option): void {
    this.conn.send({ t: 'decide', shotNo, option })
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
    return game.rules.turn === this.seat ? this.shoot(input, game) : this.replay(game)
  }

  /** An own stroke: `shot` to the server, simulated here meanwhile, hash compared. Never sent twice. */
  async shoot(input: PlayInput, game: Game = this.game!): Promise<RunOut> {
    const shotNo = game.shotNo
    if (this.ownAnswer) return { result: { ok: false, reason: 'busy' }, snaps: [], game }
    let local = this.simulate(game, input)
    if (!this.conn.send({ t: 'shot', shotNo, input })) return { result: { ok: false, reason: 'lost' }, snaps: [], game }
    const a = await new Promise<Answer>((resolve) => (this.ownAnswer = { shotNo, resolve }))
    this.ownAnswer = null
    if (a.t === 'error') {
      if (RESYNC.has(a.reason)) this.conn.send({ t: 'sync' })
      return { result: { ok: false, reason: a.reason }, snaps: [], game }
    }
    if (a.t === 'state') {
      // the connection dropped with the stroke out: the resumed state is the truth (the stroke in it, or not)
      if (a.game.shotNo === shotNo) {
        this.emit({ t: 'state', game: a.game })
        return { result: { ok: false, reason: 'lost' }, snaps: [], game }
      }
      return this.endOn(await local, a.game)
    }
    // the server played its own move for this seat (the clock ran out): that one is shown
    if (a.move.auto) local = this.simulate(game, a.move.input)
    return this.check(await local, a.move)
  }

  /** An opponent's stroke: from the server's input (the one passed in is the cue as shown), nothing sent. */
  private async replay(game: Game): Promise<RunOut> {
    const m = await this.moveFor(posKey(game.shotNo, 'shot'), game.shotNo)
    if (!m || m.kind !== 'shot') throw new Error(`no server stroke for ${game.shotNo}`)
    return this.check(await this.simulate(game, m.input), m)
  }

  /** The local stroke against the server's hash: the local game on a match, else (one warning) the server's state. */
  private async check(local: RunOut | { error: unknown }, m: ServerMove & { kind: 'shot' }): Promise<RunOut> {
    if (!('error' in local) && local.result.ok) {
      const h = gameHash(local.game)
      if (h === m.hash) {
        this.passed(local.game.shotNo)
        return local
      }
      this.mismatch(h, m.hash, m.shotNo)
    } else this.mismatch('error' in local ? `(local stroke failed: ${String(local.error)})` : `(local stroke refused: ${local.result.ok ? '' : local.result.reason})`, m.hash, m.shotNo)
    const server = await new Promise<Game>((resolve) => this.stateWaiters.push(resolve))
    return this.endOn(local, server)
  }

  /** The local picture of the stroke, ending on the server's game. */
  private endOn(local: RunOut | { error: unknown }, server: Game): RunOut {
    this.passed(server.shotNo)
    if ('error' in local || !local.result.ok) {
      // nothing to show: the controller stays at rest, the session adopts the state
      this.emit({ t: 'state', game: server })
      return { result: { ok: false, reason: 'failed' }, snaps: [], game: server }
    }
    return { ...local, game: server }
  }

  private mismatch(local: string, server: string, shotNo: number): void {
    this.mismatches++
    this.warn(`online: hash mismatch at shotNo ${shotNo}: local ${local}, server ${server}; adopting the server state`)
    this.conn.send({ t: 'sync' })
  }

  private compareDecision(m: ServerMove, local: string): void {
    this.decided.delete(posKey(m.shotNo, 'decide'))
    if (local !== m.hash) this.mismatch(local, m.hash, m.shotNo)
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

  private emit(e: OnlineEvent): void {
    for (const cb of [...this.cbs])
      try {
        cb(e)
      } catch (err) {
        console.error('online listener failed', err)
      }
  }

  private take(m: ServerMove): void {
    const key = posKey(m.shotNo, m.kind)
    // a duplicate of a position (the first one counts); a late one of a position already past waits for nobody
    if (this.moves.has(key)) return
    this.moves.set(key, m)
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

  private adoptState(game: Game, names: [string, string], seat: Player, clock: Clock): void {
    this.game = game
    this.names = names
    this.seat = seat
    this.clock = clock
    if (game.rules.phase === 'over' && game.rules.winner !== null && !this.over) this.over = { winner: game.rules.winner, forfeit: false }
  }

  private message(m: ServerMsg): void {
    switch (m.t) {
      case 'room':
        this.code = m.code
        this.seat = m.seat
        this.kind = m.kind
        this.emit({ t: 'room' })
        return
      case 'start': {
        this.moves.clear()
        this.decided.clear()
        this.floor = 0
        this.over = null
        this.rematchAsked = false
        this.started = true
        this.kind = m.game.kind
        this.adoptState(m.game, m.names, m.seat, m.clock)
        this.emit({ t: 'start', game: m.game })
        return
      }
      case 'state': {
        this.started = true
        this.kind = m.game.kind
        this.adoptState(m.game, m.names, m.seat, m.clock)
        if (this.ownAnswer) return this.ownAnswer.resolve({ t: 'state', game: m.game })
        if (this.stateWaiters.length) {
          const w = this.stateWaiters
          this.stateWaiters = []
          for (const r of w) r(m.game)
          return
        }
        this.passed(m.game.shotNo)
        this.emit({ t: 'state', game: m.game })
        return
      }
      case 'shot':
      case 'decided': {
        this.clock = m.clock
        const mv: ServerMove =
          m.t === 'shot'
            ? { kind: 'shot', shotNo: m.shotNo, seat: m.seat, input: m.input, hash: m.hash, auto: m.auto }
            : { kind: 'decide', shotNo: m.shotNo, seat: m.seat, option: m.option, hash: m.hash, auto: m.auto }
        const own = this.ownAnswer
        if (mv.kind === 'shot' && own && mv.seat === this.seat && mv.shotNo === own.shotNo) return own.resolve({ t: 'shot', move: mv })
        this.take(mv)
        return
      }
      case 'away':
        if (m.seat !== this.seat) this.opponentAway = { until: m.until }
        this.emit({ t: 'away' })
        return
      case 'back':
        if (m.seat !== this.seat) this.opponentAway = null
        this.emit({ t: 'back' })
        return
      case 'over':
        this.over = { winner: m.winner, forfeit: m.forfeit }
        this.clock = null
        this.emit({ t: 'over' })
        return
      case 'rematch':
        if (m.seat !== this.seat) this.rematchAsked = true
        this.emit({ t: 'rematch', seat: m.seat })
        return
      case 'error':
        // the answer to the own stroke (shoot asks for the state where the position was not the server's)
        if (this.ownAnswer) this.ownAnswer.resolve({ t: 'error', reason: m.reason })
        // a refused resume: the room is gone, the page's own wish (create / join) goes out instead
        else if ((m.reason === 'noRoom' || m.reason === 'badToken') && this.intent && !this.started) this.conn.send(this.intent)
        // a refused decision (or anything about a move): the server's position is fetched
        else if (!ROOM_ERRORS.has(m.reason)) this.conn.send({ t: 'sync' })
        this.emit({ t: 'error', reason: m.reason })
        return
    }
  }
}

function toAiMove(m: ServerMove): AiMove {
  return m.kind === 'shot' ? { kind: 'shot', input: m.input, sims: 0 } : { kind: 'decide', option: m.option, sims: 0 }
}
