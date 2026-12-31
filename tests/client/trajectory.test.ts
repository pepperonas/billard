import { describe, expect, it } from 'vitest'
import { computeSnapTargets, MagneticSnap, SNAP_ENTER, SNAP_EXIT } from '../../client/src/aim/snap.ts'
import { computeTrajectory } from '../../client/src/aim/trajectory.ts'
import { newGame } from '../../shared/game/index.ts'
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

  it('judges 8-ball pots against the called pocket (good only in called pocket, skull in any other pocket)', () => {
    const g = newGame('8ball', 1, 0)
    const table = g.world.table
    // Clear all solids so player 0 is legally on the 8-ball
    if (g.rules.kind === '8ball') {
      g.rules.phase = 'groups'
      g.rules.groups = ['solids', 'stripes']
      g.rules.turn = 0
      g.rules.ballInHand = 'none' // else the kitchen rule makes this stroke a foul
    }
    const pk0 = table.pockets[0]!
    const dir = { x: pk0.c.x, y: pk0.c.y }
    const len = Math.hypot(dir.x, dir.y)
    const u = { x: dir.x / len, y: dir.y / len }
    const cuePos = { x: pk0.c.x - u.x * 0.45, y: pk0.c.y - u.y * 0.45 }
    const eightPos = { x: pk0.c.x - u.x * 0.2, y: pk0.c.y - u.y * 0.2 }
    for (const b of g.world.balls) {
      if (b.id === 0) {
        b.p = { ...cuePos }
        b.potted = false
      } else if (b.id === 8) {
        b.p = { ...eightPos }
        b.potted = false
      } else {
        b.potted = true
      }
    }
    const shot = { dir: u, power: 3, a: 0, b: 0, elev: 0.087 }
    // Calling pocket 0 (where the 8-ball actually drops) -> good
    const right = computeTrajectory(g.world, table, cuePos, shot, 50, false, g, false, 0)
    expect(right.verdict).toBe('good')
    // Calling a different pocket (e.g. pocket 1) -> skull (instant loss)
    const wrong = computeTrajectory(g.world, table, cuePos, shot, 50, false, g, false, 1)
    expect(wrong.verdict).toBe('skull')
    // Calling no pocket -> skull
    const none = computeTrajectory(g.world, table, cuePos, shot, 50, false, g, false, null)
    expect(none.verdict).toBe('skull')

    // Snap targets for the 8-ball only include the called pocket
    const targetsRight = computeSnapTargets(g, table, cuePos, false, 0)
    expect(targetsRight.length).toBe(1)
    expect(targetsRight[0]!.ballId).toBe(8)
    const targetsWrong = computeSnapTargets(g, table, cuePos, false, 1)
    expect(targetsWrong.every((t) => Math.abs(t.dir.x * u.x + t.dir.y * u.y) < 0.99)).toBe(true)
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
