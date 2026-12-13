import { aiMove } from '../shared/ai/index.ts'
import { decide, gameHash, newGame, play, potsOf, RERACK_OPTIONS, trimPots, type EightRules, type Game, type GameKind, type PlayInput, type Player, type PotEntry } from '../shared/game/index.ts'
import { makeCode, type ClientMsg, type Clock, type LivePose, type NetError, type Option, type RoomLocation, type ServerMsg } from '../shared/net/index.ts'
import { roomKey } from './address.ts'
import { BUILD } from './version.ts'

/** Time for one stroke. */
export const SHOT_MS = 300_000
/** Time for one decision (foul options, re-rack). */
export const DECIDE_MS = 300_000
/** How long a seat waits for a dropped player before the player forfeits. */
export const AWAY_MS = 60_000
/** A room nobody ever joined: time enough to send the link to a friend, short enough that a script's empty rooms go soon. */
export const WAIT_MS = 5 * 60_000
/** A finished frame stays readable (and open for a rematch) for a while, then goes. */
export const OVER_MS = 5 * 60_000
/** Both players connected and no play activity for this long: the room closes. */
export const IDLE_MS = 6 * 60_000
/** Expired clocks in a row by one seat after which that seat forfeits. */
export const MAX_MISSED = 3
/** Rooms on one server. A waiting room is a few hundred bytes. */
export const MAX_ROOMS = 5000
/** Rooms one address may hold at once: many players may share a carrier address, a script still cannot fill the server. */
export const MAX_ROOMS_PER_ADDRESS = 16
/** Wrong codes or tokens one address may try within FAILED_WINDOW before its connection is closed. */
export const MAX_FAILED = 20
const FAILED_WINDOW = 60_000
/** Close code for a connection that was replaced by a resume on a new one. */
export const REPLACED = 4000
/**
 * Automatic moves (expired clocks) one tick may play; the rest of the due rooms follow on the next tick. One: an auto
 * move is a search plus a simulation on the event loop, and a tick must not hold it up for several of them.
 */
export const MAX_EXPIRIES_PER_TICK = 1
/**
 * Least time between two strokes a room accepts from its players (measured from the previous accepted one). `play` runs
 * synchronously on the event loop; without a gap a client could send valid strokes back to back and tie the server up.
 * A person never comes near: the page plays the previous stroke before the next can be made. Auto moves are paced by
 * the clock and MAX_EXPIRIES_PER_TICK and do not count.
 */
export const MIN_SHOT_GAP_MS = 1000
/** The computer level that plays a move for a player whose clock ran out. */
const AUTO_LEVEL = 0

export interface Conn {
  send(m: ServerMsg): void
  close(code?: number): void
  /** The player's address, for the limits per address. */
  ip: string
}

export interface Seat {
  conn: Conn | null
  token: string
  /** As sent (cleaned by the protocol); "" stays "", the client shows its default name. */
  name: string
  /** When the connection dropped; null while connected or after leaving on purpose. */
  awaySince: number | null
  /** Expired clocks in a row; reset by the seat's own move. */
  missed: number
}

/** The running clock: `left` ms remained when it started running at `since`. It runs while the seat is away, too. */
interface ClockState {
  seat: Player
  kind: 'shot' | 'decide'
  left: number
  since: number
}

const other = (p: Player): Player => (p === 0 ? 1 : 0)

export class Room {
  game: Game | null = null
  seats: [Seat, Seat | null]
  clock: ClockState | null = null
  /** When the frame ended (by its last stroke or a forfeit); null while it runs. */
  overAt: number | null = null
  /** Who broke the current frame; the rematch swaps it. */
  first: Player = 0
  /** Rematch votes of the current finished frame. */
  votes: [boolean, boolean] = [false, false]
  /** How the frame ended (kept for a player who resumes after it: a forfeit leaves the rules running). */
  result: { winner: Player; forfeit: boolean } | null = null
  /**
   * The frame's strokes that potted balls, oldest first (`start` / `state` carry it: the trays of a page that reloaded).
   * Empty at a new frame (also a rematch); cleared by a re-rack decision, as the client's log is.
   */
  pots: PotEntry[] = []
  /** When the room last accepted a stroke a player sent (MIN_SHOT_GAP_MS); null before the first. */
  lastShotAt: number | null = null
  live: { seat: Player; pose: LivePose; key: string } | null = null
  /** Most recent player move or changed aiming pose, including start and resume. */
  lastActive: number
  readonly created: number

  constructor(
    readonly code: string,
    readonly kind: GameKind,
    first: Seat,
    /** Address key of whoever opened it, for the limit per address. */
    readonly owner: string,
    now: number,
    /** The 8-ball rules the creator picked (every frame of the room, the rematch too); ignored for snooker. */
    readonly eightRules: EightRules = 'wpa',
    /** The room/table location picked by the host so both players share the same room & table. */
    readonly location: RoomLocation = 'club',
  ) {
    this.seats = [first, null]
    this.created = now
    this.lastActive = now
  }

  /** The frame has ended (also when the game says so without the room having noticed yet). */
  get over(): boolean {
    return this.overAt !== null || this.game?.rules.phase === 'over'
  }

  /** Sends to every connected seat. */
  broadcast(m: ServerMsg): void {
    for (const s of this.seats) s?.conn?.send(m)
  }

  clockMsg(now: number): Clock {
    const c = this.clock
    if (!c) return null
    const elapsed = Math.max(0, now - c.since)
    return { seat: c.seat, kind: c.kind, leftMs: Math.max(0, c.left - elapsed) }
  }

  names(): [string, string] {
    return [this.seats[0].name, this.seats[1]?.name ?? '']
  }

  /** The rules to echo in `room` / `start`: 8-ball rooms only. */
  get rulesMsg(): { eightRules?: EightRules } {
    return this.kind === '8ball' ? { eightRules: this.eightRules } : {}
  }
}

export interface RoomsOptions {
  now: () => number
  random: () => number
  /** A fresh resume token (the server: 16 random bytes, hex). */
  token: () => string
  /** A fresh game seed (the server: from node:crypto). */
  seed: () => number
  /** Clock lengths; the end-to-end test uses short ones. */
  clockMs?: { shot: number; decide: number }
  /**
   * Debug only (the end-to-end check of the hash comparison): after every stroke a player sent, the server's game is
   * changed where no simulation can follow (its seed), so the broadcast hash differs from every client's replay and
   * the clients must adopt the server's state.
   */
  desync?: boolean
  /** The build version clients must send on create / join / resume (default: this server's, server/version.ts). */
  version?: string
}

/** All rooms of the server. Connections are passed in; nothing here touches the network. */
export class Rooms {
  private rooms = new Map<string, Room>()
  private where = new Map<Conn, { room: Room; seat: Player }>()
  /** Wrong guesses per address key in the current window. */
  private failed = new Map<string, { since: number; n: number }>()
  /** Where the next tick starts walking the rooms (round-robin under MAX_EXPIRIES_PER_TICK). */
  private tickStart = 0
  /** Rooms per owner address key. */
  private owned = new Map<string, number>()
  private shotMs: number
  private decideMs: number

  constructor(private opts: RoomsOptions) {
    this.shotMs = opts.clockMs?.shot ?? SHOT_MS
    this.decideMs = opts.clockMs?.decide ?? DECIDE_MS
  }

  get size(): number {
    return this.rooms.size
  }

  room(code: string): Room | undefined {
    return this.rooms.get(code)
  }

  private now(): number {
    return this.opts.now()
  }

  message(conn: Conn, m: ClientMsg): void {
    const at = this.where.get(conn)
    // another build: its protocol or simulation may differ (a silent divergence); it is told to reload, nothing changes
    if ((m.t === 'create' || m.t === 'join' || m.t === 'resume') && m.v !== (this.opts.version ?? BUILD)) return conn.send({ t: 'error', reason: 'version' })
    switch (m.t) {
      case 'create':
        return this.create(conn, m.kind, m.name, m.eightRules ?? 'wpa', m.location ?? 'club')
      case 'join':
        return this.join(conn, m.code, m.name)
      case 'resume':
        return this.resume(conn, m.code, m.token)
      case 'shot':
      case 'decide':
        if (!at) return conn.send({ t: 'error', reason: 'noRoom' })
        return m.t === 'shot' ? this.shot(at.room, at.seat, m.shotNo, m.input) : this.decision(at.room, at.seat, m.shotNo, m.option)
      case 'live':
        if (!at) return
        return this.live(at.room, at.seat, m.pose)
      case 'sync':
        if (!at) return conn.send({ t: 'error', reason: 'noRoom' })
        return this.sendState(at.room, at.seat)
      case 'rematch':
        if (!at) return conn.send({ t: 'error', reason: 'noRoom' })
        return this.rematch(at.room, at.seat)
      case 'leave':
        if (!at) return conn.send({ t: 'error', reason: 'noRoom' })
        return this.leave(conn)
    }
  }

  /** Relays the active player's live aiming/placement pose to the opponent only (silent no-op if not their turn). */
  private live(room: Room, seat: Player, pose: LivePose): void {
    if (!room.game || room.over || room.game.rules.phase === 'decision' || room.game.rules.turn !== seat || this.clockOut(room, seat)) return
    const key = JSON.stringify(pose)
    if (room.live?.key === key) return
    // The first pose arrives automatically on an idle turn. Only changes indicate input.
    if (room.live) room.lastActive = this.now()
    room.live = { seat, pose, key }
    room.seats[1 - seat]?.conn?.send({ t: 'live', seat, pose })
  }

  private seat(conn: Conn, name: string): Seat {
    return { conn, token: this.opts.token(), name, awaySince: null, missed: 0 }
  }

  private sendRoom(room: Room, seat: Player): void {
    const s = room.seats[seat]!
    s.conn?.send({ t: 'room', code: room.code, seat, token: s.token, kind: room.kind, location: room.location, ...room.rulesMsg })
  }

  private create(conn: Conn, kind: GameKind, name: string, eightRules: EightRules, location: RoomLocation): void {
    const owner = roomKey(conn.ip)
    // the limits first, so a refused create costs nothing (the room the connection sits in stays as it is); a waiting
    // room of its own that the create replaces frees its place
    const old = this.where.get(conn)?.room
    const frees = old && !old.seats[1] ? 1 : 0
    const mine = (this.owned.get(owner) ?? 0) - (frees && old!.owner === owner ? 1 : 0)
    if (this.rooms.size - frees >= MAX_ROOMS || mine >= MAX_ROOMS_PER_ADDRESS) return conn.send({ t: 'error', reason: 'tooMany' })
    // One room per connection: a waiting one is replaced, a running one is left (a forfeit).
    this.detach(conn)
    let code = makeCode(this.opts.random)
    while (this.rooms.has(code)) code = makeCode(this.opts.random)
    const room = new Room(code, kind, this.seat(conn, name), owner, this.now(), kind === '8ball' ? eightRules : 'wpa', location)
    this.rooms.set(code, room)
    this.owned.set(owner, (this.owned.get(owner) ?? 0) + 1)
    this.where.set(conn, { room, seat: 0 })
    this.sendRoom(room, 0)
  }

  private join(conn: Conn, code: string, name: string): void {
    const room = this.rooms.get(code)
    if (!room) return this.fail(conn, 'noRoom')
    if (room.seats[0].conn === conn) return conn.send({ t: 'error', reason: 'badMessage' })
    if (room.seats[1]) return this.fail(conn, 'roomFull')
    this.detach(conn)
    room.seats[1] = this.seat(conn, name)
    this.where.set(conn, { room, seat: 1 })
    this.sendRoom(room, 1)
    this.startFrame(room, 0)
  }

  /** Leaves whatever room the connection is in before it joins another (a waiting room of its own goes). */
  private detach(conn: Conn): void {
    const old = this.where.get(conn)
    if (!old) return
    if (!old.room.seats[1]) {
      this.where.delete(conn)
      this.remove(old.room)
    } else this.leave(conn)
  }

  /** A new frame with `first` breaking: the game, the clock and `start` to both. */
  private startFrame(room: Room, first: Player): void {
    const now = this.now()
    room.first = first
    room.game = newGame(room.kind, this.opts.seed(), first, { eightRules: room.eightRules, worn: room.location === 'dive' })
    room.overAt = null
    room.result = null
    room.lastShotAt = null
    room.pots = []
    room.votes = [false, false]
    for (const s of room.seats) if (s) s.missed = 0
    room.lastActive = now
    room.live = null
    this.restartClock(room)
    const names = room.names()
    for (const seat of [0, 1] as const) {
      room.seats[seat]?.conn?.send({ t: 'start', game: room.game, names, seat, clock: room.clockMsg(now), pots: room.pots, location: room.location, ...room.rulesMsg })
    }
    // a seat that is away (dropped before the second player joined, or before the rematch began): the other is told
    for (const seat of [0, 1] as const) {
      const s = room.seats[seat]
      if (s && !s.conn && s.awaySince !== null) room.seats[other(seat)]?.conn?.send({ t: 'away', seat, until: s.awaySince + AWAY_MS })
    }
  }

  /** A full clock for whoever is on turn, running at once (also if that seat is away); none when the frame is over. */
  private restartClock(room: Room): void {
    const g = room.game
    if (!g || room.over) {
      room.clock = null
      return
    }
    const seat = g.rules.turn
    const kind = g.rules.phase === 'decision' ? 'decide' : 'shot'
    room.clock = { seat, kind, left: kind === 'decide' ? this.decideMs : this.shotMs, since: this.now() }
  }

  private resume(conn: Conn, code: string, token: string): void {
    const room = this.rooms.get(code)
    if (!room) return this.fail(conn, 'noRoom')
    const i = room.seats.findIndex((s) => s?.token === token)
    if (i < 0) return this.fail(conn, 'badToken')
    const seat = i as Player
    const s = room.seats[seat]!
    const now = this.now()
    if (s.conn !== conn) {
      this.detach(conn)
      if (s.conn) {
        // The same player on a new connection: the old one is dead.
        this.where.delete(s.conn)
        s.conn.close(REPLACED)
      }
    }
    s.conn = conn
    s.awaySince = null
    this.where.set(conn, { room, seat })
    room.lastActive = now
    if (room.game) this.sendState(room, seat)
    else this.sendRoom(room, seat)
    const o = room.seats[other(seat)]
    o?.conn?.send({ t: 'back', seat })
    if (!room.over && o?.conn && room.live?.seat === seat) {
      o.conn.send({ t: 'live', seat, pose: room.live.pose })
    }
    if (o && !o.conn && o.awaySince !== null) conn.send({ t: 'away', seat: other(seat), until: o.awaySince + AWAY_MS })
    if (room.game && room.over && o) {
      // after the frame: the other player's pending rematch request, or that player gone for good
      if (!o.conn && o.awaySince === null) conn.send({ t: 'left', seat: other(seat) })
      else if (room.votes[other(seat)]) conn.send({ t: 'rematch', seat: other(seat) })
    }
  }

  private sendState(room: Room, seat: Player): void {
    const conn = room.seats[seat]?.conn
    if (!conn) return
    if (!room.game) return this.sendRoom(room, seat)
    conn.send({ t: 'state', game: room.game, names: room.names(), seat, clock: room.clockMsg(this.now()), pots: room.pots, location: room.location })
    const live = room.live
    if (!room.over && live && live.seat !== seat && room.seats[live.seat]?.conn) conn.send({ t: 'live', seat: live.seat, pose: live.pose })
    // a finished frame: its end follows the state (a forfeit leaves the rules running, the state alone would not say it)
    if (room.over) conn.send({ t: 'over', ...this.result(room) })
  }

  /** How the frame ended: the stored result, else (the rules ended it, not yet stored) the rules' winner. */
  private result(room: Room): { winner: Player; forfeit: boolean } {
    return room.result ?? { winner: room.game?.rules.winner ?? 0, forfeit: false }
  }

  /** The common checks of a stroke or decision; an error reason, or null if the seat may move now. */
  private refuse(room: Room, seat: Player, shotNo: number): NetError | null {
    const g = room.game
    if (!g) return 'badMessage'
    if (room.over) return 'over'
    if (shotNo !== g.shotNo) return 'staleShot'
    if (g.rules.turn !== seat) return 'notYourTurn'
    return null
  }

  /**
   * The seat's clock ran out but the tick has not played its move yet: what the seat sends is refused (a move that
   * came too late must not beat the clock by the width of a tick). The auto move is left to the tick and its
   * MAX_EXPIRIES_PER_TICK budget: no search per message. True if the clock has run out.
   */
  private clockOut(room: Room, seat: Player): boolean {
    if (!room.game || room.over) return false
    const c = room.clockMsg(this.now())
    return !!c && c.seat === seat && c.leftMs <= 0
  }

  private shot(room: Room, seat: Player, shotNo: number, input: PlayInput): void {
    const conn = room.seats[seat]!.conn!
    if (this.clockOut(room, seat)) return conn.send({ t: 'error', reason: 'staleShot' })
    const why = this.refuse(room, seat, shotNo)
    if (why) return conn.send({ t: 'error', reason: why })
    const now = this.now()
    if (room.lastShotAt !== null && now - room.lastShotAt < MIN_SHOT_GAP_MS) return conn.send({ t: 'error', reason: 'tooFast' })
    const res = this.tryPlay(room, input)
    if (res !== true) return conn.send({ t: 'error', reason: res })
    room.lastShotAt = now
    room.seats[seat]!.missed = 0
    // debug: a game the clients cannot reproduce (see RoomsOptions.desync)
    if (this.opts.desync && room.game!.rules.phase !== 'over') room.game!.seed = (room.game!.seed + 1) >>> 0
    this.moved(room, { t: 'shot', shotNo, seat, input, auto: false })
  }

  private decision(room: Room, seat: Player, shotNo: number, option: Option): void {
    const conn = room.seats[seat]!.conn!
    if (this.clockOut(room, seat)) return conn.send({ t: 'error', reason: 'staleShot' })
    const why = this.refuse(room, seat, shotNo)
    if (why) return conn.send({ t: 'error', reason: why })
    const res = this.tryDecide(room, option)
    if (res !== true) return conn.send({ t: 'error', reason: res })
    room.seats[seat]!.missed = 0
    this.moved(room, { t: 'decided', shotNo, seat, option, auto: false })
  }

  /**
   * `play` on the room's game. It commits only on success; a throw (simulation timeout) is logged and leaves the game as
   * it was. A stroke that potted balls is added to the frame's pots.
   */
  private tryPlay(room: Room, input: PlayInput): true | NetError {
    try {
      const g = room.game!
      const shotNo = g.shotNo
      const shooter = g.rules.turn
      const r = play(g, input)
      if (!r.ok) return r.reason
      const ids = potsOf(r.events)
      if (ids.length) {
        room.pots.push({ shotNo, shooter, ids, foul: r.verdict.foul !== null })
        trimPots(room.pots)
      }
      return true
    } catch (err) {
      console.error(`room ${room.code}: stroke ${room.game!.shotNo} failed`, err)
      return 'shotInvalid'
    }
  }

  private tryDecide(room: Room, option: Option): true | NetError {
    try {
      const r = decide(room.game!, option)
      if (!r.ok) return r.reason
      // a new rack: what was potted before belongs to nobody any more
      if (RERACK_OPTIONS.includes(option)) room.pots = []
      return true
    } catch (err) {
      console.error(`room ${room.code}: decision at ${room.game!.shotNo} failed`, err)
      return 'decisionInvalid'
    }
  }

  /** A move was applied: the clock restarts for whoever is on turn, both get the move with the new hash, and the end if it was the last. */
  private moved(
    room: Room,
    m: { t: 'shot'; shotNo: number; seat: Player; input: PlayInput; auto: boolean } | { t: 'decided'; shotNo: number; seat: Player; option: Option; auto: boolean },
  ): void {
    room.live = null
    if (!m.auto) room.lastActive = this.now()
    const g = room.game!
    const ended = g.rules.phase === 'over'
    if (ended) {
      room.overAt = this.now()
      room.result = { winner: g.rules.winner ?? 0, forfeit: false }
    }
    this.restartClock(room)
    room.broadcast({ ...m, hash: gameHash(g), clock: room.clockMsg(this.now()) })
    if (ended) room.broadcast({ t: 'over', ...room.result! })
  }

  /** Ends a running frame as a forfeit. */
  private forfeit(room: Room, loser: Player): void {
    room.overAt = this.now()
    room.clock = null
    room.result = { winner: other(loser), forfeit: true }
    room.broadcast({ t: 'over', ...room.result })
  }

  /** The clock of `seat` ran out: a level-0 computer move for it, or a forfeit after MAX_MISSED in a row. */
  private expire(room: Room, seat: Player): void {
    const s = room.seats[seat]!
    s.missed++
    if (s.missed >= MAX_MISSED) return this.forfeit(room, seat)
    const g = room.game!
    const shotNo = g.shotNo
    try {
      const mv = aiMove(structuredClone(g), AUTO_LEVEL, (g.seed + shotNo) >>> 0)
      const res = mv.kind === 'shot' ? this.tryPlay(room, mv.input) : this.tryDecide(room, mv.option)
      if (res !== true) throw new Error(`auto move refused: ${res}`)
      if (mv.kind === 'shot') this.moved(room, { t: 'shot', shotNo, seat, input: mv.input, auto: true })
      else this.moved(room, { t: 'decided', shotNo, seat, option: mv.option, auto: true })
    } catch (err) {
      // The frame goes on: the seat gets a fresh clock (the miss is counted).
      console.error(`room ${room.code}: auto move at ${shotNo} failed`, err)
      this.restartClock(room)
    }
  }

  private rematch(room: Room, seat: Player): void {
    if (!room.over || !room.seats[1]) return room.seats[seat]!.conn?.send({ t: 'error', reason: 'badMessage' })
    // the other player has left the room: nobody to play the next frame with
    const o = room.seats[other(seat)]!
    if (!o.conn && o.awaySince === null) return room.seats[seat]!.conn?.send({ t: 'left', seat: other(seat) })
    if (room.votes[seat]) return
    room.votes[seat] = true
    if (room.votes[other(seat)]) return this.startFrame(room, other(room.first))
    room.seats[other(seat)]?.conn?.send({ t: 'rematch', seat })
  }

  /** Leaving on purpose: a forfeit while the frame runs; a waiting room just closes. */
  private leave(conn: Conn): void {
    const at = this.where.get(conn)
    if (!at) return
    this.where.delete(conn)
    const { room, seat } = at
    const s = room.seats[seat]!
    if (s.conn !== conn) return
    s.conn = null
    s.awaySince = null
    if (!room.seats[1]) return this.remove(room)
    if (room.game && !room.over) {
      this.forfeit(room, seat)
      room.seats[other(seat)]?.conn?.send({ t: 'left', seat })
    } else {
      // after the frame: the other player learns it, and a rematch asked for meanwhile cannot happen
      room.votes = [false, false]
      room.seats[other(seat)]?.conn?.send({ t: 'left', seat })
    }
    if (!room.seats[0].conn && !room.seats[1].conn) this.remove(room)
  }

  /** The connection is gone: the seat waits for its player, the opponent is told; its clock keeps running. */
  closed(conn: Conn): void {
    const at = this.where.get(conn)
    if (!at) return
    this.where.delete(conn)
    const { room, seat } = at
    const s = room.seats[seat]!
    if (s.conn !== conn) return
    const now = this.now()
    s.conn = null
    s.awaySince = now
    room.seats[other(seat)]?.conn?.send({ t: 'away', seat, until: now + AWAY_MS })
  }

  private remove(room: Room, tell = false): void {
    for (const s of room.seats) {
      if (!s?.conn) continue
      if (tell) s.conn.send({ t: 'error', reason: 'noRoom' })
      this.where.delete(s.conn)
    }
    if (!this.rooms.delete(room.code)) return
    const n = (this.owned.get(room.owner) ?? 1) - 1
    if (n > 0) this.owned.set(room.owner, n)
    else this.owned.delete(room.owner)
  }

  private fail(conn: Conn, reason: NetError): void {
    const key = roomKey(conn.ip)
    const now = this.now()
    let f = this.failed.get(key)
    if (!f || now - f.since > FAILED_WINDOW) {
      f = { since: now, n: 0 }
      this.failed.set(key, f)
    }
    if (++f.n > MAX_FAILED) return conn.close()
    conn.send({ t: 'error', reason })
  }

  /** Clocks, away players and lifetimes. The server calls it every 250 ms. */
  tick(): void {
    const now = this.now()
    for (const [k, f] of this.failed) if (now - f.since > FAILED_WINDOW) this.failed.delete(k)
    let expired = 0
    // Round-robin: the rooms are walked from a start index that moves on past the last room served, so under the budget
    // the rooms late in the map are not starved by early ones that keep expiring.
    const all = [...this.rooms.values()]
    const start = all.length ? this.tickStart % all.length : 0
    for (let i = 0; i < all.length; i++) {
      const room = all[(start + i) % all.length]!
      try {
        if (this.tickRoom(room, now, expired >= MAX_EXPIRIES_PER_TICK)) {
          expired++
          this.tickStart = start + i + 1
        }
      } catch (err) {
        // One broken room must not stop the others: it is closed, its players are told.
        console.error(`room ${room.code} failed`, err)
        this.remove(room, true)
      }
    }
  }

  /** Returns true when an automatic move was played; with `noExpire` a due clock is left for the next tick. */
  private tickRoom(room: Room, now: number, noExpire: boolean): boolean {
    const [a, b] = room.seats
    if (!b) {
      if (!a.conn && a.awaySince !== null && now - a.awaySince >= AWAY_MS) { this.remove(room); return false }
      if (now - room.created >= WAIT_MS) this.remove(room, true)
      return false
    }
    if (room.over) {
      room.overAt ??= now
      room.clock = null
      if (now - room.overAt >= OVER_MS || (!a.conn && !b.conn)) this.remove(room, true)
      return false
    }
    const gone = room.seats.map((s) => !s!.conn && s!.awaySince !== null && now - s!.awaySince >= AWAY_MS)
    if (!a.conn && !b.conn) {
      if (gone[0] && gone[1]) this.remove(room)
      return false
    }
    for (const seat of [0, 1] as const) if (gone[seat]) { this.forfeit(room, seat); return false }
    if (a.conn && b.conn && now - room.lastActive >= IDLE_MS) { this.remove(room, true); return false }
    const c = room.clockMsg(now)
    if (c && c.leftMs <= 0 && !noExpire) {
      this.expire(room, c.seat)
      return true
    }
    return false
  }
}
