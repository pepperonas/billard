import { ChalkPainter, type PainterOptions } from './chalk-painter.ts'

/** The loading picture in a worker: it moves evenly while the page is busy building the game. */
export type ChalkAsk =
  | { t: 'start'; canvas: OffscreenCanvas; o: Omit<PainterOptions, 'told'> }
  | { t: 'size'; w: number; h: number; dpr: number; box: [number, number, number, number] }
  | { t: 'stop' }

const port = globalThis as unknown as { onmessage: ((e: MessageEvent<ChalkAsk>) => void) | null; postMessage(m: unknown): void; close(): void; requestAnimationFrame?: (f: () => void) => number }
let painter: ChalkPainter | null = null
const next = (f: () => void) => (port.requestAnimationFrame ? port.requestAnimationFrame(f) : setTimeout(f, 16))
const loop = () => {
  painter?.render(performance.now() / 1000)
  next(loop)
}
port.onmessage = (e) => {
  const m = e.data
  if (m.t === 'start') {
    painter = new ChalkPainter(m.canvas, { ...m.o, told: (x) => port.postMessage(x) })
    next(loop)
  } else if (m.t === 'size') painter?.resize(m.w, m.h, m.dpr, m.box)
  else port.close()
}
