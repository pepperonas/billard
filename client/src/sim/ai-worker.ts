import { handleAi } from './ai-handle.ts'
import type { ToAi } from './protocol.ts'

// Only the wiring: the computer's search runs here, off the page's main thread (a worker of its own, not the stroke's).
self.onmessage = (e: MessageEvent<ToAi>) => {
  self.postMessage(handleAi(e.data))
}
