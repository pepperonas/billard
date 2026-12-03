import { describe, expect, it } from 'vitest'
import { newGame } from '../../shared/game/index.ts'
import type { AiMove } from '../../shared/ai/index.ts'
import { AiRunner, type AiWorkerLike } from '../../client/src/sim/ai-runner.ts'
import { handleAi } from '../../client/src/sim/ai-handle.ts'
import type { ToAi } from '../../client/src/sim/protocol.ts'

/** A worker stub that keeps the requests; `answer` replies to one of them. */
function stub() {
  const sent: ToAi[] = []
  const w: AiWorkerLike & { sent: ToAi[]; terminated: number } = {
    sent,
    terminated: 0,
    onmessage: null,
    onerror: null,
    postMessage: (m) => void sent.push(m),
    terminate() {
      this.terminated++
    },
  }
  return w
}
const move = (n: number): AiMove => ({ kind: 'decide', option: 'reRack', sims: n })

describe('AiRunner', () => {
  it('dispatches answers by request id', async () => {
    const w = stub()
    const r = new AiRunner(() => w)
    const g = newGame('8ball', 1, 0)
    const a = r.think(g, 1, 7)
    const b = r.think(g, 2, 7)
    expect(w.sent.map((m) => [m.level, m.seed])).toEqual([[1, 7], [2, 7]])
    w.onmessage!({ data: { id: w.sent[1]!.id, move: move(2) } })
    w.onmessage!({ data: { id: w.sent[0]!.id, move: move(1) } })
    expect(await a).toEqual(move(1))
    expect(await b).toEqual(move(2))
  })
  it('cancel resolves pending requests to null and stops the worker; a late answer is ignored', async () => {
    const w = stub()
    let made = 0
    const r = new AiRunner(() => (made++, w))
    const g = newGame('8ball', 1, 0)
    const a = r.think(g, 1, 1)
    r.cancel()
    expect(await a).toBeNull()
    expect(w.terminated).toBe(1)
    expect(w.onmessage).toBeNull() // the handler is gone: a late answer reaches nothing
    r.think(g, 1, 1)
    expect(made).toBe(2) // a fresh worker for the next request
  })
  it('an error answer rejects', async () => {
    const w = stub()
    const r = new AiRunner(() => w)
    const p = r.think(newGame('8ball', 1, 0), 1, 1)
    w.onmessage!({ data: { id: w.sent[0]!.id, error: 'boom' } })
    await expect(p).rejects.toThrow('boom')
  })
  it('without a worker, or after a crash, answers on the main thread with the same move', async () => {
    const g = newGame('8ball', 3, 0)
    const want = handleAi({ id: 0, game: structuredClone(g), level: 0, seed: g.seed })
    expect('move' in want).toBe(true)
    const none = new AiRunner(() => null)
    expect(await none.think(structuredClone(g), 0, g.seed)).toEqual((want as { move: AiMove }).move)
    const w = stub()
    const crash = new AiRunner(() => w)
    const p = crash.think(structuredClone(g), 0, g.seed)
    w.onerror!(new Error('crash'))
    expect(await p).toEqual((want as { move: AiMove }).move)
    expect(w.terminated).toBe(1)
  })
  it('a worker that failed is not made again; the player is told once', async () => {
    const g = newGame('8ball', 3, 0)
    const w = stub()
    let made = 0
    const notes: string[] = []
    const r = new AiRunner(() => (made++, w), (n) => notes.push(n))
    const p = r.think(structuredClone(g), 0, g.seed)
    w.onerror!(new Error('module did not load'))
    expect((await p)?.kind).toBe('shot')
    expect(r.fallen).toBe(true)
    expect(await r.think(structuredClone(g), 0, g.seed)).not.toBeNull()
    expect(made).toBe(1)
    expect(notes).toEqual(['aiFallback'])
    // a worker that cannot even be made counts the same
    let tries = 0
    const notes2: string[] = []
    const r2 = new AiRunner(() => {
      tries++
      throw new Error('no worker')
    }, (n) => notes2.push(n))
    expect(await r2.think(structuredClone(g), 0, g.seed)).not.toBeNull()
    expect(await r2.think(structuredClone(g), 0, g.seed)).not.toBeNull()
    expect(tries).toBe(1)
    expect(notes2).toEqual(['aiFallback'])
  })
  it('no Worker at all (create gives null) counts as a failed create: one note, create is not called again', async () => {
    const g = newGame('8ball', 3, 0)
    let tries = 0
    const notes: string[] = []
    const r = new AiRunner(() => (tries++, null), (n) => notes.push(n))
    expect(await r.think(structuredClone(g), 0, g.seed)).not.toBeNull()
    expect(await r.think(structuredClone(g), 0, g.seed)).not.toBeNull()
    expect(tries).toBe(1)
    expect(notes).toEqual(['aiFallback'])
    expect(r.fallen).toBe(true)
  })
  it('a cancelled main-thread search answers null and does not run', async () => {
    const r = new AiRunner(() => null)
    const p = r.think(newGame('8ball', 1, 0), 0, 1)
    r.cancel()
    expect(await p).toBeNull()
    expect(r.busy).toBe(0)
  })
  it('a stalled worker times out, is terminated, and rejects so the turn can recover', async () => {
    const w = stub()
    const r = new AiRunner(() => w, undefined, 25)
    const p = r.think(newGame('8ball', 1, 0), 1, 1)
    await expect(p).rejects.toThrow('timeout')
    expect(w.terminated).toBe(1)
    expect(r.busy).toBe(0)
  })
  it('onmessageerror falls back to the main thread like onerror', async () => {
    const g = newGame('8ball', 3, 0)
    const w = stub()
    const notes: string[] = []
    const r = new AiRunner(() => w, (n) => notes.push(n))
    const p = r.think(structuredClone(g), 0, g.seed)
    w.onmessageerror!(new Error('clone failed'))
    expect((await p)?.kind).toBe('shot')
    expect(w.terminated).toBe(1)
    expect(r.fallen).toBe(true)
    expect(notes).toEqual(['aiFallback'])
  })
})
