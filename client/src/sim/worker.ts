import { handle } from './handle.ts'
import type { ToWorker } from './protocol.ts'

// Only the wiring: the stroke's snapshots go back as one transferable buffer.
self.onmessage = (e: MessageEvent<ToWorker>) => {
  const reply = handle(e.data)
  ;(self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(reply, 'snaps' in reply ? [reply.snaps.data.buffer] : [])
}
