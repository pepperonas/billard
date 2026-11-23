import { describe, expect, it } from 'vitest'
import { makeTable } from '../../shared/sim/table.ts'
import { poolSpots } from '../../shared/rules/spots.ts'
import { tableDims } from '../../client/src/render/table-geom.ts'
import { RETURN_TIME, returnPose, troughFor } from '../../client/src/render/ball-return.ts'
import { returnOrder } from '../../client/src/game/return-order.ts'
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
  it('approaches monotonically', () => {
    const s = tr.slots[5]!
    let last = Infinity
    for (let t = 0; t <= 1.0001; t += 0.01) {
      const p = returnPose(tr, 5, t, false)
      const d = Math.hypot(p.x - s.x, p.y - s.y, p.z - s.z)
      expect(d).toBeLessThanOrEqual(last + 1e-12)
      last = d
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
  it('accepts a PotLog', () => {
    const l = new PotLog()
    l.add(log[1]!)
    l.add(log[0]!)
    expect(returnOrder(l, new Set([0, 3, 11]))).toEqual([3, 11, 0])
  })
})
