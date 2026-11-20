import { describe, expect, it } from 'vitest'
import { baulkX, D_RADIUS, needsCall, newGame, play, poolSpots, type Game } from '../../shared/game/index.ts'
import { aimDir, dragToShot, freeSpot, grabs, MAX_POWER, ready, SANDBOX_ELEV, sandboxInput } from '../../client/src/sandbox.ts'

const ball = (g: Game, id: number) => g.world.balls.find((b) => b.id === id)!

describe('drag → stroke', () => {
  it('strikes opposite to the drag, power grows with the drag length and is capped at 8 m/s', () => {
    const cue = { x: 0.2, y: -0.1 }
    const s = dragToShot(cue, { x: 0.2 - 0.1, y: -0.1 })!
    expect(s.dir.x).toBeCloseTo(1, 12)
    expect(s.dir.y).toBeCloseTo(0, 12)
    expect(s.a).toBe(0)
    expect(s.b).toBe(0)
    expect(s.elev).toBe(SANDBOX_ELEV)
    expect(SANDBOX_ELEV).toBe(0.087)
    const longer = dragToShot(cue, { x: 0.2, y: -0.1 - 0.3 })!
    expect(longer.dir.y).toBeCloseTo(1, 12)
    expect(longer.power).toBeGreaterThan(s.power)
    expect(dragToShot(cue, { x: 5, y: 3 })!.power).toBe(MAX_POWER)
    expect(MAX_POWER).toBe(8)
  })
  it('a tiny drag (a click on the ball) is no stroke', () => {
    expect(dragToShot({ x: 0, y: 0 }, { x: 0.003, y: 0 })).toBeNull()
  })
  it('grabs the cue ball near its picture, also when it is small on screen', () => {
    expect(grabs(10, 4)).toBe(true)
    expect(grabs(40, 4)).toBe(true) // a finger needs room even round a small ball
    expect(grabs(200, 4)).toBe(false)
    expect(grabs(90, 40)).toBe(true) // a big ball close to the camera
  })
})

describe('ball in hand', () => {
  it('pool break: places the cue ball in the kitchen, and the game accepts it', () => {
    const g = newGame('8ball', 1, 0)
    expect(g.rules.ballInHand).toBe('kitchen')
    const p = freeSpot(g)!
    expect(p.x).toBeLessThan(poolSpots(g.world.table).headX)
    const r = play(g, sandboxInput(g, dragToShot(p, { x: p.x - 0.3, y: p.y })!, p))
    expect(r.ok).toBe(true)
  })
  it('snooker: places the cue ball in the D', () => {
    const g = newGame('snooker', 1, 0)
    const p = freeSpot(g)!
    const t = g.world.table
    expect(p.x).toBeLessThanOrEqual(baulkX(t))
    expect(Math.hypot(p.x - baulkX(t), p.y)).toBeLessThanOrEqual(D_RADIUS)
    expect(play(g, sandboxInput(g, { dir: { x: 1, y: 0 }, power: 3, a: 0, b: 0, elev: 0.087 }, p)).ok).toBe(true)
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
      expect(play(g, sandboxInput(g, { dir: { x: 0, y: 1 }, power: 1, a: 0, b: 0, elev: 0.087 }, p)).ok).toBe(true)
    }
  })
})

describe('calls, nominations, decisions (picked automatically in the sandbox)', () => {
  it('8-ball: calls the pocket nearest the 8 when a call is required', () => {
    const g = newGame('8ball', 1, 0)
    g.rules = { ...g.rules, phase: 'open', ballInHand: 'none' } as Game['rules']
    for (const b of g.world.balls) if (b.id !== 0 && b.id !== 8) b.potted = true
    ball(g, 0).p = { x: -0.5, y: 0 }
    ball(g, 8).p = { x: 1.0, y: 0.5 }
    expect(needsCall(g)).toBe(true)
    const input = sandboxInput(g, { dir: { x: 1, y: 0.33 }, power: 2, a: 0, b: 0, elev: 0.087 })
    const pk = g.world.table.pockets
    const nearest = pk.map((p, i) => [Math.hypot(p.c.x - 1, p.c.y - 0.5), i] as const).sort((a, b) => a[0] - b[0])[0]![1]
    expect(input.call).toBe(nearest)
    expect(play(g, input).ok).toBe(true)
  })
  it('snooker: nominates the first colour on the table when a colour is on', () => {
    const g = newGame('snooker', 1, 0)
    g.rules = { ...g.rules, on: 'colour', ballInHand: 'none' } as Game['rules']
    ball(g, 16).potted = true // yellow off: green is the first colour on the table
    const input = sandboxInput(g, { dir: { x: 1, y: 0 }, power: 2, a: 0, b: 0, elev: 0.087 })
    expect(input.nominate).toBe(17)
    expect(play(g, input).ok).toBe(true)
  })
  it('no call / nomination when none is needed', () => {
    const g = newGame('8ball', 1, 0)
    const input = sandboxInput(g, { dir: { x: 1, y: 0 }, power: 8, a: 0, b: 0, elev: 0.087 }, freeSpot(g)!)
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

describe('prepare (the sandbox on the shot controller)', () => {
  it('places the cue ball in hand, takes a pending decision, replaces a finished game', async () => {
    const { ShotController, SyncRunner } = await import('../../client/src/game/controller.ts')
    const { prepare } = await import('../../client/src/sandbox.ts')
    const c = new ShotController('8ball', 1, new SyncRunner())
    expect(c.phase).toBe('place')
    prepare(c)
    expect(c.phase).toBe('aim')
    expect(c.placement).toEqual(freeSpot(c.game))
    const r = await c.strike(sandboxInput(c.game, { dir: { x: 1, y: 0 }, power: 8, a: 0, b: 0, elev: 0.087 }, c.placement))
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
