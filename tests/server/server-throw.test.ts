import { afterAll, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import type { ServerMsg } from '../../shared/net/index.ts'

/** `parseClient` that throws on a marked message (a parser bug must not take the server down). */
vi.mock('../../shared/net/index.ts', async (orig) => {
  const m = await orig<typeof import('../../shared/net/index.ts')>()
  return {
    ...m,
    parseClient: (raw: string) => {
      if (raw.includes('boom')) throw new Error('parser bug')
      return m.parseClient(raw)
    },
  }
})

import { start, type Running } from '../../server/index.ts'

let srv: Running | null = null
afterAll(async () => {
  await srv?.close()
})

describe('server: a message the parser chokes on', () => {
  it('is logged, the connection stays and the next message is answered', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    srv = await start({ port: 0, root: '.' })
    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws`)
    const msgs: ServerMsg[] = []
    ws.on('message', (d) => msgs.push(JSON.parse(d.toString()) as ServerMsg))
    await new Promise((ok) => ws.once('open', ok))
    ws.send('{"t":"boom"}')
    ws.send(JSON.stringify({ t: 'create', v: 'dev', kind: '8ball', name: 'A' }))
    for (let i = 0; i < 200 && !msgs.some((m) => m.t === 'room'); i++) await new Promise((r) => setTimeout(r, 10))
    expect(msgs.some((m) => m.t === 'room')).toBe(true)
    expect(ws.readyState).toBe(WebSocket.OPEN)
    expect(err).toHaveBeenCalled()
    ws.close()
    err.mockRestore()
  })
})
