import { describe, expect, it } from 'vitest'
import { MAX_BUFFERED, makeSend } from '../../server/send.ts'

describe('sending to a client that does not read', () => {
  it('past the buffer limit the connection is dropped instead of queueing more', () => {
    const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, sent: [] as string[], dead: false, send(d: string) { this.sent.push(d) }, terminate() { this.dead = true } }
    const send = makeSend(ws)
    send({ t: 'back', seat: 1 })
    expect(ws.sent).toEqual(['{"t":"back","seat":1}'])
    ws.bufferedAmount = MAX_BUFFERED + 1
    send({ t: 'back', seat: 1 })
    expect(ws.sent.length).toBe(1)
    expect(ws.dead).toBe(true)
  })
  it('nothing goes to a socket that is not open', () => {
    const ws = { OPEN: 1, readyState: 3, bufferedAmount: 0, sent: 0, dead: false, send() { this.sent++ }, terminate() { this.dead = true } }
    makeSend(ws)({ t: 'back', seat: 0 })
    expect(ws.sent).toBe(0)
    expect(ws.dead).toBe(false)
  })
})
