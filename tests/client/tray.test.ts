import { describe, expect, it } from 'vitest'
import { newGame, type Game } from '../../shared/game/index.ts'
import { potsOf, PotLog, trayModel } from '../../client/src/game/tray.ts'
import type { SimEvent } from '../../shared/sim/index.ts'

const ball = (g: Game, id: number) => g.world.balls.find((b) => b.id === id)!
const pot = (...ids: number[]) => ids.map((a, i): SimEvent => ({ t: i * 0.1, type: 'pocket', a, pocket: 0, speed: 1 }))

describe('potsOf', () => {
  it('the object balls pocketed in a stroke, in order, once each; not the cue ball, not balls off the table', () => {
    const ev: SimEvent[] = [
      { t: 0, type: 'ball', a: 0, b: 1, speed: 2 },
      ...pot(9, 0, 3),
      { t: 0.5, type: 'offTable', a: 5, speed: 1 },
      { t: 0.6, type: 'pocket', a: 9, pocket: 1, speed: 1 },
    ]
    expect(potsOf(ev)).toEqual([9, 3])
  })
})

describe('PotLog', () => {
  it('records strokes per shooter, keeps the last 400, clears', () => {
    const log = new PotLog()
    log.add({ shotNo: 0, shooter: 0, ids: [9], foul: false })
    log.add({ shotNo: 1, shooter: 1, ids: [], foul: true })
    expect(log.strokes).toEqual([{ shotNo: 0, shooter: 0, ids: [9], foul: false }, { shotNo: 1, shooter: 1, ids: [], foul: true }])
    for (let i = 0; i < 500; i++) log.add({ shotNo: 2 + i, shooter: 0, ids: [1], foul: false })
    expect(log.strokes.length).toBe(400)
    log.clear()
    expect(log.strokes).toEqual([])
  })
})

describe('tray model', () => {
  it('8-ball break: empty for both', () => {
    expect(trayModel(newGame('8ball', 1, 0), [])).toEqual([[], []])
  })

  it('8-ball open table: what each player potted, filled, ascending; balls back on the table (re-rack) drop out', () => {
    const g = newGame('8ball', 1, 0)
    g.rules = { ...g.rules, phase: 'open', ballInHand: 'none' } as Game['rules']
    for (const id of [3, 10, 12]) ball(g, id).potted = true
    const log = [
      { shooter: 0 as const, ids: [12, 3], foul: false },
      { shooter: 1 as const, ids: [10], foul: true },
    ]
    expect(trayModel(g, log)).toEqual([
      [{ id: 3, on: true }, { id: 12, on: true }],
      [{ id: 10, on: true }],
    ])
    ball(g, 12).potted = false
    expect(trayModel(g, log)[0]).toEqual([{ id: 3, on: true }])
  })

  it('8-ball open table: a ball belongs to the last stroke that potted it (re-racked, then potted by the other player)', () => {
    const g = newGame('8ball', 1, 0)
    g.rules = { ...g.rules, phase: 'open', ballInHand: 'none' } as Game['rules']
    ball(g, 11).potted = true
    const log = [
      { shooter: 0 as const, ids: [11], foul: false },
      { shooter: 1 as const, ids: [11], foul: false },
    ]
    expect(trayModel(g, log)).toEqual([[], [{ id: 11, on: true }]])
  })

  it('8-ball open table: the 8 (spotted after the break) and the cue ball never show', () => {
    const g = newGame('8ball', 1, 0)
    g.rules = { ...g.rules, phase: 'open', ballInHand: 'none' } as Game['rules']
    ball(g, 0).potted = true
    ball(g, 8).potted = true
    ball(g, 5).potted = true
    expect(trayModel(g, [{ shooter: 0, ids: [0, 8, 5], foul: false }])).toEqual([[{ id: 5, on: true }], []])
  })

  it('8-ball groups: the group\'s seven balls then the 8; potted filled, the rest dimmed, whoever potted them', () => {
    const g = newGame('8ball', 1, 0)
    g.rules = { ...g.rules, phase: 'groups', groups: ['stripes', 'solids'], turn: 1, ballInHand: 'none' } as Game['rules']
    for (const id of [9, 10, 2]) ball(g, id).potted = true
    const [a, b] = trayModel(g, [])
    expect(a.map((x) => x.id)).toEqual([9, 10, 11, 12, 13, 14, 15, 8])
    expect(a.filter((x) => x.on).map((x) => x.id)).toEqual([9, 10])
    expect(b.map((x) => x.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(b.filter((x) => x.on).map((x) => x.id)).toEqual([2])
    // the 8 down at the end: filled
    ball(g, 8).potted = true
    expect(trayModel(g, [])[1].at(-1)).toEqual({ id: 8, on: true })
  })

  it('8-ball: one player with a group (a pub variant), the other without — each tray as its own state says', () => {
    const g = newGame('8ball', 1, 0)
    g.rules = { ...g.rules, phase: 'groups', groups: ['solids', null], ballInHand: 'none' } as Game['rules']
    ball(g, 11).potted = true
    const [a, b] = trayModel(g, [{ shooter: 1, ids: [11], foul: false }])
    expect(a.length).toBe(8)
    expect(b).toEqual([{ id: 11, on: true }])
  })

  it('snooker: the reds as one icon with a count, then each colour with its count; fouls score nothing', () => {
    const g = newGame('snooker', 1, 0)
    const log = [
      { shooter: 0 as const, ids: [1, 2], foul: false },
      { shooter: 0 as const, ids: [21], foul: false },
      { shooter: 0 as const, ids: [3], foul: false },
      { shooter: 0 as const, ids: [21], foul: false },
      { shooter: 1 as const, ids: [4, 16], foul: true },
      { shooter: 1 as const, ids: [5], foul: false },
      { shooter: 1 as const, ids: [19], foul: false },
    ]
    expect(trayModel(g, log)).toEqual([
      [{ id: 1, on: true, n: 3 }, { id: 21, on: true, n: 2 }],
      [{ id: 1, on: true, n: 1 }, { id: 19, on: true, n: 1 }],
    ])
  })

  it('snooker: the colours in their order (yellow to black), nothing potted = empty', () => {
    const g = newGame('snooker', 1, 0)
    const log = [{ shooter: 0 as const, ids: [21, 16, 18], foul: false }]
    expect(trayModel(g, log)[0].map((x) => x.id)).toEqual([16, 18, 21])
    expect(trayModel(g, log)[1]).toEqual([])
  })
})

describe('the shot controller\'s pot log', () => {
  it('a re-rack decision clears it (the trays start afresh); another decision does not', async () => {
    const { ShotController, SyncRunner } = await import('../../client/src/game/controller.ts')
    for (const [option, cleared] of [['reRack', true], ['reBreakSelf', true], ['reBreakOpponent', true], ['acceptTable', false]] as const) {
      const c = new ShotController('8ball', 1, new SyncRunner(), 0)
      c.pots.add({ shotNo: 0, shooter: 0, ids: [9], foul: false })
      c.game.rules = { ...c.game.rules, phase: 'decision', options: [option] } as Game['rules']
      expect(c.decide(option).ok, option).toBe(true)
      expect(c.pots.strokes.length, option).toBe(cleared ? 0 : 1)
    }
  })

  it('a log that does not reach back to the frame start (reload, resync): nothing rather than partial counts', () => {
    const sn = newGame('snooker', 1, 0)
    sn.rules = { ...sn.rules, scores: [12, 0] } as Game['rules']
    const one = [{ shooter: 0 as const, ids: [1], foul: false }]
    expect(trayModel(sn, one, false)).toEqual([[], []])
    expect(trayModel(sn, one)[0]).toEqual([{ id: 1, on: true, n: 1 }])
    const g = newGame('8ball', 1, 0)
    g.rules = { ...g.rules, phase: 'open', ballInHand: 'none' } as Game['rules']
    for (const id of [3, 10]) ball(g, id).potted = true
    const log = [{ shooter: 1 as const, ids: [10], foul: false }]
    expect(trayModel(g, log, false)).toEqual([[], []])
    expect(trayModel(g, log)[1]).toEqual([{ id: 10, on: true }])
    // a group's tray comes from the table and stays
    g.rules = { ...g.rules, groups: ['solids', null] } as Game['rules']
    expect(trayModel(g, log, false)[0].filter((b) => b.on).map((b) => b.id)).toEqual([3])
    expect(trayModel(g, log, false)[1]).toEqual([])
  })
  it('the controller: adopting a position mid-frame marks the log incomplete; a new frame makes it whole', async () => {
    const { ShotController, SyncRunner } = await import('../../client/src/game/controller.ts')
    const c = new ShotController('snooker', 1, new SyncRunner(), 0)
    const later = structuredClone(c.game)
    later.shotNo = 5
    expect(c.adopt(later)).toBe(true)
    expect(c.pots.complete).toBe(false)
    const same = structuredClone(c.game)
    expect(c.adopt(same)).toBe(true)
    expect(c.pots.complete).toBe(false)
    expect(c.adopt(newGame('snooker', 2, 0))).toBe(true)
    expect(c.pots.complete).toBe(true)
  })
  it('PotLog: forget empties and marks incomplete, clear makes it whole again', () => {
    const l = new PotLog()
    expect(l.complete).toBe(true)
    l.add({ shotNo: 0, shooter: 0, ids: [1], foul: false })
    l.forget()
    expect(l.strokes).toEqual([])
    expect(l.complete).toBe(false)
    l.clear()
    expect(l.complete).toBe(true)
  })
})

describe('the pot log seeded from the server (online: a reload, a resume, a resync)', () => {
  const entry = (shotNo: number, shooter: 0 | 1, ids: number[], foul = false) => ({ shotNo, shooter, ids, foul })
  it('seed: the server\'s list, complete; later strokes are added after it', () => {
    const l = new PotLog()
    l.forget()
    l.seed([entry(0, 0, [3, 9]), entry(4, 1, [16])])
    expect(l.complete).toBe(true)
    expect(l.strokes).toEqual([entry(0, 0, [3, 9]), entry(4, 1, [16])])
    l.add(entry(5, 1, [1]))
    expect(l.strokes.map((s) => s.shotNo)).toEqual([0, 4, 5])
  })
  it('no double counting: a stroke the page logged itself and the server also lists counts once', () => {
    const l = new PotLog()
    l.add(entry(0, 0, [1]))
    l.add(entry(1, 0, [16]))
    // the server's state after stroke 1 (it lists both): replaces the log, nothing twice
    l.seed([entry(0, 0, [1]), entry(1, 0, [16])])
    expect(l.strokes).toHaveLength(2)
    // a stroke already logged (by the seed) is not added again by the page
    l.add(entry(1, 0, [16]))
    expect(l.strokes).toHaveLength(2)
    const sn = newGame('snooker', 1, 0)
    expect(trayModel(sn, l.strokes, l.complete)[0]).toEqual([{ id: 1, on: true, n: 1 }, { id: 16, on: true, n: 1 }])
  })
  it('the server\'s word wins over the page\'s own picture of a stroke (a mismatch)', () => {
    const l = new PotLog()
    l.add(entry(0, 0, [1, 2]))
    l.seed([entry(0, 0, [1])])
    expect(l.strokes).toEqual([entry(0, 0, [1])])
  })
  it('seed keeps its own copy, in stroke order', () => {
    const list = [entry(3, 1, [5]), entry(0, 0, [1])]
    const l = new PotLog()
    l.seed(list)
    list[0]!.ids.push(7)
    expect(l.strokes).toEqual([entry(0, 0, [1]), entry(3, 1, [5])])
  })
  it('the controller: adopt with the server\'s pots seeds the log (complete) even mid-frame', async () => {
    const { ShotController, SyncRunner } = await import('../../client/src/game/controller.ts')
    const c = new ShotController('snooker', 1, new SyncRunner(), 0)
    const later = structuredClone(c.game)
    later.shotNo = 5
    expect(c.adopt(later, [entry(2, 1, [4])])).toBe(true)
    expect(c.pots.complete).toBe(true)
    expect(c.pots.strokes).toEqual([entry(2, 1, [4])])
    // without pots (offline paths): as before
    const more = structuredClone(c.game)
    more.shotNo = 7
    expect(c.adopt(more)).toBe(true)
    expect(c.pots.complete).toBe(false)
  })
  it('the controller keys its own strokes by the stroke number before them', async () => {
    const { ShotController, SyncRunner } = await import('../../client/src/game/controller.ts')
    const c = new ShotController('8ball', 1, new SyncRunner(), 0)
    const { freeSpot } = await import('../../client/src/game/placement.ts')
    const r = await c.strike({ place: freeSpot(c.game.world, 'kitchen')!, shot: { dir: { x: 1, y: 0.01 }, power: 6, a: 0, b: 0, elev: 0.087 } })
    expect(r.ok).toBe(true)
    expect(c.pots.strokes.map((s) => s.shotNo)).toEqual([0])
  })
})
