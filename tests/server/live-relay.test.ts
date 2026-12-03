import { describe, expect, it } from 'vitest'
import { parseClient, type ServerMsg } from '../../shared/net/index.ts'
import { Rooms, type Conn } from '../../server/rooms.ts'

function fakeConn(ip = '127.0.0.1'): Conn & { sent: ServerMsg[] } {
  const sent: ServerMsg[] = []
  return { ip, sent, send: (m) => sent.push(m), close: () => {} }
}

describe('multiplayer live-pose protocol & relay', () => {
  it('parseClient validates live poses and rejects malformed/extra fields', () => {
    const ok = parseClient(JSON.stringify({
      t: 'live',
      pose: { phase: 'aim', dir: { x: 1, y: 0 }, back: 0.12, a: 0.2, b: -0.1, elev: 0.05, call: 2 },
    }))
    expect(ok).toEqual({
      t: 'live',
      pose: { phase: 'aim', dir: { x: 1, y: 0 }, back: 0.12, a: 0.2, b: -0.1, elev: 0.05, call: 2 },
    })

    // unknown extra keys are rejected
    expect(parseClient(JSON.stringify({ t: 'live', pose: { phase: 'aim', cheat: true } }))).toBeNull()
    // invalid phase or out-of-range pocket call are rejected
    expect(parseClient(JSON.stringify({ t: 'live', pose: { phase: 'bogus' } }))).toBeNull()
    expect(parseClient(JSON.stringify({ t: 'live', pose: { phase: 'call', call: 9 } }))).toBeNull()
  })

  it('relays live poses only from the active seat to the opponent (never echoed back or from the waiting seat)', () => {
    let now = 1000
    let tok = 0
    const rooms = new Rooms({ now: () => now, random: () => 0.25, token: () => `tok${++tok}`, seed: () => 42, version: 'dev' })
    const c0 = fakeConn('1.1.1.1')
    const c1 = fakeConn('2.2.2.2')

    rooms.message(c0, { t: 'create', v: 'dev', kind: '8ball', name: 'Alice' })
    const code = (c0.sent.find((m) => m.t === 'room') as Extract<ServerMsg, { t: 'room' }>).code
    rooms.message(c1, { t: 'join', v: 'dev', code, name: 'Bob' })

    c0.sent.length = 0
    c1.sent.length = 0

    // Seat 0 is on turn -> pose is relayed to seat 1 only
    const pose = { phase: 'aim' as const, dir: { x: 0.8, y: 0.6 }, back: 0.15, a: 0, b: 0, elev: 0 }
    rooms.message(c0, { t: 'live', pose })
    expect(c0.sent).toEqual([])
    expect(c1.sent).toEqual([{ t: 'live', seat: 0, pose }])

    // Seat 1 is NOT on turn -> ignored silently
    c0.sent.length = 0
    c1.sent.length = 0
    rooms.message(c1, { t: 'live', pose })
    expect(c0.sent).toEqual([])
    expect(c1.sent).toEqual([])
  })

  it('syncs the host room location (e.g. dive) to both host and joining guest in room/start/state', () => {
    let tok = 0
    const rooms = new Rooms({ now: () => 1000, random: () => 0.25, token: () => `tok${++tok}`, seed: () => 42, version: 'dev' })
    const c0 = fakeConn('1.1.1.1')
    const c1 = fakeConn('2.2.2.2')

    const parsed = parseClient(JSON.stringify({ t: 'create', v: 'dev', kind: '8ball', name: 'Host', location: 'dive' }))
    expect(parsed).toEqual({ t: 'create', v: 'dev', kind: '8ball', name: 'Host', location: 'dive' })

    rooms.message(c0, parsed!)
    const roomMsg = c0.sent.find((m) => m.t === 'room') as Extract<ServerMsg, { t: 'room' }>
    expect(roomMsg.location).toBe('dive')

    rooms.message(c1, { t: 'join', v: 'dev', code: roomMsg.code, name: 'Guest' })
    const start1 = c1.sent.find((m) => m.t === 'start') as Extract<ServerMsg, { t: 'start' }>
    expect(start1.location).toBe('dive')
  })
})
