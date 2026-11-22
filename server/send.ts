import type { ServerMsg } from '../shared/net/index.ts'

/** A client further behind than this (1 MB unread) is not playing any more; it is dropped, not fed. */
export const MAX_BUFFERED = 1 << 20

interface Socket {
  readonly OPEN: number
  readyState: number
  bufferedAmount: number
  send(data: string): void
  terminate(): void
}

/** The send function of one connection: serialised at once, so the caller may keep mutating what it passed. */
export function makeSend(ws: Socket): (m: ServerMsg) => void {
  return (m) => {
    if (ws.readyState !== ws.OPEN) return
    if (ws.bufferedAmount > MAX_BUFFERED) return ws.terminate()
    ws.send(JSON.stringify(m))
  }
}
