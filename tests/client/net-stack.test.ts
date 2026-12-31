import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { makeTable } from '../../shared/sim/index.ts'
import { BallSet, NET_GAP, netSlot } from '../../client/src/render/balls.ts'
import { LINING_TOP, pocketRadius, tableDims } from '../../client/src/render/table-geom.ts'
import type { Snapshot } from '../../client/src/playback.ts'

/**
 * Snooker nets: balls potted into one pocket (in one stroke, or in earlier strokes and still lying there) pile up in
 * the net without ever intersecting, every ball inside the net, the pile kept across strokes and replays.
 */
const t = makeTable('snooker')
const R = t.R
/** Two balls may touch, never intersect: centres at least 2R − 2 mm apart in the crush of a fast fall (0.5 mm at rest). */
const MIN_D = 2 * R - 0.002

/** Every sampled point of the sphere (centre x, y, bottom z) lies inside the pocket's lathe surface (`slack` m). */
function insideBag(pk: { c: { x: number; y: number }; r: number }, x: number, y: number, z: number, label: string, slack = 1e-4): void {
  for (let a = 0; a < 24; a++)
    for (let e = 0; e <= 12; e++) {
      const th = (Math.PI * 2 * a) / 24
      const ph = (Math.PI * e) / 12
      const px = x - pk.c.x + R * Math.sin(ph) * Math.cos(th)
      const py = y - pk.c.y + R * Math.sin(ph) * Math.sin(th)
      const pz = z + R - R * Math.cos(ph)
      expect(Math.hypot(px, py), `${label} ${a}/${e}`).toBeLessThanOrEqual(pocketRadius('snooker', pk.r, pz) + slack)
    }
}

describe('netSlot: the pile in a snooker net', () => {
  for (const p of [0, 1, 4]) {
    const pk = t.pockets[p]!
    it(`pocket ${p} (${pk.kind}): six balls touch at most, never intersect, each inside the net, the top below the cloth`, () => {
      const slots = [0, 1, 2, 3, 4, 5].map((n) => netSlot(pk, R, n)!)
      for (let i = 0; i < slots.length; i++) {
        const a = slots[i]!
        insideBag(pk, a.c.x, a.c.y, a.rest, `slot ${i}`)
        expect(a.rest + 2 * R, `slot ${i} top`).toBeLessThan(LINING_TOP)
        expect(a.centre.z).toBeCloseTo(a.rest + R, 12)
        for (let j = 0; j < i; j++) {
          const b = slots[j]!
          expect(Math.hypot(a.centre.x - b.centre.x, a.centre.y - b.centre.y, a.centre.z - b.centre.z), `${j}–${i}`).toBeGreaterThanOrEqual(2 * R + NET_GAP - 1e-9)
        }
      }
      // the first lies deepest, the next ones on it: no slot below the first
      for (const s of slots) expect(s.rest).toBeGreaterThanOrEqual(slots[0]!.rest)
    })
  }

  it('the net stays above the cabinet\'s bottom panel', () => {
    for (const pk of t.pockets) expect(netSlot(pk, R, 0)!.rest).toBeGreaterThan(tableDims(t).bodyBottom)
  })

  it('a net that is full (the next ball would stick out of the throat) has no slot for it', () => {
    const pk = t.pockets[0]!
    let n = 0
    while (netSlot(pk, R, n) !== null) {
      // every ball the net holds lies with its top below the lining's top: none sticks out of the throat
      expect(netSlot(pk, R, n)!.rest + 2 * R, `slot ${n}`).toBeLessThan(LINING_TOP)
      n++
    }
    expect(n).toBeGreaterThanOrEqual(6)
    expect(netSlot(pk, R, n + 3)).toBeNull()
  })
})

/** A ball snapshot: `d` before the pocket centre on the line from the table centre. */
function ballAt(pk: { c: { x: number; y: number } }, id: number, d: number, potted: boolean) {
  const l = Math.hypot(pk.c.x, pk.c.y)
  return { id, x: pk.c.x - (pk.c.x / l) * d, y: pk.c.y - (pk.c.y / l) * d, z: 0, wx: 0, wy: 0, wz: 0, potted, out: false }
}

/** The sim pose of ball `id`'s mesh: centre x, y, bottom z. */
function sim(set: BallSet, id: number): { x: number; y: number; z: number } {
  const p = set.mesh(id)!.position
  return { x: p.x, y: -p.z, z: p.y - R }
}

/** No two of the potted balls `ids` (visible) intersect. (Balls still on the cloth are the simulation's business.) */
function apart(set: BallSet, ids: number[], label: string): void {
  for (let i = 0; i < ids.length; i++)
    for (let j = 0; j < i; j++) {
      if (!set.mesh(ids[i]!)!.visible || !set.mesh(ids[j]!)!.visible) continue
      const a = sim(set, ids[i]!)
      const b = sim(set, ids[j]!)
      // both still on the cloth or tipping over the lip (bottoms above the lining's top): the simulation's capture
      // points and the edge (the drop holds a second ball there while another falls below it) — not the net
      if (a.z > LINING_TOP && b.z > LINING_TOP) continue
      expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z), `${label} ${ids[j]}–${ids[i]}`).toBeGreaterThanOrEqual(MIN_D)
    }
}

/**
 * One stroke: `ids` roll into pocket `p` one after the other (`gap` s apart, at speed `v`), `before` lie in the net
 * already (potted from the start). Checks every frame: no two balls intersect, every potted ball inside the net.
 */
function stroke(set: BallSet, p: number, ids: number[], before: number[], gap: number, v: number, label: string): void {
  const pk = t.pockets[p]!
  const dt = 0.008
  const all = [...before, ...ids]
  for (let k = 0; k * dt < 4.5; k++) {
    const tt = k * dt
    const balls = all.map((id) => {
      const i = ids.indexOf(id)
      if (i < 0) return ballAt(pk, id, pk.r * 0.95, true)
      const reach = 0.1 + i * gap // when it reaches the capture point
      const d = pk.r * 0.95 + Math.max(0, (reach - tt) * v)
      return ballAt(pk, id, d, tt >= reach)
    })
    set.update({ t: tt, balls }, k === 0 ? 0 : dt)
    apart(set, balls.filter((b) => b.potted).map((b) => b.id), `${label} t ${tt.toFixed(3)}`)
    for (const id of all)
      if (set.mesh(id)!.visible && balls.find((b) => b.id === id)!.potted) {
        const s = sim(set, id)
        // inside the net once it is below the cloth
        if (s.z < LINING_TOP - 2 * R) insideBag(pk, s.x, s.y, s.z, `${label} ball ${id} t ${tt.toFixed(3)}`, 1e-3)
      }
  }
}

/** Balls `ids` lie in pocket `p`'s net: seen, still, inside it, none in another. */
function inNet(set: BallSet, p: number, ids: number[]): void {
  const pk = t.pockets[p]!
  for (const id of ids) {
    expect(set.mesh(id)!.visible, `ball ${id}`).toBe(true)
    const q = sim(set, id)
    insideBag(pk, q.x, q.y, q.z, `ball ${id}`, 1e-3)
    expect(q.z + 2 * R).toBeLessThan(0)
    expect(set.world.body(id)!.asleep, `ball ${id} still`).toBe(true)
    for (const o of ids) if (o !== id) expect(set.mesh(id)!.position.distanceTo(set.mesh(o)!.position)).toBeGreaterThan(2 * R - 5e-4)
  }
}

describe('BallSet: balls piling up in a snooker net', () => {
  for (const p of [0, 4])
    for (const [gap, v] of [[0.04, 1.5], [0.15, 0.4], [0.02, 3]] as const)
      it(`pocket ${p}: four balls in one stroke (${gap} s apart, ${v} m/s) never intersect, stay inside the net, and all rest visibly`, () => {
        const set = new BallSet('snooker', R, 'low', t, () => null)
        stroke(set, p, [3, 5, 7, 9], [], gap, v, `p ${p}`)
        inNet(set, p, [3, 5, 7, 9])
        set.dispose()
      })

  it('balls from earlier strokes stay in the net and count: the next stroke\'s balls pile on top of them', () => {
    const set = new BallSet('snooker', R, 'low', t, () => null)
    stroke(set, 0, [3], [], 0.03, 1, 'first')
    // the next stroke's playback (its clock back at 0): ball 3 is still there, at the bottom
    stroke(set, 0, [5, 7], [3], 0.05, 1, 'second')
    inNet(set, 0, [3, 5, 7])
    set.dispose()
  })

  it('a third ball on two from an earlier stroke', () => {
    const set = new BallSet('snooker', R, 'low', t, () => null)
    stroke(set, 0, [9, 3], [], 0.05, 1, 'first')
    stroke(set, 0, [5], [9, 3], 0.05, 1, 'second')
    inNet(set, 0, [9, 3, 5])
    set.dispose()
  })

  it('a reload (a new set shown the position at once) puts the potted balls in their nets', () => {
    const set = new BallSet('snooker', R, 'low', t, () => null)
    const pk = t.pockets[1]!
    set.update({ t: 0, balls: [ballAt(pk, 4, pk.r * 0.9, true), ballAt(pk, 2, pk.r * 0.9, true)] }, 0)
    // pocket 1 is the head end's other corner: both lie in it
    apart(set, [2, 4], 'reload')
    expect(set.mesh(2)!.visible && set.mesh(4)!.visible).toBe(true)
    set.dispose()
  })

  it('a colour respotted from under a red leaves the net, the red sinks into its place', () => {
    const set = new BallSet('snooker', R, 'low', t, () => null)
    const pk = t.pockets[0]!
    stroke(set, 0, [16, 3], [], 0.05, 1, 'pot')
    const red = netSlot(pk, R, 0)!
    // the next playback: the yellow back on its spot, the red alone in the net
    set.update({ t: 0, balls: [{ ...ballAt(pk, 16, 0.5, false), x: -1.06, y: 0.29 }, ballAt(pk, 3, pk.r * 0.95, true)] }, 0)
    for (let k = 1; k < 200; k++) set.update({ t: k * 0.016, balls: [{ ...ballAt(pk, 16, 0.5, false), x: -1.06, y: 0.29 }, ballAt(pk, 3, pk.r * 0.95, true)] }, 0.016)
    expect(Math.abs(sim(set, 3).z - red.rest)).toBeLessThan(0.004)
    inNet(set, 0, [3])
    set.dispose()
  })

  it('the cue ball potted earlier is in the hand, not in the net', () => {
    const set = new BallSet('snooker', R, 'low', t, () => null)
    stroke(set, 0, [0], [], 0.05, 1, 'scratch')
    expect(set.mesh(0)!.visible).toBe(true)
    set.update({ t: 0, balls: [ballAt(t.pockets[0]!, 0, t.pockets[0]!.r * 0.95, true)] }, 0)
    expect(set.mesh(0)!.visible).toBe(false)
    set.dispose()
  })

  it('a replay piles the balls of the stroke up again on the ones from before', () => {
    const set = new BallSet('snooker', R, 'low', t, () => null)
    stroke(set, 0, [3], [], 0.03, 1, 'earlier')
    stroke(set, 0, [5, 7, 9], [3], 0.04, 1.2, 'live')
    stroke(set, 0, [5, 7, 9], [3], 0.04, 1.2, 'replay')
    inNet(set, 0, [3, 5, 7, 9])
    set.dispose()
  })

  it('a new set after a level swap takes the nets over', () => {
    const a = new BallSet('snooker', R, 'low', t, () => null)
    stroke(a, 0, [5, 3], [], 0.05, 1, 'a')
    const b = new BallSet('snooker', R, 'low', t, () => null)
    b.carry(a)
    a.dispose()
    // the next stroke on the new set: 5 and 3 stay in the order they fell, 7 goes on top
    stroke(b, 0, [7], [5, 3], 0.05, 1, 'b')
    inNet(b, 0, [5, 3, 7])
    b.dispose()
  })
})

// keep THREE referenced (the mesh positions are THREE vectors)
void THREE
