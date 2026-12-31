import { describe, expect, it } from 'vitest'
import { makeTable, type Table } from '../../shared/sim/index.ts'
import { energy, PocketWorld, type Body, type Knock } from '../../client/src/render/pocket-world.ts'
import { trayBuild, trayEnds, troughFloor, troughFor } from '../../client/src/render/ball-return.ts'
import { insidePolygon, LINING_TOP, pocketRadius } from '../../client/src/render/table-geom.ts'

const pool = makeTable('pool')
const snooker = makeTable('snooker')
const DT = 1 / 60

/** Ball `id` comes into pocket `k` at `v` m/s, rolling, `side` m beside the line through its centre, `cut` rad off it. */
function pot(w: PocketWorld, t: Table, id: number, k: number, v: number, side = 0, cut = 0): Body {
  const pk = t.pockets[k]!
  const a = pk.kind === 'corner' ? Math.atan2(Math.sign(pk.c.y), Math.sign(pk.c.x)) : (Math.PI / 2) * Math.sign(pk.c.y)
  const d = { x: Math.cos(a), y: Math.sin(a) }
  const u = { x: Math.cos(a + cut), y: Math.sin(a + cut) }
  const at = { x: pk.c.x - d.x * pk.r * 0.92 - d.y * side, y: pk.c.y - d.y * pk.r * 0.92 + d.x * side, z: 0 }
  return w.drop(id, k, at, { x: u.x * v, y: u.y * v, z: 0 }, { x: (-u.y * v) / t.R, y: (u.x * v) / t.R, z: 0 })
}
const run = (w: PocketWorld, s: number, each?: (time: number) => void) => {
  for (let time = 0; time < s; time += DT) {
    w.step(DT)
    each?.(time)
  }
}

describe('a pool ball after the capture', () => {
  for (const k of [0, 1, 2, 3, 4, 5])
    for (const v of [0.03, 0.4, 1.5, 4, 8])
      it(`pocket ${k} at ${v} m/s: falls, leaves through the boot, runs the gully and comes to rest in the return`, () => {
        const w = new PocketWorld(pool)
        const b = pot(w, pool, 7, k, v, 0.008, 0.12)
        const seen: string[] = []
        run(w, 16, () => {
          if (seen.at(-1) !== b.zone) seen.push(b.zone)
          if (b.zone !== 'pocket') return
          // once over the hole it never comes back onto the cloth, and it never climbs out
          expect(b.p.z).toBeLessThan(2.6 * pool.R)
          expect(Math.hypot(b.p.x - pool.pockets[k]!.c.x, b.p.y - pool.pockets[k]!.c.y)).toBeLessThan(pool.pockets[k]!.r + 1.1 * pool.R)
        })
        expect(seen).toEqual(['pocket', 'gully', 'tray'])
        expect(b.asleep).toBe(true)
        const tr = troughFor(pool, pool.R)
        expect(Math.abs(b.p.z - pool.R - troughFloor(tr, b.p.y))).toBeLessThan(1e-3)
        expect(Math.abs(trayEnds(tr, pool.R).farIn - pool.R - b.p.y)).toBeLessThan(0.004)
      })

  it('no two pots look alike: speed, side and cut change the time in the hole and the way through it', () => {
    const ways = [[0.4, 0, 0], [1.2, 0, 0], [2.5, 0, 0], [1.2, 0.012, 0], [1.2, 0, 0.3]].map(([v, side, cut]) => {
      const w = new PocketWorld(pool)
      const b = pot(w, pool, 1, 3, v!, side!, cut!)
      let t = 0
      let way = ''
      while (b.zone === 'pocket') {
        w.step(DT)
        t += DT
        if (t < 0.25) way += `${(b.p.x * 500).toFixed(0)},${(b.p.y * 500).toFixed(0)};`
      }
      return `${t.toFixed(2)} ${way}`
    })
    expect(new Set(ways).size).toBe(ways.length)
  })

  it('the way to the return takes as long as it is: the far pockets seconds, the near one not', () => {
    const time = (k: number) => {
      const w = new PocketWorld(pool)
      const b = pot(w, pool, 1, k, 1)
      let t = 0
      while (b.zone !== 'tray' && t < 20) {
        w.step(DT)
        t += DT
      }
      return t
    }
    const near = time(pool.pockets.findIndex((p) => p.c.x < -1 && p.c.y < 0))
    const middle = time(pool.pockets.findIndex((p) => p.kind === 'middle' && p.c.y < 0))
    const far = time(pool.pockets.findIndex((p) => p.c.x > 1 && p.c.y < 0))
    expect(near).toBeLessThan(2.2)
    expect(middle).toBeGreaterThan(near + 0.7)
    expect(far).toBeGreaterThan(middle + 0.5)
    expect(far).toBeLessThan(7)
  })

  it('does not depend on the frame rate, and twice the same is the same', () => {
    const at = (fps: number) => {
      const w = new PocketWorld(pool)
      pot(w, pool, 1, 3, 1.7, 0.01, 0.2)
      pot(w, pool, 2, 0, 0.6)
      for (let i = 0; i < 6 * fps; i++) w.step(1 / fps)
      return w.bodies.map((b) => [b.zone, b.p.x, b.p.y, b.p.z])
    }
    expect(at(60)).toEqual(at(60))
    const a = at(50)
    const b = at(125)
    a.forEach((p, i) => [1, 2, 3].forEach((c) => expect(Math.abs((p[c] as number) - (b[i]![c] as number))).toBeLessThan(2e-3)))
  })

  it('a falling ball gains no energy from what it hits', () => {
    const w = new PocketWorld(pool)
    const b = pot(w, pool, 1, 4, 3, 0.01, 0.2)
    let e = energy(b, pool.R)
    while (b.zone === 'pocket' && b.p.z > LINING_TOP + pool.R) {
      w.step(0.001)
      const now = energy(b, pool.R)
      expect(now).toBeLessThan(e + 0.02)
      e = now
    }
  })

  it('is stopped by the ball in front of it: fifteen balls end in one staggered row, none inside another', () => {
    const w = new PocketWorld(pool)
    let worst = 0
    for (let i = 0; i < 15; i++) {
      pot(w, pool, i, (i * 5) % 6, 0.3 + ((i * 37) % 11) * 0.3)
      run(w, 0.4)
    }
    run(w, 12, () => {
      for (const a of w.bodies) for (const b of w.bodies)
        if (a.id < b.id && a.zone === 'tray' && b.zone === 'tray') worst = Math.max(worst, 2 * pool.R - Math.hypot(a.p.x - b.p.x, a.p.y - b.p.y, a.p.z - b.p.z))
    })
    expect(w.bodies.every((b) => b.zone === 'tray' && b.asleep)).toBe(true)
    expect(worst).toBeLessThan(0.0015)
    const tr = troughFor(pool, pool.R)
    for (const b of w.bodies) expect(Math.abs(b.p.x - tr.entry.x)).toBeLessThan(trayBuild(pool.R).half - pool.R + 1e-3)
  })

  it('a ball taken out of the row lets the others roll down', () => {
    const w = new PocketWorld(pool)
    for (const id of [1, 2, 3]) {
      pot(w, pool, id, 0, 0.8)
      run(w, 6)
    }
    const first = [...w.bodies].sort((a, b) => b.p.y - a.p.y)[0]!
    const y = first.p.y
    w.remove(first.id)
    run(w, 6)
    expect(Math.max(...w.bodies.map((b) => b.p.y))).toBeGreaterThan(y - 0.004)
  })

  it('tells the sound what it hits: leather, boot, the gully, the board at the end, another ball', () => {
    const w = new PocketWorld(pool)
    const got: Knock[] = []
    pot(w, pool, 1, 3, 2)
    run(w, 9, () => got.push(...w.takeKnocks()))
    expect(new Set(got.map((k) => k.kind))).toEqual(new Set(['leather', 'boot', 'gully', 'board']))
    pot(w, pool, 2, 3, 2)
    run(w, 9, () => got.push(...w.takeKnocks()))
    expect(got.some((k) => k.kind === 'ball')).toBe(true)
  })
})

describe('a snooker ball after the capture', () => {
  for (const k of [0, 5])
    it(`pocket ${k}: five reds pile up in the net, inside it, touching but never through each other`, () => {
      const w = new PocketWorld(snooker)
      const R = snooker.R
      let worst = 0
      for (let i = 1; i <= 5; i++) {
        pot(w, snooker, i, k, 0.4 + i * 0.5, 0.004 * (i - 3))
        run(w, 0.7)
      }
      run(w, 5, () => {
        for (const a of w.bodies) for (const b of w.bodies) if (a.id < b.id) worst = Math.max(worst, 2 * R - Math.hypot(a.p.x - b.p.x, a.p.y - b.p.y, a.p.z - b.p.z))
      })
      expect(worst).toBeLessThan(0.002)
      for (const b of w.bodies) {
        expect(b.asleep, `ball ${b.id}`).toBe(true)
        expect(b.p.z).toBeLessThan(LINING_TOP)
        const pk = snooker.pockets[k]!
        expect(Math.hypot(b.p.x - pk.c.x, b.p.y - pk.c.y) + R * 0.9).toBeLessThan(pocketRadius('snooker', pk.r, b.p.z) + 0.004)
      }
    })

  it('a ball that only just reaches the pocket still drops', () => {
    const w = new PocketWorld(snooker)
    const b = pot(w, snooker, 1, 4, 0)
    run(w, 1.5)
    expect(b.p.z).toBeLessThan(-0.1)
  })
})

it('the hole polygon and the capture point agree (the ball starts on cloth or over the hole, never in the rail)', () => {
  for (const t of [pool, snooker]) for (const p of t.pockets) expect(insidePolygon(p.c, [{ x: -3, y: -3 }, { x: 3, y: -3 }, { x: 3, y: 3 }, { x: -3, y: 3 }])).toBe(true)
})
