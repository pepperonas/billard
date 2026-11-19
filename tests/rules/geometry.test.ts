import { describe, expect, it } from 'vitest'
import { makeTable } from '../../shared/sim/table.ts'
import type { World } from '../../shared/sim/index.ts'
import type { Ball } from '../../shared/sim/types.ts'
import { anyPartVisible, clearPath, inD, inKitchen, placementFree, respotColour, respotOnAxis, snookered } from '../../shared/rules/geometry.ts'
import { baulkX, D_RADIUS, poolSpots, snookerSpots } from '../../shared/rules/spots.ts'
import { rackPool, rackSnooker } from '../../shared/sim/index.ts'

const pool = makeTable('pool')
const snooker = makeTable('snooker')
const mk = (id: number, x: number, y: number): Ball => ({
  id, p: { x, y }, v: { x: 0, y: 0 }, w: { x: 0, y: 0, z: 0 }, z: 0, vz: 0, potted: false,
})
const wp = (balls: Ball[]): World => ({ table: pool, balls })
const ws = (balls: Ball[]): World => ({ table: snooker, balls })
const R = snooker.R

describe('spots', () => {
  it('Pool-Spots und Snooker-Spots wie festgelegt', () => {
    const p = poolSpots(pool)
    expect(p.head).toEqual({ x: -pool.length / 4, y: 0 })
    expect(p.foot).toEqual({ x: pool.length / 4, y: 0 })
    const s = snookerSpots(snooker)
    const b = baulkX(snooker)
    expect(b).toBe(-snooker.length / 2 + 0.737)
    expect(s[16]).toEqual({ x: b, y: -0.292 })
    expect(s[17]).toEqual({ x: b, y: 0.292 })
    expect(s[18]).toEqual({ x: b, y: 0 })
    expect(s[19]).toEqual({ x: 0, y: 0 })
    expect(s[20]).toEqual({ x: snooker.length / 4, y: 0 })
    expect(s[21]).toEqual({ x: snooker.length / 2 - 0.324, y: 0 })
  })

  it('Racks stehen auf den Spots', () => {
    const s = snookerSpots(snooker)
    const rs = rackSnooker(snooker)
    for (let c = 16; c <= 21; c++) expect(rs[c]!.p).toEqual(s[c])
    expect(rackPool(pool, () => 0)[0]!.p).toEqual(poolSpots(pool).head)
  })
})

describe('inKitchen / inD', () => {
  const hx = -pool.length / 4
  it('Kopflinie: davor ja, auf der Linie nein, ausserhalb des Tisches nein', () => {
    expect(inKitchen(pool, { x: hx - 0.01, y: 0 })).toBe(true)
    expect(inKitchen(pool, { x: hx, y: 0 })).toBe(false)
    expect(inKitchen(pool, { x: hx + 0.01, y: 0 })).toBe(false)
    expect(inKitchen(pool, { x: -pool.length / 2 + pool.R, y: 0 })).toBe(true)
    expect(inKitchen(pool, { x: -pool.length / 2 + pool.R - 1e-6, y: 0 })).toBe(false)
    expect(inKitchen(pool, { x: hx - 0.01, y: pool.width / 2 })).toBe(false)
  })
  it('D: auf Linie und Kreis zählt dazu, knapp ausserhalb nicht', () => {
    const b = baulkX(snooker)
    expect(inD(snooker, { x: b, y: 0 })).toBe(true)
    expect(inD(snooker, { x: b, y: D_RADIUS })).toBe(true)
    expect(inD(snooker, { x: b - D_RADIUS + 1e-9, y: 0 })).toBe(true)
    expect(inD(snooker, { x: b - D_RADIUS - 1e-6, y: 0 })).toBe(false)
    expect(inD(snooker, { x: b + 1e-6, y: 0 })).toBe(false)
    expect(inD(snooker, { x: b - 0.21, y: 0.21 })).toBe(false) // 0.297 > 0.292
    expect(inD(snooker, { x: b - 0.2, y: 0.2 })).toBe(true)
  })
})

describe('placementFree', () => {
  const w = wp([mk(0, 0, 0), mk(1, 0.5, 0)])
  it('lehnt Überlappung und Platz ausserhalb ab, Berührung erlaubt', () => {
    expect(placementFree(w, 0, { x: 0.5 + pool.R, y: 0 })).toBe(false)
    expect(placementFree(w, 0, { x: 0.5 + 2 * pool.R + 1e-9, y: 0 })).toBe(true)
    expect(placementFree(w, 0, { x: pool.length, y: 0 })).toBe(false)
    expect(placementFree(w, 0, { x: 0, y: pool.width / 2 - pool.R + 1e-6 })).toBe(false)
    expect(placementFree(w, 0, { x: 0, y: pool.width / 2 - pool.R })).toBe(true)
  })
  it('ignoriert die eigene Kugel und gelochte', () => {
    expect(placementFree(w, 1, { x: 0.5, y: 0 })).toBe(true)
    const g = wp([mk(0, 0, 0), { ...mk(1, 0.5, 0), potted: true }])
    expect(placementFree(g, 0, { x: 0.5, y: 0 })).toBe(true)
  })
})

describe('clearPath', () => {
  const w = wp([mk(0, 0, 0), mk(1, 0.5, 0.05), mk(2, 1, 0)])
  const from = { x: 0, y: 0 }
  const to = { x: 1, y: 0 }
  it('Hindernis im Korridor blockiert, knapp daneben nicht', () => {
    expect(clearPath(w, from, to, [0, 2])).toBe(false)
    expect(clearPath(w, from, to, [0, 1, 2])).toBe(true)
    const near = wp([mk(0, 0, 0), mk(1, 0.5, 2 * pool.R - 1e-6)])
    const far = wp([mk(0, 0, 0), mk(1, 0.5, 2 * pool.R + 1e-6)])
    expect(clearPath(near, from, to, [0])).toBe(false)
    expect(clearPath(far, from, to, [0])).toBe(true)
  })
  it('Kugel hinter dem Ende blockiert nicht', () => {
    const b = wp([mk(0, 0, 0), mk(1, 1 + 3 * pool.R, 0)])
    expect(clearPath(b, from, to, [0])).toBe(true)
  })
})

describe('snookered', () => {
  it('freie Sicht → nicht gesnookert', () => {
    expect(snookered(ws([mk(0, -1, 0), mk(1, 0.5, 0)]), [1])).toBe(false)
  })
  it('eine Kugel verdeckt beide Ränder → gesnookert', () => {
    expect(snookered(ws([mk(0, -1, 0), mk(5, -0.3, 0), mk(1, 0.5, 0)]), [1])).toBe(true)
  })
  it('eine Kugel verdeckt nur einen Rand → gesnookert (die ganze Kugel ist nicht zu treffen); weit daneben → frei', () => {
    // Blocker liegt nur an der Linie zum einen Rand, die andere bleibt frei – trotzdem nicht beide Ränder erreichbar
    expect(snookered(ws([mk(0, -1, 0), mk(5, -0.3, 0.06), mk(1, 0.5, 0)]), [1])).toBe(true)
    expect(snookered(ws([mk(0, -1, 0), mk(5, -0.3, 0.2), mk(1, 0.5, 0)]), [1])).toBe(false)
  })
  it('eine freie Kugel on genügt; ohne Kugel on / ohne Spielball nicht gesnookert', () => {
    const w = ws([mk(0, -1, 0), mk(5, -0.3, 0), mk(1, 0.5, 0), mk(2, 0.5, 0.8)])
    expect(snookered(w, [1])).toBe(true)
    expect(snookered(w, [1, 2])).toBe(false)
    expect(snookered(w, [])).toBe(false)
    expect(snookered(ws([mk(1, 0.5, 0)]), [1])).toBe(false)
  })
})

describe('snookered: exakte Randlinien', () => {
  it('Kugel direkt hinter dem Ziel blockiert bei kurzem Stoss (0,2 m) nicht', () => {
    // hinter dem Ziel, aber innerhalb 2R des alten Endpunkts P = T ± 2R·n
    const w = ws([mk(0, 0, 0), mk(1, 0.2, 0), mk(5, 0.2 + 0.04, 0.06)])
    expect(snookered(w, [1])).toBe(false)
    // Gegenprobe: dieselbe Kugel wirklich im Korridor (vor dem Ziel) blockiert
    expect(snookered(ws([mk(0, 0, 0), mk(1, 0.2, 0), mk(5, 0.1, 0.02)]), [1])).toBe(true)
  })
  it('Spielball berührt die Kugel on (Abstand genau 2R) → nicht gesnookert', () => {
    expect(snookered(ws([mk(0, 0, 0), mk(1, 2 * R, 0)]), [1])).toBe(false)
    expect(snookered(ws([mk(0, 0, 0), mk(1, 2 * R, 0), mk(5, 0, 2 * R)]), [1])).toBe(false)
  })
  it('an den Spielball gefrorene Fremdkugel: seitlich dicht blockiert die zugeneigte Randlinie, weiter weg nicht; schräg nach vorn blockiert', () => {
    // direkt seitlich im Abstand 2R: die Randlinie auf dieser Seite neigt sich zur Kugel hin und streift sie → gesnookert
    expect(snookered(ws([mk(0, 0, 0), mk(5, 0, 2 * R + 1e-9), mk(1, 1, 0)]), [1])).toBe(true)
    // etwas weiter weg bleibt sie ausser Reichweite
    expect(snookered(ws([mk(0, 0, 0), mk(5, 0, 2 * R + 0.01), mk(1, 1, 0)]), [1])).toBe(false)
    const ahead = ws([mk(0, 0, 0), mk(5, Math.sqrt(2) * R, Math.sqrt(2) * R), mk(1, 1, 0)])
    expect(snookered(ahead, [1])).toBe(true)
  })
})

describe('Wiedereinsetzen bei belegtem Spot', () => {
  it('ganze Längsachse belegt → Fehler statt Überlappung', () => {
    const s = snookerSpots(snooker)
    const x0 = s[21]!.x
    const balls: Ball[] = [mk(0, -1, 0.5)]
    let id = 1
    for (let x = x0 - 2 * R * Math.floor((x0 + snooker.length / 2) / (2 * R)); x <= snooker.length / 2; x += 2 * R)
      balls.push(mk(id++, x, 0))
    // eigener Spot belegt (x0 ist Kettenglied bis auf Rundung)
    balls.push(mk(id++, x0, 0))
    expect(() => respotColour(ws(balls), 21, { 21: s[21]! })).toThrow('no free respot position for ball 21')
  })
  const s = snookerSpots(snooker)
  const others = (ids: number[]) => ids.map((c) => mk(c, s[c]!.x, s[c]!.y))
  it('eigener Spot frei', () => {
    expect(respotColour(ws([mk(0, -1, 0)]), 20, s)).toEqual(s[20])
  })
  it('Pink belegt → höchstwertiger freier Spot (Schwarz)', () => {
    const w = ws([mk(0, -1, 0), mk(1, s[20]!.x, 0)])
    expect(respotColour(w, 20, s)).toEqual(s[21])
  })
  it('Pink und Schwarz belegt → Blau', () => {
    const w = ws([mk(0, -1, 0), mk(1, s[20]!.x, 0), mk(2, s[21]!.x, 0)])
    expect(respotColour(w, 20, s)).toEqual(s[19])
  })
  it('alle Spots belegt → Längsachse Richtung +x, so nah wie möglich', () => {
    const w = ws([mk(0, -1, 0), ...others([16, 17, 18, 19, 21]), mk(1, s[20]!.x, 0)])
    const p = respotColour(w, 20, s)
    expect(p.y).toBe(0)
    expect(p.x).toBeGreaterThan(s[20]!.x + 2 * R)
    expect(p.x).toBeLessThan(s[20]!.x + 2 * R + 1e-6)
    expect(placementFree(w, 20, p)).toBe(true)
  })
  it('auch +x belegt → Richtung −x', () => {
    const chain = [1, 2, 3, 4, 5, 6].map((id, k) => mk(id, s[21]!.x + k * 2 * R, 0))
    const w = ws([mk(0, -1, 0), ...others([16, 17, 18, 19, 20]), ...chain])
    const p = respotColour(w, 21, s)
    expect(p.y).toBe(0)
    expect(p.x).toBeLessThan(s[21]!.x - 2 * R + 1e-6)
    expect(p.x).toBeGreaterThan(s[21]!.x - 2 * R - 1e-6)
    expect(placementFree(w, 21, p)).toBe(true)
  })
})

describe('respotOnAxis', () => {
  const foot = poolSpots(pool).foot
  const PR = pool.R
  it('Punkt frei → genau dort', () => {
    expect(respotOnAxis(wp([mk(0, -1, 0)]), 8, foot)).toEqual(foot)
  })
  it('die Kugel selbst und gelochte Kugeln blockieren nicht', () => {
    const w = wp([mk(0, -1, 0), mk(8, foot.x, 0), { ...mk(3, foot.x, 0), potted: true }])
    expect(respotOnAxis(w, 8, foot)).toEqual(foot)
  })
  it('belegt → so nah wie möglich Richtung +x', () => {
    const w = wp([mk(0, -1, 0), mk(5, foot.x, 0)])
    const p = respotOnAxis(w, 8, foot)
    expect(p.y).toBe(0)
    expect(p.x).toBeGreaterThan(foot.x + 2 * PR)
    expect(p.x).toBeLessThan(foot.x + 2 * PR + 1e-6)
    expect(placementFree(w, 8, p)).toBe(true)
  })
  it('+x bis zur Bande belegt → Richtung −x', () => {
    const chain = [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15].map((id, k) => mk(id, foot.x + k * 2 * PR, 0)).filter((b) => b.p.x <= pool.length / 2 - PR)
    const w = wp([mk(0, -1, 0), ...chain])
    const p = respotOnAxis(w, 8, foot)
    expect(p.y).toBe(0)
    expect(p.x).toBeLessThan(foot.x - 2 * PR)
    expect(p.x).toBeGreaterThan(foot.x - 2 * PR - 1e-6)
    expect(placementFree(w, 8, p)).toBe(true)
  })
})

describe('anyPartVisible', () => {
  it('freie Sicht → sichtbar; beide Ränder und Mitte verdeckt → nicht sichtbar', () => {
    expect(anyPartVisible(ws([mk(0, -1, 0), mk(1, 0.5, 0)]), [1])).toBe(true)
    expect(anyPartVisible(ws([mk(0, -1, 0), mk(5, -0.3, 0), mk(1, 0.5, 0)]), [1])).toBe(false)
  })
  it('nur ein Rand verdeckt → sichtbar (snookered meldet trotzdem gesnookert)', () => {
    // centre line free too
    const a = ws([mk(0, -1, 0), mk(5, -0.3, 0.06), mk(1, 0.5, 0)])
    expect(snookered(a, [1])).toBe(true)
    expect(anyPartVisible(a, [1])).toBe(true)
    // one edge AND the centre line blocked, the other edge free
    const b = ws([mk(0, -1, 0), mk(5, -0.3, 0.04), mk(1, 0.5, 0)])
    expect(snookered(b, [1])).toBe(true)
    expect(anyPartVisible(b, [1])).toBe(true)
    expect(anyPartVisible(ws([mk(0, -1, 0), mk(5, -0.3, -0.04), mk(1, 0.5, 0)]), [1])).toBe(true)
  })
  it('eine sichtbare Kugel on genügt; berührt → sichtbar; ohne Kugel on / ohne Spielball nicht sichtbar', () => {
    const w = ws([mk(0, -1, 0), mk(5, -0.3, 0), mk(1, 0.5, 0), mk(2, 0.5, 0.8)])
    expect(anyPartVisible(w, [1])).toBe(false)
    expect(anyPartVisible(w, [1, 2])).toBe(true)
    expect(anyPartVisible(w, [])).toBe(false)
    expect(anyPartVisible(ws([mk(1, 0.5, 0)]), [1])).toBe(false)
    expect(anyPartVisible(ws([mk(0, 0, 0), mk(1, 2 * R, 0), mk(5, 0, 2 * R)]), [1])).toBe(true)
  })
})
