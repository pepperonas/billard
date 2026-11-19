import { describe, expect, it } from 'vitest'
import { rng } from '../../shared/rng.ts'
import { anyPartVisible, respotColour, snookered } from '../../shared/rules/geometry.ts'
import {
  decideSnooker, judgeSnooker, newSnooker, pointsRemaining, VALUE, type SnookerShot, type SnookerState,
} from '../../shared/rules/snooker.ts'
import { snookerSpots } from '../../shared/rules/spots.ts'
import type { ShotFacts } from '../../shared/rules/types.ts'
import { makeTable } from '../../shared/sim/table.ts'
import type { World } from '../../shared/sim/world.ts'
import { afterPotting, ball, facts } from '../helpers/rules.ts'

const sn = makeTable('snooker')
const spots = snookerSpots(sn)
const REDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]
const COLOURS = [16, 17, 18, 19, 20, 21]
const pot = (...ids: number[]) => ids.map((id, k) => ({ id, pocket: k % 6 }))

/**
 * Small snooker world: cue ball at `cue` (default (−0.6, 0.6), clear view of everything), the
 * given reds on a grid (x 0.3–0.78, y 0.2–0.44, 0.12 > 4R apart, so the edge lines to a red are not blocked by its neighbours), colours on their spots; `pos` overrides.
 */
function world(reds: number[], colours: number[] = COLOURS, cue = { x: -0.6, y: 0.6 }, pos: Record<number, { x: number; y: number }> = {}): World {
  const balls = [ball(0, cue.x, cue.y)]
  reds.forEach((id, k) => {
    const p = pos[id] ?? { x: 0.3 + (k % 5) * 0.12, y: 0.2 + Math.floor(k / 5) * 0.12 }
    balls.push(ball(id, p.x, p.y))
  })
  for (const c of colours) {
    const p = pos[c] ?? spots[c]!
    balls.push(ball(c, p.x, p.y))
  }
  balls.sort((a, b) => a.id - b.id)
  return { table: sn, balls }
}

/** Player 0 to shoot, reds on, nothing scored. */
const st = (o: Partial<SnookerState> = {}): SnookerState => ({ ...newSnooker(0, 42), ...o })

function judge(s: SnookerState, f: ShotFacts, before: World, shot: SnookerShot = {}) {
  const gone = [...f.potted.map((p) => p.id), ...f.offTable]
  return judgeSnooker(s, f, shot, { before, after: afterPotting(before, gone, f.cueGone) })
}

/** Snookered on the single red: red at (0.5, 0), blue on its spot (0, 0) between it and the cue at (−0.5, 0). */
const snookeredWorld = () => world([1], COLOURS, { x: -0.5, y: 0 }, { 1: { x: 0.5, y: 0 } })
/** Same red, cue at (−0.5, 0.3): the blue no longer blocks. */
const openWorld = () => world([1], COLOURS, { x: -0.5, y: 0.3 }, { 1: { x: 0.5, y: 0 } })

describe('newSnooker', () => {
  it('Startzustand: Rot on, Ball in Hand im D', () => {
    expect(newSnooker(1, 7)).toEqual({
      kind: 'snooker', turn: 1, scores: [0, 0], breakPoints: 0, on: 'red', phase: 'play', ballInHand: 'd',
      freeBall: false, misses: [0, 0], options: [], seed: 7, winner: null, replay: null,
    })
  })
  it('Werte: Rot 1, Gelb 2 … Schwarz 7', () => {
    expect([1, 15, 16, 17, 18, 19, 20, 21].map((id) => VALUE(id))).toEqual([1, 1, 2, 3, 4, 5, 6, 7])
  })
})

describe('Ball on und Punkte', () => {
  it('Rot dann Farbe', () => {
    const v = judge(st(), facts({ firstHit: 3, potted: pot(3) }), world(REDS))
    expect(v.foul).toBeNull()
    expect(v.continues).toBe(true)
    expect(v.state).toMatchObject({ turn: 0, on: 'colour', scores: [1, 0], breakPoints: 1, ballInHand: 'none' })
  })
  it('mehrere Rote zählen', () => {
    const v = judge(st(), facts({ firstHit: 3, potted: pot(3, 4, 5) }), world(REDS))
    expect(v.state).toMatchObject({ on: 'colour', scores: [3, 0], breakPoints: 3 })
  })
  it('angesagte Farbe zählt ihren Wert, danach wieder Rot', () => {
    const v = judge(st({ on: 'colour', scores: [1, 0], breakPoints: 1 }), facts({ firstHit: 21, potted: pot(21) }), world(REDS.slice(1)), { nominate: 21 })
    expect(v.foul).toBeNull()
    expect(v.state).toMatchObject({ turn: 0, on: 'red', scores: [8, 0], breakPoints: 8 })
  })
  it('ohne Ansage gilt die zuerst berührte Farbe als angesagt', () => {
    const v = judge(st({ on: 'colour' }), facts({ firstHit: 19, potted: pot(19) }), world(REDS))
    expect(v.foul).toBeNull()
    expect(v.state.scores).toEqual([5, 0])
  })
  it('angesagte Farbe nicht zuerst getroffen: Foul mit dem höheren Wert', () => {
    const v = judge(st({ on: 'colour' }), facts({ firstHit: 19 }), world(REDS), { nominate: 21 })
    expect(v.foul).toBe('wrongBallFirst')
    expect(v.state.scores).toEqual([0, 7])
  })
  it('falsche Farbe gelocht bei Farbe on: Foul wrongColour', () => {
    const v = judge(st({ on: 'colour' }), facts({ firstHit: 17, potted: pot(17, 20) }), world(REDS), { nominate: 17 })
    expect(v.foul).toBe('wrongColour')
    expect(v.state.scores).toEqual([0, 6])
  })
  it('Rote gelocht bei Farbe on: Foul', () => {
    const v = judge(st({ on: 'colour' }), facts({ firstHit: 17, potted: pot(17, 2) }), world(REDS), { nominate: 17 })
    expect(v.foul).toBe('wrongColour')
    expect(v.state.scores).toEqual([0, 4])
  })
  it('Farbe gelocht bei Rot on: Foul colourPotted', () => {
    const v = judge(st(), facts({ firstHit: 2, potted: pot(2, 20) }), world(REDS))
    expect(v.foul).toBe('colourPotted')
    expect(v.state.scores).toEqual([0, 6])
    expect(v.placements).toEqual([{ id: 20, p: spots[20] }])
  })
  it('nach der letzten Roten noch eine Farbe', () => {
    const v = judge(st(), facts({ firstHit: 1, potted: pot(1) }), world([1]))
    expect(v.state.on).toBe('colour')
    const v2 = judge(v.state, facts({ firstHit: 20, potted: pot(20) }), afterPotting(world([1]), [1]))
    expect(v2.foul).toBeNull()
    expect(v2.placements).toEqual([{ id: 20, p: spots[20] }])
    expect(v2.state).toMatchObject({ on: 16, scores: [7, 0], turn: 0 })
  })
  it('letzte Rote verfehlt nach der Farbe: Gegner beginnt die Farbsequenz', () => {
    const v = judge(st({ on: 'colour' }), facts({ firstHit: 19 }), world([]), { nominate: 19 })
    expect(v.foul).toBeNull()
    expect(v.state).toMatchObject({ turn: 1, on: 16, breakPoints: 0 })
  })
  it('Farbsequenz Gelb bis Schwarz', () => {
    const v = judge(st({ on: 16 }), facts({ firstHit: 16, potted: pot(16) }), world([]))
    expect(v.state).toMatchObject({ on: 17, scores: [2, 0], turn: 0 })
  })
  it('Farbsequenz: Farbe bleibt draußen', () => {
    const v = judge(st({ on: 18 }), facts({ firstHit: 18, potted: pot(18) }), world([], [18, 19, 20, 21]))
    expect(v.placements).toEqual([])
    expect(v.state.on).toBe(19)
  })
  it('Farbsequenz: falsche Farbe zuerst ist Foul', () => {
    const v = judge(st({ on: 18 }), facts({ firstHit: 20 }), world([], [18, 19, 20, 21]))
    expect(v.foul).toBe('wrongBallFirst')
    expect(v.state.scores).toEqual([0, 6])
  })
  it('kein Lochen: Gegner ist dran, Break endet', () => {
    const v = judge(st({ breakPoints: 9, scores: [9, 0] }), facts({ firstHit: 4 }), world(REDS))
    expect(v.continues).toBe(false)
    expect(v.state).toMatchObject({ turn: 1, on: 'red', breakPoints: 0, scores: [9, 0] })
  })
  it('gleichzeitige erste Berührung: zwei Rote sind legal', () => {
    const v = judge(st(), facts({ firstHit: 2, firstHitTie: [2, 3], potted: pot(3) }), world(REDS))
    expect(v.foul).toBeNull()
  })
  it('gleichzeitige erste Berührung: die angesagte Farbe muss nicht die niedrigste id sein', () => {
    const v = judge(st({ on: 'colour' }), facts({ firstHit: 19, firstHitTie: [19, 21] }), world(REDS), { nominate: 21 })
    expect(v.foul).toBeNull()
  })
  it('gleichzeitige erste Berührung: legal, wenn eine davon on ist', () => {
    const v = judge(st(), facts({ firstHit: 5, firstHitTie: [5, 21] }), world(REDS))
    expect(v.foul).toBeNull()
  })
})

describe('Wiedereinsetzen', () => {
  it('Farbe wird wiedereingesetzt', () => {
    const v = judge(st({ on: 'colour' }), facts({ firstHit: 21, potted: pot(21) }), world(REDS), { nominate: 21 })
    expect(v.placements).toEqual([{ id: 21, p: spots[21] }])
  })
  it('belegter Spot: Wiedereinsetzen nach WPBSA (respotColour)', () => {
    const before = world(REDS, COLOURS, { x: -0.6, y: 0.6 }, { 0: spots[21]! })
    const b2: World = { ...before, balls: before.balls.map((b) => (b.id === 0 ? { ...b, p: { ...spots[21]! } } : b)) }
    const v = judge(st({ on: 'colour' }), facts({ firstHit: 21, potted: pot(21) }), b2, { nominate: 21 })
    const after = afterPotting(b2, [21])
    expect(v.placements).toEqual([{ id: 21, p: respotColour(after, 21, spots) }])
    expect(v.placements[0]!.p).not.toEqual(spots[21])
  })
  it('mehrere Farben: die höhere zuerst', () => {
    const v = judge(st(), facts({ firstHit: 2, potted: pot(16, 21) }), world(REDS))
    expect(v.placements.map((p) => p.id)).toEqual([21, 16])
  })
  it('Rote werden nie wiedereingesetzt', () => {
    const v = judge(st(), facts({ firstHit: 2, potted: pot(2), cueGone: true }), world(REDS))
    expect(v.foul).toBe('cueBallPotted')
    expect(v.placements).toEqual([])
  })
})

describe('Fouls', () => {
  it('Foulwert mindestens 4', () => {
    const v = judge(st(), facts({ firstHit: null }), world(REDS))
    expect(v.foul).toBe('noBallHit')
    expect(v.continues).toBe(false)
    expect(v.state.scores).toEqual([0, 4])
  })
  it('Foulwert Schwarz 7', () => {
    const v = judge(st(), facts({ firstHit: 21 }), world(REDS))
    expect(v.foul).toBe('wrongBallFirst')
    expect(v.state.scores).toEqual([0, 7])
  })
  it('Foulwert: Kugel on Pink zählt 6', () => {
    const v = judge(st({ on: 20 }), facts({ firstHit: null }), world([], [20, 21]))
    expect(v.state.scores).toEqual([0, 6])
  })
  it('Spielball mit Farbe gelocht', () => {
    const v = judge(st(), facts({ firstHit: 2, potted: pot(2, 19), cueGone: true }), world(REDS))
    expect(v.foul).toBe('cueBallPotted')
    expect(v.state.scores).toEqual([0, 5])
    expect(v.placements).toEqual([{ id: 19, p: spots[19] }])
    expect(v.state).toMatchObject({ phase: 'decision', turn: 1, ballInHand: 'd', options: ['playOn', 'putBack'] })
  })
  it('Spielball vom Tisch: cueBallOffTable', () => {
    const v = judge(st(), facts({ firstHit: 2, cueGone: true, cueOffTable: true }), world(REDS))
    expect(v.foul).toBe('cueBallOffTable')
    expect(v.state.ballInHand).toBe('d')
  })
  it('Kugel vom Tisch: Foul, Farbe wird eingesetzt', () => {
    const v = judge(st(), facts({ firstHit: 2, offTable: [20] }), world(REDS))
    expect(v.foul).toBe('objectBallOffTable')
    expect(v.state.scores).toEqual([0, 6])
    expect(v.placements).toEqual([{ id: 20, p: spots[20] }])
  })
  it('Foul: der Verursacher bekommt keine Punkte', () => {
    const v = judge(st({ breakPoints: 3, scores: [3, 0] }), facts({ firstHit: 2, potted: pot(2), cueGone: true }), world(REDS))
    expect(v.state.scores).toEqual([3, 4])
    expect(v.state.breakPoints).toBe(0)
  })
  it('nach Foul wählt der Gegner playOn | putBack', () => {
    const v = judge(st(), facts({ firstHit: 2, potted: pot(2), cueGone: true }), world(REDS))
    const on = decideSnooker(v.state, 'playOn')
    expect(on).toMatchObject({ phase: 'play', turn: 1, ballInHand: 'd', options: [], on: 'red' })
    const back = decideSnooker(v.state, 'putBack')
    expect(back).toMatchObject({ phase: 'play', turn: 0, ballInHand: 'd', options: [] })
  })
  it('Sprungstoß ist Foul', () => {
    const v = judge(st(), facts({ firstHit: 2, cueLandedBeforeContact: true }), world(REDS))
    expect(v.foul).toBe('jumpShot')
    expect(v.state.scores).toEqual([0, 4])
  })
  it('Foul in der Farbsequenz: Kugel on wird wiedereingesetzt', () => {
    const v = judge(st({ on: 18 }), facts({ firstHit: 18, potted: pot(18), cueGone: true }), world([], [18, 19, 20, 21]))
    expect(v.placements).toEqual([{ id: 18, p: spots[18] }])
    expect(v.state.on).toBe(18)
  })
})

describe('Foul and a Miss', () => {
  it('Miss mit freier Sicht → replace angeboten', () => {
    const v = judge(st(), facts({ firstHit: null }), world(REDS))
    expect(v.notes).toContain('miss')
    expect(v.state.options).toEqual(['playOn', 'putBack', 'replace'])
    expect(v.state.misses).toEqual([1, 0])
  })
  it('Miss gesnookert: replace, zählt aber nicht', () => {
    const v = judge(st(), facts({ firstHit: 19 }), snookeredWorld())
    expect(v.notes).toContain('miss')
    expect(v.state.options).toContain('replace')
    expect(v.state.misses).toEqual([0, 0])
  })
  it('kein Miss wenn Snooker benötigt', () => {
    const v = judge(st({ scores: [0, 100] }), facts({ firstHit: null }), world([1]))
    expect(v.notes).not.toContain('miss')
    expect(v.state.options).toEqual(['playOn', 'putBack'])
  })
  it('kein Miss, wenn die Kugel on zuerst getroffen wurde', () => {
    const v = judge(st(), facts({ firstHit: 2, cueGone: true }), world(REDS))
    expect(v.notes).not.toContain('miss')
  })
  it('replace: Verursacher spielt erneut, mit derselben Kugel on', () => {
    const v = judge(st({ on: 'colour', ballInHand: 'none' }), facts({ firstHit: null }), world(REDS), { nominate: 21 })
    expect(v.state.on).toBe('red')
    const r = decideSnooker(v.state, 'replace')
    expect(r).toMatchObject({ phase: 'play', turn: 0, on: 'colour', ballInHand: 'none', misses: [1, 0], replay: null })
  })
  it('replace nach einem Miss aus dem D stellt Ball in Hand wieder her', () => {
    const v = judge(st({ ballInHand: 'd' }), facts({ firstHit: null }), world(REDS))
    expect(v.state.replay).toEqual({ on: 'red', freeBall: false, ballInHand: 'd' })
    expect(v.state.ballInHand).toBe('none') // the opponent would play the cue ball where it lies
    expect(decideSnooker(v.state, 'replace')).toMatchObject({ phase: 'play', turn: 0, on: 'red', ballInHand: 'd', replay: null })
    expect(decideSnooker(v.state, 'playOn').ballInHand).toBe('none')
  })
  it('zweiter Miss in Folge: threeMissWarning', () => {
    const v = judge(st({ misses: [1, 0] }), facts({ firstHit: null }), world(REDS))
    expect(v.notes).toContain('threeMissWarning')
    expect(v.state.misses).toEqual([2, 0])
  })
  it('dritter Miss verliert den Frame', () => {
    const v = judge(st({ misses: [2, 0], scores: [30, 0] }), facts({ firstHit: null }), world(REDS))
    expect(v.state).toMatchObject({ phase: 'over', winner: 1, options: [] })
    expect(v.notes).toContain('frameOver')
  })
  it('legaler Stoß setzt misses zurück', () => {
    const v = judge(st({ misses: [2, 1] }), facts({ firstHit: 2 }), world(REDS))
    expect(v.state.misses).toEqual([0, 1])
  })
  it('Miss-Folge endet, wenn der Gegner nicht replace wählt', () => {
    const v = judge(st({ misses: [1, 0] }), facts({ firstHit: null }), world(REDS))
    expect(decideSnooker(v.state, 'playOn').misses).toEqual([0, 0])
  })
})

describe('Free Ball', () => {
  it('Free Ball nur wenn gesnookert', () => {
    const blocked = judge(st(), facts({ firstHit: 19 }), snookeredWorld())
    expect(blocked.state.options).toContain('freeBall')
    expect(blocked.notes).toContain('freeBall')
    const open = judge(st(), facts({ firstHit: 19 }), openWorld())
    expect(open.state.options).not.toContain('freeBall')
  })
  // the guard `!f.cueGone` is defensive: with the cue ball potted `snookered` already reports false
  it('kein Free Ball bei Ball in Hand', () => {
    const v = judge(st(), facts({ firstHit: 19, cueGone: true }), snookeredWorld())
    expect(v.state.options).not.toContain('freeBall')
  })
  it('Free Ball zählt als Kugel on', () => {
    const s = decideSnooker(judge(st(), facts({ firstHit: 19 }), snookeredWorld()).state, 'freeBall')
    expect(s).toMatchObject({ turn: 1, freeBall: true, phase: 'play', on: 'red' })
    const v = judge(s, facts({ firstHit: 19, potted: pot(19) }), snookeredWorld(), { nominate: 19 })
    expect(v.foul).toBeNull()
    expect(v.placements).toEqual([{ id: 19, p: spots[19] }])
    expect(v.state).toMatchObject({ turn: 1, scores: [0, 5 + 1], on: 'colour', freeBall: false })
  })
  it('Free Ball und Rote gelocht: jede Rote 1, der Free Ball 1', () => {
    const v = judge(st({ freeBall: true }), facts({ firstHit: 20, potted: pot(20, 1) }), world(REDS), { nominate: 20 })
    expect(v.state.scores).toEqual([2, 0])
    expect(v.placements).toEqual([{ id: 20, p: spots[20] }])
  })
  it('Free Ball in der Farbsequenz: Wert der Kugel on', () => {
    const v = judge(st({ on: 18, freeBall: true }), facts({ firstHit: 21, potted: pot(21) }), world([], [18, 19, 20, 21]), { nominate: 21 })
    expect(v.foul).toBeNull()
    expect(v.state).toMatchObject({ scores: [4, 0], on: 18, turn: 0 })
    expect(v.placements).toEqual([{ id: 21, p: spots[21] }])
  })
  it('Free Ball und Kugel on gelocht: Wert der Kugel on einmal', () => {
    const v = judge(st({ on: 18, freeBall: true }), facts({ firstHit: 21, potted: pot(18, 21) }), world([], [18, 19, 20, 21]), { nominate: 21 })
    expect(v.state).toMatchObject({ scores: [4, 0], on: 19 })
    expect(v.placements).toEqual([{ id: 21, p: spots[21] }])
  })
  it('Free Ball darf keine Rote sein, solange Rote on sind', () => {
    // a red cannot be nominated: the call is ignored, the first colour contacted is the free ball
    const v = judge(st({ freeBall: true }), facts({ firstHit: 20, potted: pot(20) }), world(REDS), { nominate: 3 })
    expect(v.foul).toBeNull()
    expect(v.state.scores).toEqual([1, 0])
    expect(v.placements).toEqual([{ id: 20, p: spots[20] }])
  })
  it('ohne Ansage gilt die zuerst berührte Farbe als Free Ball', () => {
    const v = judge(st({ freeBall: true }), facts({ firstHit: 20, potted: pot(20) }), world(REDS))
    expect(v.foul).toBeNull()
    expect(v.state.scores).toEqual([1, 0])
  })
  it('Free Ball: andere erste Berührung ist Foul', () => {
    const v = judge(st({ freeBall: true }), facts({ firstHit: 21 }), world(REDS), { nominate: 20 })
    expect(v.foul).toBe('wrongBallFirst')
    expect(v.state.scores).toEqual([0, 7])
  })
})

describe('Frame-Ende', () => {
  it('letzter Schwarzer legal gelocht: höhere Punktzahl gewinnt', () => {
    const v = judge(st({ on: 21, scores: [40, 30] }), facts({ firstHit: 21, potted: pot(21) }), world([], [21]))
    expect(v.state).toMatchObject({ phase: 'over', winner: 0, scores: [47, 30], options: [] })
    expect(v.notes).toContain('frameOver')
    expect(v.continues).toBe(false)
    expect(v.placements).toEqual([])
  })
  it('Foul auf den letzten Schwarzen beendet den Frame', () => {
    const v = judge(st({ on: 21, scores: [40, 30] }), facts({ firstHit: null }), world([], [21]))
    expect(v.notes).not.toContain('miss')
    expect(v.state).toMatchObject({ phase: 'over', winner: 0, scores: [40, 37] })
  })
  it('Gleichstand → Re-spotted Black', () => {
    const v = judge(st({ on: 21, scores: [30, 37], seed: 99 }), facts({ firstHit: 21, potted: pot(21) }), world([], [21]))
    const starter = rng(99)() < 0.5 ? 0 : 1
    expect(v.notes).toContain('respottedBlack')
    expect(v.placements).toEqual([{ id: 21, p: spots[21] }])
    expect(v.state).toMatchObject({ phase: 'respottedBlack', on: 21, ballInHand: 'd', turn: starter, scores: [37, 37], winner: null })
    expect(v.state.seed).not.toBe(99)
    expect(rng(v.state.seed)()).toBe((() => { const r = rng(99); r(); return r() })())
  })
  it('Re-spotted Black: wer beginnt, entscheidet rng(seed)', () => {
    const starters = new Set<number>()
    for (let seed = 1; seed <= 20; seed++) {
      const v = judge(st({ on: 21, scores: [30, 37], seed }), facts({ firstHit: 21, potted: pot(21) }), world([], [21]))
      expect(v.state.turn).toBe(rng(seed)() < 0.5 ? 0 : 1)
      starters.add(v.state.turn)
    }
    expect([...starters].sort()).toEqual([0, 1])
  })
  it('Re-spotted Black: erstes Lochen entscheidet', () => {
    const s = st({ phase: 'respottedBlack', on: 21, scores: [37, 37], turn: 1 })
    const v = judge(s, facts({ firstHit: 21, potted: pot(21) }), world([], [21]))
    expect(v.state).toMatchObject({ phase: 'over', winner: 1, scores: [37, 44] })
  })
  it('Re-spotted Black: erstes Foul entscheidet', () => {
    const s = st({ phase: 'respottedBlack', on: 21, scores: [37, 37], turn: 1 })
    const v = judge(s, facts({ firstHit: 21, cueGone: true }), world([], [21]))
    expect(v.state).toMatchObject({ phase: 'over', winner: 0, scores: [44, 37] })
  })
  it('Re-spotted Black: Stoß ohne Lochen läuft weiter', () => {
    const s = st({ phase: 'respottedBlack', on: 21, scores: [37, 37], turn: 1, ballInHand: 'd' })
    const v = judge(s, facts({ firstHit: 21 }), world([], [21]))
    expect(v.state).toMatchObject({ phase: 'respottedBlack', turn: 0, ballInHand: 'none' })
  })
  it('nach Frame-Ende kein Stoß', () => {
    const over = judge(st({ on: 21, scores: [40, 30] }), facts({ firstHit: 21, potted: pot(21) }), world([], [21])).state
    expect(() => judge(over, facts({ firstHit: 21 }), world([], [21]))).toThrow()
    expect(() => decideSnooker(over, 'playOn')).toThrow()
  })
  it('offene Entscheidung: judgeSnooker wirft, nicht angebotene Option wirft', () => {
    const s = judge(st(), facts({ firstHit: 21 }), world(REDS)).state
    expect(() => judge(s, facts({ firstHit: 1 }), world(REDS))).toThrow()
    expect(() => decideSnooker(s, 'freeBall')).toThrow()
  })
})

describe('pointsRemaining', () => {
  it('voller Tisch: 147', () => {
    expect(pointsRemaining(st(), world(REDS))).toBe(147)
  })
  it('Farbe on: die ausstehende Farbe zählt mit 7', () => {
    expect(pointsRemaining(st({ on: 'colour' }), world(REDS.slice(1)))).toBe(14 * 8 + 7 + 27)
  })
  it('Farbsequenz: Summe der liegenden Farben', () => {
    expect(pointsRemaining(st({ on: 19 }), world([], [19, 20, 21]))).toBe(18)
  })
})

describe('Reinheit', () => {
  it('rein: Zustand und Welten bleiben unverändert', () => {
    const s = st({ on: 'colour' })
    const before = world(REDS)
    const after = afterPotting(before, [21], true)
    const f = facts({ firstHit: 21, potted: pot(21), cueGone: true })
    const snap = JSON.stringify([s, before, after, f])
    const v = judgeSnooker(s, f, { nominate: 21 }, { before, after })
    decideSnooker(v.state, 'putBack')
    expect(JSON.stringify([s, before, after, f])).toBe(snap)
  })
  it('deterministisch: gleicher Eingang, gleiches Urteil', () => {
    const a = judge(st({ on: 21, scores: [30, 37], seed: 5 }), facts({ firstHit: 21, potted: pot(21) }), world([], [21]))
    const b = judge(st({ on: 21, scores: [30, 37], seed: 5 }), facts({ firstHit: 21, potted: pot(21) }), world([], [21]))
    expect(a).toEqual(b)
  })
})

describe('Fix-Welle Schritt 3', () => {
  it('Re-spotted Black: Spielball liegt auf dem Schwarz-Spot → Schwarz trotzdem auf den eigenen Spot (Spielball ist in der Hand)', () => {
    const before = world([], [21], { x: 0.5, y: 0.3 })
    // after the shot the black is potted and the cue ball rests exactly on the black spot
    const after: World = {
      table: sn,
      balls: before.balls.map((b) =>
        b.id === 0 ? { ...b, p: { ...spots[21]! } } : b.id === 21 ? { ...b, potted: true } : b,
      ),
    }
    const v = judgeSnooker(st({ on: 21, scores: [30, 37] }), facts({ firstHit: 21, potted: pot(21) }), {}, { before, after })
    expect(v.notes).toContain('respottedBlack')
    expect(v.state.ballInHand).toBe('d')
    expect(v.placements).toEqual([{ id: 21, p: spots[21] }])
  })
  it('kein Miss, wenn der GEGNER vor dem Stoß Snooker braucht (Stoßender führt 60–10)', () => {
    // one red + all colours: 8 + 27 = 35 points left; the opponent is 50 behind
    expect(pointsRemaining(st(), world([1]))).toBe(35)
    const v = judge(st({ scores: [60, 10] }), facts({ firstHit: null }), world([1]))
    expect(v.foul).toBe('noBallHit')
    expect(v.notes).not.toContain('miss')
    expect(v.state.options).toEqual(['playOn', 'putBack'])
    expect(v.state.misses).toEqual([0, 0])
  })
  it('kein Miss, wenn erst durch die Foulpunkte jemand Snooker braucht', () => {
    // before: shooter 32 behind with 35 left (no snookers needed); after the 4-point foul 36 behind
    const v = judge(st({ scores: [10, 42] }), facts({ firstHit: null }), world([1]))
    expect(v.state.scores).toEqual([10, 46])
    expect(v.notes).not.toContain('miss')
    expect(v.state.options).not.toContain('replace')
    // counter-check: one point less behind, still a miss
    const w = judge(st({ scores: [10, 41] }), facts({ firstHit: null }), world([1]))
    expect(w.notes).toContain('miss')
  })
  it('Drei-Miss-Regel: ein Rand verdeckt (gesnookert für den Free Ball, aber sichtbar) zählt, dreimal replace → Frame verloren', () => {
    // red at (0.5, 0), cue at (−0.5, 0), yellow at (0, 0.04) covers one edge and the full-ball line
    // the other colours (not blue, which would block everything) keep 30 points on the table, so nobody needs snookers
    const w = world([1], [16, 17, 18, 20, 21], { x: -0.5, y: 0 }, { 1: { x: 0.5, y: 0 }, 16: { x: 0, y: 0.04 } })
    expect(pointsRemaining(st(), w)).toBe(30)
    expect(snookered(w, [1])).toBe(true)
    expect(anyPartVisible(w, [1])).toBe(true)
    let s = st({ ballInHand: 'none' })
    for (let k = 1; k <= 2; k++) {
      const v = judge(s, facts({ firstHit: null }), w)
      expect(v.notes).toContain('miss')
      expect(v.state.misses).toEqual([k, 0])
      expect(v.state.options).toContain('replace')
      s = decideSnooker(v.state, 'replace')
    }
    const v = judge(s, facts({ firstHit: null }), w)
    expect(v.state).toMatchObject({ phase: 'over', winner: 1 })
    expect(v.notes).toContain('frameOver')
  })
  it('letzte Rote bei einem Foul gelocht → nächste Kugel on ist Gelb', () => {
    const v = judge(st({ scores: [20, 20] }), facts({ firstHit: 21, potted: pot(1) }), world([1]))
    expect(v.foul).toBe('wrongBallFirst')
    expect(v.state).toMatchObject({ phase: 'decision', turn: 1, on: 16 })
    expect(v.placements).toEqual([])
    expect(decideSnooker(v.state, 'playOn').on).toBe(16)
    expect(decideSnooker(v.state, 'putBack')).toMatchObject({ turn: 0, on: 16 })
  })
})
