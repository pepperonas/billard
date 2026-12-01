import { describe, expect, it } from 'vitest'
import { aiMove } from '../../shared/ai/index.ts'
import { decide, eightRulesOf, gameHash, newGame, play, POTS_MAX, potsOf, rng, type EightState, type Game, type Player } from '../../shared/game/index.ts'
import { PotLog } from '../../client/src/game/tray.ts'
import { makeCode, type ClientMsg, type ServerMsg } from '../../shared/net/index.ts'
import {
  AWAY_MS, DECIDE_MS, IDLE_MS, MAX_FAILED, MIN_SHOT_GAP_MS, MAX_MISSED, MAX_ROOMS, MAX_ROOMS_PER_ADDRESS, MAX_EXPIRIES_PER_TICK, OVER_MS, Rooms, SHOT_MS, WAIT_MS, type Conn,
} from '../../server/rooms.ts'

/** A connection that records what it gets, as the wire would carry it (JSON round trip). */
class FakeConn implements Conn {
  msgs: ServerMsg[] = []
  closedWith: number | null = null
  constructor(public ip = '203.0.113.1') {}
  send(m: ServerMsg) {
    this.msgs.push(JSON.parse(JSON.stringify(m)) as ServerMsg)
  }
  close(code?: number) {
    this.closedWith = code ?? 1000
  }
  of<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }>[] {
    return this.msgs.filter((m) => m.t === t) as Extract<ServerMsg, { t: T }>[]
  }
  last<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }> | undefined {
    return this.of(t).at(-1)
  }
  errors(): string[] {
    return this.of('error').map((e) => e.reason)
  }
}

const SEED = 1
let t = 0

function rooms(o: { clockMs?: { shot: number; decide: number }; seed?: () => number; desync?: boolean } = {}) {
  t = 1_000_000
  let n = 0
  return new Rooms({ now: () => t, random: rng(7), token: () => `tok${++n}`, seed: o.seed ?? (() => SEED), clockMs: o.clockMs, desync: o.desync })
}

/** Moves the fake clock forward, ticking every 250 ms as the server does. */
function advance(r: Rooms, ms: number) {
  while (ms > 0) {
    const s = Math.min(250, ms)
    t += s
    ms -= s
    r.tick()
  }
}

function pair(r = rooms(), kind: '8ball' | 'snooker' = '8ball') {
  const a = new FakeConn('203.0.113.1')
  const b = new FakeConn('198.51.100.2')
  r.message(a, { t: 'create', v: 'dev', kind, name: 'Anna' })
  const code = a.last('room')!.code
  r.message(b, { t: 'join', v: 'dev', code, name: 'Bo' })
  return { r, a, b, code, room: r.room(code)! }
}

/** The legal break of seat `first` on a fresh game (level-0 computer move). */
function breakInput(kind: '8ball' | 'snooker' = '8ball', first: Player = 0) {
  const m = aiMove(newGame(kind, SEED, first), 0, SEED)
  if (m.kind !== 'shot') throw new Error('no break')
  return m.input
}

describe('rooms: create and join', () => {
  it('create answers room with a code from the injected random; join starts the same game for both, player 0 breaks', () => {
    const { a, b, code } = pair()
    expect(code).toBe(makeCode(rng(7)))
    const ra = a.last('room')!
    expect(ra).toMatchObject({ seat: 0, kind: '8ball' })
    expect(b.last('room')).toMatchObject({ code, seat: 1, kind: '8ball' })
    expect(ra.token).not.toBe(b.last('room')!.token)
    const sa = a.last('start')!
    const sb = b.last('start')!
    expect(sa.seat).toBe(0)
    expect(sb.seat).toBe(1)
    expect(sa.names).toEqual(['Anna', 'Bo'])
    expect(gameHash(sa.game)).toBe(gameHash(newGame('8ball', SEED, 0)))
    expect(gameHash(sb.game)).toBe(gameHash(sa.game))
    expect(sa.game.rules.turn).toBe(0)
    expect(sa.clock).toEqual({ seat: 0, leftMs: SHOT_MS, kind: 'shot' })
  })

  it('empty names stay empty on the server', () => {
    const r = rooms()
    const a = new FakeConn()
    const b = new FakeConn('198.51.100.2')
    r.message(a, { t: 'create', v: 'dev', kind: 'snooker', name: '' })
    r.message(b, { t: 'join', v: 'dev', code: a.last('room')!.code, name: '' })
    expect(a.last('start')!.names).toEqual(['', ''])
  })

  it('a full room refuses a third player; an unknown code gets noRoom', () => {
    const { r, code } = pair()
    const c = new FakeConn('192.0.2.9')
    r.message(c, { t: 'join', v: 'dev', code, name: 'C' })
    expect(c.errors()).toEqual(['roomFull'])
    r.message(c, { t: 'join', v: 'dev', code: code === 'AAAAAA' ? 'BBBBBB' : 'AAAAAA', name: 'C' })
    expect(c.errors()).toEqual(['roomFull', 'noRoom'])
  })

  it('messages outside a room get noRoom', () => {
    const r = rooms()
    const c = new FakeConn()
    const msgs: ClientMsg[] = [
      { t: 'shot', shotNo: 0, input: breakInput() }, { t: 'decide', shotNo: 0, option: 'reRack' }, { t: 'sync' }, { t: 'rematch' }, { t: 'leave' },
    ]
    for (const m of msgs) r.message(c, m)
    expect(c.errors()).toEqual(['noRoom', 'noRoom', 'noRoom', 'noRoom', 'noRoom'])
  })
})

describe('rooms: strokes', () => {
  it("player 0's break goes to both with the hash of a local replay", () => {
    const { r, a, b } = pair()
    const input = breakInput()
    r.message(a, { t: 'shot', shotNo: 0, input })
    const local = newGame('8ball', SEED, 0)
    expect(play(local, input).ok).toBe(true)
    for (const c of [a, b]) {
      const m = c.last('shot')!
      expect(m).toMatchObject({ shotNo: 0, seat: 0, auto: false, hash: gameHash(local) })
      expect(m.input).toEqual(input)
      expect(m.clock).toMatchObject({ seat: local.rules.turn, leftMs: SHOT_MS })
    }
  })

  it('a shot from the seat not on turn → notYourTurn, game unchanged', () => {
    const { r, a, b, room } = pair()
    const before = gameHash(room.game!)
    r.message(b, { t: 'shot', shotNo: 0, input: breakInput() })
    expect(b.errors()).toEqual(['notYourTurn'])
    expect(a.of('shot')).toEqual([])
    expect(b.of('shot')).toEqual([])
    expect(gameHash(room.game!)).toBe(before)
  })

  it('a stale shotNo → staleShot', () => {
    const { r, a, room } = pair()
    r.message(a, { t: 'shot', shotNo: 3, input: breakInput() })
    expect(a.errors()).toEqual(['staleShot'])
    expect(room.game!.shotNo).toBe(0)
  })

  it('a shot without place while in hand → placementRequired, game unchanged', () => {
    const { r, a, room } = pair()
    const before = gameHash(room.game!)
    const { place: _p, ...input } = breakInput()
    r.message(a, { t: 'shot', shotNo: 0, input })
    expect(a.errors()).toEqual(['placementRequired'])
    expect(gameHash(room.game!)).toBe(before)
  })

  it('the same shot sent twice → the second gets staleShot', () => {
    const { r, a, b, room } = pair()
    const input = breakInput()
    r.message(a, { t: 'shot', shotNo: 0, input })
    const after = gameHash(room.game!)
    r.message(a, { t: 'shot', shotNo: 0, input })
    expect(a.errors()).toEqual(['staleShot'])
    expect(b.of('shot').length).toBe(1)
    expect(gameHash(room.game!)).toBe(after)
  })

  it('the same shot sent twice after the turn has passed still gets staleShot', () => {
    const { r, a, b, room } = pair(rooms(), 'snooker')
    const input = breakInput('snooker')
    r.message(a, { t: 'shot', shotNo: 0, input })
    expect(room.game!.rules.turn).toBe(1)
    r.message(a, { t: 'shot', shotNo: 0, input })
    expect(a.errors()).toEqual(['staleShot'])
    expect(b.of('shot').length).toBe(1)
  })

  it('a decision outside the decision phase is refused by the game layer and changes nothing', () => {
    const { r, a, room } = pair()
    const before = gameHash(room.game!)
    r.message(a, { t: 'decide', shotNo: 0, option: 'reRack' })
    expect(a.errors()).toEqual(['noDecision'])
    expect(gameHash(room.game!)).toBe(before)
  })

  it('sync answers the sender with the server state and changes nothing', () => {
    const { r, a, b, room } = pair()
    r.message(a, { t: 'shot', shotNo: 0, input: breakInput() })
    const n = a.msgs.length
    const before = gameHash(room.game!)
    r.message(b, { t: 'sync' })
    expect(a.msgs.length).toBe(n)
    const s = b.last('state')!
    expect(gameHash(s.game)).toBe(before)
    expect(s.seat).toBe(1)
    expect(s.names).toEqual(['Anna', 'Bo'])
    expect(s.clock?.seat).toBe(room.game!.rules.turn)
    expect(gameHash(room.game!)).toBe(before)
  })
})

describe('rooms: clocks', () => {
  it('the shot clock runs out after 60 s: one auto shot that play accepts', () => {
    const { r, a, b, room } = pair()
    advance(r, SHOT_MS - 250)
    expect(a.of('shot')).toEqual([])
    advance(r, 250)
    expect(a.of('shot').length).toBe(1)
    const m = b.last('shot')!
    expect(m.auto).toBe(true)
    expect(m.seat).toBe(0)
    const local = newGame('8ball', SEED, 0)
    expect(play(local, m.input).ok).toBe(true)
    expect(m.hash).toBe(gameHash(local))
    expect(gameHash(room.game!)).toBe(gameHash(local))
  })

  it('three expiries in a row by one seat → over, forfeit, for the other seat', () => {
    // seat 1 keeps playing by hand (computer moves) whenever it is on turn; seat 0 never moves (snooker: no early end)
    const { r, a, b, room } = pair(rooms(), 'snooker')
    for (let i = 0; i < 40 && !a.last('over'); i++) {
      const g = room.game!
      if (g.rules.turn === 1 && g.rules.phase !== 'over') {
        const mv = aiMove(structuredClone(g), 0, 99 + i)
        advance(r, MIN_SHOT_GAP_MS) // b's strokes are paced like a person's (two in a row would be tooFast)
        r.message(b, mv.kind === 'shot' ? { t: 'shot', shotNo: g.shotNo, input: mv.input } : { t: 'decide', shotNo: g.shotNo, option: mv.option })
      } else advance(r, g.rules.phase === 'decision' ? DECIDE_MS : SHOT_MS)
    }
    const autos = a.msgs.filter((m) => (m.t === 'shot' || m.t === 'decided') && m.auto && m.seat === 0)
    expect(autos.length).toBe(MAX_MISSED - 1)
    expect(a.last('over')).toEqual({ t: 'over', winner: 1, forfeit: true })
    expect(b.last('over')).toEqual({ t: 'over', winner: 1, forfeit: true })
  })

  it("a seat's own move resets its count of missed clocks", () => {
    const { r, a, room } = pair(rooms(), 'snooker')
    advance(r, SHOT_MS) // seat 0 misses once (auto break)
    // whoever is on turn plays by hand now, so nobody misses twice in a row
    for (let i = 0; i < 6; i++) {
      const g = room.game!
      if (g.rules.phase === 'over') break
      const c = g.rules.turn === 0 ? a : (room.seats[1]!.conn as FakeConn)
      const mv = aiMove(structuredClone(g), 0, 7 + i)
      advance(r, MIN_SHOT_GAP_MS)
      r.message(c, mv.kind === 'shot' ? { t: 'shot', shotNo: g.shotNo, input: mv.input } : { t: 'decide', shotNo: g.shotNo, option: mv.option })
    }
    expect(room.seats[0].missed).toBe(0)
    expect(room.seats[1]!.missed).toBe(0)
  })

  it('the decision clock runs out after 30 s: the auto decision is one of rules.options', () => {
    const { r, a, room } = pair()
    // a break that hits nothing is a foul: the opponent decides
    r.message(a, { t: 'shot', shotNo: 0, input: { shot: { dir: { x: -1, y: 0 }, power: 0.4, a: 0, b: 0, elev: 0.087 }, place: breakInput().place } })
    const g = room.game!
    expect(g.rules.phase).toBe('decision')
    const options = [...(g.rules.options as string[])]
    const owner = g.rules.turn
    expect(a.last('shot')!.clock).toEqual({ seat: owner, leftMs: DECIDE_MS, kind: 'decide' })
    const n = a.of('decided').length
    advance(r, DECIDE_MS - 250)
    expect(a.of('decided').length).toBe(n)
    advance(r, 250)
    const d = a.last('decided')!
    expect(d.auto).toBe(true)
    expect(d.seat).toBe(owner)
    expect(options).toContain(d.option)
    expect(d.hash).toBe(gameHash(room.game!))
  })

  it('the clock option of Rooms shortens both clocks', () => {
    const { r, a } = pair(rooms({ clockMs: { shot: 3000, decide: 2000 } }))
    expect(a.last('start')!.clock).toEqual({ seat: 0, leftMs: 3000, kind: 'shot' })
    advance(r, 3000)
    expect(a.last('shot')!.auto).toBe(true)
  })
})

describe('rooms: away and resume', () => {
  it("a dropped seat: the other gets away; the clock does not run out on the away player's turn; after 60 s it forfeits", () => {
    const { r, a, b, code } = pair()
    r.closed(a)
    expect(b.last('away')).toEqual({ t: 'away', seat: 0, until: t + AWAY_MS })
    advance(r, AWAY_MS - 250)
    expect(b.of('shot')).toEqual([])
    expect(b.of('over')).toEqual([])
    advance(r, 250)
    expect(b.last('over')).toEqual({ t: 'over', winner: 1, forfeit: true })
    expect(b.of('shot')).toEqual([])
    expect(r.room(code)).toBeDefined()
  })

  it('a resume with the token within 60 s → state equal to the server game, and back to the other', () => {
    const { r, a, b, room, code } = pair()
    r.message(a, { t: 'shot', shotNo: 0, input: breakInput() })
    const token = a.of('room')[0]!.token
    r.closed(a)
    advance(r, 30_000)
    const a2 = new FakeConn('203.0.113.1')
    r.message(a2, { t: 'resume', v: 'dev', code, token })
    const s = a2.last('state')!
    expect(gameHash(s.game)).toBe(gameHash(room.game!))
    expect(s.seat).toBe(0)
    expect(s.names).toEqual(['Anna', 'Bo'])
    expect(b.last('back')).toEqual({ t: 'back', seat: 0 })
    advance(r, AWAY_MS)
    expect(b.of('over')).toEqual([])
    expect(a2.errors()).toEqual([])
  })

  it('the clock keeps running while the player on turn is away; a resume does not pause or reset it', () => {
    const { r, a, b, code } = pair()
    advance(r, 20_000)
    r.closed(a)
    advance(r, 30_000)
    const a2 = new FakeConn()
    r.message(a2, { t: 'resume', v: 'dev', code, token: a.of('room')[0]!.token })
    expect(a2.last('state')!.clock).toEqual({ seat: 0, leftMs: SHOT_MS - 50_000, kind: 'shot' })
    advance(r, SHOT_MS - 50_000 - 250)
    expect(b.of('shot')).toEqual([])
    advance(r, 250)
    expect(b.last('shot')!.auto).toBe(true)
  })

  it('an away player on turn is moved automatically when the clock runs out (before the 60 s away forfeit)', () => {
    const { r, a, b } = pair(rooms({ clockMs: { shot: 20_000, decide: 20_000 } }))
    r.closed(a)
    advance(r, 20_000)
    expect(b.last('shot')!.auto).toBe(true)
    expect(b.of('over')).toEqual([])
  })

  it('disconnecting and reconnecting every 30 s does not stall: auto move after 60 s, forfeit after 3 turns', () => {
    // seat 0 drops and resumes every 30 s of its own turns; seat 1 plays by hand whenever it is on turn (snooker: no early
    // end). The room's clock is never touched: every state is one the server really produces.
    const { r, a, b, code, room } = pair(rooms(), 'snooker')
    const token = a.of('room')[0]!.token
    let conn = a
    let reconnects = 0
    for (let i = 0; i < 80 && !b.last('over'); i++) {
      const g = room.game!
      expect([0, 1]).toContain(g.rules.turn)
      if (g.rules.turn === 1) {
        advance(r, MIN_SHOT_GAP_MS)
        const mv = aiMove(structuredClone(g), 0, 99 + i)
        advance(r, MIN_SHOT_GAP_MS) // b's strokes are paced like a person's (two in a row would be tooFast)
        r.message(b, mv.kind === 'shot' ? { t: 'shot', shotNo: g.shotNo, input: mv.input } : { t: 'decide', shotNo: g.shotNo, option: mv.option })
        expect(b.errors()).toEqual([])
      } else {
        advance(r, 30_000)
        if (b.last('over')) break
        r.closed(conn)
        const c = new FakeConn()
        r.message(c, { t: 'resume', v: 'dev', code, token })
        conn = c
        reconnects++
      }
    }
    const autos = b.msgs.filter((m) => (m.t === 'shot' || m.t === 'decided') && m.auto && m.seat === 0)
    expect(autos.length).toBe(MAX_MISSED - 1)
    expect(reconnects).toBeGreaterThanOrEqual(2 * (MAX_MISSED - 1))
    expect(b.last('over')).toEqual({ t: 'over', winner: 1, forfeit: true })
  })

  it('a resume on a live connection closes the old one', () => {
    const { r, a, b, code } = pair()
    const a2 = new FakeConn()
    r.message(a2, { t: 'resume', v: 'dev', code, token: a.of('room')[0]!.token })
    expect(a.closedWith).not.toBeNull()
    expect(a2.last('state')).toBeDefined()
    // the replaced connection is out of the room: its messages go nowhere
    r.message(a, { t: 'shot', shotNo: 0, input: breakInput() })
    expect(a.errors()).toEqual(['noRoom'])
    expect(b.of('shot')).toEqual([])
    r.closed(a) // the old socket's close event arrives late: it must not mark the seat away
    expect(b.of('away')).toEqual([])
    r.message(a2, { t: 'shot', shotNo: 0, input: breakInput() })
    expect(b.last('shot')!.seat).toBe(0)
  })

  it('a resume with a wrong token counts as a failure; 21 failures close the connection', () => {
    const { r, code } = pair()
    const x = new FakeConn('192.0.2.50')
    for (let i = 0; i < MAX_FAILED; i++) r.message(x, { t: 'resume', v: 'dev', code, token: 'wrong' })
    expect(x.errors()).toEqual(Array(MAX_FAILED).fill('badToken'))
    expect(x.closedWith).toBeNull()
    r.message(x, { t: 'resume', v: 'dev', code, token: 'wrong' })
    expect(x.closedWith).not.toBeNull()
    expect(x.errors().length).toBe(MAX_FAILED)
  })

  it('failed attempts share one budget per IPv6 /48: two /64 inside it add up', () => {
    const r = rooms()
    for (let i = 0; i < MAX_FAILED / 2; i++) {
      r.message(new FakeConn('2001:db8:1:1::1'), { t: 'join', v: 'dev', code: 'ZZZZZZ', name: '' })
      r.message(new FakeConn('2001:db8:1:2::1'), { t: 'join', v: 'dev', code: 'ZZZZZZ', name: '' })
    }
    const x = new FakeConn('2001:db8:1:3::7')
    r.message(x, { t: 'join', v: 'dev', code: 'ZZZZZZ', name: '' })
    expect(x.closedWith).not.toBeNull()
    const other = new FakeConn('2001:db8:2:1::1') // another /48: its own budget
    r.message(other, { t: 'join', v: 'dev', code: 'ZZZZZZ', name: '' })
    expect(other.closedWith).toBeNull()
  })

  it('failures count per address and the window clears after a minute', () => {
    const r = rooms()
    const x = new FakeConn('192.0.2.50')
    for (let i = 0; i < MAX_FAILED; i++) r.message(new FakeConn('192.0.2.50'), { t: 'join', v: 'dev', code: 'ZZZZZZ', name: '' })
    r.message(x, { t: 'join', v: 'dev', code: 'ZZZZZZ', name: '' })
    expect(x.closedWith).not.toBeNull()
    t += 60_001 // no tick: the window itself ends, not only the periodic clean-up
    const y = new FakeConn('192.0.2.50')
    r.message(y, { t: 'join', v: 'dev', code: 'ZZZZZZ', name: '' })
    expect(y.closedWith).toBeNull()
    expect(y.errors()).toEqual(['noRoom'])
  })
})

describe('rooms: lifetimes and limits', () => {
  it('a waiting room nobody joined is gone after 5 min', () => {
    expect(WAIT_MS).toBe(5 * 60_000)
    const r = rooms()
    const a = new FakeConn()
    r.message(a, { t: 'create', v: 'dev', kind: '8ball', name: '' })
    const code = a.last('room')!.code
    advance(r, WAIT_MS - 250)
    expect(r.room(code)).toBeDefined()
    advance(r, 250)
    expect(r.room(code)).toBeUndefined()
    expect(r.size).toBe(0)
    expect(a.errors()).toEqual(['noRoom'])
  })

  it('a finished room is gone after 5 min', () => {
    const { r, a, code } = pair()
    r.message(a, { t: 'leave' })
    advance(r, OVER_MS - 250)
    expect(r.room(code)).toBeDefined()
    advance(r, 250)
    expect(r.room(code)).toBeUndefined()
  })

  it('an idle room (both connected, no message for 10 min) is gone', () => {
    const { r, a, b, code } = pair(rooms({ clockMs: { shot: 60 * 60_000, decide: 60 * 60_000 } }))
    advance(r, 5 * 60_000)
    r.message(b, { t: 'sync' })
    advance(r, IDLE_MS - 250)
    expect(r.room(code)).toBeDefined()
    advance(r, 250)
    expect(r.room(code)).toBeUndefined()
    expect(a.errors()).toEqual(['noRoom'])
    expect(b.errors()).toEqual(['noRoom'])
  })

  it('rooms per address are limited: the next create gets tooMany', () => {
    const r = rooms()
    for (let i = 0; i < MAX_ROOMS_PER_ADDRESS; i++) r.message(new FakeConn('203.0.113.7'), { t: 'create', v: 'dev', kind: '8ball', name: '' })
    const c = new FakeConn('203.0.113.7')
    r.message(c, { t: 'create', v: 'dev', kind: '8ball', name: '' })
    expect(c.errors()).toEqual(['tooMany'])
    expect(r.size).toBe(MAX_ROOMS_PER_ADDRESS)
    // another address may still open one; IPv4 inside IPv6 counts as the same address
    const d = new FakeConn('::ffff:203.0.113.7')
    r.message(d, { t: 'create', v: 'dev', kind: '8ball', name: '' })
    expect(d.errors()).toEqual(['tooMany'])
    r.message(new FakeConn('203.0.113.8'), { t: 'create', v: 'dev', kind: '8ball', name: '' })
    expect(r.size).toBe(MAX_ROOMS_PER_ADDRESS + 1)
  })

  it('rooms in total are limited', () => {
    const r = rooms()
    for (let i = 0; i < MAX_ROOMS; i++) r.message(new FakeConn(`10.${i >> 8}.${i & 255}.1`), { t: 'create', v: 'dev', kind: '8ball', name: '' })
    expect(r.size).toBe(MAX_ROOMS)
    const c = new FakeConn('192.0.2.200')
    r.message(c, { t: 'create', v: 'dev', kind: '8ball', name: '' })
    expect(c.errors()).toEqual(['tooMany'])
    expect(r.size).toBe(MAX_ROOMS)
  })

  it('a second create on the same connection replaces its waiting room', () => {
    const r = rooms()
    const a = new FakeConn()
    r.message(a, { t: 'create', v: 'dev', kind: '8ball', name: '' })
    const first = a.last('room')!.code
    r.message(a, { t: 'create', v: 'dev', kind: 'snooker', name: '' })
    expect(r.room(first)).toBeUndefined()
    expect(r.size).toBe(1)
  })
})

describe('rooms: leave and rematch', () => {
  it('leave during a running game is a forfeit', () => {
    const { r, a, b } = pair()
    r.message(b, { t: 'leave' })
    expect(a.last('over')).toEqual({ t: 'over', winner: 0, forfeit: true })
    r.message(a, { t: 'shot', shotNo: 0, input: breakInput() })
    expect(a.errors()).toEqual(['over'])
  })

  it('rematch needs both players; the second frame is broken by player 1', () => {
    let n = 0
    const r = rooms({ seed: () => [5, 6][n++]! })
    const { a, b, room } = pair(r)
    // end the frame directly (a played-out frame is covered by the full game below)
    room.game!.rules = { ...room.game!.rules, phase: 'over', winner: 0 } as Game['rules']
    r.message(a, { t: 'shot', shotNo: room.game!.shotNo, input: breakInput() })
    expect(a.errors()).toEqual(['over'])
    r.message(a, { t: 'rematch' })
    expect(b.last('rematch')).toEqual({ t: 'rematch', seat: 0 })
    expect(a.of('start').length).toBe(1)
    r.message(a, { t: 'rematch' }) // twice from the same seat is still one vote
    expect(a.of('start').length).toBe(1)
    expect(b.of('rematch').length).toBe(1)
    r.message(b, { t: 'rematch' })
    const s = a.last('start')!
    expect(a.of('start').length).toBe(2)
    expect(s.game.rules.turn).toBe(1)
    expect(gameHash(s.game)).toBe(gameHash(newGame('8ball', 6, 1)))
    expect(s.clock).toEqual({ seat: 1, leftMs: SHOT_MS, kind: 'shot' })
    expect(gameHash(b.last('start')!.game)).toBe(gameHash(s.game))
  })

  it('rematch while the frame runs is refused', () => {
    const { r, a, b } = pair()
    r.message(a, { t: 'rematch' })
    expect(a.errors()).toEqual(['badMessage'])
    expect(b.of('rematch')).toEqual([])
  })

})

/** Replays every broadcast stroke/decision on a local game and checks its hash; returns the local game. */
function follow(c: FakeConn, from: number): { game: Game; checked: number } {
  const start = c.of('start').at(-1)!
  // the client takes the variant from the server's start
  const eightRules = start.game.rules.kind === '8ball' ? eightRulesOf(start.game.rules) : undefined
  const game = newGame(start.game.kind, start.game.seed, start.game.rules.turn, { eightRules })
  let checked = 0
  for (const m of c.msgs.slice(from)) {
    if (m.t === 'shot') {
      expect(play(game, m.input).ok).toBe(true)
    } else if (m.t === 'decided') {
      expect(decide(game, m.option).ok).toBe(true)
    } else continue
    expect(m.hash).toBe(gameHash(game))
    checked++
  }
  return { game, checked }
}

describe('rooms: full game driven by two level-0 computer players', () => {
  it('8-ball seed 1 reaches over; every broadcast hash equals a local replay', () => {
    const { r, a, b, room } = pair()
    const start = a.msgs.findIndex((m) => m.t === 'start')
    for (let i = 0; i < 300 && !a.last('over'); i++) {
      // each player decides from its own replayed game, not from the server's
      const mine = follow(a, start).game
      expect(gameHash(mine)).toBe(gameHash(room.game!))
      const c = mine.rules.turn === 0 ? a : b
      const mv = aiMove(mine, 0, (mine.seed + mine.shotNo) >>> 0)
      // the room takes strokes at most once a second (a person never comes near; the page plays the last one first)
      advance(r, MIN_SHOT_GAP_MS)
      r.message(c, mv.kind === 'shot' ? { t: 'shot', shotNo: mine.shotNo, input: mv.input } : { t: 'decide', shotNo: mine.shotNo, option: mv.option })
    }
    const over = a.last('over')!
    expect(over.forfeit).toBe(false)
    const fa = follow(a, start)
    const fb = follow(b, b.msgs.findIndex((m) => m.t === 'start'))
    expect(fa.checked).toBe(fb.checked)
    expect(fa.game.rules.phase).toBe('over')
    expect(over.winner).toBe(fa.game.rules.winner)
    expect(b.last('over')).toEqual(over)
    const final = a.msgs.filter((m) => m.t === 'shot' || m.t === 'decided').at(-1)!
    expect(final.clock).toBeNull()
    expect(a.errors()).toEqual([])
    expect(b.errors()).toEqual([])
  }, 120_000)
})

describe('rooms: tick budget', () => {
  it('one tick plays at most MAX_EXPIRIES_PER_TICK automatic moves; the rest follow on the next tick', () => {
    const r = rooms({ clockMs: { shot: 1000, decide: 1000 } })
    const pairs = Array.from({ length: MAX_EXPIRIES_PER_TICK + 3 }, (_, i) => {
      const a = new FakeConn(`203.0.113.${i + 1}`)
      const b = new FakeConn(`198.51.100.${i + 1}`)
      r.message(a, { t: 'create', v: 'dev', kind: '8ball', name: 'A' })
      r.message(b, { t: 'join', v: 'dev', code: a.last('room')!.code, name: 'B' })
      return a
    })
    t += 1500
    const autos = () => pairs.filter((a) => a.of('shot').some((s) => s.auto)).length
    expect(MAX_EXPIRIES_PER_TICK).toBe(1)
    for (let i = 1; i <= pairs.length; i++) {
      r.tick()
      expect(autos()).toBe(i)
    }
  })
})

describe('rooms: tick budget fairness', () => {
  it('round-robin: with every clock run out and one auto move per tick, each of 5 rooms gets its move within 5 ticks', () => {
    const r = rooms({ clockMs: { shot: 1000, decide: 1000 } })
    const firsts = Array.from({ length: 5 }, (_, i) => {
      const a = new FakeConn(`203.0.113.${i + 1}`)
      const b = new FakeConn(`198.51.100.${i + 1}`)
      r.message(a, { t: 'create', v: 'dev', kind: '8ball', name: 'A' })
      r.message(b, { t: 'join', v: 'dev', code: a.last('room')!.code, name: 'B' })
      return a
    })
    // every tick all 5 clocks are due again (a served room's new clock runs out as well): without the rotating start the
    // first room would take every tick's single move
    for (let i = 0; i < 5; i++) {
      t += 1500
      r.tick()
    }
    expect(firsts.map((a) => a.of('shot').filter((s) => s.auto).length)).toEqual([1, 1, 1, 1, 1])
  })

  it('a room removed partway through the rotation: the start index stays valid and every remaining room still gets its move', () => {
    const r = rooms({ clockMs: { shot: 1000, decide: 1000 } })
    const made = Array.from({ length: 5 }, (_, i) => {
      const a = new FakeConn(`203.0.113.${i + 1}`)
      const b = new FakeConn(`198.51.100.${i + 1}`)
      r.message(a, { t: 'create', v: 'dev', kind: '8ball', name: 'A' })
      const code = a.last('room')!.code
      r.message(b, { t: 'join', v: 'dev', code, name: 'B' })
      return { a, b, code }
    })
    const autos = (i: number) => made[i]!.a.of('shot').filter((s) => s.auto).length
    for (let i = 0; i < 2; i++) { t += 1500; r.tick() }
    expect([autos(0), autos(1), autos(2)]).toEqual([1, 1, 0])
    r.message(made[3]!.a, { t: 'leave' }) // room 3 is over (forfeit) and goes away OVER_MS later, inside a tick
    expect(made[3]!.b.of('over').length).toBe(1)
    // the first tick notes when room 3 ended, the second (OVER_MS later, still below IDLE_MS) removes it mid-walk
    for (const dt of [1500, OVER_MS]) { t += dt; expect(() => r.tick()).not.toThrow() }
    expect(r.room(made[3]!.code)).toBeUndefined()
    expect([autos(2), autos(4)]).toEqual([1, 1])
    for (let i = 0; i < 4; i++) { t += 1500; r.tick() }
    expect([0, 1, 2, 4].map((i) => autos(i) >= 1)).toEqual([true, true, true, true])
    expect(made[3]!.a.of('shot').filter((s) => s.auto)).toEqual([])
  })
})

describe('rooms: task 5 fixes', () => {
  it('a create refused by the limits costs nothing: the running room of the connection is not left', () => {
    const { r, a, b, room } = pair()
    for (let i = 0; i < MAX_ROOMS_PER_ADDRESS - 1; i++) r.message(new FakeConn('203.0.113.1'), { t: 'create', v: 'dev', kind: '8ball', name: '' })
    r.message(a, { t: 'create', v: 'dev', kind: '8ball', name: '' })
    expect(a.errors()).toEqual(['tooMany'])
    expect(b.of('over')).toEqual([])
    expect(room.seats[0].conn).toBe(a)
    r.message(a, { t: 'shot', shotNo: 0, input: breakInput() })
    expect(b.last('shot')!.seat).toBe(0)
  })

  it('at the limit a create still replaces the own waiting room (it frees its place)', () => {
    const r = rooms()
    const a = new FakeConn('203.0.113.9')
    r.message(a, { t: 'create', v: 'dev', kind: '8ball', name: '' })
    const first = a.last('room')!.code
    for (let i = 0; i < MAX_ROOMS_PER_ADDRESS - 1; i++) r.message(new FakeConn('203.0.113.9'), { t: 'create', v: 'dev', kind: '8ball', name: '' })
    r.message(a, { t: 'create', v: 'dev', kind: 'snooker', name: '' })
    expect(a.errors()).toEqual([])
    expect(r.room(first)).toBeUndefined()
    expect(a.last('room')!.kind).toBe('snooker')
  })

  it('joining a room whose creator is away tells the joiner (away with the deadline)', () => {
    const r = rooms()
    const a = new FakeConn('203.0.113.1')
    const b = new FakeConn('198.51.100.2')
    r.message(a, { t: 'create', v: 'dev', kind: '8ball', name: 'Anna' })
    const code = a.last('room')!.code
    r.closed(a)
    const since = t
    advance(r, 5000)
    r.message(b, { t: 'join', v: 'dev', code, name: 'Bo' })
    expect(b.last('start')).toBeDefined()
    expect(b.last('away')).toEqual({ t: 'away', seat: 0, until: since + AWAY_MS })
  })

  it('a rematch that starts while a seat is away tells the other seat', () => {
    const { r, a, b, room } = pair()
    room.game!.rules = { ...room.game!.rules, phase: 'over', winner: 0 } as Game['rules']
    r.message(a, { t: 'rematch' })
    r.closed(a)
    const since = t
    const from = b.msgs.length
    r.message(b, { t: 'rematch' })
    expect(b.of('start').length).toBe(2)
    // after the new frame's start (the client resets its away state on start)
    const after = b.msgs.slice(from)
    const s = after.findIndex((m) => m.t === 'start')
    expect(after.slice(s + 1)).toContainEqual({ t: 'away', seat: 0, until: since + AWAY_MS })
  })

  it('a leave after the frame is over tells the other seat (left) and drops a pending rematch request', () => {
    const { r, a, b, room } = pair()
    room.game!.rules = { ...room.game!.rules, phase: 'over', winner: 0 } as Game['rules']
    r.message(b, { t: 'rematch' })
    expect(a.last('rematch')).toEqual({ t: 'rematch', seat: 1 })
    r.message(b, { t: 'leave' })
    expect(a.last('left')).toEqual({ t: 'left', seat: 1 })
    expect(room.votes).toEqual([false, false])
    r.message(a, { t: 'rematch' })
    expect(a.of('start').length).toBe(1)
    expect(a.last('left')).toEqual({ t: 'left', seat: 1 })
  })

  it('a shot that arrives after the clock ran out but before the tick: refused (staleShot), no auto move here; the tick plays it', () => {
    const { r, a, b, room } = pair()
    t += SHOT_MS
    r.message(a, { t: 'shot', shotNo: 0, input: breakInput() })
    expect(a.errors()).toEqual(['staleShot'])
    expect(b.of('shot')).toEqual([])
    expect(room.game!.shotNo).toBe(0)
    r.message(a, { t: 'decide', shotNo: 0, option: 'playOn' } as unknown as ClientMsg)
    expect(b.of('shot')).toEqual([])
    r.tick()
    const auto = b.last('shot')!
    expect(auto.auto).toBe(true)
    expect(b.of('shot').length).toBe(1)
    expect(room.game!.shotNo).toBe(1)
    expect(auto.hash).toBe(gameHash(room.game!))
  })

  it('late messages never run the auto move search: many rooms, many late shots, no auto move until the tick (and one per tick)', () => {
    const r = rooms()
    const ps = Array.from({ length: 3 }, (_, i) => {
      const a = new FakeConn(`203.0.113.${10 + i}`)
      const b = new FakeConn(`198.51.100.${10 + i}`)
      r.message(a, { t: 'create', v: 'dev', kind: '8ball', name: 'A' })
      r.message(b, { t: 'join', v: 'dev', code: a.last('room')!.code, name: 'B' })
      return { a, b }
    })
    t += SHOT_MS
    for (const { a } of ps) for (let i = 0; i < 5; i++) r.message(a, { t: 'shot', shotNo: 0, input: breakInput() })
    expect(ps.every(({ b }) => b.of('shot').length === 0)).toBe(true)
    r.tick()
    expect(ps.filter(({ b }) => b.of('shot').length === 1).length).toBe(MAX_EXPIRIES_PER_TICK)
  })

  it('the race the other way: the tick plays the auto move first, the late shot with the old shotNo gets staleShot, the game unchanged', () => {
    const { r, a, b, room } = pair()
    advance(r, SHOT_MS)
    expect(b.last('shot')!.auto).toBe(true)
    const h = gameHash(room.game!)
    r.message(a, { t: 'shot', shotNo: 0, input: breakInput() })
    expect(a.errors()).toEqual(['staleShot'])
    expect(gameHash(room.game!)).toBe(h)
    expect(b.of('shot').length).toBe(1)
  })

  it('debug desync: the broadcast hash is the hash of a game the clients cannot reproduce; the state carries that game', () => {
    const { r, a, b, room } = pair(rooms({ desync: true }))
    r.message(a, { t: 'shot', shotNo: 0, input: breakInput() })
    const m = b.last('shot')!
    const local = newGame('8ball', SEED, 0)
    play(local, m.input)
    expect(m.hash).not.toBe(gameHash(local))
    expect(m.hash).toBe(gameHash(room.game!))
    r.message(b, { t: 'sync' })
    expect(gameHash(b.last('state')!.game)).toBe(m.hash)
  })
})

describe('rooms: final fixes', () => {
  it('a player who resumes after a forfeit gets the state and then the end (the rules alone still run)', () => {
    const { r, a, b, code, room } = pair()
    const token = b.last('room')!.token
    r.closed(b)
    advance(r, AWAY_MS)
    expect(a.last('over')).toEqual({ t: 'over', winner: 0, forfeit: true })
    expect(room.game!.rules.phase).not.toBe('over')
    const b2 = new FakeConn('198.51.100.2')
    r.message(b2, { t: 'resume', v: 'dev', code, token })
    const i = b2.msgs.findIndex((m) => m.t === 'state')
    expect(i).toBeGreaterThanOrEqual(0)
    expect(b2.msgs[i + 1]).toEqual({ t: 'over', winner: 0, forfeit: true })
    expect(b2.last('state')!.clock).toBeNull()
    // a sync after the end gets the end again
    r.message(b2, { t: 'sync' })
    expect(b2.msgs.at(-1)).toEqual({ t: 'over', winner: 0, forfeit: true })
    expect(b2.msgs.at(-2)!.t).toBe('state')
    // and a running frame's state comes alone
    const p = pair()
    p.r.message(p.b, { t: 'sync' })
    expect(p.b.msgs.at(-1)!.t).toBe('state')
  })

  it('a frame ended by its last stroke: a sync gets the state and the end with the rules\' winner', () => {
    const { r, a, b, room } = pair()
    room.game!.rules = { ...room.game!.rules, phase: 'over', winner: 1 } as Game['rules']
    r.message(a, { t: 'sync' })
    expect(a.msgs.at(-1)).toEqual({ t: 'over', winner: 1, forfeit: false })
    void b
  })

  it('a stroke less than MIN_SHOT_GAP_MS after the previous accepted one gets tooFast and changes nothing', () => {
    const { r, a, b, room } = pair(rooms(), 'snooker')
    expect(MIN_SHOT_GAP_MS).toBe(1000)
    r.message(a, { t: 'shot', shotNo: 0, input: breakInput('snooker') })
    expect(room.game!.rules.turn).toBe(1)
    // the break may leave a decision for b (a foul): decisions are not paced, take it first
    const first = aiMove(structuredClone(room.game!), 0, 3)
    if (first.kind === 'decide') r.message(b, { t: 'decide', shotNo: room.game!.shotNo, option: first.option })
    const g = room.game!
    const on = g.rules.turn === 0 ? a : b // a put-back hands the table back to a
    const mv = aiMove(structuredClone(g), 0, 3)
    if (mv.kind !== 'shot') throw new Error('expected a shot')
    advance(r, 200)
    const before = gameHash(room.game!)
    const shots = a.of('shot').length
    r.message(on, { t: 'shot', shotNo: g.shotNo, input: mv.input })
    expect(on.errors()).toEqual(['tooFast'])
    expect(gameHash(room.game!)).toBe(before)
    expect(a.of('shot').length).toBe(shots)
    // a second later the same stroke is taken
    advance(r, MIN_SHOT_GAP_MS - 200)
    r.message(on, { t: 'shot', shotNo: g.shotNo, input: mv.input })
    expect(on.errors()).toEqual(['tooFast'])
    expect(a.of('shot').length).toBe(shots + 1)
  })

  it('a refused stroke does not start the gap; decisions are not paced', () => {
    const { r, a, room } = pair()
    const { place: _p, ...noPlace } = breakInput()
    r.message(a, { t: 'shot', shotNo: 0, input: noPlace })
    expect(a.errors()).toEqual(['placementRequired'])
    // a foul break (hits nothing): the opponent decides at once, within the gap
    r.message(a, { t: 'shot', shotNo: 0, input: { shot: { dir: { x: -1, y: 0 }, power: 0.4, a: 0, b: 0, elev: 0.087 }, place: breakInput().place } })
    expect(a.errors()).toEqual(['placementRequired'])
    expect(room.game!.rules.phase).toBe('decision')
    const opt = room.game!.rules.options[0]!
    r.message(room.seats[1]!.conn as FakeConn, { t: 'decide', shotNo: room.game!.shotNo, option: opt as never })
    expect((room.seats[1]!.conn as FakeConn).errors()).toEqual([])
    expect(room.game!.rules.phase).not.toBe('decision')
  })

  it('a resume after the frame resends the other seat\'s rematch request, or that the other seat left', () => {
    const { r, a, b, code, room } = pair()
    room.game!.rules = { ...room.game!.rules, phase: 'over', winner: 0 } as Game['rules']
    const token = b.last('room')!.token
    r.closed(b)
    r.message(a, { t: 'rematch' })
    const b2 = new FakeConn('198.51.100.2')
    r.message(b2, { t: 'resume', v: 'dev', code, token })
    const s = b2.msgs.findIndex((m) => m.t === 'state')
    expect(b2.msgs.slice(s).map((m) => m.t)).toEqual(['state', 'over', 'rematch'])
    expect(b2.last('rematch')).toEqual({ t: 'rematch', seat: 0 })
    // the other way: A leaves after the frame; B's resume on a new connection (a reload, the old socket not closed yet)
    // says so again
    r.message(a, { t: 'leave' })
    expect(b2.last('left')).toEqual({ t: 'left', seat: 0 })
    const b3 = new FakeConn('198.51.100.2')
    r.message(b3, { t: 'resume', v: 'dev', code, token })
    expect(b3.msgs.map((m) => m.t)).toContain('left')
    expect(b3.last('left')).toEqual({ t: 'left', seat: 0 })
    expect(b3.of('rematch')).toEqual([])
  })

  it('rooms per IPv6 address count per /48 (65536 /64 networks of one customer share the limit)', () => {
    const r = rooms()
    for (let i = 0; i < MAX_ROOMS_PER_ADDRESS; i++) r.message(new FakeConn(`2001:db8:7:${i.toString(16)}::1`), { t: 'create', v: 'dev', kind: '8ball', name: '' })
    const c = new FakeConn('2001:db8:7:ffff::9')
    r.message(c, { t: 'create', v: 'dev', kind: '8ball', name: '' })
    expect(c.errors()).toEqual(['tooMany'])
    const d = new FakeConn('2001:db8:8::1')
    r.message(d, { t: 'create', v: 'dev', kind: '8ball', name: '' })
    expect(d.errors()).toEqual([])
  })
})

describe('rooms: 8-ball rule variant', () => {
  const pubPair = (eightRules?: 'wpa' | 'pub') => {
    const r = rooms()
    const a = new FakeConn('203.0.113.1')
    const b = new FakeConn('198.51.100.2')
    r.message(a, eightRules ? { t: 'create', v: 'dev', kind: '8ball', name: 'Anna', eightRules } : { t: 'create', v: 'dev', kind: '8ball', name: 'Anna' })
    const code = a.last('room')!.code
    r.message(b, { t: 'join', v: 'dev', code, name: 'Bo' })
    return { r, a, b, code }
  }
  /** A break of seat 0 on seed 1 that pots stripes only (found by search; the WPA table stays open with it). */
  const oneGroupBreak = () => {
    const L = newGame('8ball', SEED, 0).world.table.length
    return { shot: { dir: { x: 1, y: -0.021 }, power: 8, a: 0, b: 0, elev: 0.087 }, place: { x: -L / 4 - 0.1, y: 0.1 } }
  }
  it('create with pub: room and start carry it to both, the game is built with it', () => {
    const { a, b } = pubPair('pub')
    for (const c of [a, b]) {
      expect(c.last('room')).toMatchObject({ kind: '8ball', eightRules: 'pub' })
      const s = c.last('start')!
      expect(s.eightRules).toBe('pub')
      expect((s.game.rules as EightState).variant).toBe('pub')
      expect(gameHash(s.game)).toBe(gameHash(newGame('8ball', SEED, 0, { eightRules: 'pub' })))
    }
  })
  it('without eightRules: WPA, the start game is the plain WPA game (hash unchanged)', () => {
    const { a } = pubPair()
    expect(a.last('room')!.eightRules).toBe('wpa')
    expect(a.last('start')!.eightRules).toBe('wpa')
    expect(gameHash(a.last('start')!.game)).toBe(gameHash(newGame('8ball', SEED, 0)))
  })
  it('snooker rooms carry no 8-ball rules', () => {
    const r = rooms()
    const a = new FakeConn()
    const b = new FakeConn('198.51.100.2')
    r.message(a, { t: 'create', v: 'dev', kind: 'snooker', name: '', eightRules: 'pub' })
    r.message(b, { t: 'join', v: 'dev', code: a.last('room')!.code, name: '' })
    expect(a.last('room')!.eightRules).toBeUndefined()
    expect(a.last('start')!.eightRules).toBeUndefined()
    expect(gameHash(a.last('start')!.game)).toBe(gameHash(newGame('snooker', SEED, 0)))
  })
  it('a break that pots one group assigns it, and both clients replay to the same hash', () => {
    const { r, a, b } = pubPair('pub')
    const from = a.msgs.length
    r.message(a, { t: 'shot', shotNo: 0, input: oneGroupBreak() })
    expect(a.errors()).toEqual([])
    for (const c of [a, b]) {
      const { game, checked } = follow(c, c === a ? from : 0)
      expect(checked).toBe(1)
      expect(game.rules).toMatchObject({ phase: 'groups', groups: ['stripes', 'solids'], turn: 0, variant: 'pub' })
    }
    expect(a.last('shot')!.hash).toBe(b.last('shot')!.hash)
  })
  it('the rematch keeps the variant', () => {
    const { r, a, b, code } = pubPair('pub')
    const room = r.room(code)!
    room.game!.rules = { ...(room.game!.rules as EightState), phase: 'over', winner: 1 }
    room.overAt = t
    r.message(a, { t: 'rematch' })
    r.message(b, { t: 'rematch' })
    expect(a.of('start')).toHaveLength(2)
    const s = a.last('start')!
    expect(s.eightRules).toBe('pub')
    expect((s.game.rules as EightState).variant).toBe('pub')
  })
})

describe('rooms: the build version', () => {
  it('create, join and resume with another version are answered `version` and change nothing', () => {
    t = 1_000_000
    let n = 0
    const r = new Rooms({ now: () => t, random: rng(7), token: () => `tok${++n}`, seed: () => SEED, version: 'b2' })
    const a = new FakeConn('203.0.113.1')
    r.message(a, { t: 'create', v: 'b1', kind: '8ball', name: 'A' })
    expect(a.errors()).toEqual(['version'])
    expect(r.size).toBe(0)
    r.message(a, { t: 'create', v: 'b2', kind: '8ball', name: 'A' })
    const code = a.last('room')!.code
    const b = new FakeConn('198.51.100.2')
    r.message(b, { t: 'join', v: 'b1', code, name: 'B' })
    expect(b.errors()).toEqual(['version'])
    expect(r.room(code)!.seats[1]).toBeNull()
    const c = new FakeConn('198.51.100.3')
    r.message(c, { t: 'resume', v: 'b1', code, token: a.last('room')!.token })
    expect(c.errors()).toEqual(['version'])
    expect(r.room(code)!.seats[0].conn).toBe(a)
    // the right version is let in
    r.message(b, { t: 'join', v: 'b2', code, name: 'B' })
    expect(b.last('start')).toBeDefined()
  })
  it('without a version option the server takes its own build (`dev` from source)', () => {
    const { a } = pair()
    expect(a.errors()).toEqual([])
  })
})

/** A seed whose level-0 break (by seat 0) pots at least one object ball. */
function pottingSeed(kind: '8ball' | 'snooker' = '8ball'): number {
  for (let s = 1; s < 200; s++) {
    const g = newGame(kind, s, 0)
    const m = aiMove(structuredClone(g), 0, s)
    if (m.kind !== 'shot') continue
    const res = play(g, m.input)
    if (res.ok && potsOf(res.events).length > 0) return s
  }
  throw new Error('no potting seed')
}

describe('rooms: the frame\'s pots (the trays of a page that reloaded)', () => {
  it('every accepted stroke that potted balls is kept as { shotNo, shooter, ids, foul }; start and state carry the list', () => {
    const seed = pottingSeed()
    const { r, a, b, room } = pair(rooms({ seed: () => seed }))
    expect(a.last('start')!.pots).toEqual([])
    const local = newGame('8ball', seed, 0)
    const input = aiMove(structuredClone(local), 0, seed)
    if (input.kind !== 'shot') throw new Error('no break')
    const res = play(local, input.input)
    if (!res.ok) throw new Error('break refused')
    r.message(a, { t: 'shot', shotNo: 0, input: input.input })
    const first = { shotNo: 0, shooter: 0, ids: potsOf(res.events), foul: res.verdict.foul !== null }
    expect(first.ids.length).toBeGreaterThan(0)
    expect(room.pots).toEqual([first])
    // a few more strokes (level-0 moves of whoever is on turn): only the potting ones are kept, in order
    const want = [first]
    for (let i = 0; i < 6 && room.game!.rules.phase !== 'over'; i++) {
      t += MIN_SHOT_GAP_MS
      const g = room.game!
      const mv = aiMove(structuredClone(g), 0, (g.seed + g.shotNo) >>> 0)
      const seat = g.rules.turn
      const conn = seat === 0 ? a : b
      if (mv.kind === 'decide') {
        r.message(conn, { t: 'decide', shotNo: g.shotNo, option: mv.option })
        if (['reRack', 'reBreakSelf', 'reBreakOpponent'].includes(mv.option)) want.length = 0
        continue
      }
      const copy = structuredClone(g)
      const rr = play(copy, mv.input)
      const shotNo = g.shotNo
      r.message(conn, { t: 'shot', shotNo, input: mv.input })
      if (rr.ok && potsOf(rr.events).length) want.push({ shotNo, shooter: seat, ids: potsOf(rr.events), foul: rr.verdict.foul !== null })
    }
    expect(room.pots).toEqual(want)
    r.message(b, { t: 'sync' })
    expect(b.last('state')!.pots).toEqual(want)
  })
  it('a re-rack decision clears the list; another decision does not', () => {
    for (const [option, cleared] of [['reRack', true], ['reBreakSelf', true], ['reBreakOpponent', true], ['acceptTable', false]] as const) {
      const { r, a, room } = pair()
      room.pots.push({ shotNo: 0, shooter: 0, ids: [9], foul: false })
      room.game!.shotNo = 1
      room.game!.rules = { ...room.game!.rules, phase: 'decision', options: [option], turn: 0 } as Game['rules']
      r.message(a, { t: 'decide', shotNo: 1, option })
      expect(a.errors(), option).toEqual([])
      expect(room.pots.length, option).toBe(cleared ? 0 : 1)
    }
  })
  it('a rematch starts the new frame with an empty list', () => {
    const { r, a, b, room } = pair()
    room.pots.push({ shotNo: 0, shooter: 0, ids: [9], foul: false })
    room.game!.rules = { ...room.game!.rules, phase: 'over', winner: 0 } as Game['rules']
    r.message(a, { t: 'shot', shotNo: room.game!.shotNo, input: breakInput() })
    r.message(a, { t: 'rematch' })
    r.message(b, { t: 'rematch' })
    expect(room.pots).toEqual([])
    expect(a.last('start')!.pots).toEqual([])
  })
  it('keeps at most POTS_MAX entries, as the client\'s log does: the oldest go', () => {
    const seed = pottingSeed()
    const { r, a, room } = pair(rooms({ seed: () => seed }))
    const old = Array.from({ length: POTS_MAX }, (_, i) => ({ shotNo: -POTS_MAX + i, shooter: 0 as const, ids: [9], foul: false }))
    room.pots.push(...old)
    r.message(a, { t: 'shot', shotNo: 0, input: aiMoveShot(newGame('8ball', seed, 0), seed) })
    expect(a.errors()).toEqual([])
    expect(room.pots.length).toBe(POTS_MAX)
    expect(room.pots[0]).toEqual(old[1])
    expect(room.pots.at(-1)!.shotNo).toBe(0)
    expect(PotLog.MAX).toBe(POTS_MAX)
  })
  it('a resume mid-frame gets the list in its state', () => {
    const seed = pottingSeed()
    const { r, a, room, code } = pair(rooms({ seed: () => seed }))
    r.message(a, { t: 'shot', shotNo: 0, input: aiMoveShot(newGame('8ball', seed, 0), seed) })
    const token = a.last('room')!.token
    r.closed(a)
    const a2 = new FakeConn('203.0.113.1')
    r.message(a2, { t: 'resume', v: 'dev', code, token })
    expect(a2.last('state')!.pots).toEqual(room.pots)
    expect(room.pots.length).toBe(1)
  })
})

function aiMoveShot(g: Game, seed: number) {
  const m = aiMove(structuredClone(g), 0, seed)
  if (m.kind !== 'shot') throw new Error('no shot')
  return m.input
}
