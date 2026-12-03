import { describe, expect, it } from 'vitest'
import { MagneticSnap, SNAP_ENTER, SNAP_EXIT } from '../../client/src/aim/snap.ts'
import { computeTrajectory } from '../../client/src/aim/trajectory.ts'
import { makeTable, rackPool, type World } from '../../shared/sim/index.ts'

describe('computeTrajectory', () => {
  it('traces cue ball and struck object ball paths without mutating the source world', () => {
    const table = makeTable('pool')
    const balls = rackPool(table, () => 0)
    const world: World = { table, balls }
    const cue = balls.find((b) => b.id === 0)!
    const before = { x: cue.p.x, y: cue.p.y }

    const traj = computeTrajectory(world, table, before, { dir: { x: 1, y: 0 }, power: 4, a: 0, b: 0, elev: 0.087 }, 60)
    expect(traj.powerPct).toBe(60)
    expect(traj.tracks.length).toBeGreaterThan(1)
    const cueTrack = traj.tracks.find((t) => t.cue)
    expect(cueTrack).toBeDefined()
    expect(cueTrack!.points.length).toBeGreaterThan(2)
    // source world untouched
    expect(cue.p).toEqual(before)
    expect(cue.v).toEqual({ x: 0, y: 0 })
  })
})

describe('MagneticSnap', () => {
  it('locks onto a target within SNAP_ENTER, resists jitter, and breaks free past SNAP_EXIT', () => {
    const mag = new MagneticSnap()
    const target = { angle: 0, dir: { x: 1, y: 0 }, ballId: 1 }
    // start outside capture cone, turn into it
    const d0 = { x: Math.cos(0.05), y: Math.sin(0.05) }
    const locked = mag.turn(d0, -0.04, false, [target])
    expect(mag.snapped).toBe(true)
    expect(locked).toEqual(target.dir)
    // small jitter stays locked
    const held = mag.turn(locked, SNAP_ENTER * 0.5, false, [target])
    expect(mag.snapped).toBe(true)
    expect(held).toEqual(target.dir)
    // pushing past SNAP_EXIT breaks free
    const freed = mag.turn(held, SNAP_EXIT, false, [target])
    expect(mag.snapped).toBe(false)
    expect(Math.atan2(freed.y, freed.x)).toBeGreaterThan(SNAP_EXIT)
  })
})
