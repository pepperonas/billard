import { afterEach, describe, expect, it, vi } from 'vitest'

/** `play` that throws while `boom` is set, as a simulation timeout does. */
const ctl = vi.hoisted(() => ({ boom: false }))
vi.mock('../../shared/game/index.ts', async (orig) => {
  const m = await orig<typeof import('../../shared/game/index.ts')>()
  return {
    ...m,
    play: (...args: Parameters<typeof m.play>) => {
      if (ctl.boom) throw new Error('simulation timed out')
      return m.play(...args)
    },
  }
})

import { aiMove } from '../../shared/ai/index.ts'
import { gameHash, newGame, rng } from '../../shared/game/index.ts'
import type { ServerMsg } from '../../shared/net/index.ts'
import { Rooms, SHOT_MS, type Conn } from '../../server/rooms.ts'

class FakeConn implements Conn {
  msgs: ServerMsg[] = []
  constructor(public ip: string) {}
  send(m: ServerMsg) {
    this.msgs.push(m)
  }
  close() {}
}

afterEach(() => {
  ctl.boom = false
  vi.restoreAllMocks()
})

describe('rooms: a stroke the core cannot finish', () => {
  it('the sender gets an error, the game and the room stay, nothing is broadcast; it is logged', () => {
    let t = 0
    const r = new Rooms({ now: () => t, random: rng(1), token: () => 'tk', seed: () => 1 })
    const a = new FakeConn('203.0.113.1')
    const b = new FakeConn('198.51.100.2')
    r.message(a, { t: 'create', v: 'dev', kind: '8ball', name: 'A' })
    const code = (a.msgs[0] as Extract<ServerMsg, { t: 'room' }>).code
    r.message(b, { t: 'join', v: 'dev', code, name: 'B' })
    const room = r.room(code)!
    const before = gameHash(room.game!)
    const m = aiMove(newGame('8ball', 1, 0), 0, 1)
    if (m.kind !== 'shot') throw new Error('no break')
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    ctl.boom = true
    r.message(a, { t: 'shot', shotNo: 0, input: m.input })
    expect(a.msgs.at(-1)).toEqual({ t: 'error', reason: 'shotInvalid' })
    expect(b.msgs.some((x) => x.t === 'shot')).toBe(false)
    expect(gameHash(room.game!)).toBe(before)
    expect(r.room(code)).toBe(room)
    expect(log).toHaveBeenCalled()
    // the auto move on an expired clock fails the same way: the room survives and the seat is not penalised twice
    t += SHOT_MS
    r.tick()
    expect(r.room(code)).toBe(room)
    expect(gameHash(room.game!)).toBe(before)
    ctl.boom = false
    r.message(a, { t: 'shot', shotNo: 0, input: m.input })
    expect(b.msgs.some((x) => x.t === 'shot')).toBe(true)
  })
})
