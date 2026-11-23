import { describe, expect, it } from 'vitest'
import { gameHash, hashWorld, type World } from '../../shared/game/index.ts'
import { SyncTrainer, TrainingController, type TrainRunner } from '../../client/src/game/training.ts'
import { handle } from '../../client/src/sim/handle.ts'
import { unpackSnaps } from '../../client/src/sim/protocol.ts'
import { WorkerRunner, type WorkerLike } from '../../client/src/sim/runner.ts'

const shot = { dir: { x: 1, y: 0.02 }, power: 6, a: 0, b: 0, elev: 0.087 }

function loopback(): WorkerLike {
  const w: WorkerLike = {
    onmessage: null,
    onerror: null,
    terminate() {},
    postMessage(msg) {
      const reply = structuredClone(handle(structuredClone(msg)))
      queueMicrotask(() => w.onmessage?.({ data: reply }))
    },
  }
  return w
}

async function stroke(c: TrainingController, s = shot) {
  const r = await c.strike(c.inputFor(s))
  expect(r.ok).toBe(true)
  c.finish()
}

describe('training', () => {
  for (const kind of ['8ball', 'snooker'] as const)
    it(`${kind}: a stroke moves balls without rules; undo restores the hash before it`, async () => {
      const c = new TrainingController(kind, 1, new SyncTrainer())
      expect(c.phase).toBe('aim')
      const h0 = hashWorld(c.game.world)
      const rules = JSON.stringify(c.game.rules)
      await stroke(c)
      expect(hashWorld(c.game.world)).not.toBe(h0)
      expect(JSON.stringify(c.game.rules)).toBe(rules) // the rules never play a part
      expect(c.undo()).toBe(true)
      expect(hashWorld(c.game.world)).toBe(h0)
      expect(c.undo()).toBe(false)
    })
  it('several undos walk back through strokes and moves', async () => {
    const c = new TrainingController('8ball', 1, new SyncTrainer())
    const hs = [hashWorld(c.game.world)]
    await stroke(c)
    hs.push(hashWorld(c.game.world))
    const b = c.game.world.balls.find((x) => x.id === 3 && !x.potted)!
    expect(c.moveBall(3, { x: b.p.x, y: -0.5 })).toBe(true)
    hs.push(hashWorld(c.game.world))
    await stroke(c, { ...shot, dir: { x: -1, y: 0.3 }, power: 2 })
    while (hs.length) {
      expect(c.undo()).toBe(true)
      expect(hashWorld(c.game.world)).toBe(hs.pop())
      if (hs.length === 1) break
    }
  })
  it('moving a ball onto another ball or off the cloth is refused and changes nothing', () => {
    const c = new TrainingController('8ball', 1, new SyncTrainer())
    const h = hashWorld(c.game.world)
    const other = c.game.world.balls.find((x) => x.id === 5)!.p
    expect(c.moveBall(3, { x: other.x + 0.01, y: other.y })).toBe(false)
    expect(c.moveBall(3, { x: 5, y: 0 })).toBe(false)
    expect(c.moveBall(3, { x: Number.NaN, y: 0 })).toBe(false)
    expect(hashWorld(c.game.world)).toBe(h)
    expect(c.undoable).toBe(0)
  })
  it('a cue ball that went down must be placed (anywhere free) before the next stroke', async () => {
    const c = new TrainingController('8ball', 1, new SyncTrainer())
    const w = c.game.world
    w.balls.find((b) => b.id === 0)!.potted = true
    expect(c.phase).toBe('place')
    expect((await c.strike({ shot })).ok).toBe(false)
    const ob = w.balls.find((b) => b.id === 1)!.p
    expect(c.placeCue({ x: ob.x, y: ob.y })).toBe(false) // on a ball
    expect(c.placeCue({ x: 0.9, y: -0.4 })).toBe(true)
    expect(c.phase).toBe('aim')
    expect(c.inputFor(shot).place).toEqual({ x: 0.9, y: -0.4 })
  })
  it('8-ball: the pots of each stroke are kept for the ball return; undo and re-rack take them back with the position', async () => {
    const c = new TrainingController('8ball', 1, new SyncTrainer())
    expect(c.pots).toEqual([])
    await stroke(c, { dir: { x: 1, y: -0.01 }, power: 8, a: 0, b: 0, elev: 0.087 })
    const potted = c.game.world.balls.filter((b) => b.potted).map((b) => b.id)
    expect(potted.length).toBeGreaterThan(0)
    expect(c.pots.flatMap((e) => e.ids).sort()).toEqual([...potted].sort())
    // the ball return's own order source: every drop in order (the cue ball too), the balls that left the table
    expect(c.pots.flatMap((e) => e.drop ?? []).filter((id) => id !== 0).sort()).toEqual([...potted].filter((id) => id !== 0).sort())
    const after = structuredClone(c.pots)
    c.rerack()
    expect(c.pots).toEqual([])
    expect(c.undo()).toBe(true)
    expect(c.pots).toEqual(after)
    expect(c.undo()).toBe(true)
    expect(c.pots).toEqual([])
  })
  it('rerack lays out a fresh rack; it can be undone', async () => {
    const c = new TrainingController('snooker', 1, new SyncTrainer())
    const h0 = hashWorld(c.game.world)
    await stroke(c)
    const h1 = hashWorld(c.game.world)
    c.rerack()
    expect(hashWorld(c.game.world)).toBe(h0) // snooker racks are fixed
    expect(c.undo()).toBe(true)
    expect(hashWorld(c.game.world)).toBe(h1)
  })
  it('worker and main thread give the same training stroke (hash and snapshots)', async () => {
    const a = new TrainingController('8ball', 4, new WorkerRunner(() => loopback()))
    const b = new TrainingController('8ball', 4, new SyncTrainer())
    for (let i = 0; i < 3; i++) {
      const s = { ...shot, dir: { x: Math.cos(i), y: Math.sin(i) }, power: 2 + i }
      if (a.phase === 'place') a.placeCue({ x: -0.6, y: 0.2 * i })
      if (b.phase === 'place') b.placeCue({ x: -0.6, y: 0.2 * i })
      const ra = await a.strike(a.inputFor(s))
      const sa = a.playback!.snapshots
      const rb = await b.strike(b.inputFor(s))
      expect(ra.ok && rb.ok).toBe(true)
      expect(sa).toEqual(b.playback!.snapshots)
      a.finish()
      b.finish()
      expect(gameHash(a.game)).toBe(gameHash(b.game))
    }
  })
  it('the worker handler answers a training message with world, before, events and packed snapshots', () => {
    const c = new TrainingController('8ball', 1, new SyncTrainer())
    const w: World = c.game.world
    const r = handle({ id: 7, train: w, input: { shot } })
    expect('trained' in r && r.id === 7).toBe(true)
    if (!('trained' in r)) return
    expect(hashWorld(r.trained.before)).toBe(hashWorld(w))
    expect(unpackSnaps(r.snaps).length).toBeGreaterThan(10)
    const bad = handle({ id: 8, train: w, input: { shot: { ...shot, power: Number.NaN } } })
    expect('error' in bad || 'trained' in bad).toBe(true)
  })
  it('a strike while one runs is busy', async () => {
    let release!: () => void
    const slow: TrainRunner = { train: (w, i) => new Promise((ok) => (release = () => ok(new SyncTrainer().train(w, i)))) }
    const c = new TrainingController('8ball', 1, slow)
    const first = c.strike(c.inputFor(shot))
    expect(await c.strike(c.inputFor(shot))).toEqual({ ok: false, reason: 'busy' })
    release()
    await first
    expect(c.phase).toBe('running')
  })
})
