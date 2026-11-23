import { describe, expect, it, vi } from 'vitest'
import { decide, gameHash, newGame, play, type Game, type PlayInput } from '../../shared/game/index.ts'
import type { ServerMsg } from '../../shared/net/index.ts'
import { OnlineGame, SERVER_WAIT_MS } from '../../client/src/net/online.ts'
import { ShotController, SyncRunner, type ShotRunner } from '../../client/src/game/controller.ts'
import { freeSpot } from '../../client/src/game/placement.ts'
import { AiTurn } from '../../client/src/game/ai-turn.ts'
import { fakeConnection, memoryStorage, type FakeSocket } from '../helpers/net-fakes.ts'
import { ROOM_KEY } from '../../client/src/net/connection.ts'
import { AdoptQueue, shouldAdopt } from '../../client/src/net/adopt.ts'
import { staleDecision } from '../../client/src/app/decision-dialog.ts'

const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}
const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v))

/** The break: the cue ball placed on its suggested kitchen spot, a firm hit up the table. */
function breakInput(g: Game): PlayInput {
  return { place: freeSpot(g.world, 'kitchen')!, shot: { dir: { x: 1, y: 0.01 }, power: 5, a: 0, b: 0, elev: 0.087 } }
}

/** What the server would send after `input` on `g` (its own copy, `play` as the server runs it). */
function serverShot(g: Game, input: PlayInput, seat: 0 | 1): { msg: ServerMsg; after: Game } {
  const after = wire(g)
  const r = play(after, input)
  if (!r.ok) throw new Error(`server refused ${r.reason}`)
  return { msg: { t: 'shot', shotNo: g.shotNo, seat, input, hash: gameHash(after), auto: false, clock: null }, after }
}

/** An online game, seated, the frame started with `g`; the local strokes through the synchronous runner. */
function seated(seat: 0 | 1, g = newGame('8ball', 7, 0), runner: ShotRunner = new SyncRunner()) {
  const f = fakeConnection()
  const warn = vi.fn()
  const online = new OnlineGame(f.conn, { runner, warn, setTimeout: f.timers.setTimeout, clearTimeout: f.timers.clearTimeout })
  f.last().open()
  f.last().deliver({ t: 'room', code: 'ABCDEF', seat, token: 'aa11', kind: g.kind })
  f.last().deliver({ t: 'start', pots: [], game: wire(g), names: ['Ann', ''], seat, clock: { seat: 0, kind: 'shot', leftMs: 60000 } })
  return { ...f, online, warn, g, sock: (): FakeSocket => f.last() }
}

describe('OnlineGame', () => {
  it('keeps seat, names, clock and the started game', () => {
    const { online, g } = seated(1)
    expect(online.seat).toBe(1)
    expect(online.names).toEqual(['Ann', ''])
    expect(online.clock).toEqual({ seat: 0, kind: 'shot', leftMs: 60000 })
    expect(online.started).toBe(true)
    expect(gameHash(online.game!)).toBe(gameHash(g))
  })

  it('own stroke: sends `shot`, the local hash matches, resolves with the local game', async () => {
    const { online, g, sock, warn } = seated(0)
    const input = breakInput(g)
    const p = online.run(online.game!, input)
    expect(sock().msgs().at(-1)).toEqual({ t: 'shot', shotNo: 0, input })
    const { msg, after } = serverShot(g, input, 0)
    sock().deliver(msg)
    const out = await p
    expect(out.result.ok).toBe(true)
    expect(out.snaps.length).toBeGreaterThan(1)
    expect(gameHash(out.game)).toBe(gameHash(after))
    expect(warn).not.toHaveBeenCalled()
    expect(sock().msgs().filter((m) => m.t === 'shot')).toHaveLength(1)
  })

  it('own stroke with a hash mismatch: one warning with both hashes and the shotNo, `sync`, the server state adopted', async () => {
    const { online, g, sock, warn } = seated(0)
    const input = breakInput(g)
    const p = online.run(online.game!, input)
    const { msg, after } = serverShot(g, input, 0)
    sock().deliver({ ...msg, hash: 'not-the-hash' } as ServerMsg)
    await flush()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]!.join(' ')).toContain('not-the-hash')
    expect(warn.mock.calls[0]!.join(' ')).toContain(gameHash(after))
    expect(warn.mock.calls[0]!.join(' ')).toMatch(/shotNo\D*0/)
    expect(sock().msgs().at(-1)).toEqual({ t: 'sync' })
    const server = wire(after)
    server.seed = 99 // the server's truth, whatever it is
    sock().deliver({ t: 'state', pots: [], game: server, names: ['Ann', ''], seat: 0, clock: null })
    const out = await p
    expect(out.result.ok).toBe(true)
    expect(out.snaps.length).toBeGreaterThan(1)
    expect(out.game.seed).toBe(99)
    expect(sock().msgs().filter((m) => m.t === 'shot')).toHaveLength(1)
  })

  it('an `error notYourTurn` asks for the state; the same position back gives { ok: false, reason }, the state handed on', async () => {
    const { online, g, sock } = seated(0)
    const states: number[] = []
    online.on((e) => void (e.t === 'state' && states.push(e.game.shotNo)))
    const p = online.run(online.game!, breakInput(g))
    sock().deliver({ t: 'error', reason: 'notYourTurn' })
    expect(sock().msgs().at(-1)).toEqual({ t: 'sync' })
    sock().deliver({ t: 'state', pots: [], game: wire(g), names: ['Ann', ''], seat: 0, clock: null })
    const out = await p
    expect(out.result).toEqual({ ok: false, reason: 'notYourTurn' })
    expect(states).toEqual([0])
  })

  it('an unrelated `noDecision` during an own stroke still ends on the server hash (answer first, or state first)', async () => {
    for (const order of ['shot', 'state'] as const) {
      const { online, g, sock } = seated(0)
      const input = breakInput(g)
      const p = online.run(online.game!, input)
      sock().deliver({ t: 'error', reason: 'noDecision' })
      expect(sock().msgs().at(-1)).toEqual({ t: 'sync' })
      const { msg, after } = serverShot(g, input, 0)
      if (order === 'shot') sock().deliver(msg)
      sock().deliver({ t: 'state', pots: [], game: wire(after), names: ['Ann', ''], seat: 0, clock: null })
      if (order === 'state') sock().deliver(msg)
      const out = await p
      expect(out.result.ok, order).toBe(true)
      expect(gameHash(out.game), order).toBe(gameHash(after))
      expect(sock().msgs().filter((m) => m.t === 'shot'), order).toHaveLength(1)
    }
  })

  it('an own-seat auto shot arriving at rest: `sync`, and the server state is handed on to be adopted', async () => {
    const { online, g, sock } = seated(0)
    const states: Game[] = []
    online.on((e) => void (e.t === 'state' && states.push(e.game)))
    const { msg, after } = serverShot(g, breakInput(g), 0)
    sock().deliver({ ...msg, auto: true } as ServerMsg)
    expect(sock().msgs().at(-1)).toEqual({ t: 'sync' })
    sock().deliver({ t: 'state', pots: [], game: wire(after), names: ['Ann', ''], seat: 0, clock: null })
    expect(states.map(gameHash)).toEqual([gameHash(after)])
    // through the queue the session uses: the controller ends on the server's hash
    const c = new ShotController('8ball', 1, online)
    c.adopt(wire(g))
    const q = new AdoptQueue()
    q.offer(states[0]!)
    expect(c.adopt(q.take(c.game)!)).toBe(true)
    expect(gameHash(c.game)).toBe(gameHash(after))
  })

  it('the wait for the state after a mismatch sends `sync` again every 10 s and ends as `lost` after 3 timeouts', async () => {
    const { online, g, sock, timers } = seated(0)
    const input = breakInput(g)
    const p = online.run(online.game!, input)
    sock().deliver({ ...serverShot(g, input, 0).msg, hash: 'x' } as ServerMsg)
    await flush()
    const syncs = () => sock().msgs().filter((m) => m.t === 'sync').length
    expect(syncs()).toBe(1)
    expect(timers.delays()).toEqual([SERVER_WAIT_MS])
    expect(SERVER_WAIT_MS).toBe(10_000)
    timers.fire()
    expect(syncs()).toBe(2)
    timers.fire()
    expect(syncs()).toBe(3)
    timers.fire()
    expect((await p).result).toEqual({ ok: false, reason: 'lost' })
    expect(timers.delays()).toEqual([])
  })

  it('an own stroke nobody answers: `sync` after 10 s, and a state with the stroke in it ends it', async () => {
    const { online, g, sock, timers } = seated(0)
    const input = breakInput(g)
    const p = online.run(online.game!, input)
    timers.fire()
    expect(sock().msgs().at(-1)).toEqual({ t: 'sync' })
    const { after } = serverShot(g, input, 0)
    sock().deliver({ t: 'state', pots: [], game: wire(after), names: ['Ann', ''], seat: 0, clock: null })
    const out = await p
    expect(out.result.ok).toBe(true)
    expect(gameHash(out.game)).toBe(gameHash(after))
  })

  it('a room error ends every wait as `lost`, marks the room gone and forgets it', async () => {
    const { online, g, sock, conn } = seated(0)
    const input = breakInput(g)
    const p = online.run(online.game!, input)
    sock().deliver({ ...serverShot(g, input, 0).msg, hash: 'x' } as ServerMsg)
    await flush()
    const gone = vi.fn()
    online.on((e) => void (e.t === 'gone' && gone()))
    sock().deliver({ t: 'error', reason: 'noRoom' })
    expect((await p).result).toEqual({ ok: false, reason: 'lost' })
    expect(online.gone).toBe(true)
    expect(gone).toHaveBeenCalledTimes(1)
    expect(conn.room).toBeNull()
    expect((await online.run(online.game!, input)).result).toEqual({ ok: false, reason: 'lost' })
  })

  it('an own decision is not sent (false) while the socket is down', () => {
    const { online, sock } = seated(0)
    sock().drop()
    expect(online.decide(0, 'playOn')).toBe(false)
  })

  it('an own-seat auto decision that differs from the local one is adopted quietly (no mismatch, no warning)', () => {
    const { online, sock, warn } = seated(0)
    online.verifyDecision(0, 'local-hash')
    sock().deliver({ t: 'decided', shotNo: 0, seat: 0, option: 'putBack', hash: 'server-hash', auto: true, clock: null })
    expect(sock().msgs().at(-1)).toEqual({ t: 'sync' })
    expect(warn).not.toHaveBeenCalled()
    expect(online.mismatches).toBe(0)
  })

  it('a join for another room than the stored one does not resume the stored one', () => {
    const f = fakeConnection(memoryStorage({ [ROOM_KEY]: JSON.stringify({ code: 'AAAAAA', token: 't1' }) }))
    const online = new OnlineGame(f.conn, { runner: new SyncRunner() })
    online.begin({ t: 'join', code: 'BBBBBB', name: '' })
    f.last().open()
    expect(f.last().msgs()).toEqual([{ t: 'join', v: 'dev', code: 'BBBBBB', name: '' }])
  })

  it('a rematch `start` resets the positions: the new frame\'s first move is taken', async () => {
    const { online, g, sock } = seated(1)
    const input = breakInput(g)
    const { msg, after } = serverShot(g, input, 0)
    sock().deliver(msg)
    await online.opponent.think(online.game!, 0, 0)
    await online.run(online.game!, input)
    const old = wire(after)
    old.shotNo = 4
    void online.opponent.think(old, 0, 0) // the position moves on to 4
    sock().deliver({ t: 'shot', shotNo: 2, seat: 0, input, hash: 'h', auto: false, clock: null }) // past: ignored
    expect(online.buffered).toBe(0)
    const fresh = newGame('8ball', 8, 0)
    sock().deliver({ t: 'start', pots: [], game: wire(fresh), names: ['Ann', ''], seat: 1, clock: null })
    sock().deliver(serverShot(fresh, breakInput(fresh), 0).msg)
    expect(await online.opponent.think(online.game!, 0, 0)).toEqual({ kind: 'shot', input: breakInput(fresh), sims: 0 })
  })

  it('a remote stroke whose local simulation is refused: the server state adopted at rest, then the next opponent move plays', async () => {
    let refuse = true
    const inner = new SyncRunner()
    const local: ShotRunner = { run: (gm, i) => (refuse ? Promise.resolve({ result: { ok: false, reason: 'shotInvalid' }, snaps: [], game: gm }) : inner.run(gm, i)) }
    const { online, g, sock, warn } = seated(1, newGame('8ball', 7, 0), local)
    const q = new AdoptQueue()
    online.on((e) => void (e.t === 'state' && q.offer(e.game)))
    const c = new ShotController('8ball', 1, online)
    c.adopt(wire(g))
    const input = breakInput(g)
    const { msg, after } = serverShot(g, input, 0)
    sock().deliver(msg)
    const p = c.strike(input)
    await flush()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(sock().msgs().at(-1)).toEqual({ t: 'sync' })
    sock().deliver({ t: 'state', pots: [], game: wire(after), names: ['Ann', ''], seat: 1, clock: null })
    const r = await p
    expect(r.ok).toBe(false)
    expect(c.phase).not.toBe('running')
    // the session's failed(): the parked state is applied at rest
    const parked = q.take(c.game)
    expect(parked).not.toBeNull()
    expect(c.adopt(parked!)).toBe(true)
    expect(gameHash(c.game)).toBe(gameHash(after))
    // the next opponent move (the turn stayed with seat 0 or not: force it for the check) plays
    refuse = false
    c.game.rules = { ...c.game.rules, turn: 0 } as Game['rules']
    const next = { shot: { dir: { x: -1, y: 0.05 }, power: 3, a: 0, b: 0, elev: 0.087 } } as PlayInput
    const second = serverShot(c.game, next, 0)
    sock().deliver(second.msg)
    expect(await online.opponent.think(c.game, 0, 0)).toEqual({ kind: 'shot', input: next, sims: 0 })
    const r2 = await c.strike(next)
    expect(r2.ok).toBe(true)
    expect(gameHash(c.game)).toBe(gameHash(second.after))
  })


  it("the server's `shot` of the other seat resolves the opponent's move with its input", async () => {
    const { online, g, sock } = seated(1)
    const input = breakInput(g)
    const m = online.opponent.think(online.game!, 0, 0)
    let got: unknown = undefined
    void m.then((v) => (got = v))
    await flush()
    expect(got).toBeUndefined()
    sock().deliver(serverShot(g, input, 0).msg)
    await flush()
    expect(got).toEqual({ kind: 'shot', input, sims: 0 })
  })

  it('a move that arrived before the opponent source asked is kept for that position', async () => {
    const { online, g, sock } = seated(1)
    const input = breakInput(g)
    sock().deliver(serverShot(g, input, 0).msg)
    expect(await online.opponent.think(online.game!, 0, 0)).toEqual({ kind: 'shot', input, sims: 0 })
  })

  it('the opponent stroke is simulated without sending anything, from the server input, hash checked', async () => {
    const { online, g, sock, warn } = seated(1)
    const input = breakInput(g)
    const { msg, after } = serverShot(g, input, 0)
    sock().deliver(msg)
    const before = sock().sent.length
    // the input passed in differs a little (the shown cue): the server's is played
    const out = await online.run(online.game!, { ...input, shot: { ...input.shot, elev: 0.1 } })
    expect(sock().sent.length).toBe(before)
    expect(gameHash(out.game)).toBe(gameHash(after))
    expect(warn).not.toHaveBeenCalled()
  })

  it('a second server message for the same position does not replace the first', async () => {
    const { online, g, sock } = seated(1)
    const first = breakInput(g)
    sock().deliver(serverShot(g, first, 0).msg)
    sock().deliver({ t: 'shot', shotNo: 0, seat: 0, input: { shot: { dir: { x: 0, y: 1 }, power: 1, a: 0, b: 0, elev: 0.087 } }, hash: 'x', auto: false, clock: null })
    expect(await online.opponent.think(online.game!, 0, 0)).toEqual({ kind: 'shot', input: first, sims: 0 })
  })

  it('a duplicate server `shot` with an old shotNo is ignored', async () => {
    const { online, g, sock } = seated(1)
    const first = breakInput(g)
    const { msg, after } = serverShot(g, first, 0)
    sock().deliver(msg)
    expect(await online.opponent.think(online.game!, 0, 0)).toEqual({ kind: 'shot', input: first, sims: 0 })
    await online.run(online.game!, first)
    // the next position (shotNo 1), the opponent still on (turn kept or not, the source only looks at seat and number)
    const next = wire(after)
    next.rules = { ...next.rules, turn: 0 } as Game['rules']
    let got: unknown = undefined
    void online.opponent.think(next, 0, 0).then((v) => (got = v))
    sock().deliver(msg) // the old one again
    await flush()
    expect(got).toBeUndefined()
    const second = { shot: { dir: { x: -1, y: 0 }, power: 2, a: 0, b: 0, elev: 0.087 } }
    sock().deliver({ t: 'shot', shotNo: 1, seat: 0, input: second, hash: 'h', auto: false, clock: null })
    await flush()
    expect(got).toEqual({ kind: 'shot', input: second, sims: 0 })
  })

  it('decisions of the other seat resolve the source as a `decide` move', async () => {
    const g = newGame('snooker', 3, 0)
    g.rules = { ...g.rules, phase: 'decision', options: ['playOn', 'putBack'], turn: 0 } as Game['rules']
    const { online, sock } = seated(1, g)
    const m = online.opponent.think(online.game!, 0, 0)
    sock().deliver({ t: 'decided', shotNo: 0, seat: 0, option: 'playOn', hash: 'h', auto: false, clock: null })
    expect(await m).toEqual({ kind: 'decide', option: 'playOn', sims: 0 })
  })

  it('drop after the shot went out, before the answer: on resume the server state (shotNo + 1) is adopted, nothing resent', async () => {
    const { online, g, sock, timers, sockets } = seated(0)
    const input = breakInput(g)
    const p = online.run(online.game!, input)
    const first = sock()
    first.drop()
    timers.fire()
    sock().open()
    expect(sockets.length).toBe(2)
    expect(sock().msgs()).toEqual([{ t: 'resume', v: 'dev', code: 'ABCDEF', token: 'aa11' }])
    const { after } = serverShot(g, input, 0)
    sock().deliver({ t: 'state', pots: [], game: wire(after), names: ['Ann', ''], seat: 0, clock: null })
    const out = await p
    expect(out.result.ok).toBe(true)
    expect(out.snaps.length).toBeGreaterThan(1)
    expect(out.game.shotNo).toBe(1)
    expect(gameHash(out.game)).toBe(gameHash(after))
    expect(sock().msgs().map((m) => m.t)).toEqual(['resume'])
    expect(first.msgs().filter((m) => m.t === 'shot')).toHaveLength(1)
  })

  it('a `state` that does not belong to a stroke in flight is handed on (the session adopts it)', () => {
    const { online, g, sock } = seated(0)
    const seen: Game[] = []
    online.on((e) => {
      if (e.t === 'state') seen.push(e.game)
    })
    const s = wire(g)
    s.shotNo = 5
    sock().deliver({ t: 'state', pots: [], game: s, names: ['Ann', 'Bob'], seat: 0, clock: null })
    expect(seen.map((x) => x.shotNo)).toEqual([5])
    expect(online.names).toEqual(['Ann', 'Bob'])
  })

  it('keeps away, back and over; rematch and leave go to the server', () => {
    const { online, sock } = seated(0)
    sock().deliver({ t: 'away', seat: 1, until: 1234 })
    expect(online.opponentAway).toEqual({ until: 1234 })
    sock().deliver({ t: 'back', seat: 1 })
    expect(online.opponentAway).toBeNull()
    sock().deliver({ t: 'over', winner: 1, forfeit: true })
    expect(online.over).toEqual({ winner: 1, forfeit: true })
    online.rematch()
    expect(sock().msgs().at(-1)).toEqual({ t: 'rematch' })
    online.leave()
    expect(sock().msgs().at(-1)).toEqual({ t: 'leave' })
  })
})

describe('shouldAdopt (R5)', () => {
  it('skips an older position and an equal identical one; takes an equal one that differs and a newer one', () => {
    const local = newGame('snooker', 3, 0)
    local.shotNo = 4
    const older = wire(local)
    older.shotNo = 3
    const same = wire(local)
    const changed = wire(local)
    changed.rules = { ...changed.rules, turn: 1 } as Game['rules']
    const newer = wire(local)
    newer.shotNo = 5
    expect(shouldAdopt(local, older)).toBe(false)
    expect(shouldAdopt(local, same)).toBe(false)
    expect(shouldAdopt(local, changed)).toBe(true)
    expect(shouldAdopt(local, newer)).toBe(true)
  })
})

describe('AdoptQueue', () => {
  it('keeps the newest parked state: an older one offered later does not replace it', () => {
    const local = newGame('8ball', 2, 0)
    const a = wire(local)
    a.shotNo = 3
    const b = wire(local)
    b.shotNo = 2
    const q = new AdoptQueue()
    q.offer(a)
    q.offer(b)
    expect(q.take(local)?.shotNo).toBe(3)
    expect(q.pending).toBe(false)
  })
})

describe('ShotController.adopt', () => {
  it('is refused while a stroke runs', async () => {
    let release!: () => void
    const inner = new SyncRunner()
    const slow: ShotRunner = { run: (g, i) => new Promise((r) => (release = () => r(inner.run(g, i)))) }
    const c = new ShotController('8ball', 1, slow)
    c.placeCue(freeSpot(c.game.world, 'kitchen')!)
    const p = c.strike(c.inputFor({ dir: { x: 1, y: 0 }, power: 3, a: 0, b: 0, elev: 0.087 }))
    const other = newGame('8ball', 5, 1)
    expect(c.adopt(other)).toBe(false)
    expect(c.game.seed).toBe(1)
    release()
    await p
  })

  it('at rest replaces the game, clears the choices, emits; keeps the last shot only for the same shotNo', async () => {
    const c = new ShotController('8ball', 1, new SyncRunner())
    c.placeCue(freeSpot(c.game.world, 'kitchen')!)
    await c.strike(c.inputFor({ dir: { x: 1, y: 0 }, power: 3, a: 0, b: 0, elev: 0.087 }))
    c.finish()
    expect(c.lastShot).not.toBeNull()
    const emits = vi.fn()
    c.onChange(emits)
    const same = wire(c.game)
    same.seed = 42
    expect(c.adopt(same)).toBe(true)
    expect(c.game.seed).toBe(42)
    expect(emits).toHaveBeenCalled()
    expect(c.lastShot).not.toBeNull()
    expect(c.placement).toBeNull()
    const later = wire(same)
    later.shotNo = 9
    expect(c.adopt(later)).toBe(true)
    expect(c.lastShot).toBeNull()
    expect(c.phase).not.toBe('running')
  })
})

describe('AiTurn with a remote move source', () => {
  it('waits for the server without fallback or release; shows no „Computer denkt“, only opponentThinking', async () => {
    const resolvers: ((m: unknown) => void)[] = []
    const think = vi.fn((_g: Game, _l: number, _s: number) => new Promise((r) => resolvers.push(r)))
    const ai = new AiTurn({ player: 1, level: 0, runner: { think: think as never, cancel: vi.fn() }, minThink: 0, remote: true })
    const game = newGame('8ball', 1, 1)
    const ctx = { game, phase: 'place' as const, blocked: false }
    expect(ai.update(1 / 60, ctx)).toBeNull()
    expect(ai.thinking).toBe(false)
    expect(ai.opponentThinking).toBe(true)
    // null answers and refusals are no failures for a remote move: it asks again (same seed), never plays a fallback
    const actions: unknown[] = []
    for (let round = 0; round < 3; round++) {
      resolvers.at(-1)!(null)
      await flush()
      ai.refused()
      for (let i = 0; i < 5; i++) {
        const a = ai.update(1 / 60, ctx)
        if (a) actions.push(a)
        await flush()
      }
    }
    expect(actions).toEqual([])
    expect(ai.owns(ctx)).toBe(true)
    expect(think.mock.calls.length).toBeGreaterThanOrEqual(4)
    expect(new Set(think.mock.calls.map((c) => c[2]))).toEqual(new Set([game.seed]))
    // the server's move (a spot the fallback would never choose) — minThink 0: the first action on the next frame
    const spot = freeSpot(game.world, 'kitchen')!
    const input: PlayInput = { place: { x: spot.x - 0.05, y: spot.y + 0.1 }, shot: { dir: { x: 1, y: 0 }, power: 4, a: 0, b: 0, elev: 0.087 } }
    resolvers.at(-1)!({ kind: 'shot', input, sims: 0 })
    await flush()
    expect(ai.update(1 / 60, ctx)).toEqual({ kind: 'place', at: input.place })
    expect(ai.opponentThinking).toBe(false)
  })

  it('the computer (not remote) never reports opponentThinking', () => {
    const ai = new AiTurn({ player: 1, level: 0, runner: { think: () => new Promise(() => {}), cancel: vi.fn() }, minThink: 0.8 })
    ai.update(1 / 60, { game: newGame('8ball', 1, 1), phase: 'place', blocked: false })
    expect(ai.thinking).toBe(true)
    expect(ai.opponentThinking).toBe(false)
  })
})

describe('OnlineGame: task 5 (refusals, left, clock and away countdowns, hash check off)', () => {
  /** A fresh online game over fake sockets with hand-run clocks. */
  function fresh(storage = memoryStorage()) {
    const f = fakeConnection(storage)
    const clk = { now: 0, wall: 1_000_000 }
    const online = new OnlineGame(f.conn, { runner: new SyncRunner(), setTimeout: f.timers.setTimeout, clearTimeout: f.timers.clearTimeout, now: () => clk.now, wallNow: () => clk.wall })
    return { ...f, online, clk }
  }

  it('a join refused with noRoom is not sent again (no loop); the refusal is kept for the page', () => {
    const { online, last } = fresh()
    online.begin({ t: 'join', code: 'BBBBBB', name: '' })
    last().open()
    last().deliver({ t: 'error', reason: 'noRoom' })
    expect(last().msgs()).toEqual([{ t: 'join', v: 'dev', code: 'BBBBBB', name: '' }])
    expect(online.refused).toBe('noRoom')
    expect(online.gone).toBe(false)
  })

  it('a refused resume (before the frame began) sends the page\'s wish once; roomFull on it is kept', () => {
    const { online, last } = fresh(memoryStorage({ [ROOM_KEY]: JSON.stringify({ code: 'BBBBBB', token: 't1' }) }))
    online.begin({ t: 'join', code: 'BBBBBB', name: 'Bo' })
    last().open()
    expect(last().msgs()).toEqual([{ t: 'resume', v: 'dev', code: 'BBBBBB', token: 't1' }])
    last().deliver({ t: 'error', reason: 'badToken' })
    expect(last().msgs().at(-1)).toEqual({ t: 'join', v: 'dev', code: 'BBBBBB', name: 'Bo' })
    expect(online.refused).toBeNull()
    last().deliver({ t: 'error', reason: 'roomFull' })
    expect(last().msgs()).toHaveLength(2)
    expect(online.refused).toBe('roomFull')
  })

  it('`left` of the other seat: kept, a pending rematch request dropped', () => {
    const { online, sock } = seated(0)
    sock().deliver({ t: 'over', winner: 0, forfeit: false })
    sock().deliver({ t: 'rematch', seat: 1 })
    expect(online.rematchAsked).toBe(true)
    sock().deliver({ t: 'left', seat: 1 })
    expect(online.opponentLeft).toBe(true)
    expect(online.rematchAsked).toBe(false)
  })

  it('a new frame forgets away and left; an away after its start counts again', () => {
    const { online, sock, g } = seated(0)
    sock().deliver({ t: 'away', seat: 1, until: 5 })
    sock().deliver({ t: 'start', pots: [], game: wire(g), names: ['Ann', 'Bo'], seat: 0, clock: null })
    expect(online.opponentAway).toBeNull()
    sock().deliver({ t: 'away', seat: 1, until: 7 })
    expect(online.opponentAway).toEqual({ until: 7 })
  })

  it('the clock counts down from its receipt and keeps counting while its player is away', () => {
    const { online, last, clk } = fresh()
    online.begin({ t: 'create', kind: '8ball', name: '' })
    last().open()
    last().deliver({ t: 'room', code: 'ABCDEF', seat: 0, token: 'aa', kind: '8ball' })
    last().deliver({ t: 'start', pots: [], game: wire(newGame('8ball', 7, 1)), names: ['A', 'B'], seat: 0, clock: { seat: 1, kind: 'shot', leftMs: 60_000 } })
    expect(online.clockLeft()).toBe(60_000)
    expect(online.clockFull).toBe(60_000)
    clk.now += 20_000
    expect(online.clockLeft()).toBe(40_000)
    last().deliver({ t: 'away', seat: 1, until: clk.wall + 60_000 })
    clk.now += 15_000
    expect(online.clockLeft()).toBe(25_000)
    last().deliver({ t: 'back', seat: 1 })
    clk.now += 5_000
    expect(online.clockLeft()).toBe(20_000)
    clk.now += 99_000
    expect(online.clockLeft()).toBe(0)
  })

  it('the away countdown: from `until` against the wall clock at receipt, counted down locally, never below 0 or above 60 s', () => {
    const { online, sock } = seated(0)
    expect(online.awayLeft()).toBeNull()
    // seated() has no injected clocks: drive them through a fresh instance instead
    const f = fresh()
    f.online.begin({ t: 'create', kind: '8ball', name: '' })
    f.last().open()
    f.last().deliver({ t: 'room', code: 'ABCDEF', seat: 0, token: 'aa', kind: '8ball' })
    f.last().deliver({ t: 'away', seat: 1, until: f.clk.wall + 45_000 })
    expect(f.online.awayLeft()).toBe(45_000)
    f.clk.now += 10_000
    expect(f.online.awayLeft()).toBe(35_000)
    f.clk.now += 60_000
    expect(f.online.awayLeft()).toBe(0)
    f.last().deliver({ t: 'away', seat: 1, until: f.clk.wall + 10 * 60_000 })
    expect(f.online.awayLeft()).toBe(60_000)
    f.last().deliver({ t: 'back', seat: 1 })
    expect(f.online.awayLeft()).toBeNull()
    void sock
  })

  it('with the hash check off (debug), a mismatch is not noticed: the local game stays, no warning, no sync', async () => {
    const f = fakeConnection()
    const warn = vi.fn()
    const online = new OnlineGame(f.conn, { runner: new SyncRunner(), warn, setTimeout: f.timers.setTimeout, clearTimeout: f.timers.clearTimeout, checkHash: false })
    const g = newGame('8ball', 7, 0)
    f.last().open()
    f.last().deliver({ t: 'room', code: 'ABCDEF', seat: 0, token: 'aa11', kind: g.kind })
    f.last().deliver({ t: 'start', pots: [], game: wire(g), names: ['Ann', ''], seat: 0, clock: null })
    const input = breakInput(g)
    const p = online.run(online.game!, input)
    const { msg, after } = serverShot(g, input, 0)
    f.last().deliver({ ...msg, hash: 'not-the-hash' } as ServerMsg)
    const out = await p
    expect(gameHash(out.game)).toBe(gameHash(after))
    expect(warn).not.toHaveBeenCalled()
    expect(f.last().msgs().filter((m) => m.t === 'sync')).toEqual([])
  })
})

describe('OnlineGame.hasMoveFor', () => {
  it('true once the server sent the move of that position (the frame over by a forfeit still plays it here)', () => {
    const { online, sock, g } = seated(0)
    const after = wire(g)
    after.rules = { ...after.rules, turn: 1 } as Game['rules']
    expect(online.hasMoveFor(after)).toBe(false)
    sock().deliver({ t: 'shot', shotNo: 0, seat: 1, input: breakInput(g), hash: 'h', auto: true, clock: null })
    expect(online.hasMoveFor(after)).toBe(true)
  })
})

describe('OnlineGame: a frame ended by a forfeit still plays the strokes sent before it', () => {
  it('`over` after the opponent\'s last stroke: the opponent source and the replay still get it, the page ends on the server\'s game', async () => {
    // the shot-clock e2e check: seat 0 misses by the clock, the server's auto moves and then `over` arrive while this
    // page still plays an earlier stroke — the page replays them afterwards and ends on the server's last hash
    const { online, g, sock } = seated(1)
    const input = breakInput(g)
    const { msg, after } = serverShot(g, input, 0)
    sock().deliver({ ...msg, auto: true } as ServerMsg)
    sock().deliver({ t: 'over', winner: 1, forfeit: true })
    expect(online.hasMoveFor(online.game!)).toBe(true)
    const move = await online.opponent.think(online.game!, 0, 0)
    expect(move).toEqual({ kind: 'shot', input, sims: 0 })
    const out = await online.run(online.game!, input)
    expect(out.result.ok).toBe(true)
    expect(gameHash(out.game)).toBe(gameHash(after))
    expect(sock().msgs().filter((m) => m.t === 'sync')).toEqual([])
  })
})

describe('OnlineGame: final fixes', () => {
  it('a `state` then `over` (a resume after a forfeit, the rules still running): over kept, no clock, the opponent wait ended', async () => {
    const { online, g, sock } = seated(1)
    const events: string[] = []
    online.on((e) => void events.push(e.t))
    // seat 1 waits for seat 0's stroke (the computer-turn machinery asks the opponent source)
    const waiting = online.opponent.think(online.game!, 0, 0)
    sock().deliver({ t: 'state', pots: [], game: wire(g), names: ['Ann', 'Bo'], seat: 1, clock: { seat: 0, kind: 'shot', leftMs: 30000 } })
    sock().deliver({ t: 'over', winner: 1, forfeit: true })
    expect(await waiting).toBeNull()
    expect(online.over).toEqual({ winner: 1, forfeit: true })
    expect(online.clock).toBeNull()
    expect(online.clockLeft()).toBeNull()
    expect(events).toEqual(['state', 'over'])
    expect(online.game!.rules.phase).not.toBe('over')
  })

  it('a new frame ends every wait of the old one: the own stroke, a state wait, so the next state is handed on', async () => {
    // the own stroke in flight
    {
      const { online, g, sock } = seated(0)
      const p = online.run(online.game!, breakInput(g))
      sock().deliver({ t: 'start', pots: [], game: wire(newGame('8ball', 8, 1)), names: ['Ann', ''], seat: 0, clock: null })
      expect((await p).result).toEqual({ ok: false, reason: 'lost' })
    }
    // a run waiting for the state after a mismatch
    {
      const { online, g, sock } = seated(0)
      const input = breakInput(g)
      const p = online.run(online.game!, input)
      sock().deliver({ ...serverShot(g, input, 0).msg, hash: 'x' } as ServerMsg)
      await flush()
      const fresh = newGame('8ball', 8, 1)
      sock().deliver({ t: 'start', pots: [], game: wire(fresh), names: ['Ann', ''], seat: 0, clock: null })
      expect((await p).result).toEqual({ ok: false, reason: 'lost' })
      const states: Game[] = []
      online.on((e) => void (e.t === 'state' && states.push(e.game)))
      sock().deliver({ t: 'state', pots: [], game: wire(fresh), names: ['Ann', ''], seat: 0, clock: null })
      expect(states.map(gameHash)).toEqual([gameHash(fresh)])
    }
    // an opponent stroke's replay waiting for its input
    {
      const { online, g, sock } = seated(1)
      const p = online.run(online.game!, breakInput(g))
      sock().deliver({ t: 'start', pots: [], game: wire(newGame('8ball', 8, 1)), names: ['Ann', ''], seat: 1, clock: null })
      expect((await p).result).toEqual({ ok: false, reason: 'lost' })
    }
  })

  it('a mismatch: the picture ends on the server game with a neutral result (no foul, no notes of the local stroke)', async () => {
    const { online, g, sock } = seated(0)
    // a break that hits nothing: locally an illegal break (a note the banner would show)
    const input: PlayInput = { place: freeSpot(g.world, 'kitchen')!, shot: { dir: { x: -1, y: 0 }, power: 0.4, a: 0, b: 0, elev: 0.087 } }
    const p = online.run(online.game!, input)
    const { msg, after } = serverShot(g, input, 0)
    sock().deliver({ ...msg, hash: 'x' } as ServerMsg)
    await flush()
    const server = wire(after)
    server.seed = 99
    sock().deliver({ t: 'state', pots: [], game: server, names: ['Ann', ''], seat: 0, clock: null })
    const out = await p
    if (!out.result.ok) throw new Error('expected the picture')
    expect(out.snaps.length).toBeGreaterThan(1)
    expect(out.result.verdict.foul).toBeNull()
    expect(out.result.verdict.notes).toEqual([])
    expect(play(wire(g), input)).toMatchObject({ ok: true, verdict: { notes: ['illegalBreak'] } })
    expect(out.game.seed).toBe(99)
  })

  it('a state equal to the local game after a stroke keeps the local verdict (a drop with the stroke out)', async () => {
    const { online, g, sock } = seated(0)
    const input: PlayInput = { place: freeSpot(g.world, 'kitchen')!, shot: { dir: { x: -1, y: 0 }, power: 0.4, a: 0, b: 0, elev: 0.087 } }
    const p = online.run(online.game!, input)
    const { after } = serverShot(g, input, 0)
    sock().deliver({ t: 'state', pots: [], game: wire(after), names: ['Ann', ''], seat: 0, clock: null })
    const out = await p
    if (!out.result.ok) throw new Error('expected the picture')
    expect(out.result.verdict.notes).toEqual(['illegalBreak'])
  })

  it('`tooFast` during an own stroke asks for the state and reports the refusal', async () => {
    const { online, g, sock } = seated(0)
    const p = online.run(online.game!, breakInput(g))
    sock().deliver({ t: 'error', reason: 'tooFast' })
    expect(sock().msgs().at(-1)).toEqual({ t: 'sync' })
    sock().deliver({ t: 'state', pots: [], game: wire(g), names: ['Ann', ''], seat: 0, clock: null })
    expect((await p).result).toEqual({ ok: false, reason: 'tooFast' })
  })
})

describe('the decision dialog after the server decided for this seat', () => {
  it('an own-seat auto decision, its state adopted: the dialog shown for the decision is stale; the frame over too', () => {
    // the shot-clock e2e check (`no end dialog on A`): A's decision clock ran out, the server decided (`decided`, auto),
    // A asked for the state and adopted it — the decision dialog stayed open over a table no longer in a decision,
    // and blocked the end dialog after the forfeit
    const g = newGame('8ball', 7, 0)
    g.rules = { ...g.rules, phase: 'decision', options: ['acceptTable', 'reRack'], turn: 0 } as Game['rules']
    const { online, sock } = seated(0, g)
    const ctl = new ShotController('8ball', 7, new SyncRunner(), 0)
    ctl.adopt(wire(online.game!))
    expect(ctl.phase).toBe('decide')
    const shownAt = ctl.game.shotNo
    const view = () => ({ decide: ctl.phase === 'decide', shotNo: ctl.game.shotNo, over: online.over !== null })
    expect(staleDecision(shownAt, view())).toBe(false)
    const after = wire(g)
    expect(decide(after, 'acceptTable')).toEqual({ ok: true })
    sock().deliver({ t: 'decided', shotNo: 0, seat: 0, option: 'acceptTable', hash: gameHash(after), auto: true, clock: null })
    expect(sock().msgs().at(-1)).toEqual({ t: 'sync' })
    const states: Game[] = []
    online.on((e) => void (e.t === 'state' && states.push(e.game)))
    sock().deliver({ t: 'state', pots: [], game: wire(after), names: ['Ann', 'Bo'], seat: 0, clock: { seat: 0, kind: 'shot', leftMs: 3000 } })
    expect(ctl.adopt(wire(states[0]!))).toBe(true)
    expect(staleDecision(shownAt, view())).toBe(true)
    // a decision still open when the frame ends (a forfeit): stale as well
    const { online: o2, sock: s2 } = seated(0, g)
    s2().deliver({ t: 'over', winner: 1, forfeit: true })
    expect(staleDecision(0, { decide: true, shotNo: 0, over: o2.over !== null })).toBe(true)
    // another decision position: stale (its options are other ones)
    expect(staleDecision(0, { decide: true, shotNo: 2, over: false })).toBe(true)
  })
})

describe('OnlineGame: the build version and the server\'s pots', () => {
  function fresh(storage = memoryStorage(), version?: string) {
    const f = fakeConnection(storage, version)
    const online = new OnlineGame(f.conn, { runner: new SyncRunner(), setTimeout: f.timers.setTimeout, clearTimeout: f.timers.clearTimeout, version })
    return { ...f, online }
  }

  it('create / join carry the page\'s version; the connection\'s resume does too', () => {
    const a = fresh(memoryStorage(), 'abc1234-0f0f0f0f')
    a.online.begin({ t: 'create', kind: 'snooker', name: '' })
    a.last().open()
    expect(a.last().msgs()).toEqual([{ t: 'create', v: 'abc1234-0f0f0f0f', kind: 'snooker', name: '' }])
    const b = fresh(memoryStorage({ [ROOM_KEY]: JSON.stringify({ code: 'BBBBBB', token: 't1' }) }), 'old')
    b.online.begin({ t: 'join', code: 'BBBBBB', name: '' })
    b.last().open()
    expect(b.last().msgs()).toEqual([{ t: 'resume', v: 'old', code: 'BBBBBB', token: 't1' }])
  })

  it('`version`: the page must reload — nothing more is played or sent, the room is kept for the reload', async () => {
    const f = seated(0)
    f.sock().deliver({ t: 'error', reason: 'version' })
    expect(f.online.versionState).toBe('reload')
    const n = f.sock().msgs().length
    const out = await f.online.run(f.online.game!, breakInput(f.g))
    expect(out.result.ok).toBe(false)
    expect(f.online.decide(0, 'reRack')).toBe(false)
    expect(f.sock().msgs().length).toBe(n)
    expect(f.conn.room).not.toBeNull()
  })

  it('`version`: an opponent\'s stroke is not waited for either (it would never come)', async () => {
    const f = seated(1)
    f.sock().deliver({ t: 'error', reason: 'version' })
    const out = await Promise.race([f.online.run(f.online.game!, breakInput(f.g)), new Promise<null>((r) => setTimeout(() => r(null), 200))])
    expect(out?.result).toEqual({ ok: false, reason: 'lost' })
  })

  it('`version` ends a stroke in flight as lost', async () => {
    const f = seated(0)
    const p = f.online.run(f.online.game!, breakInput(f.g))
    await flush()
    f.sock().deliver({ t: 'error', reason: 'version' })
    expect((await p).result).toEqual({ ok: false, reason: 'lost' })
  })

  it('badMessage on create / join / resume: the server is updating — retries after 3, 6 and 12 s, then the reload message', () => {
    const { online, last, timers } = fresh()
    online.begin({ t: 'create', kind: '8ball', name: '' })
    last().open()
    const hello = { t: 'create', v: 'dev', kind: '8ball', name: '' }
    for (const [i, wait] of [3000, 6000, 12000].entries()) {
      last().deliver({ t: 'error', reason: 'badMessage' })
      expect(online.versionState).toBe('updating')
      expect(timers.delays()).toEqual([wait])
      timers.fire()
      expect(last().msgs()).toEqual(Array(i + 2).fill(hello))
    }
    last().deliver({ t: 'error', reason: 'badMessage' })
    expect(online.versionState).toBe('reload')
    expect(timers.delays()).toEqual([])
    timers.fire()
    expect(last().msgs()).toHaveLength(4)
  })

  it('an answered hello resets the retries: a later deploy gets all three again', () => {
    const { online, last, timers } = fresh()
    online.begin({ t: 'create', kind: '8ball', name: '' })
    last().open()
    for (const wait of [3000, 6000]) {
      last().deliver({ t: 'error', reason: 'badMessage' })
      expect(timers.delays()).toEqual([wait])
      timers.fire()
    }
    last().deliver({ t: 'room', code: 'ABCDEF', seat: 0, token: 'aa11', kind: '8ball' })
    expect(online.versionState).toBeNull()
    // the next deploy: the socket drops, the resume meets the old server again
    last().drop()
    timers.fire()
    last().open()
    expect(last().msgs().at(-1)).toMatchObject({ t: 'resume', code: 'ABCDEF' })
    last().deliver({ t: 'error', reason: 'badMessage' })
    expect(online.versionState).toBe('updating')
    expect(timers.delays()).toEqual([3000])
  })

  it('the retry answered: the updating notice goes', () => {
    const { online, last, timers } = fresh(memoryStorage({ [ROOM_KEY]: JSON.stringify({ code: 'BBBBBB', token: 't1' }) }))
    online.begin({ t: 'join', code: 'BBBBBB', name: '' })
    last().open()
    last().deliver({ t: 'error', reason: 'badMessage' })
    expect(online.versionState).toBe('updating')
    timers.fire()
    expect(last().msgs().at(-1)).toEqual({ t: 'resume', v: 'dev', code: 'BBBBBB', token: 't1' })
    last().deliver({ t: 'start', pots: [], game: wire(newGame('8ball', 7, 0)), names: ['A', 'B'], seat: 1, clock: null })
    expect(online.versionState).toBeNull()
  })

  it('badMessage about anything else (no hello out) is not taken for an update', () => {
    const f = seated(0)
    f.sock().deliver({ t: 'error', reason: 'badMessage' })
    expect(f.online.versionState).toBeNull()
  })

  it('the pots of the last start / state are kept with their position, for the session to seed the trays', () => {
    const f = seated(0)
    expect(f.online.potsFor(0)).toEqual([])
    const g = wire(f.g)
    g.shotNo = 3
    const pots = [{ shotNo: 0, shooter: 0 as const, ids: [3, 9], foul: false }]
    f.sock().deliver({ t: 'state', pots, game: g, names: ['Ann', ''], seat: 0, clock: null })
    expect(f.online.potsFor(3)).toEqual(pots)
    expect(f.online.potsFor(0)).toBeUndefined()
    // a server that sends none (or junk) seeds nothing
    f.sock().deliver({ t: 'state', game: g, names: ['Ann', ''], seat: 0, clock: null } as unknown as ServerMsg)
    expect(f.online.potsFor(3)).toBeUndefined()
    const ok = { shotNo: 0, shooter: 0 as const, ids: [3], foul: false }
    for (const bad of [{ ...ok, shotNo: 'x' }, { ...ok, shotNo: 1.5 }, { ...ok, shooter: 2 }, { ...ok, ids: ['3'] }, { ...ok, ids: 3 }, { ...ok, foul: 0 }, null]) {
      f.sock().deliver({ t: 'state', pots: [ok], game: g, names: ['Ann', ''], seat: 0, clock: null })
      expect(f.online.potsFor(3)).toEqual([ok])
      f.sock().deliver({ t: 'state', pots: [ok, bad], game: g, names: ['Ann', ''], seat: 0, clock: null } as unknown as ServerMsg)
      expect(f.online.potsFor(3), JSON.stringify(bad)).toBeUndefined()
    }
  })

  it('a re-rack (sent or decided) empties the pots of its position: an old start / state there held the old rack', () => {
    const g = newGame('8ball', 7, 0)
    g.rules = { ...g.rules, phase: 'decision', options: ['acceptTable', 'reRack'], turn: 0 } as Game['rules']
    g.shotNo = 1
    const old = [{ shotNo: 0, shooter: 0 as const, ids: [3, 9], foul: true }]
    // own decision, sent
    const a = seated(0, g)
    a.sock().deliver({ t: 'state', pots: old, game: wire(g), names: ['Ann', ''], seat: 0, clock: null })
    expect(a.online.potsFor(1)).toEqual(old)
    expect(a.online.decide(1, 'acceptTable')).toBe(true)
    expect(a.online.potsFor(1)).toEqual(old)
    expect(a.online.decide(1, 'reRack')).toBe(true)
    expect(a.online.potsFor(1)).toEqual([])
    // the opponent's decision, arriving as `decided`
    const b = seated(1, g)
    b.sock().deliver({ t: 'state', pots: old, game: wire(g), names: ['Ann', ''], seat: 1, clock: null })
    const after = wire(g)
    expect(decide(after, 'reRack')).toEqual({ ok: true })
    b.sock().deliver({ t: 'decided', shotNo: 1, seat: 0, option: 'reRack', hash: gameHash(after), auto: false, clock: null })
    expect(b.online.potsFor(1)).toEqual([])
    // a late duplicate of an older position does not wipe a newer list
    const g5 = wire(g)
    g5.shotNo = 5
    b.sock().deliver({ t: 'state', pots: old, game: g5, names: ['Ann', ''], seat: 1, clock: null })
    b.sock().deliver({ t: 'decided', shotNo: 1, seat: 0, option: 'reRack', hash: gameHash(after), auto: false, clock: null })
    expect(b.online.potsFor(5)).toEqual(old)
  })
})
