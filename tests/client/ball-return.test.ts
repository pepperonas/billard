import { describe, expect, it } from 'vitest'
import { makeTable } from '../../shared/sim/table.ts'
import { poolSpots } from '../../shared/rules/spots.ts'
import * as THREE from 'three'
import { HOLE_SIGHT, tableDims } from '../../client/src/render/table-geom.ts'
import { RETURN_TIME, returnPose, troughFloor, troughFor } from '../../client/src/render/ball-return.ts'
import { returnFacts, returnOrder } from '../../client/src/game/return-order.ts'
import { potsOf, type SimEvent } from '../../shared/game/index.ts'
import { BallSet, useNoReturn } from '../../client/src/render/balls.ts'
import { PotLog } from '../../client/src/game/tray.ts'

const pool = makeTable('pool')
const snooker = makeTable('snooker')
const R = pool.R

describe('troughFor', () => {
  const tr = troughFor(pool, R)
  const d = tableDims(pool)
  it('lies at the head end, outside the rail', () => {
    for (const s of tr.slots) {
      expect(s.x).toBeLessThan(poolSpots(pool).headX)
      expect(s.x).toBeLessThan(-pool.length / 2 - d.rail)
    }
  })
  it('lies below the cloth and above the floor', () => {
    for (const s of [...tr.slots, tr.entry]) {
      expect(s.z).toBeLessThan(0)
      expect(s.z).toBeGreaterThan(d.floor)
    }
  })
  it('has 16 slots, never closer than 2R', () => {
    expect(tr.slots.length).toBeGreaterThanOrEqual(16)
    for (let i = 0; i < tr.slots.length; i++)
      for (let j = i + 1; j < tr.slots.length; j++) {
        const a = tr.slots[i]!, b = tr.slots[j]!
        expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThanOrEqual(2 * R)
      }
  })
  it('throws for snooker', () => {
    expect(() => troughFor(snooker, snooker.R)).toThrow()
  })
})

describe('returnPose', () => {
  const tr = troughFor(pool, R)
  it('starts at the entry', () => {
    const p = returnPose(tr, 3, 0, false)
    expect([p.x, p.y, p.z]).toEqual([tr.entry.x, tr.entry.y, tr.entry.z])
    expect(p.done).toBe(false)
  })
  it('ends at the slot', () => {
    const p = returnPose(tr, 3, RETURN_TIME, false)
    expect([p.x, p.y, p.z]).toEqual([tr.slots[3]!.x, tr.slots[3]!.y, tr.slots[3]!.z])
    expect(p.done).toBe(true)
  })
  it('rolls at the same speed toward every slot and settles earlier on shorter runs', () => {
    const run = (n: number, t: number) => returnPose(tr, n, t, false)
    expect(run(0, 0.04).roll).toBeCloseTo(run(15, 0.04).roll, 10)
    expect(run(0, 0.4).roll).toBeGreaterThan(2 * run(0, 0.2).roll)
    expect(run(15, 0.2).done).toBe(true)
    expect(run(0, 0.2).done).toBe(false)
    for (let n = 0; n < 16; n++) {
      const end = run(n, RETURN_TIME)
      expect(end.done).toBe(true)
      let peak = 0
      let recoil = 0
      for (let k = 0; k <= 1000; k++) {
        const d = run(n, k / 1000).roll
        peak = Math.max(peak, d)
        recoil = Math.max(recoil, peak - d)
      }
      expect(peak).toBe(end.roll)
      expect(recoil).toBeGreaterThan(0.001)
      expect(recoil).toBeLessThan(0.003)
    }
  })
  it('reduced is at the slot at once', () => {
    const p = returnPose(tr, 7, 0, true)
    expect([p.x, p.y, p.z]).toEqual([tr.slots[7]!.x, tr.slots[7]!.y, tr.slots[7]!.z])
    expect(p.done).toBe(true)
  })
})

describe('returnOrder', () => {
  const log = [
    { shotNo: 0, shooter: 0 as const, ids: [3, 11], foul: false },
    { shotNo: 2, shooter: 1 as const, ids: [0], foul: true },
  ]
  it('follows the log', () => expect(returnOrder(log, new Set([3, 11, 0]))).toEqual([3, 11, 0]))
  it('leaves out what is no longer potted', () => expect(returnOrder(log, new Set([3, 11]))).toEqual([3, 11]))
  it('appends unknown ids ascending', () => expect(returnOrder(log, new Set([3, 11, 5]))).toEqual([3, 11, 5]))
  it('empty log sorts ascending', () => expect(returnOrder([], new Set([9, 2]))).toEqual([2, 9]))
  it('a ball potted again sits where it fell last', () => {
    const again = [
      { shotNo: 0, shooter: 0 as const, ids: [0], foul: true },
      { shotNo: 2, shooter: 1 as const, ids: [3], foul: false },
      { shotNo: 4, shooter: 0 as const, ids: [0], foul: true },
    ]
    expect(returnOrder(again, new Set([0, 3]))).toEqual([3, 0])
  })
  it('the page own stroke knows the cue ball: scratch first, then 7, lies as [0, 7] (the server ids alone would say [7, 0])', () => {
    const events = [{ type: 'pocket', t: 0.4, a: 0 }, { type: 'pocket', t: 0.9, a: 7 }] as unknown as SimEvent[]
    const entry = { shotNo: 0, shooter: 0 as const, ids: potsOf(events), foul: true, ...returnFacts(events) }
    expect(entry.ids).toEqual([7])
    expect(returnOrder([entry], new Set([0, 7]))).toEqual([0, 7])
    const { drop: _d, off: _o, ...server } = entry
    expect(returnOrder([server], new Set([0, 7]))).toEqual([7, 0])
  })
  it('a ball that left the table is not in the return, unless it is pocketed later', () => {
    const off = { shotNo: 0, shooter: 0 as const, ids: [], foul: true, drop: [], off: [9] }
    expect(returnOrder([off], new Set([9]))).toEqual([])
    const cue = { shotNo: 0, shooter: 0 as const, ids: [], foul: true, drop: [], off: [0] }
    const later = { shotNo: 1, shooter: 1 as const, ids: [], foul: true, drop: [0], off: [] }
    expect(returnOrder([cue, later], new Set([0]))).toEqual([0])
    expect(returnFacts([{ type: 'offTable', t: 0.2, a: 9 }, { type: 'offTable', t: 0.3, a: 9 }] as unknown as SimEvent[])).toEqual({ drop: [], off: [9] })
  })
  it('PotLog.seed keeps the page own drop order where the server lists the same stroke', () => {
    const l = new PotLog()
    l.add({ shotNo: 0, shooter: 0, ids: [7], foul: true, drop: [0, 7], off: [] })
    l.add({ shotNo: 1, shooter: 1, ids: [2], foul: false, drop: [2], off: [] })
    l.seed([{ shotNo: 0, shooter: 0, ids: [7], foul: true }, { shotNo: 1, shooter: 1, ids: [3], foul: false }])
    expect(returnOrder(l, new Set([0, 7, 3]))).toEqual([0, 7, 3])
    expect(l.strokes[1]!.drop).toBeUndefined()
  })
  it('accepts a PotLog', () => {
    const l = new PotLog()
    l.add(log[1]!)
    l.add(log[0]!)
    expect(returnOrder(l, new Set([0, 3, 11]))).toEqual([3, 11, 0])
  })
})

describe('BallSet ball return', () => {
  const tr = troughFor(pool, R)
  const pk = pool.pockets[4]!
  const y0 = pk.c.y - Math.sign(pk.c.y) * pk.r * 0.95
  const ball = (id: number, x: number, y: number, potted: boolean) => ({ id, x, y, z: 0, wx: 0, wy: 0, wz: 0, potted, out: false })
  /** Ball `id` rolls into pocket 4 at `t0` and the playback runs on to `t1` (60 fps). Returns the time reached. */
  const potInto = (set: BallSet, id: number, t0: number, t1: number) => {
    set.update({ t: t0, balls: [ball(id, pk.c.x, y0 - Math.sign(pk.c.y) * 0.02, false)] }, 0.016)
    let t = t0 + 0.016
    set.update({ t, balls: [ball(id, pk.c.x, y0, true)] }, 0.016)
    while (t < t1) {
      t += 0.016
      set.update({ t, balls: [ball(id, pk.c.x, y0, true)] }, 0.016)
    }
    return t
  }
  const at = (set: BallSet, id: number) => {
    const p = set.mesh(id)!.position
    return { x: p.x, y: -p.z, z: p.y - R }
  }
  const near = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

  it('a potted ball falls out of sight in the hole, then rolls to the first slot within RETURN_TIME', () => {
    const set = new BallSet('8ball', R, 'low', pool, () => null, null)
    let fading = false
    let atEntry = false
    set.update({ t: 0, balls: [ball(3, pk.c.x, y0 - Math.sign(pk.c.y) * 0.02, false)] }, 0)
    let t = 0.016
    set.update({ t, balls: [ball(3, pk.c.x, y0, true)] }, 0.016)
    for (let k = 0; k < 480; k++) {
      t += 0.004
      set.update({ t, balls: [ball(3, pk.c.x, y0, true)] }, 0.004)
      const m = set.mesh(3)!
      const p = at(set, 3)
      if (!m.visible) continue
      // in the hole: it sinks into the dark (its material darkens, it never fades), never seen with its top below HOLE_SIGHT
      if (Math.hypot(p.x - pk.c.x, p.y - pk.c.y) < pk.r + 0.01) {
        expect(p.z + 2 * R, `frame ${k}`).toBeGreaterThanOrEqual(HOLE_SIGHT - 1e-9)
        expect((m.material as THREE.MeshPhysicalMaterial).opacity, `frame ${k}`).toBe(1)
        if (m.userData.shade < 0.5) fading = true
      } else if (near(p, tr.entry) < 0.05) atEntry = true
    }
    expect(fading).toBe(true)
    expect(atEntry).toBe(true)
    expect(set.mesh(3)!.visible).toBe(true)
    expect(near(at(set, 3), tr.slots[0]!)).toBeLessThan(1e-9)
    expect(set.returned).toEqual([3])
    set.dispose()
  })

  it('a replay (time back, the list before the stroke) shows the ball on the table, then it arrives once more', () => {
    const set = new BallSet('8ball', R, 'low', pool, () => null, null)
    potInto(set, 3, 0, 2)
    expect(set.returned).toEqual([3])
    set.setReturn([])
    set.update({ t: 0, balls: [ball(3, pk.c.x, y0 - Math.sign(pk.c.y) * 0.02, false)] }, 0)
    expect(set.returned).toEqual([])
    expect(near(at(set, 3), tr.slots[0]!)).toBeGreaterThan(0.5)
    let t = 0.016
    set.update({ t, balls: [ball(3, pk.c.x, y0, true)] }, 0.016)
    for (let k = 0; k < 120; k++) {
      t += 0.016
      set.update({ t, balls: [ball(3, pk.c.x, y0, true)] }, 0.016)
      // while it falls (the first frames) it is in the pocket, not already in the trough
      if (k < 4) expect(set.returned, `frame ${k}`).toEqual([])
    }
    expect(set.returned).toEqual([3])
    expect(near(at(set, 3), tr.slots[0]!)).toBeLessThan(1e-9)
    set.dispose()
  })

  it('a ball in the list rests in its slot; seen on the table (re-rack, undo) it leaves the trough', () => {
    const set = new BallSet('8ball', R, 'low', pool, () => null, null)
    set.setReturn([5, 3])
    set.update({ t: 0, balls: [ball(5, 0, 0, true), ball(3, 0, 0, true)] }, 0)
    expect(set.returned).toEqual([5, 3])
    expect(near(at(set, 3), tr.slots[1]!)).toBeLessThan(1e-9)
    set.update({ t: 0, balls: [ball(5, 0, 0, true), ball(3, 0.3, 0.1, false)] }, 0.016)
    expect(set.returned).toEqual([5])
    expect(near(at(set, 3), { x: 0.3, y: 0.1, z: 0 })).toBeLessThan(1e-9)
    set.dispose()
  })

  it('the cue ball in the trough leaves it the moment it is placed on the cloth; it is never shown twice', () => {
    const set = new BallSet('8ball', R, 'low', pool, () => null, null)
    potInto(set, 0, 0, 2)
    expect(set.returned).toEqual([0])
    set.update({ t: 2.1, balls: [ball(0, -0.6, 0.1, false)] }, 0.016)
    expect(set.returned).toEqual([])
    expect(near(at(set, 0), { x: -0.6, y: 0.1, z: 0 })).toBeLessThan(1e-9)
    set.dispose()
  })

  it('a listed ball that falls again (the cue ball placed and potted once more) goes to the end, never shown twice', () => {
    const set = new BallSet('8ball', R, 'low', pool, () => null, null)
    set.setReturn([0, 5])
    // the playback: the cue ball placed on the cloth, then potted again; 5 stays in the return
    set.update({ t: 0, balls: [ball(0, pk.c.x, y0 - Math.sign(pk.c.y) * 0.02, false), ball(5, 0, 0, true)] }, 0)
    expect(set.returned).toEqual([5])
    let t = 0.016
    for (let k = 0; k < 150; k++) {
      set.update({ t, balls: [ball(0, pk.c.x, y0, true), ball(5, 0, 0, true)] }, 0.016)
      t += 0.016
      const r = set.returned
      expect(new Set(r).size, `frame ${k}`).toBe(r.length)
    }
    expect(set.returned).toEqual([5, 0])
    expect(near(at(set, 5), tr.slots[0]!)).toBeLessThan(1e-9)
    expect(near(at(set, 0), tr.slots[1]!)).toBeLessThan(1e-9)
    set.dispose()
  })

  it('a ball leaving the trough lets the ones behind it roll down, without ever overlapping', () => {
    const set = new BallSet('8ball', R, 'low', pool, () => null, null)
    set.setReturn([0, 5, 9])
    set.update({ t: 0, balls: [ball(0, 0, 0, true), ball(5, 0, 0, true), ball(9, 0, 0, true)] }, 0)
    for (let k = 0; k < 40; k++) {
      set.update({ t: 0, balls: [ball(0, -0.6, 0, false), ball(5, 0, 0, true), ball(9, 0, 0, true)] }, 0.016)
      expect(near(at(set, 5), at(set, 9)), `frame ${k}`).toBeGreaterThanOrEqual(2 * R - 1e-9)
    }
    expect(set.returned).toEqual([5, 9])
    expect(near(at(set, 5), tr.slots[0]!)).toBeLessThan(1e-9)
    expect(near(at(set, 9), tr.slots[1]!)).toBeLessThan(1e-9)
    set.dispose()
  })

  /** Balls rolling into pocket 4 one after the other (`ids` in that order, 0.5 s apart), the playback run to `t1`. */
  const potSeq = (set: BallSet, ids: number[], t1: number) => {
    const snap = (t: number) => ({
      t,
      balls: ids.map((id, i) => (t >= 0.016 + 0.5 * i ? ball(id, pk.c.x, y0, true) : ball(id, pk.c.x, y0 - Math.sign(pk.c.y) * 0.02, false))),
    })
    for (let t = 0; t <= t1; t += 0.016) set.update(snap(t), 0.016)
  }

  it('scratch first, then 7: the live order, the rest order and the replay order are the same', () => {
    const events = [{ type: 'pocket', t: 0.016, a: 0 }, { type: 'pocket', t: 0.516, a: 7 }] as unknown as SimEvent[]
    const log = [{ shotNo: 0, shooter: 0 as const, ids: potsOf(events), foul: true, ...returnFacts(events) }]
    const set = new BallSet('8ball', R, 'low', pool, () => null, null)
    set.setReturn([]) // the list before the stroke
    potSeq(set, [0, 7], 3)
    const live = set.returned
    expect(live).toEqual([0, 7])
    const where = [at(set, 0), at(set, 7)]
    // at rest: the position's own list; nobody moves
    set.setReturn(returnOrder(log, new Set([0, 7])))
    set.update({ t: 3.1, balls: [ball(0, 0, 0, true), ball(7, 0, 0, true)] }, 0.016)
    expect(set.returned).toEqual(live)
    expect(near(at(set, 0), where[0]!)).toBeLessThan(1e-9)
    expect(near(at(set, 7), where[1]!)).toBeLessThan(1e-9)
    // the replay: the list before the stroke again, the same playback from its start
    set.setReturn([])
    potSeq(set, [0, 7], 3)
    expect(set.returned).toEqual(live)
    set.dispose()
  })

  it('the rest list arriving while a ball is still in the hole: it takes its listed slot once, the next ball the one after', () => {
    const set = new BallSet('8ball', R, 'low', pool, () => null, null)
    set.setReturn([])
    const snap = (t: number, five: boolean) => ({ t, balls: [ball(3, pk.c.x, y0, t >= 0.016), five ? ball(5, pk.c.x, y0, true) : ball(5, pk.c.x, y0 - Math.sign(pk.c.y) * 0.02, false)] })
    set.update({ t: 0, balls: [ball(3, pk.c.x, y0 - Math.sign(pk.c.y) * 0.02, false), ball(5, pk.c.x, y0 - Math.sign(pk.c.y) * 0.02, false)] }, 0.016)
    set.update(snap(0.016, false), 0.016)
    set.update(snap(0.032, false), 0.016)
    // 3 is still falling: the list now names it
    set.setReturn([3])
    let t = 0.048
    for (; t < 1.5; t += 0.016) set.update(snap(t, false), 0.016)
    // then 5 drops
    for (const t0 = t; t < t0 + 3; t += 0.016) set.update(snap(t, t >= t0 + 0.016), 0.016)
    expect(set.returned).toEqual([3, 5])
    expect(near(at(set, 3), tr.slots[0]!)).toBeLessThan(1e-9)
    expect(near(at(set, 5), tr.slots[1]!)).toBeLessThan(1e-9)
    set.dispose()
  })

  it('a resting ball in its slot is left alone: its mesh is not written again until the list changes', () => {
    const set = new BallSet('8ball', R, 'low', pool, () => null, null)
    potInto(set, 3, 0, 2)
    set.update({ t: 2, balls: [ball(3, pk.c.x, y0, true), ball(5, 0, 0, true)] }, 0.016)
    const m = set.mesh(3)!
    let writes = 0
    const pos = m.position
    const orig = pos.copy.bind(pos)
    pos.copy = (v: THREE.Vector3) => {
      writes++
      return orig(v)
    }
    // ball 5 is potted (in the hand, unlisted) the whole time: only the list changes below
    for (let k = 0; k < 30; k++) set.update({ t: 2 + 0.016 * k, balls: [ball(3, pk.c.x, y0, true), ball(5, 0, 0, true)] }, 0.016)
    expect(writes).toBe(0)
    set.setReturn([5, 3])
    set.update({ t: 2.6, balls: [ball(3, pk.c.x, y0, true), ball(5, 0, 0, true)] }, 0.016)
    expect(writes).toBeGreaterThan(0)
    expect(set.returned).toEqual([5, 3])
    set.dispose()
  })

  it('reset forgets the balls that came out since: the next snapshot is shown from the list alone', () => {
    const set = new BallSet('8ball', R, 'low', pool, () => null, null)
    set.setReturn([])
    potInto(set, 7, 0, 2)
    expect(set.returned).toEqual([7])
    set.reset()
    set.update({ t: 0, balls: [ball(7, 0, 0, true)] }, 0)
    expect(set.returned).toEqual([])
    expect(set.mesh(7)!.visible).toBe(false)
    set.dispose()
  })

  it('reduced motion: the ball is in its slot as soon as it is out of sight', () => {
    const set = new BallSet('8ball', R, 'low', pool, () => null, null)
    set.reduced = true
    let seen = false
    set.update({ t: 0, balls: [ball(3, pk.c.x, y0 - Math.sign(pk.c.y) * 0.02, false)] }, 0)
    for (let t = 0.016; t < 1; t += 0.004) {
      set.update({ t, balls: [ball(3, pk.c.x, y0, true)] }, 0.004)
      if (set.returned.length) {
        if (!seen) expect(near(at(set, 3), tr.slots[0]!)).toBeLessThan(1e-9)
        seen = true
      }
    }
    expect(seen).toBe(true)
    expect(set.takeStarts()).toBe(0)
    set.dispose()
  })

  it('each ball that sets off into the trough is counted once for the roll sound', () => {
    const set = new BallSet('8ball', R, 'low', pool, () => null, null)
    potInto(set, 3, 0, 2)
    expect(set.takeStarts()).toBe(1)
    expect(set.takeStarts()).toBe(0)
    set.dispose()
  })

  it('debug &noreturn=1: a potted pool ball stays hidden after the drop', () => {
    useNoReturn(true)
    try {
      const set = new BallSet('8ball', R, 'low', pool, () => null, null)
      potInto(set, 3, 0, 2)
      expect(set.returned).toEqual([])
      expect(set.mesh(3)!.visible).toBe(false)
      set.dispose()
    } finally {
      useNoReturn(false)
    }
  })

  it('snooker has no return: setReturn is a no-op', () => {
    const set = new BallSet('snooker', snooker.R, 'low', snooker, () => null, null)
    set.setReturn([16])
    set.update({ t: 0, balls: [ball(16, 0, 0, true)] }, 0)
    expect(set.returned).toEqual([])
    expect(set.mesh(16)!.visible).toBe(false)
    set.dispose()
  })
})

describe('the trough floor', () => {
  const tr = troughFor(pool, R)
  it('every slot and the entry lie on the floor line, and so does every pose on the way (the ball never floats)', () => {
    for (const s of [...tr.slots, tr.entry]) expect(Math.abs(s.z - troughFloor(tr, s.y))).toBeLessThan(1e-12)
    for (let t = 0; t <= 1; t += 0.05) {
      const p = returnPose(tr, 4, t, false)
      expect(Math.abs(p.z - troughFloor(tr, p.y)), `t ${t}`).toBeLessThan(1e-12)
    }
  })
})
