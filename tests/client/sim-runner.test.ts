import { afterEach, describe, expect, it, vi } from 'vitest'
import { decide, gameHash, needsCall, needsNomination, newGame, play, type Game, type GameKind, type PlayInput } from '../../shared/game/index.ts'
import { rng } from '../../shared/rng.ts'
import { SyncRunner } from '../../client/src/game/controller.ts'
import { handle } from '../../client/src/sim/handle.ts'
import { packSnaps, unpackSnaps, type FromWorker, type ToWorker } from '../../client/src/sim/protocol.ts'
import { WorkerRunner, type RunnerNote, type WorkerLike } from '../../client/src/sim/runner.ts'
import { freeSpot } from '../../client/src/game/placement.ts'

const shot = { dir: { x: 1, y: 0 }, power: 3, a: 0, b: 0, elev: 0.087 }
/** The stroke with the cue ball placed on its suggested spot (a fresh game has ball in hand). */
const withPlace = (g: Game, s: PlayInput['shot']): PlayInput => (g.rules.ballInHand === 'none' ? { shot: s } : { shot: s, place: freeSpot(g.world, g.rules.ballInHand)! })

/** A worker that answers like the real one: the message and the reply both pass a structured clone. */
function loopback(): WorkerLike & { sent: ToWorker[] } {
  const w: WorkerLike & { sent: ToWorker[] } = {
    sent: [],
    onmessage: null,
    onerror: null,
    terminate() {},
    postMessage(msg) {
      const m = structuredClone(msg)
      w.sent.push(m)
      const reply = structuredClone(handle(m))
      queueMicrotask(() => w.onmessage?.({ data: reply }))
    },
  }
  return w
}

/** Random but legal input for the game's current state (decisions are taken first by the caller). */
function randomInput(g: Game, r: () => number): PlayInput {
  const a = r() * Math.PI * 2
  const s = { dir: { x: Math.cos(a), y: Math.sin(a) }, power: 1 + r() * 7, a: (r() - 0.5) * 0.4, b: (r() - 0.5) * 0.4, elev: 0.087 }
  const input: PlayInput = { shot: s }
  if (g.rules.ballInHand !== 'none') input.place = freeSpot(g.world, g.rules.ballInHand) ?? undefined
  if (needsCall(g)) input.call = Math.floor(r() * 6)
  if (needsNomination(g.rules)) input.nominate = g.world.balls.find((b) => b.id >= 16 && !b.potted)?.id ?? 16
  return input
}

describe('GameDTO', () => {
  it('a structured clone of a game is a fully working game', () => {
    for (const kind of ['8ball', 'snooker'] as GameKind[]) {
      const a = newGame(kind, 7, 0)
      play(a, withPlace(a, shot))
      const b = structuredClone(a)
      expect(gameHash(b)).toBe(gameHash(a))
      expect(b.shotNo).toBe(a.shotNo)
      const input = (g: Game) => withPlace(g, { ...shot, dir: { x: 0.8, y: 0.6 } })
      if (a.rules.phase === 'decision') {
        const o = a.rules.options[0]!
        expect(decide(a, o)).toEqual(decide(b, o))
      }
      const ra = play(a, input(a))
      const rb = play(b, input(b))
      expect(rb).toEqual(ra)
      expect(gameHash(b)).toBe(gameHash(a))
    }
  })
})

describe('snapshot packing', () => {
  it('round-trips exactly', async () => {
    const { snaps } = (await new SyncRunner().run(newGame('8ball', 1, 0), withPlace(newGame('8ball', 1, 0), shot)))
    expect(snaps.length).toBeGreaterThan(10)
    const p = structuredClone(packSnaps(snaps))
    expect(unpackSnaps(p)).toEqual(snaps)
    expect(packSnaps([]).count).toBe(0)
    const odd = [{ t: 0.5, balls: [{ id: 3, x: 1, y: 2, z: 0.1, wx: 4, wy: 5, wz: 6, potted: true, out: true }, { id: 9, x: -1, y: -2, z: 0, wx: 0, wy: 0, wz: 0, potted: false, out: false }] }]
    expect(unpackSnaps(structuredClone(packSnaps(odd)))).toEqual(odd)
  })
})

describe('WorkerRunner', () => {
  afterEach(() => vi.useRealTimers())

  it('worker and sync agree: 20 random shots, same gameHash and snapshot count after every shot', async () => {
    for (const kind of ['8ball', 'snooker'] as GameKind[]) {
      let a = newGame(kind, 3, 0)
      let b = newGame(kind, 3, 0)
      const wr = new WorkerRunner(() => loopback())
      const sr = new SyncRunner()
      const r = rng(99)
      for (let i = 0; i < 20; i++) {
        if (a.rules.phase === 'over') {
          a = newGame(kind, i, 0)
          b = newGame(kind, i, 0)
        }
        for (const g of [a, b]) if (g.rules.phase === 'decision') decide(g, g.rules.options[0]!)
        expect(needsCall(a) === needsCall(b) && needsNomination(a.rules) === needsNomination(b.rules)).toBe(true)
        const input = randomInput(a, r)
        const w = await wr.run(a, input) // the clone advances, `a` itself is untouched
        expect(gameHash(a)).toBe(gameHash(b))
        const s = await sr.run(b, input)
        a = w.game
        b = s.game
        expect(gameHash(a)).toBe(gameHash(b))
        expect(w.snaps.length).toBe(s.snaps.length)
        expect(w.snaps).toEqual(s.snaps)
        expect(w.result).toEqual(s.result)
      }
      expect(wr.stats.fallbacks).toBe(0)
    }
  })

  it('a rejected input comes back as a rejection, game unchanged', async () => {
    const g = newGame('8ball', 1, 0)
    const out = await new WorkerRunner(() => loopback()).run(g, { shot })
    expect(out.result).toEqual({ ok: false, reason: 'placementRequired' })
    expect(out.snaps).toEqual([])
  })

  it("an old request's timeout never leaves a newer request hanging; answers go to the request with their id", async () => {
    vi.useFakeTimers()
    // a worker that never answers the first request and answers the second one late
    const sent: ToWorker[] = []
    const w: WorkerLike = {
      onmessage: null,
      onerror: null,
      terminate() {},
      postMessage(msg) {
        sent.push(structuredClone(msg))
        if (sent.length === 2) setTimeout(() => w.onmessage?.({ data: structuredClone(handle(structuredClone(msg))) }), 30)
      },
    }
    const wr = new WorkerRunner(() => w, () => {}, 100)
    const a = newGame('8ball', 1, 0)
    const b = newGame('8ball', 1, 0)
    let doneA = false
    let doneB = false
    const pa = wr.run(a, withPlace(a, shot)).then((r) => ((doneA = true), r))
    await vi.advanceTimersByTimeAsync(80)
    const pb = wr.run(b, withPlace(b, shot)).then((r) => ((doneB = true), r))
    // b is answered (t = 110) before a's timeout would matter for it; a times out at 100 and falls back
    await vi.advanceTimersByTimeAsync(40)
    expect(doneA).toBe(true)
    expect(doneB).toBe(true)
    const [ra, rb] = await Promise.all([pa, pb])
    expect(ra.result.ok && rb.result.ok).toBe(true)
    expect(gameHash(ra.game)).toBe(gameHash(rb.game))
  })

  it('falls back after 5 s without an answer, says so, and tries the worker again next time', async () => {
    vi.useFakeTimers()
    const notes: RunnerNote[] = []
    const silent: WorkerLike & { terminated: boolean } = { terminated: false, onmessage: null, onerror: null, postMessage() {}, terminate() { silent.terminated = true } }
    let creates = 0
    const good = loopback()
    const wr = new WorkerRunner(() => (++creates === 1 ? silent : good), (n) => notes.push(n))
    const g = newGame('8ball', 1, 0)
    const input = withPlace(g, shot)
    const p = wr.run(g, input)
    const lateHandler = silent.onmessage // the real reference, taken while the request is in flight
    expect(lateHandler).not.toBeNull()
    await vi.advanceTimersByTimeAsync(4999)
    expect(notes).toEqual([])
    await vi.advanceTimersByTimeAsync(2)
    const out = await p
    expect(out.result.ok).toBe(true)
    expect(notes).toEqual(['workerFallback'])
    expect(silent.terminated).toBe(true)
    expect(out.game).toBe(g) // the sync path advanced the game in place
    expect(g.shotNo).toBe(1)
    // a late answer of the dead worker (through the handler it was given) changes nothing
    lateHandler?.({ data: { id: 1, error: 'late' } })
    const g2 = newGame('8ball', 1, 0)
    const out2 = await wr.run(g2, withPlace(g2, shot))
    expect(creates).toBe(2)
    expect(good.sent.length).toBe(1)
    expect(out2.game).not.toBe(g2)
    expect(gameHash(out2.game)).toBe(gameHash(g))
    expect(notes.length).toBe(1)
  })

  it('an error answer (the game threw in the worker) rejects like SyncRunner: no note, no second simulation', async () => {
    const notes: RunnerNote[] = []
    let posts = 0
    const bad: WorkerLike = {
      onmessage: null,
      onerror: null,
      terminate() {},
      postMessage(m) {
        posts++
        queueMicrotask(() => bad.onmessage?.({ data: { id: m.id, error: 'simulation timed out' } }))
      },
    }
    const g = newGame('8ball', 1, 0)
    const before = gameHash(g)
    await expect(new WorkerRunner(() => bad, (n) => notes.push(n)).run(g, withPlace(g, shot))).rejects.toThrow('simulation timed out')
    expect(notes).toEqual([])
    expect(posts).toBe(1)
    expect(gameHash(g)).toBe(before)
  })

  it('an idle crash drops the worker at once: the next stroke gets a fresh one, no timeout wait', async () => {
    const notes: RunnerNote[] = []
    const made: (WorkerLike & { terminated?: boolean })[] = []
    const wr = new WorkerRunner(() => {
      const w = loopback() as WorkerLike & { terminated?: boolean }
      w.terminate = () => { w.terminated = true }
      made.push(w)
      return w
    }, (n) => notes.push(n))
    const g = newGame('8ball', 1, 0)
    await wr.run(g, withPlace(g, shot))
    made[0]!.onerror?.(new Error('idle crash'))
    expect(made[0]!.terminated).toBe(true)
    const g2 = newGame('8ball', 1, 0)
    const out = await wr.run(g2, withPlace(g2, shot))
    expect(out.result.ok).toBe(true)
    expect(made.length).toBe(2)
    expect(notes).toEqual([])
  })

  it('an error event (worker crashed) falls back too', async () => {
    const crash: WorkerLike = { onmessage: null, onerror: null, terminate() {}, postMessage() { queueMicrotask(() => crash.onerror?.(new Error('x'))) } }
    const g = newGame('8ball', 1, 0)
    const out = await new WorkerRunner(() => crash).run(g, withPlace(g, shot))
    expect(out.result.ok).toBe(true)
  })

  it('no worker support: synchronous from the start, no note', async () => {
    const notes: RunnerNote[] = []
    const g = newGame('8ball', 1, 0)
    const wr = new WorkerRunner(() => null, (n) => notes.push(n))
    const out = await wr.run(g, withPlace(g, shot))
    expect(out.result.ok).toBe(true)
    expect(notes).toEqual([])
    expect(wr.stats.mode).toBe('sync')
  })

  it('a worker that cannot be created counts as no worker', async () => {
    const g = newGame('8ball', 1, 0)
    const out = await new WorkerRunner(() => { throw new Error('nope') }).run(g, withPlace(g, shot))
    expect(out.result.ok).toBe(true)
  })

  it('a stale answer with another id is ignored', async () => {
    const w: WorkerLike = {
      onmessage: null, onerror: null, terminate() {},
      postMessage(m) {
        const reply = handle(structuredClone(m))
        queueMicrotask(() => {
          w.onmessage?.({ data: { id: m.id + 100, error: 'stale' } })
          w.onmessage?.({ data: reply })
        })
      },
    }
    const g = newGame('8ball', 1, 0)
    const notes: RunnerNote[] = []
    const out = await new WorkerRunner(() => w, (n) => notes.push(n)).run(g, withPlace(g, shot))
    expect(out.result.ok).toBe(true)
    expect(notes).toEqual([])
  })
})

it('FromWorker error shape', () => {
  const m: FromWorker = handle({ id: 5, game: newGame('8ball', 1, 0), input: { shot } })
  expect(m.id).toBe(5)
})
