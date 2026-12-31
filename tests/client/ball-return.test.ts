import { describe, expect, it } from 'vitest'
import { makeTable } from '../../shared/sim/table.ts'
import { poolSpots } from '../../shared/rules/spots.ts'
import * as THREE from 'three'
import { HOLE_SIGHT, tableDims } from '../../client/src/render/table-geom.ts'
import { trayBuild, trayRest, troughFloor, troughFor } from '../../client/src/render/ball-return.ts'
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
    for (const s of [...tr.slots, tr.entry, trayRest(tr, R, 3), trayRest(tr, R, 15)]) {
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
  /** Every ball in the return lies on its floor between its walls, none in another. */
  const lying = (set: BallSet) => {
    const ids = set.returned
    for (const id of ids) {
      const p = at(set, id)
      expect(Math.abs(p.x - tr.slots[0]!.x)).toBeLessThan(trayBuild(R).half - R + 1e-3)
      expect(Math.abs(p.z - troughFloor(tr, p.y))).toBeLessThan(1e-3)
      for (const o of ids) if (o !== id) expect(near(p, at(set, o))).toBeGreaterThan(2 * R - 5e-4)
    }
  }
  const rest = (n: number) => trayRest(tr, R, n)
  const near = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

  it('a replay (time back, the list before the stroke) shows the ball on the table, then it arrives once more', () => {
    const set = new BallSet('8ball', R, 'low', pool, () => null, null)
    potInto(set, 3, 0, 8)
    expect(set.returned).toEqual([3])
    set.setReturn([])
    set.update({ t: 0, balls: [ball(3, pk.c.x, y0 - Math.sign(pk.c.y) * 0.02, false)] }, 0)
    expect(set.returned).toEqual([])
    expect(near(at(set, 3), tr.slots[0]!)).toBeGreaterThan(0.5)
    let t = 0.016
    set.update({ t, balls: [ball(3, pk.c.x, y0, true)] }, 0.016)
    for (let k = 0; k < 500; k++) {
      t += 0.016
      set.update({ t, balls: [ball(3, pk.c.x, y0, true)] }, 0.016)
      // while it falls (the first frames) it is in the pocket, not already in the trough
      if (k < 4) expect(set.returned, `frame ${k}`).toEqual([])
    }
    expect(set.returned).toEqual([3])
    expect(near(at(set, 3), rest(0))).toBeLessThan(0.02)
    set.dispose()
  })

  it('a ball in the list rests in its slot; seen on the table (re-rack, undo) it leaves the trough', () => {
    const set = new BallSet('8ball', R, 'low', pool, () => null, null)
    set.setReturn([5, 3])
    set.update({ t: 0, balls: [ball(5, 0, 0, true), ball(3, 0, 0, true)] }, 0)
    expect(set.returned).toEqual([5, 3])
    expect(near(at(set, 3), rest(1))).toBeLessThan(0.02)
    set.update({ t: 0, balls: [ball(5, 0, 0, true), ball(3, 0.3, 0.1, false)] }, 0.016)
    expect(set.returned).toEqual([5])
    expect(near(at(set, 3), { x: 0.3, y: 0.1, z: 0 })).toBeLessThan(1e-9)
    set.dispose()
  })

  it('the cue ball in the trough leaves it the moment it is placed on the cloth; it is never shown twice', () => {
    const set = new BallSet('8ball', R, 'low', pool, () => null, null)
    potInto(set, 0, 0, 8)
    expect(set.returned).toEqual([0])
    set.update({ t: 8.1, balls: [ball(0, -0.6, 0.1, false)] }, 0.016)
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
    for (let k = 0; k < 500; k++) {
      set.update({ t, balls: [ball(0, pk.c.x, y0, true), ball(5, 0, 0, true)] }, 0.016)
      t += 0.016
      const r = set.returned
      expect(new Set(r).size, `frame ${k}`).toBe(r.length)
    }
    expect(set.returned).toEqual([5, 0])
    expect(near(at(set, 5), rest(0))).toBeLessThan(0.02)
    expect(near(at(set, 0), rest(1))).toBeLessThan(0.02)
    set.dispose()
  })

  it('a ball leaving the trough lets the ones behind it roll down, without ever overlapping', () => {
    const set = new BallSet('8ball', R, 'low', pool, () => null, null)
    set.setReturn([0, 5, 9])
    set.update({ t: 0, balls: [ball(0, 0, 0, true), ball(5, 0, 0, true), ball(9, 0, 0, true)] }, 0)
    for (let k = 0; k < 400; k++) {
      set.update({ t: 0, balls: [ball(0, -0.6, 0, false), ball(5, 0, 0, true), ball(9, 0, 0, true)] }, 0.016)
      expect(near(at(set, 5), at(set, 9)), `frame ${k}`).toBeGreaterThanOrEqual(2 * R - 5e-4)
    }
    expect(set.returned).toEqual([5, 9])
    lying(set)
    expect(near(at(set, 5), rest(0))).toBeLessThan(0.02)
    expect(near(at(set, 9), rest(1))).toBeLessThan(0.02)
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
    potSeq(set, [0, 7], 9)
    const live = set.returned
    expect(live).toEqual([0, 7])
    const where = [at(set, 0), at(set, 7)]
    // at rest: the position's own list; nobody moves
    set.setReturn(returnOrder(log, new Set([0, 7])))
    set.update({ t: 9.1, balls: [ball(0, 0, 0, true), ball(7, 0, 0, true)] }, 0.016)
    expect(set.returned).toEqual(live)
    expect(near(at(set, 0), where[0]!)).toBeLessThan(1e-9)
    expect(near(at(set, 7), where[1]!)).toBeLessThan(1e-9)
    // the replay: the list before the stroke again, the same playback from its start
    set.setReturn([])
    potSeq(set, [0, 7], 9)
    expect(set.returned).toEqual(live)
    set.dispose()
  })

  it('reset forgets the balls that came out since: the next snapshot is shown from the list alone', () => {
    const set = new BallSet('8ball', R, 'low', pool, () => null, null)
    set.setReturn([])
    potInto(set, 7, 0, 8)
    expect(set.returned).toEqual([7])
    set.reset()
    set.update({ t: 0, balls: [ball(7, 0, 0, true)] }, 0)
    expect(set.returned).toEqual([])
    expect(set.mesh(7)!.visible).toBe(false)
    set.dispose()
  })

  it('reduced motion: the ball lies in the return at once', () => {
    const set = new BallSet('8ball', R, 'low', pool, () => null, null)
    set.reduced = true
    let seen = false
    set.update({ t: 0, balls: [ball(3, pk.c.x, y0 - Math.sign(pk.c.y) * 0.02, false)] }, 0)
    for (let t = 0.016; t < 1; t += 0.004) {
      set.update({ t, balls: [ball(3, pk.c.x, y0, true)] }, 0.004)
      if (set.returned.length) {
        if (!seen) expect(near(at(set, 3), rest(0))).toBeLessThan(1e-9)
        seen = true
      }
    }
    expect(seen).toBe(true)
    set.dispose()
  })

  it('debug &noreturn=1: a potted pool ball stays hidden after the drop', () => {
    useNoReturn(true)
    try {
      const set = new BallSet('8ball', R, 'low', pool, () => null, null)
      potInto(set, 3, 0, 8)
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
  it('every slot, the entry and every place in the row lie on the floor line', () => {
    for (const s of [...tr.slots, tr.entry, trayRest(tr, R, 3), trayRest(tr, R, 15)]) expect(Math.abs(s.z - troughFloor(tr, s.y))).toBeLessThan(1e-12)
  })
})
