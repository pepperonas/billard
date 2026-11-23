import { Connection, type WebSocketLike } from '../../client/src/net/connection.ts'
import type { ServerMsg } from '../../shared/net/index.ts'

/** A socket the test opens, closes and feeds by hand. */
export class FakeSocket implements WebSocketLike {
  readyState = 0
  sent: string[] = []
  closed = false
  onopen: (() => void) | null = null
  onmessage: ((e: { data: unknown }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  constructor(readonly url: string) {}
  send(data: string): void {
    if (this.readyState !== 1) throw new Error('send on a socket that is not open')
    this.sent.push(data)
  }
  close(): void {
    if (this.closed) return
    this.closed = true
    this.readyState = 3
    this.onclose?.()
  }
  open(): void {
    this.readyState = 1
    this.onopen?.()
  }
  /** The network drops: the socket closes without the page asking. */
  drop(): void {
    this.close()
  }
  deliver(m: ServerMsg): void {
    this.onmessage?.({ data: JSON.stringify(m) })
  }
  msgs(): { t: string; [k: string]: unknown }[] {
    return this.sent.map((s) => JSON.parse(s))
  }
}

/** Timers the test runs by hand. */
export function fakeTimers() {
  let id = 0
  const timers = new Map<number, { fn: () => void; ms: number }>()
  return {
    setTimeout: (fn: () => void, ms: number): unknown => (timers.set(++id, { fn, ms }), id),
    clearTimeout: (h: unknown): void => void timers.delete(h as number),
    delays: () => [...timers.values()].map((t) => t.ms),
    /** Runs every timer due now (all of them: the test decides when time has passed). */
    fire(): void {
      const due = [...timers.entries()]
      timers.clear()
      for (const [, t] of due) t.fn()
    },
  }
}

export function memoryStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init))
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    map: m,
  }
}

/** A connection over fake sockets: `sockets` grows with every (re)connect. */
export function fakeConnection(storage = memoryStorage(), version?: string) {
  const sockets: FakeSocket[] = []
  const timers = fakeTimers()
  const conn = new Connection({
    url: 'ws://test/ws',
    socket: (u) => {
      const s = new FakeSocket(u)
      sockets.push(s)
      return s
    },
    now: () => 0,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    storage,
    version,
  })
  return { conn, sockets, timers, storage, last: () => sockets[sockets.length - 1]! }
}
