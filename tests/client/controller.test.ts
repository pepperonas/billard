import { describe, expect, it } from 'vitest'
import { newGame, play, poolSpots, type Game, type PlayInput } from '../../shared/game/index.ts'
import { ShotController, SyncRunner, type ShotRunner } from '../../client/src/game/controller.ts'

const shot = { dir: { x: 1, y: 0 }, power: 3, a: 0, b: 0, elev: 0.087 }
const ball = (g: Game, id: number) => g.world.balls.find((b) => b.id === id)!

/** Counts runs; otherwise the synchronous runner. */
function counting(): ShotRunner & { runs: number } {
  const inner = new SyncRunner()
  const r = { runs: 0, run: (g: Game, i: PlayInput) => (r.runs++, inner.run(g, i)) }
  return r
}

/** A controller whose game is past the break, no ball in hand. */
function midGame(): ShotController {
  const c = new ShotController('8ball', 1, new SyncRunner())
  const g = c.game
  g.rules = { ...g.rules, phase: 'open', ballInHand: 'none' } as Game['rules']
  ball(g, 0).potted = false
  ball(g, 0).p = { x: -0.6, y: 0 }
  return c
}

describe('ShotController phases', () => {
  it('derives the phase from the rules state', () => {
    const c = new ShotController('8ball', 1, new SyncRunner())
    expect(c.game.rules.ballInHand).toBe('kitchen')
    expect(c.phase).toBe('place')
    const t = c.game.world.table
    // outside the kitchen: refused, still placing
    expect(c.placeCue({ x: 0.5, y: 0 })).toBe(false)
    expect(c.phase).toBe('place')
    expect(c.placeCue({ x: poolSpots(t).headX - 0.1, y: 0 })).toBe(true)
    expect(c.phase).toBe('aim')
    // the snapshot at rest shows the cue ball where it was placed
    const cue = c.snapshot(0).balls.find((b) => b.id === 0)!
    expect([cue.x, cue.y, cue.potted]).toEqual([poolSpots(t).headX - 0.1, 0, false])

    const m = midGame()
    expect(m.phase).toBe('aim')
    expect(m.placeCue({ x: -0.5, y: 0 })).toBe(false) // no ball in hand: nothing to place
    for (const b of m.game.world.balls) if (b.id !== 0 && b.id !== 8) b.potted = true
    expect(m.phase).toBe('call')
    m.game.rules = { ...m.game.rules, phase: 'decision', options: ['acceptTable', 'reRack'] } as Game['rules']
    expect(m.phase).toBe('decide')
    expect(m.decide('acceptTable').ok).toBe(true)
    expect(m.phase).not.toBe('decide')
    m.game.rules = { ...m.game.rules, phase: 'over', winner: 1 } as Game['rules']
    expect(m.phase).toBe('over')

    const s = new ShotController('snooker', 1, new SyncRunner())
    s.game.rules = { ...s.game.rules, on: 'colour', ballInHand: 'none' } as Game['rules']
    ball(s.game, 0).potted = false
    expect(s.phase).toBe('nominate')
  })
  it('a strike while one is running is refused as busy; two quick strikes make exactly one stroke', async () => {
    const runner = counting()
    const c = new ShotController('8ball', 1, runner)
    c.placeCue({ x: poolSpots(c.game.world.table).headX - 0.1, y: 0 })
    const first = c.strike({ shot, place: c.placement! })
    expect(c.phase).toBe('running')
    const second = await c.strike({ shot, place: c.placement! })
    expect(second).toEqual({ ok: false, reason: 'busy' })
    expect((await first).ok).toBe(true)
    expect(runner.runs).toBe(1)
    expect(c.game.shotNo).toBe(1)
    // still running while the playback lasts, and still busy
    expect(c.phase).toBe('running')
    expect(await c.strike({ shot })).toEqual({ ok: false, reason: 'busy' })
    expect(c.playback).not.toBeNull()
    expect(c.snapshot(c.playback!.duration).t).toBe(c.playback!.duration)
    c.finish()
    expect(c.phase).not.toBe('running')
    expect(c.playback).toBeNull()
    expect(runner.runs).toBe(1)
  })
  it('a rejected input leaves the game unchanged and the controller not running', async () => {
    const c = new ShotController('8ball', 1, new SyncRunner())
    const r = await c.strike({ shot }) // ball in hand, no place
    expect(r).toEqual({ ok: false, reason: 'placementRequired' })
    expect(c.phase).toBe('place')
    expect(c.game.shotNo).toBe(0)
    expect(c.playback).toBeNull()
  })
  it('a runner that throws (simulation timeout) leaves the controller usable', async () => {
    const c = new ShotController('8ball', 1, { run: () => Promise.reject(new Error('simulation timed out')) })
    await expect(c.strike({ shot })).rejects.toThrow('timed out')
    expect(c.phase).toBe('place')
    c.reset(2)
    expect(c.game.seed).toBe(2)
    expect(c.game.shotNo).toBe(0)
  })
  it('the synchronous runner plays exactly like the game layer', async () => {
    const a = newGame('8ball', 1, 0)
    const place = { x: poolSpots(a.world.table).headX - 0.1, y: 0 }
    play(a, { shot, place })
    const { game, snaps, result } = await new SyncRunner().run(newGame('8ball', 1, 0), { shot, place })
    expect(result.ok).toBe(true)
    expect(snaps.length).toBeGreaterThan(2)
    expect(game.world.balls.map((b) => [b.p.x, b.p.y])).toEqual(a.world.balls.map((b) => [b.p.x, b.p.y]))
  })
  it('onChange reports changes and can be unsubscribed', async () => {
    const c = new ShotController('8ball', 1, new SyncRunner())
    const phases: string[] = []
    const off = c.onChange(() => phases.push(c.phase))
    c.placeCue({ x: poolSpots(c.game.world.table).headX - 0.1, y: 0 })
    await c.strike({ shot, place: c.placement! })
    c.finish()
    off()
    c.reset(3)
    expect(phases[0]).toBe('aim')
    expect(phases).toContain('running')
    expect(phases.at(-1)).not.toBe('running')
    expect(phases.length).toBeLessThan(6)
  })
})

describe('ShotController hardening', () => {
  const placed = (runner: ShotRunner) => {
    const c = new ShotController('8ball', 1, runner)
    c.placeCue({ x: poolSpots(c.game.world.table).headX - 0.1, y: 0 })
    return c
  }
  it('a runner answer without snapshots: an error result, the controller back at rest, the game not adopted', async () => {
    const other = newGame('8ball', 9, 0)
    const c = placed({ run: async () => ({ result: { ok: true, events: [], verdict: {} as never }, snaps: [], game: other }) })
    const errors: unknown[] = []
    const orig = console.error
    console.error = (...a: unknown[]) => errors.push(a)
    try {
      expect(await c.strike({ shot, place: c.placement! })).toEqual({ ok: false, reason: 'failed' })
    } finally {
      console.error = orig
    }
    expect(errors).toHaveLength(1)
    expect(c.phase).toBe('aim')
    expect(c.playback).toBeNull()
    expect(c.game).not.toBe(other)
  })
  it('a listener that throws does not leave the controller running', async () => {
    const c = placed(new SyncRunner())
    c.onChange(() => {
      throw new Error('listener')
    })
    const orig = console.error
    console.error = () => {}
    try {
      expect((await c.strike({ shot, place: c.placement! })).ok).toBe(true)
      c.finish()
    } finally {
      console.error = orig
    }
    expect(c.phase).not.toBe('running')
    expect(c.game.shotNo).toBe(1)
  })
  it('decide while a stroke runs is refused as busy', async () => {
    const c = placed(new SyncRunner())
    await c.strike({ shot, place: c.placement! })
    expect(c.decide('acceptTable')).toEqual({ ok: false, reason: 'busy' })
  })
  it('the rest snapshot is shared and frozen', () => {
    const c = placed(new SyncRunner())
    const a = c.snapshot(0)
    const b = c.snapshot(1)
    expect(b.balls).toBe(a.balls)
    expect(Object.isFrozen(a.balls) && Object.isFrozen(a.balls[0])).toBe(true)
  })
})
