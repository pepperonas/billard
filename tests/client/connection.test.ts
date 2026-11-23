import { describe, expect, it } from 'vitest'
import { BACKOFF_MS, ROOM_KEY } from '../../client/src/net/connection.ts'
import type { ServerMsg } from '../../shared/net/index.ts'
import { fakeConnection, memoryStorage } from '../helpers/net-fakes.ts'

describe('Connection', () => {
  it('reconnects with the backoff 0.5, 1, 2, 4, 8 s, capped at 8 s, and starts over after an open', () => {
    expect(BACKOFF_MS).toEqual([500, 1000, 2000, 4000, 8000])
    const { conn, sockets, timers, last } = fakeConnection()
    const status: string[] = []
    conn.onStatus((s) => status.push(s))
    const seen: number[] = []
    for (let i = 0; i < 7; i++) {
      last().drop()
      seen.push(...timers.delays())
      timers.fire()
    }
    expect(seen).toEqual([500, 1000, 2000, 4000, 8000, 8000, 8000])
    expect(sockets).toHaveLength(8)
    last().open()
    last().drop()
    expect(timers.delays()).toEqual([500])
    expect(status).toContain('lost')
    expect(status).toContain('open')
  })

  it('keeps the room from `room` and sends `resume` by itself after reconnecting', () => {
    const { conn, timers, last, storage } = fakeConnection()
    last().open()
    conn.send({ t: 'create', v: 'dev', kind: '8ball', name: 'A' })
    last().deliver({ t: 'room', code: 'ABCDEF', seat: 0, token: 'aa11', kind: '8ball' })
    expect(JSON.parse(storage.getItem(ROOM_KEY)!)).toEqual({ code: 'ABCDEF', token: 'aa11' })
    last().drop()
    timers.fire()
    last().open()
    expect(last().msgs()).toEqual([{ t: 'resume', v: 'dev', code: 'ABCDEF', token: 'aa11' }])
  })

  it('a stored room is resumed on the first open (a reload of the page)', () => {
    const { last } = fakeConnection(memoryStorage({ [ROOM_KEY]: JSON.stringify({ code: 'ABCDEF', token: 'bb22' }) }))
    last().open()
    expect(last().msgs()).toEqual([{ t: 'resume', v: 'dev', code: 'ABCDEF', token: 'bb22' }])
  })

  it('sends nothing while closed, and replays nothing afterwards (a stroke must never go twice)', () => {
    const { conn, timers, last } = fakeConnection()
    last().open()
    last().deliver({ t: 'room', code: 'ABCDEF', seat: 0, token: 'aa11', kind: '8ball' })
    last().drop()
    const input = { shot: { dir: { x: 1, y: 0 }, power: 3, a: 0, b: 0, elev: 0.087 } }
    expect(conn.send({ t: 'shot', shotNo: 0, input })).toBe(false)
    timers.fire()
    conn.send({ t: 'shot', shotNo: 0, input }) // still connecting
    last().open()
    expect(last().msgs().map((m) => m.t)).toEqual(['resume'])
  })

  it('a refused resume (noRoom, badToken) forgets the room', () => {
    const { conn, last, storage } = fakeConnection(memoryStorage({ [ROOM_KEY]: JSON.stringify({ code: 'ABCDEF', token: 'bb22' }) }))
    last().open()
    last().deliver({ t: 'error', reason: 'noRoom' })
    expect(storage.getItem(ROOM_KEY)).toBeNull()
    expect(conn.room).toBeNull()
  })

  it('close() stops reconnecting and drops the stored room', () => {
    const { conn, timers, sockets, storage, last } = fakeConnection()
    last().open()
    last().deliver({ t: 'room', code: 'ABCDEF', seat: 0, token: 'aa11', kind: '8ball' })
    conn.close()
    expect(last().closed).toBe(true)
    expect(timers.delays()).toEqual([])
    expect(sockets).toHaveLength(1)
    expect(storage.getItem(ROOM_KEY)).toBeNull()
  })

  it('ignores what is not a server message (no throw)', () => {
    const { conn, last } = fakeConnection()
    const got: ServerMsg[] = []
    conn.on((m) => got.push(m))
    last().open()
    last().onmessage?.({ data: '{nope' })
    last().onmessage?.({ data: '[1,2]' })
    last().onmessage?.({ data: '{"t":5}' })
    last().deliver({ t: 'back', seat: 1 })
    expect(got).toEqual([{ t: 'back', seat: 1 }])
  })
})
