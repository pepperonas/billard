import { describe, expect, it } from 'vitest'
import { decideEight, eightRulesOf, judgeEight, newEight, type EightOption, type EightState } from '../../shared/rules/eightball.ts'
import { placementFree } from '../../shared/rules/geometry.ts'
import { poolSpots } from '../../shared/rules/spots.ts'
import type { ShotFacts } from '../../shared/rules/types.ts'
import type { World } from '../../shared/sim/world.ts'
import { afterPotting, ALL, facts, pool, poolWorld } from '../helpers/rules.ts'

const foot = poolSpots(pool).foot
const headX = poolSpots(pool).headX
const SOLIDS = [1, 2, 3, 4, 5, 6, 7]
const STRIPES = [9, 10, 11, 12, 13, 14, 15]

/** Player 0 = solids, player 1 = stripes, player 0 to shoot. */
const groups = (o: Partial<EightState> = {}): EightState => ({
  ...newEight(0), phase: 'groups', groups: ['solids', 'stripes'], ballInHand: 'none', ...o,
})
const open = (o: Partial<EightState> = {}): EightState => ({ ...newEight(0), phase: 'open', ballInHand: 'none', ...o })

/** Judge with `before` = a world holding `onTable`, `after` = the same with the potted/off balls removed. */
function judge(s: EightState, f: ShotFacts, onTable: number[] = ALL, call?: number, before?: World) {
  const b = before ?? poolWorld(onTable)
  const gone = [...f.potted.map((p) => p.id), ...f.offTable]
  return judgeEight(s, f, call === undefined ? {} : { call }, { before: b, after: afterPotting(b, gone, f.cueGone) })
}

describe('newEight', () => {
  it('Startzustand: Break aus der Kitchen, Tisch ohne Gruppen', () => {
    expect(newEight(1)).toEqual({
      kind: '8ball', turn: 1, phase: 'break', groups: [null, null], ballInHand: 'kitchen', winner: null, options: [],
    })
  })
})

describe('Break', () => {
  const brk = newEight(0)
  it('legaler Break durch vier Banden', () => {
    const v = judge(brk, facts({ firstHit: 1, railBallsOnBreak: 4 }))
    expect(v.foul).toBeNull()
    expect(v.notes).toContain('legalBreak')
    expect(v.continues).toBe(false)
    expect(v.state).toMatchObject({ phase: 'open', turn: 1, ballInHand: 'none', groups: [null, null] })
  })
  it('drei Banden ohne gelochte Kugel ist kein legaler Break', () => {
    expect(judge(brk, facts({ firstHit: 1, railBallsOnBreak: 3 })).notes).toContain('illegalBreak')
  })
  it('legaler Break mit gelochter Kugel: Breaker bleibt dran, Tisch bleibt offen', () => {
    const v = judge(brk, facts({ firstHit: 1, railBallsOnBreak: 1, potted: [{ id: 3, pocket: 0 }] }))
    expect(v.foul).toBeNull()
    expect(v.continues).toBe(true)
    expect(v.notes).not.toContain('groupAssigned')
    expect(v.state).toMatchObject({ phase: 'open', turn: 0, ballInHand: 'none', groups: [null, null] })
  })
  it('illegaler Break: kein Foul, Gegner entscheidet', () => {
    const v = judge(brk, facts({ firstHit: 1, railBallsOnBreak: 2 }))
    expect(v.foul).toBeNull()
    expect(v.continues).toBe(false)
    expect(v.notes).toContain('illegalBreak')
    expect(v.state).toMatchObject({
      phase: 'decision', turn: 1, ballInHand: 'none', options: ['acceptTable', 'reBreakSelf', 'reBreakOpponent'],
    })
  })
  it('illegaler Break mit Scratch: Foul, Gegner entscheidet mit Ball in Hand in der Kitchen', () => {
    const v = judge(brk, facts({ firstHit: 1, railBallsOnBreak: 1, cueGone: true }))
    expect(v.foul).toBe('cueBallPotted')
    expect(v.state).toMatchObject({
      phase: 'decision', turn: 1, ballInHand: 'kitchen', options: ['acceptTable', 'reBreakSelf', 'reBreakOpponent'],
    })
  })
  it('Scratch mit Kugel auf dem legalen Break: Foul, Kugel bleibt gelocht, Tisch offen', () => {
    const v = judge(brk, facts({ firstHit: 1, railBallsOnBreak: 4, potted: [{ id: 5, pocket: 2 }], cueGone: true }))
    expect(v.foul).toBe('cueBallPotted')
    expect(v.continues).toBe(false)
    expect(v.placements).toEqual([])
    expect(v.state).toMatchObject({ phase: 'open', turn: 1, ballInHand: 'kitchen', groups: [null, null] })
  })
  it('Spielball springt beim Break vom Tisch: Foul cueBallOffTable', () => {
    const v = judge(brk, facts({ firstHit: 1, railBallsOnBreak: 5, cueGone: true, cueOffTable: true }))
    expect(v.foul).toBe('cueBallOffTable')
    expect(v.state).toMatchObject({ phase: 'open', turn: 1, ballInHand: 'kitchen' })
  })
  it('8 auf dem Break: Optionen für den Stoßenden', () => {
    const v = judge(brk, facts({ firstHit: 1, railBallsOnBreak: 3, potted: [{ id: 8, pocket: 1 }] }))
    expect(v.foul).toBeNull()
    expect(v.continues).toBe(true)
    expect(v.notes).toEqual(expect.arrayContaining(['legalBreak', 'eightOnBreak']))
    expect(v.state).toMatchObject({ phase: 'decision', turn: 0, ballInHand: 'none', winner: null, options: ['spotEightAndShoot', 'reRack'] })
    expect(v.placements).toEqual([{ id: 8, p: foot }])
  })
  it('8 auf dem Break mit Scratch: Gegner wählt und spielt aus der Kitchen', () => {
    const v = judge(brk, facts({ firstHit: 1, potted: [{ id: 8, pocket: 1 }], cueGone: true }))
    expect(v.foul).toBe('cueBallPotted')
    expect(v.continues).toBe(false)
    expect(v.notes).toContain('eightOnBreak')
    expect(v.state).toMatchObject({ phase: 'decision', turn: 1, ballInHand: 'kitchen', winner: null, options: ['reRack', 'spotEightAndShoot'] })
    expect(v.placements).toEqual([{ id: 8, p: foot }])
  })
  it('Objektkugel auf dem Break vom Tisch: Foul, Gegner wählt, Kugel bleibt draußen', () => {
    const v = judge(brk, facts({ firstHit: 1, railBallsOnBreak: 6, offTable: [3] }))
    expect(v.foul).toBe('objectBallOffTable')
    expect(v.continues).toBe(false)
    expect(v.placements).toEqual([])
    expect(v.state).toMatchObject({ phase: 'decision', turn: 1, ballInHand: 'none', options: ['acceptTable', 'bihKitchen'] })
  })
  it('8 auf dem Break vom Tisch: kein Verlust, die 8 kommt auf den Fußpunkt', () => {
    const v = judge(brk, facts({ firstHit: 1, railBallsOnBreak: 6, offTable: [8] }))
    expect(v.foul).toBe('objectBallOffTable')
    expect(v.state.winner).toBeNull()
    expect(v.state).toMatchObject({ phase: 'decision', turn: 1, options: ['acceptTable', 'bihKitchen'] })
    expect(v.placements).toEqual([{ id: 8, p: foot }])
  })
  it('8 vom Tisch, Fußpunkt belegt: auf der Längsachse dahinter', () => {
    const before = poolWorld(ALL, { 5: foot })
    const v = judge(brk, facts({ firstHit: 1, railBallsOnBreak: 6, offTable: [8] }), ALL, undefined, before)
    const p = v.placements[0]!.p
    expect(p.y).toBe(0)
    expect(p.x).toBeGreaterThan(foot.x + 2 * pool.R)
    expect(placementFree(afterPotting(before, [8]), 8, p)).toBe(true)
  })
})

describe('Offener Tisch', () => {
  it('offener Tisch: die 8 zuerst berührt ist Foul', () => {
    const v = judge(open(), facts({ firstHit: 8 }))
    expect(v.foul).toBe('wrongBallFirst')
    expect(v.state).toMatchObject({ phase: 'open', turn: 1, ballInHand: 'anywhere', groups: [null, null] })
  })
  it('offener Tisch: jede Kugel außer der 8 darf zuerst berührt werden', () => {
    expect(judge(open(), facts({ firstHit: 3 })).foul).toBeNull()
    expect(judge(open(), facts({ firstHit: 12 })).foul).toBeNull()
  })
  it('Gruppenwahl offener Tisch: erste gelochte Kugel bestimmt die Gruppe', () => {
    const v = judge(open({ turn: 1 }), facts({ firstHit: 3, potted: [{ id: 11, pocket: 0 }, { id: 3, pocket: 4 }] }))
    expect(v.foul).toBeNull()
    expect(v.continues).toBe(true)
    expect(v.notes).toContain('groupAssigned')
    expect(v.state).toMatchObject({ phase: 'groups', turn: 1, groups: ['solids', 'stripes'] })
  })
  it('offener Tisch, nichts gelocht: Gegner, Tisch bleibt offen', () => {
    const v = judge(open(), facts({ firstHit: 3 }))
    expect(v.continues).toBe(false)
    expect(v.state).toMatchObject({ phase: 'open', turn: 1, ballInHand: 'none', groups: [null, null] })
  })
  it('offener Tisch, gelocht bei einem Foul: keine Gruppe', () => {
    const v = judge(open(), facts({ firstHit: 3, potted: [{ id: 3, pocket: 0 }], cueGone: true }))
    expect(v.foul).toBe('cueBallPotted')
    expect(v.state).toMatchObject({ phase: 'open', turn: 1, groups: [null, null], ballInHand: 'anywhere' })
  })
})

describe('Fouls', () => {
  const expectFoul = (v: ReturnType<typeof judge>, code: string) => {
    expect(v.foul).toBe(code)
    expect(v.continues).toBe(false)
    expect(v.state).toMatchObject({ turn: 1, ballInHand: 'anywhere', phase: 'groups', winner: null })
  }
  it('cueBallPotted', () => expectFoul(judge(groups(), facts({ firstHit: 2, cueGone: true })), 'cueBallPotted'))
  it('cueBallOffTable', () =>
    expectFoul(judge(groups(), facts({ firstHit: 2, cueGone: true, cueOffTable: true })), 'cueBallOffTable'))
  it('noBallHit', () => expectFoul(judge(groups(), facts({})), 'noBallHit'))
  it('wrongBallFirst: Kugel des Gegners', () => expectFoul(judge(groups(), facts({ firstHit: 12 })), 'wrongBallFirst'))
  it('wrongBallFirst: die 8, bevor die eigene Gruppe abgeräumt ist', () =>
    expectFoul(judge(groups(), facts({ firstHit: 8 })), 'wrongBallFirst'))
  it('Gruppe abgeräumt: die 8 ist die einzige legale erste Kugel', () => {
    expect(judge(groups(), facts({ firstHit: 8 }), [8, ...STRIPES]).foul).toBeNull()
    expect(judge(groups(), facts({ firstHit: 12 }), [8, ...STRIPES]).foul).toBe('wrongBallFirst')
  })
  it('gleichzeitige Berührung zählt zugunsten', () => {
    expect(judge(groups(), facts({ firstHit: 3, firstHitTie: [3, 11] })).foul).toBeNull()
    expect(judge(groups({ turn: 1 }), facts({ firstHit: 3, firstHitTie: [3, 11] })).foul).toBeNull()
    expect(judge(groups(), facts({ firstHit: 8, firstHitTie: [8, 11] })).foul).toBe('wrongBallFirst')
  })
  it('noRailAfterContact', () =>
    expectFoul(judge(groups(), facts({ firstHit: 2, railAfterContact: false })), 'noRailAfterContact'))
  it('objectBallOffTable: Kugel bleibt draußen', () => {
    const v = judge(groups(), facts({ firstHit: 2, offTable: [13] }))
    expectFoul(v, 'objectBallOffTable')
    expect(v.placements).toEqual([])
  })
  it('Kitchen-Verstoß: erste Kugel lag vor dem Stoß in der Kitchen', () => {
    const before = poolWorld(ALL, { 4: { x: headX - 0.1, y: 0.2 } })
    const v = judge(groups({ ballInHand: 'kitchen' }), facts({ firstHit: 4 }), ALL, undefined, before)
    expectFoul(v, 'kitchenViolation')
  })
  it('Kitchen: Kugel jenseits der Kopflinie ist erlaubt, ohne Ball in Hand gilt die Regel nicht', () => {
    const before = poolWorld(ALL, { 4: { x: headX - 0.1, y: 0.2 }, 5: { x: headX, y: -0.2 } })
    const s = groups({ ballInHand: 'kitchen' })
    expect(judge(s, facts({ firstHit: 5 }), ALL, undefined, before).foul).toBeNull()
    expect(judge(groups(), facts({ firstHit: 4 }), ALL, undefined, before).foul).toBeNull()
  })
  it('Kitchen bei Gleichstand: eine Kugel außerhalb genügt', () => {
    const before = poolWorld(ALL, { 4: { x: headX - 0.1, y: 0.2 }, 5: { x: headX + 0.1, y: 0.2 + 2 * pool.R } })
    const s = groups({ ballInHand: 'kitchen' })
    expect(judge(s, facts({ firstHit: 4, firstHitTie: [4, 5] }), ALL, undefined, before).foul).toBeNull()
  })
  it('eigene Kugel gelocht bei einem Foul: kein Weiterspielen, Kugel bleibt gelocht', () => {
    const v = judge(groups(), facts({ firstHit: 12, potted: [{ id: 2, pocket: 0 }] }))
    expectFoul(v, 'wrongBallFirst')
    expect(v.placements).toEqual([])
  })
})

describe('Verlust', () => {
  const cleared = [8, ...STRIPES]
  const lost = (v: ReturnType<typeof judge>, code: string) => {
    expect(v.foul).toBe(code)
    expect(v.continues).toBe(false)
    expect(v.notes).toContain('lost')
    expect(v.state).toMatchObject({ phase: 'over', winner: 1 })
  }
  it('8 bei einem Foul gelocht verliert', () =>
    lost(judge(groups(), facts({ firstHit: 8, potted: [{ id: 8, pocket: 2 }], cueGone: true }), cleared, 2), 'eightOnFoul'))
  it('8 in falsche Tasche verliert', () =>
    lost(judge(groups(), facts({ firstHit: 8, potted: [{ id: 8, pocket: 3 }] }), cleared, 2), 'eightWrongPocket'))
  it('8 ohne Ansage verliert', () =>
    lost(judge(groups(), facts({ firstHit: 8, potted: [{ id: 8, pocket: 3 }] }), cleared), 'eightWrongPocket'))
  it('8 zu früh verliert', () =>
    lost(judge(groups(), facts({ firstHit: 2, potted: [{ id: 8, pocket: 3 }] }), ALL, 3), 'eightEarly'))
  it('letzte eigene Kugel und 8 im selben Stoß verliert', () =>
    lost(
      judge(groups(), facts({ firstHit: 7, potted: [{ id: 7, pocket: 1 }, { id: 8, pocket: 3 }] }), [7, 8, ...STRIPES], 3),
      'eightEarly',
    ))
  it('8 am offenen Tisch gelocht verliert', () =>
    lost(judge(open(), facts({ firstHit: 3, potted: [{ id: 8, pocket: 3 }] }), ALL, 3), 'eightEarly'))
  it('8 vom Tisch verliert', () =>
    lost(judge(groups(), facts({ firstHit: 8, offTable: [8] }), cleared, 2), 'objectBallOffTable'))
})

describe('Sieg', () => {
  it('Sieg mit angesagter 8', () => {
    const v = judge(groups(), facts({ firstHit: 8, potted: [{ id: 8, pocket: 2 }] }), [8, ...STRIPES], 2)
    expect(v.foul).toBeNull()
    expect(v.continues).toBe(false)
    expect(v.notes).toContain('won')
    expect(v.state).toMatchObject({ phase: 'over', winner: 0, options: [] })
  })
  it('Sieg für den Halben-Spieler', () => {
    const v = judge(groups({ turn: 1 }), facts({ firstHit: 8, potted: [{ id: 8, pocket: 5 }] }), [8, ...SOLIDS], 5)
    expect(v.state).toMatchObject({ phase: 'over', winner: 1 })
  })
})

describe('Weiter am Tisch', () => {
  it('eigene Kugel gelocht: weiter', () => {
    const v = judge(groups(), facts({ firstHit: 2, potted: [{ id: 2, pocket: 0 }] }))
    expect(v.continues).toBe(true)
    expect(v.state).toMatchObject({ turn: 0, ballInHand: 'none', phase: 'groups' })
  })
  it('nur Kugel des Gegners gelocht: Wechsel', () => {
    const v = judge(groups(), facts({ firstHit: 2, potted: [{ id: 12, pocket: 0 }] }))
    expect(v.foul).toBeNull()
    expect(v.continues).toBe(false)
    expect(v.state).toMatchObject({ turn: 1, ballInHand: 'none' })
  })
  it('nichts gelocht: Wechsel', () => {
    expect(judge(groups(), facts({ firstHit: 2 })).state.turn).toBe(1)
  })
})

describe('decideEight', () => {
  const dec = (turn: 0 | 1, options: EightOption[], ballInHand: EightState['ballInHand'] = 'none'): EightState => ({
    ...newEight(0), phase: 'decision', turn, options, ballInHand,
  })
  const all: EightOption[] = ['acceptTable', 'reBreakSelf', 'reBreakOpponent', 'spotEightAndShoot', 'reRack', 'bihKitchen']
  it('acceptTable: Entscheider spielt, Ball in Hand wie im Urteil', () => {
    expect(decideEight(dec(1, all), 'acceptTable')).toMatchObject({ turn: 1, phase: 'open', ballInHand: 'none', options: [] })
    expect(decideEight(dec(1, all, 'kitchen'), 'acceptTable')).toMatchObject({ turn: 1, phase: 'open', ballInHand: 'kitchen' })
  })
  it('reBreakSelf: Entscheider bricht neu', () => {
    expect(decideEight(dec(1, all), 'reBreakSelf')).toMatchObject({ turn: 1, phase: 'break', ballInHand: 'kitchen', options: [] })
  })
  it('reBreakOpponent: der andere bricht neu', () => {
    expect(decideEight(dec(1, all), 'reBreakOpponent')).toMatchObject({ turn: 0, phase: 'break', ballInHand: 'kitchen' })
  })
  it('spotEightAndShoot: Entscheider spielt weiter, Tisch offen', () => {
    expect(decideEight(dec(0, all), 'spotEightAndShoot')).toMatchObject({ turn: 0, phase: 'open', ballInHand: 'none' })
    expect(decideEight(dec(1, all, 'kitchen'), 'spotEightAndShoot')).toMatchObject({ turn: 1, phase: 'open', ballInHand: 'kitchen' })
  })
  it('reRack: Entscheider bricht', () => {
    expect(decideEight(dec(1, all, 'kitchen'), 'reRack')).toMatchObject({ turn: 1, phase: 'break', ballInHand: 'kitchen' })
  })
  it('bihKitchen: Entscheider spielt mit Ball in Hand aus der Kitchen', () => {
    expect(decideEight(dec(1, all), 'bihKitchen')).toMatchObject({ turn: 1, phase: 'open', ballInHand: 'kitchen' })
  })
  it('nicht angebotene Option oder keine Entscheidung offen: wirft', () => {
    expect(() => decideEight(dec(1, ['acceptTable']), 'reRack')).toThrow()
    expect(() => decideEight(open(), 'acceptTable')).toThrow()
  })
})

describe('Ablauf', () => {
  it('nach Spielende: judgeEight wirft', () => {
    const over = judge(groups(), facts({ firstHit: 8, potted: [{ id: 8, pocket: 2 }] }), [8, ...STRIPES], 2).state
    expect(() => judge(over, facts({ firstHit: 9 }))).toThrow()
  })
  it('offene Entscheidung: judgeEight wirft', () => {
    const s = judge(newEight(0), facts({ firstHit: 1 })).state
    expect(s.phase).toBe('decision')
    expect(() => judge(s, facts({ firstHit: 1 }))).toThrow()
  })
  it('rein: Zustand und Welten bleiben unverändert', () => {
    const s = newEight(0)
    const before = poolWorld(ALL)
    const after = afterPotting(before, [8])
    const f = facts({ firstHit: 1, offTable: [8], railBallsOnBreak: 5 })
    const snap = JSON.stringify([s, before, after, f])
    judgeEight(s, f, {}, { before, after })
    decideEight({ ...s, phase: 'decision', options: ['reRack'] }, 'reRack')
    expect(JSON.stringify([s, before, after, f])).toBe(snap)
  })
})

describe('Fix-Welle Schritt 3', () => {
  const brk0 = newEight(0)
  it('Break: ohne Bande nach der Berührung, aber Kugel vom Tisch → objectBallOffTable wird nicht verdeckt', () => {
    const v = judge(brk0, facts({ firstHit: 1, railAfterContact: false, railBallsOnBreak: 4, offTable: [3] }))
    expect(v.foul).toBe('objectBallOffTable')
    expect(v.state).toMatchObject({ phase: 'decision', turn: 1, options: ['acceptTable', 'bihKitchen'] })
    // no ball hit at all, but a ball off the table (facts as given)
    const w = judge(brk0, facts({ firstHit: null, railBallsOnBreak: 4, offTable: [3] }))
    expect(w.foul).toBe('objectBallOffTable')
  })
  it('Break: Kitchen-Regel gilt nicht (erste Kugel lag in der Kitchen)', () => {
    const before = poolWorld(ALL, { 4: { x: headX - 0.1, y: 0.2 } })
    const v = judge(brk0, facts({ firstHit: 4, railBallsOnBreak: 4 }), ALL, undefined, before)
    expect(v.foul).toBeNull()
    expect(v.notes).toContain('legalBreak')
  })
  it('Sackgasse: offener Tisch ohne Gruppenkugeln → die 8 ist die Kugel on (Ansage nötig)', () => {
    const only8 = [8]
    expect(judge(open(), facts({ firstHit: 8 }), only8).foul).toBeNull()
    const won = judge(open(), facts({ firstHit: 8, potted: [{ id: 8, pocket: 2 }] }), only8, 2)
    expect(won.foul).toBeNull()
    expect(won.state).toMatchObject({ phase: 'over', winner: 0 })
    const noCall = judge(open(), facts({ firstHit: 8, potted: [{ id: 8, pocket: 2 }] }), only8)
    expect(noCall.foul).toBe('eightWrongPocket')
    expect(noCall.state).toMatchObject({ phase: 'over', winner: 1 })
    // with group balls left the 8 first is still a foul on the open table
    expect(judge(open(), facts({ firstHit: 8 }), [3, 8]).foul).toBe('wrongBallFirst')
  })
})

describe('Kneipenregeln (pub)', () => {
  const pub = newEight(0, 'pub')
  it('WPA bleibt ohne Feld (Hash unverändert), Kneipe trägt variant: pub', () => {
    expect('variant' in newEight(0)).toBe(false)
    expect('variant' in newEight(0, 'wpa')).toBe(false)
    expect(pub.variant).toBe('pub')
    expect(eightRulesOf(newEight(0))).toBe('wpa')
    expect(eightRulesOf(pub)).toBe('pub')
  })
  it('nur Volle versenkt: der Stoßende bekommt die Vollen und bleibt dran', () => {
    const v = judge(pub, facts({ firstHit: 1, railBallsOnBreak: 2, potted: [{ id: 3, pocket: 0 }, { id: 5, pocket: 2 }] }))
    expect(v.foul).toBeNull()
    expect(v.continues).toBe(true)
    expect(v.notes).toEqual(expect.arrayContaining(['legalBreak', 'groupAssigned']))
    expect(v.state).toMatchObject({ phase: 'groups', turn: 0, ballInHand: 'none', groups: ['solids', 'stripes'], variant: 'pub' })
  })
  it('nur Halbe versenkt (Spieler 1 bricht): er bekommt die Halben', () => {
    const v = judge(newEight(1, 'pub'), facts({ firstHit: 1, potted: [{ id: 12, pocket: 4 }] }))
    expect(v.continues).toBe(true)
    expect(v.state).toMatchObject({ phase: 'groups', turn: 1, groups: ['solids', 'stripes'] })
  })
  it('beide Gruppen versenkt: Tisch bleibt offen, Breaker bleibt dran', () => {
    const v = judge(pub, facts({ firstHit: 1, potted: [{ id: 3, pocket: 0 }, { id: 11, pocket: 1 }] }))
    expect(v.foul).toBeNull()
    expect(v.continues).toBe(true)
    expect(v.notes).not.toContain('groupAssigned')
    expect(v.state).toMatchObject({ phase: 'open', turn: 0, groups: [null, null] })
  })
  it('Gruppe mit Scratch versenkt: Foul, keine Gruppe (wie WPA)', () => {
    const v = judge(pub, facts({ firstHit: 1, railBallsOnBreak: 4, potted: [{ id: 5, pocket: 2 }], cueGone: true }))
    expect(v.foul).toBe('cueBallPotted')
    expect(v.state).toMatchObject({ phase: 'open', turn: 1, ballInHand: 'kitchen', groups: [null, null] })
  })
  it('8 auf dem Break ohne Foul: der Stoßende gewinnt', () => {
    const v = judge(pub, facts({ firstHit: 1, potted: [{ id: 8, pocket: 1 }] }))
    expect(v.foul).toBeNull()
    expect(v.continues).toBe(false)
    expect(v.notes).toEqual(expect.arrayContaining(['legalBreak', 'eightOnBreak', 'won']))
    expect(v.placements).toEqual([])
    expect(v.state).toMatchObject({ phase: 'over', winner: 0, ballInHand: 'none', options: [] })
  })
  it('8 und eine Gruppe auf dem Break ohne Foul: Sieg', () => {
    const v = judge(pub, facts({ firstHit: 1, potted: [{ id: 3, pocket: 0 }, { id: 8, pocket: 1 }] }))
    expect(v.state).toMatchObject({ phase: 'over', winner: 0 })
  })
  it('8 auf dem Break mit Foul: der Stoßende verliert', () => {
    const v = judge(pub, facts({ firstHit: 1, potted: [{ id: 8, pocket: 1 }], cueGone: true }))
    expect(v.foul).toBe('eightOnFoul')
    expect(v.notes).toEqual(expect.arrayContaining(['eightOnBreak', 'lost']))
    expect(v.state).toMatchObject({ phase: 'over', winner: 1 })
  })
  it('8 auf dem Break vom Tisch: wie WPA (Foul, 8 auf den Fußpunkt, Gegner wählt)', () => {
    const v = judge(pub, facts({ firstHit: 1, railBallsOnBreak: 6, offTable: [8] }))
    expect(v.foul).toBe('objectBallOffTable')
    expect(v.state).toMatchObject({ phase: 'decision', turn: 1, options: ['acceptTable', 'bihKitchen'], variant: 'pub' })
  })
  it('illegaler Break, leerer Break, späteres Spiel: wie WPA, die Variante bleibt erhalten', () => {
    const wpa = newEight(0)
    for (const f of [facts({ firstHit: 1, railBallsOnBreak: 2 }), facts({ firstHit: 1, railBallsOnBreak: 5 })]) {
      const a = judge(wpa, f)
      const b = judge(pub, f)
      expect({ ...b.state, variant: undefined }).toEqual({ ...a.state, variant: undefined })
      expect(b.state.variant).toBe('pub')
    }
    const g = { ...groups(), variant: 'pub' as const }
    expect(judge(g, facts({ firstHit: 8, potted: [{ id: 8, pocket: 2 }] }), [8, 9]).state).toMatchObject({ phase: 'over', winner: 1 })
    expect(decideEight({ ...pub, phase: 'decision', options: ['reRack'] }, 'reRack').variant).toBe('pub')
  })
})
