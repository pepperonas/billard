import { describe, expect, it } from 'vitest'
import { CUE_LENGTH, cueClears, minElevation, newGame, play, type Game, type PlayInput } from '../../shared/game/index.ts'
import type { EightState } from '../../shared/rules/eightball.ts'
import { candidates, chooseShot, ELEV, reachable, reachOf, withCue, type AiLevel } from '../../shared/ai/index.ts'
import { ball, poolWorld } from '../helpers/rules.ts'

/** 8-ball, groups (player 0 solids), the cue ball frozen against the near long rail, the solids in a cluster along it. */
function railGame(): Game {
  const g = newGame('8ball', 1, 0)
  const r = g.rules as EightState
  r.phase = 'groups'
  r.groups = ['solids', 'stripes']
  r.ballInHand = 'none'
  r.turn = 0
  const w = poolWorld([], {})
  const R = w.table.R
  const y = -w.table.width / 2 + R + 1e-5 // touching the cushion nose
  const at: Record<number, { x: number; y: number }> = {
    1: { x: 0.25, y: y + 2 * R + 0.002 },
    2: { x: 0.31, y },
    3: { x: 0.18, y: y + 4 * R + 0.004 },
    4: { x: -0.4, y: y + 0.15 },
    9: { x: 0.25, y: y + 4.1 * R },
    10: { x: 0.4, y: y + 2 * R + 0.003 },
    8: { x: 0.5, y: 0.1 },
  }
  w.balls = [ball(0, 0, y)]
  for (let id = 1; id <= 15; id++) {
    const p = at[id]
    w.balls.push(p ? ball(id, p.x, p.y) : ball(id, 0, 0, true))
  }
  g.world = w
  return g
}
/** A straight pot into the near side pocket from mid-table: the cue ball stops by the rail, the lookahead's next strokes need a raise. */
function sideGame(): Game {
  const g = railGame()
  const y = -g.world.table.width / 2
  const set = (id: number, p: { x: number; y: number } | null) => {
    const b = g.world.balls.find((q) => q.id === id)!
    b.potted = p === null
    if (p) b.p = p
  }
  for (let id = 1; id <= 15; id++) set(id, null)
  set(0, { x: 0, y: y + 0.6 })
  set(1, { x: 0, y: y + 0.1 })
  set(2, { x: 0.35, y: 0.2 })
  set(3, { x: -0.35, y: 0.25 })
  set(9, { x: 0.6, y: -0.1 })
  set(8, { x: -0.7, y: 0.1 })
  return g
}
const cueAt = (g: Game) => g.world.balls.find((b) => b.id === 0)!.p
/** The lowest elevation for an input's direction and spin, from where it is struck. */
const clears = (g: Game, i: PlayInput) => cueClears(withCue(g.world, i.place ?? cueAt(g)), 0, i.shot.dir, i.shot.elev, CUE_LENGTH, { a: i.shot.a, b: i.shot.b })
const minFor = (g: Game, i: PlayInput) => minElevation(withCue(g.world, i.place ?? cueAt(g)), 0, i.shot.dir, undefined, { a: i.shot.a, b: i.shot.b })

describe('the computer plans with the elevation it plays (ruling R10)', () => {
  it('cue ball frozen against a rail: every simulated and returned stroke clears rails and balls, and play accepts it', () => {
    let raised = 0
    for (const level of [0, 1, 2, 3] as AiLevel[])
      for (const seed of [1, 2, 3]) {
        const g = railGame()
        const count = { sims: 0, inputs: [] as PlayInput[], ahead: [] as { game: Game; input: PlayInput }[] }
        const s = chooseShot(g, level, seed, count)
        expect(count.inputs.length + count.ahead.length).toBe(count.sims)
        // the lookahead's strokes from the position after the stroke are lifted the same way
        for (const { game, input } of count.ahead) expect(input.shot.elev).toBeGreaterThanOrEqual(minFor(game, input))
        for (const i of [...count.inputs, s.input]) {
          const m = minFor(g, i)
          expect(m, `level ${level} seed ${seed}`).toBeLessThan(Infinity)
          expect(i.shot.elev, `level ${level} seed ${seed}`).toBeGreaterThanOrEqual(m)
          if (i.shot.elev > ELEV + 1e-4) raised++
        }
        expect(play(structuredClone(g), s.input).ok).toBe(true)
      }
    // not vacuous: from the rail most strokes had to be raised
    expect(raised).toBeGreaterThan(20)
  })

  it('reachable: keeps a stroke that clears, lifts one that does not, null when no elevation clears', () => {
    const g = railGame()
    const w = withCue(g.world, cueAt(g))
    const along = { dir: { x: 1, y: 0 }, power: 3, a: 0, b: 0, elev: ELEV }
    expect(reachable(w, along)).toBe(along)
    const into = { dir: { x: 0, y: 1 }, power: 3, a: 0, b: 0, elev: ELEV }
    const lifted = reachable(w, into)!
    expect(lifted.elev).toBe(minElevation(w, 0, into.dir, undefined, { a: 0, b: 0 }))
    expect(lifted.elev).toBeGreaterThan(0.5)
    // a column of balls right behind the cue ball (not a real position): no elevation clears
    const R = w.table.R
    const c = cueAt(g)
    const wall = { ...w, balls: [...w.balls, ...[0, 2, 4, 6, 8, 10, 12, 14].map((k, n) => ({ ...ball(20 + n, c.x - 2 * R - 0.001, 0.3), z: k * R }))] }
    wall.balls.find((b) => b.id === 0)!.p = { x: c.x, y: 0.3 }
    expect(reachable(wall, { ...along, dir: { x: 1, y: 0 } })).toBeNull()
  })

  it('candidates in a direction no elevation clears are dropped before simulating', () => {
    const g = railGame()
    const R = g.world.table.R
    // cue ball mid-table with the 1 straight ahead and a column of balls right behind it (not a real position)
    const cue = { x: 0, y: 0.3 }
    g.world.balls.find((b) => b.id === 1)!.p = { x: 0.4, y: 0.3 }
    g.world.balls.find((b) => b.id === 0)!.p = cue
    for (const [n, k] of [0, 2, 4, 6, 8, 10, 12, 14].entries()) g.world.balls.push({ ...ball(20 + n, cue.x - 2 * R - 0.001, 0.3), z: k * R })
    const all = candidates(g, cue)
    const { cs, world } = reachOf(g, cue)
    const blocked = all.filter((c) => reachable(world, c.shot) === null)
    expect(blocked.length).toBeGreaterThan(0)
    expect(cs.length).toBe(all.length - blocked.length)
    for (const c of cs) expect(minElevation(world, 0, c.shot.dir, undefined, { a: c.shot.a, b: c.shot.b })).toBeLessThan(Infinity)
  })

  it('a perturbed stroke whose error lands on a blocked direction is never simulated or played at the top elevation', () => {
    let blockedSamples = 0
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const g = railGame()
      const R = g.world.table.R
      const cue = { x: 0, y: 0.3 }
      for (const b of g.world.balls) if (b.id !== 0 && b.id !== 1) b.potted = true
      g.world.balls.find((b) => b.id === 0)!.p = cue
      for (const [n, k] of [0, 2, 4, 6, 8, 10, 12, 14].entries()) g.world.balls.push({ ...ball(20 + n, cue.x - 2 * R - 0.001, 0.3), z: k * R })
      // the edge of the blocked window round +x (the column right behind), and the 1 just outside it
      const w0 = withCue(g.world, cue)
      let edge = 0
      while (minElevation(w0, 0, { x: Math.cos(edge), y: Math.sin(edge) }) === Infinity) edge += 0.0005
      const th = edge + 0.004
      g.world.balls.find((b) => b.id === 1)!.p = { x: cue.x + 0.4 * Math.cos(th), y: cue.y + 0.4 * Math.sin(th) }
      const count = { sims: 0, inputs: [] as PlayInput[], ahead: [] as { game: Game; input: PlayInput }[], blocked: 0 }
      const s = chooseShot(g, 0, seed, count)
      // the cue clears at the elevation it is struck with (the tower is not a real position: a low cue passes beside it
      // where a high one would not, so `minElevation` is not the measure here)
      for (const i of [...count.inputs, s.input]) expect(clears(g, i), `seed ${seed} ${JSON.stringify(i.shot)}`).toBe(true)
      expect(play(structuredClone(g), s.input).ok).toBe(true)
      // not vacuous: some perturbed samples drawn for the finalists fell into the blocked window
      blockedSamples += count.blocked
    }
    expect(blockedSamples).toBeGreaterThan(0)
  })

  it('the lookahead plans its next strokes lifted too', () => {
    let ahead = 0
    let raised = 0
    for (const seed of [1, 2, 3]) {
      const g = sideGame()
      const count = { sims: 0, inputs: [] as PlayInput[], ahead: [] as { game: Game; input: PlayInput }[] }
      chooseShot(g, 3, seed, count)
      for (const { game, input } of count.ahead) {
        expect(input.shot.elev).toBeGreaterThanOrEqual(minFor(game, input))
        if (input.shot.elev > ELEV + 1e-4) raised++
        ahead++
      }
    }
    expect(ahead, 'the lookahead ran').toBeGreaterThan(0)
    expect(raised, 'some next stroke needed a raise').toBeGreaterThan(0)
  })
})
