import { describe, expect, it } from 'vitest'
import { baulkX, D_RADIUS, needsCall, newGame, play, poolSpots, type Game } from '../../shared/game/index.ts'
import { aimable, autoInput, freeSpot, ready } from '../../client/src/game/autoplay.ts'
import { defaultAim as aimDir } from '../../client/src/input/aim.ts'

const ball = (g: Game, id: number) => g.world.balls.find((b) => b.id === id)!

describe('ball in hand', () => {
  it('pool break: places the cue ball in the kitchen, and the game accepts it', () => {
    const g = newGame('8ball', 1, 0)
    expect(g.rules.ballInHand).toBe('kitchen')
    const p = freeSpot(g)!
    expect(p.x).toBeLessThan(poolSpots(g.world.table).headX)
    const r = play(g, autoInput(g, { dir: { x: 1, y: 0 }, power: 2, a: 0, b: 0, elev: 0.087 }, p))
    expect(r.ok).toBe(true)
  })
  it('snooker: places the cue ball in the D', () => {
    const g = newGame('snooker', 1, 0)
    const p = freeSpot(g)!
    const t = g.world.table
    expect(p.x).toBeLessThanOrEqual(baulkX(t))
    expect(Math.hypot(p.x - baulkX(t), p.y)).toBeLessThanOrEqual(D_RADIUS)
    expect(play(g, autoInput(g, { dir: { x: 1, y: 0 }, power: 3, a: 0, b: 0, elev: 0.087 }, p)).ok).toBe(true)
  })
  it('finds a free spot when the preferred one is taken (anywhere and kitchen)', () => {
    for (const zone of ['anywhere', 'kitchen'] as const) {
      const g = newGame('8ball', 1, 0)
      g.rules = { ...g.rules, phase: 'open', ballInHand: zone } as Game['rules']
      ball(g, 0).potted = true
      // crowd the middle of the kitchen and the table centre with object balls
      const t = g.world.table
      const spots = [{ x: poolSpots(t).headX - 0.06, y: 0 }, { x: 0, y: 0 }, { x: poolSpots(t).headX - 0.06, y: 0.06 }]
      spots.forEach((s, i) => Object.assign(ball(g, i + 1), { p: s }))
      const p = freeSpot(g)!
      for (const b of g.world.balls) if (b.id !== 0 && !b.potted) expect(Math.hypot(b.p.x - p.x, b.p.y - p.y)).toBeGreaterThanOrEqual(2 * t.R)
      expect(play(g, autoInput(g, { dir: { x: 0, y: 1 }, power: 1, a: 0, b: 0, elev: 0.087 }, p)).ok).toBe(true)
    }
  })
})

describe('calls, nominations, decisions (picked automatically by autoplay)', () => {
  it('8-ball: calls the pocket nearest the 8 when a call is required', () => {
    const g = newGame('8ball', 1, 0)
    g.rules = { ...g.rules, phase: 'open', ballInHand: 'none' } as Game['rules']
    for (const b of g.world.balls) if (b.id !== 0 && b.id !== 8) b.potted = true
    ball(g, 0).p = { x: -0.5, y: 0 }
    ball(g, 8).p = { x: 1.0, y: 0.5 }
    expect(needsCall(g)).toBe(true)
    const input = autoInput(g, { dir: { x: 1, y: 0.33 }, power: 2, a: 0, b: 0, elev: 0.087 })
    const pk = g.world.table.pockets
    const nearest = pk.map((p, i) => [Math.hypot(p.c.x - 1, p.c.y - 0.5), i] as const).sort((a, b) => a[0] - b[0])[0]![1]
    expect(input.call).toBe(nearest)
    expect(play(g, input).ok).toBe(true)
  })
  it('snooker: nominates the first colour on the table when a colour is on', () => {
    const g = newGame('snooker', 1, 0)
    g.rules = { ...g.rules, on: 'colour', ballInHand: 'none' } as Game['rules']
    ball(g, 16).potted = true // yellow off: green is the first colour on the table
    const input = autoInput(g, { dir: { x: 1, y: 0 }, power: 2, a: 0, b: 0, elev: 0.087 })
    expect(input.nominate).toBe(17)
    expect(play(g, input).ok).toBe(true)
  })
  it('no call / nomination when none is needed', () => {
    const g = newGame('8ball', 1, 0)
    const input = autoInput(g, { dir: { x: 1, y: 0 }, power: 8, a: 0, b: 0, elev: 0.087 }, freeSpot(g)!)
    expect(input.call).toBeUndefined()
    expect(input.nominate).toBeUndefined()
  })
  it('a pending decision takes the first option; a finished game starts anew', () => {
    const g = newGame('8ball', 1, 0)
    g.rules = { ...g.rules, phase: 'decision', options: ['acceptTable', 'reRack'] } as Game['rules']
    const r = ready(g)
    expect(r).toBe(g)
    expect(g.rules.phase).not.toBe('decision')
    const over = newGame('snooker', 1, 0)
    over.rules = { ...over.rules, phase: 'over', winner: 0 } as Game['rules']
    const fresh = ready(over)
    expect(fresh).not.toBe(over)
    expect(fresh.rules.phase).toBe('play')
    expect(fresh.kind).toBe('snooker')
  })
})

describe('aim direction', () => {
  it('points at the nearest object ball on the table', () => {
    const g = newGame('8ball', 1, 0)
    ball(g, 0).p = { x: 0, y: 0 }
    for (const b of g.world.balls) if (b.id !== 0) b.potted = true
    Object.assign(ball(g, 5), { p: { x: 0, y: 0.5 }, potted: false })
    Object.assign(ball(g, 6), { p: { x: 0.9, y: 0 }, potted: false })
    const d = aimDir(g, { x: 0, y: 0 })
    expect(d.x).toBeCloseTo(0, 9)
    expect(d.y).toBeCloseTo(1, 9)
  })
  it('snooker with a red on: towards the reds, not the colours beside the D', () => {
    const g = newGame('snooker', 1, 0)
    const p = freeSpot(g)!
    const d = aimDir(g, p)
    expect(d.x).toBeGreaterThan(0.95)
  })
})

describe('prepare (autoplay on the shot controller)', () => {
  it('places the cue ball in hand, takes a pending decision, replaces a finished game', async () => {
    const { ShotController, SyncRunner } = await import('../../client/src/game/controller.ts')
    const { prepare } = await import('../../client/src/game/autoplay.ts')
    const c = new ShotController('8ball', 1, new SyncRunner())
    expect(c.phase).toBe('place')
    prepare(c)
    expect(c.phase).toBe('aim')
    expect(c.placement).toEqual(freeSpot(c.game))
    const r = await c.strike(autoInput(c.game, { dir: { x: 1, y: 0 }, power: 8, a: 0, b: 0, elev: 0.087 }, c.placement))
    expect(r.ok).toBe(true)
    c.finish()
    c.game.rules = { ...c.game.rules, phase: 'decision', options: ['acceptTable', 'reRack'] } as Game['rules']
    prepare(c)
    expect(c.phase).not.toBe('decide')
    c.game.rules = { ...c.game.rules, phase: 'over', winner: 0 } as Game['rules']
    prepare(c)
    expect(c.game.seed).toBe(2)
    expect(c.game.shotNo).toBe(0)
    expect(c.phase).toBe('aim')
  })
})

describe('aimable phases', () => {
  it('aim, call and nominate (answered by autoplay); never while running, placing, deciding or over', () => {
    expect(['aim', 'call', 'nominate'].every((p) => aimable(p as never))).toBe(true)
    expect(['running', 'place', 'decide', 'over'].some((p) => aimable(p as never))).toBe(false)
  })
})
