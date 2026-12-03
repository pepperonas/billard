import { describe, expect, it } from 'vitest'
import { computeTrajectory } from '../../client/src/aim/trajectory.ts'
import { makeTable, rackPool, type World } from '../../shared/sim/index.ts'

describe('computeTrajectory', () => {
  it('traces cue ball and struck object ball paths without mutating the source world', () => {
    const table = makeTable('pool')
    const balls = rackPool(table, () => 0)
    const world: World = { table, balls }
    const cue = balls.find((b) => b.id === 0)!
    const before = { x: cue.p.x, y: cue.p.y }

    const traj = computeTrajectory(world, table, before, { dir: { x: 1, y: 0 }, power: 4, a: 0, b: 0, elev: 0.087 })
    expect(traj.tracks.length).toBeGreaterThan(1)
    const cueTrack = traj.tracks.find((t) => t.cue)
    expect(cueTrack).toBeDefined()
    expect(cueTrack!.points.length).toBeGreaterThan(2)
    // source world untouched
    expect(cue.p).toEqual(before)
    expect(cue.v).toEqual({ x: 0, y: 0 })
  })
})
