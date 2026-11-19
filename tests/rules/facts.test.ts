import { describe, expect, it } from 'vitest'
import { makeTable } from '../../shared/sim/table.ts'
import { simulate, strike } from '../../shared/sim/index.ts'
import type { SimEvent, World } from '../../shared/sim/index.ts'
import type { Ball } from '../../shared/sim/types.ts'
import { factsFrom } from '../../shared/rules/facts.ts'

const pool = makeTable('pool')
const mk = (id: number, x: number, y: number): Ball => ({
  id, p: { x, y }, v: { x: 0, y: 0 }, w: { x: 0, y: 0, z: 0 }, z: 0, vz: 0, potted: false,
})
const world = (balls: Ball[]): World => ({ table: pool, balls })
const w0 = world([mk(0, 0, 0)])
const ev = (t: number, type: SimEvent['type'], a: number, extra: Partial<SimEvent> = {}): SimEvent => ({ t, type, a, speed: 1, ...extra })

describe('factsFrom', () => {
  it('ohne Ereignisse: nichts', () => {
    expect(factsFrom([], w0)).toEqual({
      firstHit: null, firstHitTie: [], railAfterContact: false, railBallsOnBreak: 0,
      potted: [], offTable: [], cueGone: false, cueOffTable: false, cueLandedBeforeContact: false,
    })
  })

  it('firstHit = erste Objektkugel, später folgende Kontakte zählen nicht', () => {
    const f = factsFrom([ev(0.5, 'ball', 0, { b: 9 }), ev(0.2, 'ball', 0, { b: 3 }), ev(0.9, 'ball', 3, { b: 5 })], w0)
    expect(f.firstHit).toBe(3)
    expect(f.firstHitTie).toEqual([3])
  })

  it('gleichzeitige erste Berührung: beide in firstHitTie', () => {
    const f = factsFrom([ev(0.2, 'ball', 0, { b: 9 }), ev(0.2, 'ball', 0, { b: 3 }), ev(0.4, 'ball', 0, { b: 5 })], w0)
    expect(f.firstHitTie).toEqual([3, 9])
    expect(f.firstHit).toBe(3)
  })

  it('railAfterContact: Bande nach Kontakt ja, davor nein, Lochen genügt', () => {
    const hit = ev(0.5, 'ball', 0, { b: 1 })
    expect(factsFrom([hit, ev(0.7, 'cushion', 1, { seg: 0 })], w0).railAfterContact).toBe(true)
    expect(factsFrom([hit, ev(0.5, 'cushion', 0, { seg: 0 })], w0).railAfterContact).toBe(true) // t gleich
    expect(factsFrom([ev(0.1, 'cushion', 0, { seg: 0 }), hit], w0).railAfterContact).toBe(false)
    expect(factsFrom([hit], w0).railAfterContact).toBe(false)
    expect(factsFrom([hit, ev(0.8, 'pocket', 1, { pocket: 2 })], w0).railAfterContact).toBe(true)
    expect(factsFrom([ev(0.3, 'cushion', 1, { seg: 0 })], w0).railAfterContact).toBe(false) // kein Kontakt
  })

  it('railBallsOnBreak zählt Objektkugeln nicht doppelt, Spielball nie', () => {
    const f = factsFrom(
      [ev(0.1, 'cushion', 4), ev(0.2, 'cushion', 4), ev(0.3, 'cushion', 5), ev(0.4, 'cushion', 0)],
      w0,
    )
    expect(f.railBallsOnBreak).toBe(2)
  })

  it('potted samt Tasche, nach t sortiert; offTable; Spielball getrennt', () => {
    const f = factsFrom(
      [ev(0.6, 'pocket', 7, { pocket: 4 }), ev(0.5, 'pocket', 2, { pocket: 0 }), ev(0.7, 'offTable', 9), ev(0.8, 'pocket', 0, { pocket: 1 })],
      w0,
    )
    expect(f.potted).toEqual([{ id: 2, pocket: 0 }, { id: 7, pocket: 4 }])
    expect(f.offTable).toEqual([9])
    expect(f.cueGone).toBe(true)
  })

  it('cueGone auch bei vom Tisch gesprungenem Spielball; sonst false', () => {
    expect(factsFrom([ev(1, 'offTable', 0)], w0).cueGone).toBe(true)
    expect(factsFrom([ev(1, 'offTable', 0)], w0).offTable).toEqual([])
    expect(factsFrom([ev(1, 'pocket', 3, { pocket: 0 })], w0).cueGone).toBe(false)
  })

  it('cueOffTable nur bei vom Tisch gesprungenem Spielball, nicht beim Einlochen', () => {
    expect(factsFrom([ev(1, 'offTable', 0)], w0).cueOffTable).toBe(true)
    expect(factsFrom([ev(1, 'pocket', 0, { pocket: 2 })], w0).cueOffTable).toBe(false)
    expect(factsFrom([ev(1, 'offTable', 4)], w0).cueOffTable).toBe(false)
  })

  it('cueLandedBeforeContact', () => {
    const hit = ev(0.5, 'ball', 0, { b: 1 })
    expect(factsFrom([ev(0.2, 'land', 0), hit], w0).cueLandedBeforeContact).toBe(true)
    expect(factsFrom([hit, ev(0.7, 'land', 0)], w0).cueLandedBeforeContact).toBe(false)
    expect(factsFrom([ev(0.2, 'land', 3), hit], w0).cueLandedBeforeContact).toBe(false)
    expect(factsFrom([ev(0.2, 'land', 0)], w0).cueLandedBeforeContact).toBe(true) // nie Kontakt
  })

  it('unabhängig von der Reihenfolge der Ereignisse', () => {
    const es = [ev(0.2, 'ball', 0, { b: 9 }), ev(0.2, 'ball', 0, { b: 3 }), ev(0.4, 'cushion', 3), ev(0.6, 'pocket', 3, { pocket: 1 })]
    expect(factsFrom([...es].reverse(), w0)).toEqual(factsFrom(es, w0))
  })

  it('echter Lauf: gerader Stoß in die Ecktasche', () => {
    const { length, width, R } = pool
    // Spielball und Ziel auf der Diagonale in die Ecke (+x,+y): Tasche mit Index 3
    const c = pool.pockets[3]!.c
    const dx = c.x - 0.3
    const dy = c.y - 0.2
    const l = Math.sqrt(dx * dx + dy * dy)
    const ux = dx / l
    const uy = dy / l
    const w = world([mk(0, 0.3 - 0.4 * ux, 0.2 - 0.4 * uy), mk(5, 0.3, 0.2)])
    expect(Math.abs(0.3) < length / 2 - R && Math.abs(0.2) < width / 2 - R).toBe(true)
    const before = JSON.parse(JSON.stringify(w)) as World
    strike(w, { x: ux, y: uy }, 2.5)
    const { events } = simulate(w)
    const f = factsFrom(events, before)
    expect(f.firstHit).toBe(5)
    expect(f.potted).toEqual([{ id: 5, pocket: 3 }])
    expect(f.railAfterContact).toBe(true)
  })
})
