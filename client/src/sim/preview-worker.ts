import { PreviewEngine, pump, type ToPreview } from '../aim/preview-engine.ts'

// Only the wiring: the aim preview runs here, off the page's main thread. A message channel task between two pieces lets
// a newer request in (setTimeout would be clamped to 4 ms).
const engine = new PreviewEngine((m) => self.postMessage(m))
const channel = new MessageChannel()
let next: (() => void) | null = null
channel.port1.onmessage = () => {
  const f = next
  next = null
  f?.()
}
const wake = pump(engine, (f) => {
  next = f
  channel.port2.postMessage(0)
})
self.onmessage = (e: MessageEvent<ToPreview>) => {
  engine.push(e.data)
  wake()
}
