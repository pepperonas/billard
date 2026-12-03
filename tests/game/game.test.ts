import { describe, expect, it } from 'vitest'
import { decide, gameHash, needsCall, needsNomination, newGame, play, type Game, type PlayInput } from '../../shared/game/index.ts'
import type { EightState } from '../../shared/rules/eightball.ts'
import { groupOf } from '../../shared/rules/eightball.ts'
import { clearPath, inD, placementFree, respotOnAxis } from '../../shared/rules/geometry.ts'
import { VALUE, type SnookerState } from '../../shared/rules/snooker.ts'
import { baulkX, poolSpots, snookerSpots } from '../../shared/rules/spots.ts'
import { hashWorld } from '../../shared/sim/hash.ts'
import type { Shot } from '../../shared/sim/cue.ts'
import type { Vec2 } from '../../shared/sim/types.ts'
import type { World } from '../../shared/sim/world.ts'

const unit = (v: Vec2): Vec2 => {
  const l = Math.sqrt(v.x * v.x + v.y * v.y)
  return { x: v.x / l, y: v.y / l }
}
const shot = (dir: Vec2, power = 2, b = 0): Shot => ({ dir, power, a: 0, b, elev: 0 })
const ballOf = (w: World, id: number) => w.balls.find((x) => x.id === id)!
const up = (w: World, id: number) => !ballOf(w, id).potted

/** Test helper: puts ball `id` at rest at `p` (directly in the world). */
function setBall(w: World, id: number, p: Vec2) {
  const b = ballOf(w, id)
  b.p = { ...p }
  b.v = { x: 0, y: 0 }
  b.w = { x: 0, y: 0, z: 0 }
  b.z = 0
  b.vz = 0
  b.potted = false
}

const without = (w: World, ids: number[]): World => ({ table: w.table, balls: w.balls.filter((b) => !ids.includes(b.id)) })

const DT_POCKET = 0.25
const GAP = 0.15

/**
 * Straight lane into a corner pocket: object ball `DT_POCKET` in front of the pocket centre, cue
 * ball behind it on the same line. Without `from` the lane is the corner diagonal and the cue
 * ball sits 2R + GAP behind the object ball; with `from` (ball in hand in the D) the line runs
 * from `from` to the pocket. Returns the first lane (pocket order) that is free of other balls.
 */
function lane(w: World, target: number, from?: (c: Vec2) => Vec2 | null): { cue: Vec2; obj: Vec2; dir: Vec2; pocket: number } | null {
  const R = w.table.R
  const rest = without(w, [0, target])
  for (let k = 0; k < 4; k++) {
    const c = w.table.pockets[k]!.c
    let u: Vec2
    let cue: Vec2
    let obj: Vec2
    if (from) {
      const f = from(c)
      if (!f) continue
      u = unit({ x: c.x - f.x, y: c.y - f.y })
      obj = { x: c.x - DT_POCKET * u.x, y: c.y - DT_POCKET * u.y }
      cue = f
      const d = Math.sqrt((obj.x - f.x) ** 2 + (obj.y - f.y) ** 2)
      if (d < 2 * R + 0.05) continue
    } else {
      u = unit({ x: Math.sign(c.x), y: Math.sign(c.y) })
      obj = { x: c.x - DT_POCKET * u.x, y: c.y - DT_POCKET * u.y }
      cue = { x: obj.x - (2 * R + GAP) * u.x, y: obj.y - (2 * R + GAP) * u.y }
    }
    if (!placementFree(rest, target, obj) || !placementFree(rest, 0, cue)) continue
    if (!clearPath(rest, cue, obj, []) || !clearPath(rest, obj, c, [])) continue
    return { cue, obj, dir: u, pocket: k }
  }
  return null
}

const PREFER = ['acceptTable', 'spotEightAndShoot', 'playOn', 'bihKitchen', 'putBack']
function pickOption(options: string[]): string {
  return PREFER.find((o) => options.includes(o)) ?? options[0]!
}

/** Plays one scripted shot: sets up a lane for `target` and shoots it. */
function shootAt(g: Game, target: number, extra: Partial<PlayInput>, from?: (c: Vec2) => Vec2 | null) {
  const L = lane(g.world, target, from)
  if (!L) throw new Error(`no free lane for ball ${target}`)
  setBall(g.world, target, L.obj)
  const bih = g.rules.ballInHand !== 'none'
  if (!bih) setBall(g.world, 0, L.cue)
  const input: PlayInput = { shot: shot(L.dir, 1.2, -0.4), ...extra }
  if (bih) input.place = L.cue
  if (extra.call !== undefined) input.call = L.pocket
  const r = play(g, input)
  if (!r.ok) throw new Error(`shot rejected: ${r.reason}`)
  return r
}

function scriptedEight(seed: number) {
  const g = newGame('8ball', seed, 0)
  const L = g.world.table.length
  const log: string[] = []
  for (let n = 0; n < 200 && g.rules.phase !== 'over'; n++) {
    const r = g.rules as EightState
    if (r.phase === 'decision') {
      const o = pickOption(r.options)
      log.push(`decide ${o}`)
      decide(g, o as never)
      continue
    }
    if (r.phase === 'break') {
      const res = play(g, { shot: shot({ x: 1, y: 0 }, 8), place: { x: -L / 4 - 0.1, y: 0 } })
      if (!res.ok) throw new Error(res.reason)
      log.push(`break ${res.verdict.foul ?? '-'} ${res.verdict.notes.join(',')}`)
      continue
    }
    const mine = r.groups[r.turn]
    const groupBalls = [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15].filter((id) => up(g.world, id))
    const left = mine === null ? groupBalls : groupBalls.filter((id) => groupOf(id) === mine)
    if (r.ballInHand === 'kitchen') {
      // safety from the kitchen: a group ball straight up the table, hard enough for a rail
      const t = left[0]!
      const rest = without(g.world, [0, t])
      const y = [0, 0.2, -0.2, 0.4, -0.4].find(
        (yy) => placementFree(rest, t, { x: 0.3, y: yy }) && placementFree(rest, 0, { x: -0.8, y: yy }) && clearPath(rest, { x: -0.8, y: yy }, { x: 0.3, y: yy }, []),
      )
      if (y === undefined) throw new Error('no safety lane')
      setBall(g.world, t, { x: 0.3, y })
      const res = play(g, { shot: shot({ x: 1, y: 0 }, 3, -0.3), place: { x: -0.8, y } })
      if (!res.ok) throw new Error(res.reason)
      log.push(`safety ${t} ${res.verdict.foul ?? '-'}`)
      continue
    }
    const target = left.length > 0 ? left[0]! : 8
    const res = shootAt(g, target, target === 8 ? { call: 0 } : {})
    log.push(`p${r.turn} ${target} ${res.verdict.foul ?? '-'} ${res.verdict.notes.join(',')}`)
  }
  return { g, log }
}

const dPoint = (t: World['table']) => (c: Vec2): Vec2 | null => {
  if (c.x > 0) return null
  const p = { x: baulkX(t) - 0.1, y: Math.sign(c.y) * 0.15 }
  return inD(t, p) ? p : null
}

function scriptedSnooker(seed: number) {
  const g = newGame('snooker', seed, 0)
  const log: string[] = []
  let checked = 0
  for (let n = 0; n < 200 && g.rules.phase !== 'over'; n++) {
    const r = g.rules as SnookerState
    if (r.phase === 'decision') {
      const o = pickOption(r.options)
      log.push(`decide ${o}`)
      decide(g, o as never)
      continue
    }
    const reds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].filter((id) => up(g.world, id))
    const colours = [16, 17, 18, 19, 20, 21].filter((id) => up(g.world, id))
    let target: number
    let nominate: number | undefined
    if (r.on === 'red') target = reds[0]!
    else if (r.on === 'colour') target = nominate = colours[colours.length - 1]!
    else target = r.on
    const before = [...r.scores] as [number, number]
    const res = shootAt(g, target, nominate === undefined ? {} : { nominate }, r.ballInHand === 'd' ? dPoint(g.world.table) : undefined)
    const after = (res.verdict.state as SnookerState).scores
    const potted = res.events.filter((e) => e.type === 'pocket' && e.a !== 0).map((e) => e.a)
    // the shooter scores exactly the value of the balls he legally potted, nothing on a foul
    const gain = after[r.turn] - before[r.turn]
    expect(gain).toBe(res.verdict.foul === null ? potted.reduce((s, id) => s + VALUE(id), 0) : 0)
    checked++
    log.push(`p${r.turn} ${target} ${res.verdict.foul ?? '-'} +${gain}`)
  }
  return { g, log, checked }
}

describe('newGame', () => {
  it('8-Ball: Rack aus rng(seed), Break mit Ball in Hand in der Kitchen', () => {
    const g = newGame('8ball', 1, 0)
    expect(g.world.balls).toHaveLength(16)
    expect(g.rules).toMatchObject({ kind: '8ball', phase: 'break', ballInHand: 'kitchen', turn: 0 })
    expect(g.shotNo).toBe(0)
    expect(g.before).toBeNull()
    expect(gameHash(newGame('8ball', 1, 0))).toBe(gameHash(g))
    expect(gameHash(newGame('8ball', 2, 0))).not.toBe(gameHash(g))
  })
  it('Snooker: Rack, Ball in Hand im D', () => {
    const g = newGame('snooker', 5, 1)
    expect(g.world.balls).toHaveLength(22)
    expect(g.rules).toMatchObject({ kind: 'snooker', phase: 'play', ballInHand: 'd', turn: 1 })
  })
})

describe('play', () => {
  it('8-Ball-Break ist legal oder bietet Optionen', () => {
    const g = newGame('8ball', 1, 0)
    const L = g.world.table.length
    const frames: number[] = []
    const r = play(g, { shot: shot({ x: 1, y: 0 }, 8), place: { x: -L / 4 - 0.1, y: 0 } }, (t) => frames.push(t))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(['open', 'decision']).toContain(g.rules.phase)
    expect(r.verdict.state).toBe(g.rules)
    expect(g.shotNo).toBe(1)
    expect(g.before).not.toBeNull()
    expect(ballOf(g.before!, 0).p).toEqual({ x: -L / 4 - 0.1, y: 0 }) // before = placed, unstruck
    expect(frames.length).toBeGreaterThan(2)
    expect(frames[0]).toBe(0)
    expect(r.events.some((e) => e.type === 'ball')).toBe(true)
  })

  it('ungültige Platzierung', () => {
    const g = newGame('8ball', 1, 0)
    const L = g.world.table.length
    const h0 = gameHash(g)
    const s = shot({ x: 1, y: 0 }, 2)
    expect(play(g, { shot: s })).toEqual({ ok: false, reason: 'placementRequired' })
    expect(play(g, { shot: s, place: { x: 0, y: 0 } })).toEqual({ ok: false, reason: 'placementInvalid' }) // outside the kitchen
    expect(play(g, { shot: s, place: { x: -L / 4, y: 0 } })).toEqual({ ok: false, reason: 'placementInvalid' }) // on the head string
    expect(play(g, { shot: s, place: { x: -L / 2, y: 0 } })).toEqual({ ok: false, reason: 'placementInvalid' }) // in the cushion
    expect(play(g, { shot: s, place: { x: Number.NaN, y: 0 } })).toEqual({ ok: false, reason: 'placementInvalid' })
    // anywhere: on top of the apex ball
    g.rules = { ...(g.rules as EightState), phase: 'open', ballInHand: 'anywhere' }
    const apex = poolSpots(g.world.table).foot
    expect(play(g, { shot: s, place: apex })).toEqual({ ok: false, reason: 'placementInvalid' })
    // no ball in hand: a placement is refused, not ignored
    g.rules = { ...(g.rules as EightState), ballInHand: 'none' }
    expect(play(g, { shot: s, place: { x: -1, y: 0 } })).toEqual({ ok: false, reason: 'placementInvalid' })
    g.rules = { ...(g.rules as EightState), phase: 'break', ballInHand: 'kitchen' }
    expect(gameHash(g)).toBe(h0)
    expect(g.shotNo).toBe(0)

    const sn = newGame('snooker', 3, 0)
    const t = sn.world.table
    const ss = shot({ x: 1, y: 0 }, 1)
    expect(play(sn, { shot: ss, place: { x: baulkX(t) + 0.05, y: 0 } })).toEqual({ ok: false, reason: 'placementInvalid' }) // outside the D
    expect(play(sn, { shot: ss, place: { x: baulkX(t) - 0.2, y: 0.25 } })).toEqual({ ok: false, reason: 'placementInvalid' }) // behind the D arc
    expect(play(sn, { shot: ss, place: snookerSpots(t)[18]! })).toEqual({ ok: false, reason: 'placementInvalid' }) // on the brown
    expect(play(sn, { shot: ss, place: { x: baulkX(t) - 0.1, y: 0.1 } }).ok).toBe(true)
  })

  it('fehlende Ansage der 8', () => {
    const g = newGame('8ball', 1, 0)
    for (const id of [1, 2, 3, 4, 5, 6, 7]) ballOf(g.world, id).potted = true
    g.rules = { ...(g.rules as EightState), phase: 'groups', groups: ['solids', 'stripes'], ballInHand: 'none', turn: 0 }
    const s = shot({ x: 1, y: 0 }, 2)
    expect(play(g, { shot: s })).toEqual({ ok: false, reason: 'callRequired' })
    expect(play(g, { shot: s, call: 6 })).toEqual({ ok: false, reason: 'callInvalid' })
    expect(play(g, { shot: s, call: -1 })).toEqual({ ok: false, reason: 'callInvalid' })
    expect(play(g, { shot: s, call: 1.5 })).toEqual({ ok: false, reason: 'callInvalid' })
    expect(g.shotNo).toBe(0)
    // the opponent's group is still on the table: no call needed for him
    g.rules = { ...(g.rules as EightState), turn: 1 }
    expect(play(g, { shot: s }).ok).toBe(true)
  })

  it('nach Spielende kein Stoß, offene Entscheidung blockiert', () => {
    const g = newGame('8ball', 1, 0)
    const L = g.world.table.length
    const input = { shot: shot({ x: 1, y: 0 }, 8), place: { x: -L / 4 - 0.1, y: 0 } }
    g.rules = { ...(g.rules as EightState), phase: 'over', winner: 1 }
    expect(play(g, input)).toEqual({ ok: false, reason: 'gameOver' })
    g.rules = { ...(g.rules as EightState), phase: 'decision', winner: null, options: ['acceptTable'] }
    expect(play(g, input)).toEqual({ ok: false, reason: 'decisionPending' })
    const sn = newGame('snooker', 1, 0)
    sn.rules = { ...(sn.rules as SnookerState), phase: 'over', winner: 0 }
    expect(play(sn, { shot: shot({ x: 1, y: 0 }), place: { x: baulkX(sn.world.table) - 0.1, y: 0 } })).toEqual({ ok: false, reason: 'gameOver' })
  })

  it('Spielball gelocht: Gegner platziert ihn mit dem nächsten Stoß', () => {
    const g = newGame('8ball', 1, 0)
    g.rules = { ...(g.rules as EightState), phase: 'groups', groups: ['solids', 'stripes'], ballInHand: 'none' }
    // cue ball straight into the corner pocket (−x, −y), nothing in the way
    const c = g.world.table.pockets[0]!.c
    setBall(g.world, 0, { x: c.x + 0.3, y: c.y + 0.3 })
    const r = play(g, { shot: shot(unit({ x: -1, y: -1 }), 1) })
    expect(r.ok && r.verdict.foul).toBe('cueBallPotted')
    expect(g.rules).toMatchObject({ turn: 1, ballInHand: 'anywhere' })
    expect(ballOf(g.world, 0).potted).toBe(true)
    expect(play(g, { shot: shot({ x: 1, y: 0 }) })).toEqual({ ok: false, reason: 'placementRequired' })
    expect(play(g, { shot: shot({ x: 1, y: 0 }), place: { x: 0, y: 0.4 } }).ok).toBe(true)
    expect(ballOf(g.before!, 0)).toMatchObject({ potted: false, p: { x: 0, y: 0.4 } })
  })

  it('Snooker: ungültige Nominierung → shotInvalid', () => {
    const sn = newGame('snooker', 1, 0)
    const place = { x: baulkX(sn.world.table) - 0.1, y: 0 }
    const h = gameHash(sn)
    expect(play(sn, { shot: shot({ x: 1, y: 0 }), place, nominate: 5 })).toEqual({ ok: false, reason: 'shotInvalid' })
    expect(sn.shotNo).toBe(0)
    expect(gameHash(sn)).toBe(h)
  })
})

/** Snooker game, cue ball in the D at (baulk − 0.1, 0.1), shot towards the baulk cushion: hits nothing (a miss with a clear view). */
function snookerMiss(bih: 'none' | 'd') {
  const g = newGame('snooker', 9, 0)
  const place = { x: baulkX(g.world.table) - 0.1, y: 0.1 }
  if (bih === 'none') {
    setBall(g.world, 0, place)
    g.rules = { ...(g.rules as SnookerState), ballInHand: 'none' }
  }
  const pre = hashWorld(g.world)
  const r = play(g, { shot: shot({ x: -1, y: 0 }, 0.4), ...(bih === 'd' ? { place } : {}) })
  return { g, pre, r, place }
}

describe('decide', () => {
  it('replace stellt die Lage wieder her', () => {
    const { g, pre, r } = snookerMiss('none')
    expect(r.ok && r.verdict.foul).toBe('noBallHit')
    expect(g.rules).toMatchObject({ phase: 'decision', turn: 1 })
    expect((g.rules as SnookerState).options).toContain('replace')
    expect(hashWorld(g.world)).not.toBe(pre)
    decide(g, 'replace')
    expect(hashWorld(g.world)).toBe(pre)
    expect(g.rules).toMatchObject({ phase: 'play', turn: 0, ballInHand: 'none', on: 'red' })
    expect(play(g, { shot: shot({ x: 1, y: 0 }, 1) }).ok).toBe(true)
  })

  it('replace nach einem Miss aus dem D: Ball in Hand im D, Spielball neu platzieren', () => {
    const { g, r, place } = snookerMiss('d')
    expect(r.ok).toBe(true)
    const before = g.before!
    decide(g, 'replace')
    expect(g.rules).toMatchObject({ phase: 'play', turn: 0, ballInHand: 'd' })
    expect(ballOf(g.world, 0).potted).toBe(true)
    for (const b of g.world.balls) if (b.id !== 0) expect(b).toEqual(ballOf(before, b.id))
    expect(play(g, { shot: shot({ x: 1, y: 0 }, 1) })).toEqual({ ok: false, reason: 'placementRequired' })
    expect(play(g, { shot: shot({ x: 1, y: 0 }, 1), place }).ok).toBe(true)
  })

  it('playOn / putBack ändern die Welt nicht', () => {
    for (const o of ['playOn', 'putBack'] as const) {
      const { g } = snookerMiss('none')
      const h = hashWorld(g.world)
      decide(g, o)
      expect(hashWorld(g.world)).toBe(h)
      expect(g.rules.phase).toBe('play')
    }
  })

  it('nicht angebotene Option wird abgelehnt', () => {
    const { g } = snookerMiss('none')
    const h = gameHash(g)
    expect(decide(g, 'reRack')).toEqual({ ok: false, reason: 'decisionInvalid' }) // an eight-ball option in a snooker game
    expect(gameHash(g)).toBe(h)
    expect(decide(newGame('8ball', 1, 0), 'reRack')).toEqual({ ok: false, reason: 'noDecision' })
  })

  it('reRack legt deterministisch neu auf, spotEightAndShoot setzt die 8', () => {
    const mk = () => {
      const g = newGame('8ball', 4, 0)
      for (const id of [3, 8, 11]) ballOf(g.world, id).potted = true
      g.shotNo = 1
      g.rules = { ...(g.rules as EightState), phase: 'decision', ballInHand: 'none', options: ['spotEightAndShoot', 'reRack'] }
      return g
    }
    const a = mk()
    decide(a, 'reRack')
    expect(a.rules).toMatchObject({ phase: 'break', ballInHand: 'kitchen' })
    expect(a.world.balls.every((b) => !b.potted)).toBe(true)
    const b = mk()
    decide(b, 'reRack')
    expect(gameHash(b)).toBe(gameHash(a))
    expect(hashWorld(a.world)).not.toBe(hashWorld(newGame('8ball', 4, 0).world)) // a fresh rng, not the opening rack

    const c = mk()
    decide(c, 'spotEightAndShoot')
    // the apex ball sits on the foot spot: the 8 goes behind it on the long axis
    const expected = respotOnAxis(mk().world, 8, poolSpots(c.world.table).foot)
    expect(expected.x).toBeGreaterThan(poolSpots(c.world.table).foot.x)
    expect(ballOf(c.world, 8)).toMatchObject({ potted: false, p: expected })
    expect(ballOf(c.world, 3).potted).toBe(true)
    expect(c.rules.phase).toBe('open')
  })
})

describe('gameHash', () => {
  it('Welt + Regelzustand, unabhängig von der Schlüsselreihenfolge', () => {
    const g = newGame('snooker', 1, 0)
    const h = gameHash(g)
    expect(h.startsWith(hashWorld(g.world) + '|')).toBe(true)
    const r = g.rules as SnookerState
    g.rules = Object.fromEntries(Object.entries(r).reverse()) as SnookerState
    expect(gameHash(g)).toBe(h)
    g.rules = { ...r, scores: [1, 0] }
    expect(gameHash(g)).not.toBe(h)
  })
})

describe('geskriptete Partien', () => {
  it('geskriptete Partie 8-Ball', () => {
    const a = scriptedEight(1)
    expect(a.g.rules.phase).toBe('over')
    expect(a.g.rules.winner).toBe(1) // p0 breaks without a pot, p1 clears the solids and the 8
    expect(a.log[0]).toBe('break - legalBreak')
    expect(a.log[a.log.length - 1]).toBe('p1 8 - won')
    const b = scriptedEight(1)
    expect(b.log).toEqual(a.log)
    expect(gameHash(b.g)).toBe(gameHash(a.g))
  })

  it('geskriptete Partie Snooker', () => {
    const a = scriptedSnooker(2)
    const r = a.g.rules as SnookerState
    expect(r.phase).toBe('over')
    expect(r.winner).toBe(0)
    expect(a.checked).toBeGreaterThan(30)
    expect(r.scores).toEqual([147, 0]) // 15 × (red + black) + 2 + 3 + 4 + 5 + 6 + 7
    const b = scriptedSnooker(2)
    expect(gameHash(b.g)).toBe(gameHash(a.g))
  })
})

describe('Fix-Welle Schritt 3: nicht vertrauenswürdige Eingaben', () => {
  const snap = (g: Game) => ({ h: gameHash(g), n: g.shotNo })

  it('play: ungültiger Stoß → shotInvalid, Spiel unverändert', () => {
    const g = newGame('snooker', 5, 0)
    const place = { x: baulkX(g.world.table) - 0.1, y: 0 }
    const s0 = snap(g)
    const ok = shot({ x: 1, y: 0 })
    const bad: unknown[] = [
      null,
      undefined,
      42,
      {},
      { place },
      { shot: null, place },
      { shot: { ...ok, dir: null }, place },
      { shot: { ...ok, dir: { x: 0, y: 0 } }, place },
      { shot: { ...ok, dir: { x: Number.NaN, y: 1 } }, place },
      { shot: { ...ok, dir: { x: Infinity, y: 1 } }, place },
      { shot: { ...ok, dir: { x: 1e200, y: 1e200 } }, place },
      { shot: { ...ok, power: Infinity }, place },
      { shot: { ...ok, power: '2' }, place },
      { shot: { ...ok, a: Number.NaN }, place },
      { shot: { ...ok, b: undefined }, place },
      { shot: { ...ok, elev: -Infinity }, place },
      { shot: ok, place, nominate: 5 },
      { shot: ok, place, nominate: 16.5 },
      { shot: ok, place, nominate: '21' },
      { shot: ok, place, nominate: Number.NaN },
      { shot: ok, place, call: 1 }, // a pocket call has no meaning in snooker
    ]
    for (const input of bad) {
      expect(play(g, input as PlayInput)).toEqual({ ok: false, reason: 'shotInvalid' })
      expect(snap(g)).toEqual(s0)
    }
    const e = newGame('8ball', 5, 0)
    const e0 = snap(e)
    const L = e.world.table.length
    expect(play(e, { shot: ok, place: { x: -L / 4 - 0.1, y: 0 }, nominate: 21 })).toEqual({ ok: false, reason: 'shotInvalid' })
    expect(snap(e)).toEqual(e0)
    // a valid shot still goes through
    expect(play(g, { shot: ok, place, nominate: 21 }).ok).toBe(true)
  })

  it('play: Ansage außerhalb des Bereichs → callInvalid, fehlende Ansage → callRequired, Spiel unverändert', () => {
    const g = newGame('8ball', 1, 0)
    for (const id of [1, 2, 3, 4, 5, 6, 7]) ballOf(g.world, id).potted = true
    g.rules = { ...(g.rules as EightState), phase: 'groups', groups: ['solids', 'stripes'], ballInHand: 'none', turn: 0 }
    const s0 = snap(g)
    const s = shot({ x: 1, y: 0 }, 2)
    expect(play(g, { shot: s })).toEqual({ ok: false, reason: 'callRequired' })
    expect(snap(g)).toEqual(s0)
    for (const call of [6, -1, 1.5, Number.NaN, Infinity, '2', null]) {
      expect(play(g, { shot: s, call } as unknown as PlayInput)).toEqual({ ok: false, reason: 'callInvalid' })
      expect(snap(g)).toEqual(s0)
    }
    // an invalid call is refused even when no call is needed
    g.rules = { ...(g.rules as EightState), turn: 1 }
    const s1 = snap(g)
    expect(play(g, { shot: s, call: 9 })).toEqual({ ok: false, reason: 'callInvalid' })
    expect(snap(g)).toEqual(s1)
  })

  it('decide: keine Entscheidung offen → noDecision, nicht angeboten / Unsinn → decisionInvalid, Spiel unverändert', () => {
    const fresh = newGame('8ball', 1, 0)
    const f0 = snap(fresh)
    expect(decide(fresh, 'reRack')).toEqual({ ok: false, reason: 'noDecision' })
    expect(snap(fresh)).toEqual(f0)
    const { g } = snookerMiss('none')
    const s0 = snap(g)
    const offered = (g.rules as SnookerState).options
    const notOffered = (['playOn', 'putBack', 'replace', 'freeBall'] as const).filter((o) => !offered.includes(o))
    for (const o of ['reRack', ...notOffered, 'nonsense', '', null, undefined, 3, {}]) {
      expect(decide(g, o as never)).toEqual({ ok: false, reason: 'decisionInvalid' })
      expect(snap(g)).toEqual(s0)
    }
    expect(decide(g, 'playOn')).toEqual({ ok: true })
    expect(g.rules.phase).toBe('play')
    // 8-ball: an eight-ball option that is not offered
    const e = newGame('8ball', 1, 0)
    e.rules = { ...(e.rules as EightState), phase: 'decision', ballInHand: 'none', options: ['acceptTable', 'bihKitchen'] }
    const e0 = snap(e)
    for (const o of ['reRack', 'spotEightAndShoot', 'playOn', 'hasOwnProperty']) {
      expect(decide(e, o as never)).toEqual({ ok: false, reason: 'decisionInvalid' })
      expect(snap(e)).toEqual(e0)
    }
    expect(decide(e, 'bihKitchen')).toEqual({ ok: true })
    expect(ballOf(e.world, 0).potted).toBe(true)
  })

  it('decide: Invariantenverletzung wirft, bevor das Spiel verändert wird', () => {
    const g = newGame('snooker', 1, 0)
    ballOf(g.world, 0).potted = true
    g.rules = { ...(g.rules as SnookerState), phase: 'decision', ballInHand: 'none', options: ['playOn'] }
    const s0 = snap(g)
    expect(() => decide(g, 'playOn')).toThrow()
    expect(snap(g)).toEqual(s0)
    expect(g.rules.phase).toBe('decision')
  })
})

describe('Fix-Welle Schritt 3: gameHash', () => {
  it('enthält shotNo und seed', () => {
    const g = newGame('snooker', 1, 0)
    const h = gameHash(g)
    g.shotNo = 1
    expect(gameHash(g)).not.toBe(h)
    g.shotNo = 0
    expect(gameHash(g)).toBe(h)
    g.seed = 2
    expect(gameHash(g)).not.toBe(h)
  })
  it('Schlüssel mit undefined zählen nicht (wie JSON)', () => {
    const g = newGame('8ball', 1, 0)
    const h = gameHash(g)
    g.rules = { ...(g.rules as EightState), extra: undefined } as unknown as EightState
    expect(gameHash(g)).toBe(h)
  })
})

describe('Fix-Welle Schritt 3: Helfer', () => {
  it('needsCall: Gruppe abgeräumt oder offener Tisch ohne Gruppenkugeln; nicht beim Break / Snooker', () => {
    const g = newGame('8ball', 1, 0)
    expect(needsCall(g)).toBe(false) // break
    g.rules = { ...(g.rules as EightState), phase: 'open', ballInHand: 'none' }
    expect(needsCall(g)).toBe(false)
    for (const id of [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15]) ballOf(g.world, id).potted = true
    expect(needsCall(g)).toBe(true)
    const h = gameHash(g)
    expect(play(g, { shot: shot({ x: 1, y: 0 }, 2) })).toEqual({ ok: false, reason: 'callRequired' })
    expect(gameHash(g)).toBe(h)
    expect(needsCall(newGame('snooker', 1, 0))).toBe(false)
  })
  it('needsNomination: Farbe on oder Free Ball', () => {
    const r = newGame('snooker', 1, 0).rules as SnookerState
    expect(needsNomination(r)).toBe(false)
    expect(needsNomination({ ...r, on: 'colour' })).toBe(true)
    expect(needsNomination({ ...r, freeBall: true })).toBe(true)
    expect(needsNomination({ ...r, on: 16 })).toBe(false)
    expect(needsNomination(newGame('8ball', 1, 0).rules)).toBe(false)
  })
})

describe('Regelvariante 8-Ball (Kneipe)', () => {
  const brk = (g: Game) => {
    const L = g.world.table.length
    return play(g, { shot: { dir: { x: 1, y: -0.021 }, power: 8, a: 0, b: 0, elev: 0.087 }, place: { x: -L / 4 - 0.1, y: 0.1 } })
  }
  it('WPA ohne und mit expliziter Option: identischer Hash (kein neues Feld)', () => {
    const a = newGame('8ball', 5, 0)
    const b = newGame('8ball', 5, 0, { eightRules: 'wpa' })
    expect(gameHash(b)).toBe(gameHash(a))
    expect(gameHash(a)).not.toContain('variant')
  })
  it('Kneipe steht im Regelzustand und im Hash; Snooker ignoriert die Option', () => {
    const p = newGame('8ball', 5, 0, { eightRules: 'pub' })
    expect((p.rules as EightState).variant).toBe('pub')
    expect(gameHash(p)).not.toBe(gameHash(newGame('8ball', 5, 0)))
    expect(gameHash(newGame('snooker', 5, 0, { eightRules: 'pub' }))).toBe(gameHash(newGame('snooker', 5, 0)))
  })
  it('derselbe Break: WPA lässt den Tisch offen, Kneipe gibt die Halben (Gruppe aus dem Break)', () => {
    const w = newGame('8ball', 1, 0)
    const rw = brk(w)
    if (!rw.ok) throw new Error(rw.reason)
    expect(w.rules).toMatchObject({ phase: 'open', groups: [null, null], turn: 0 })
    const p = newGame('8ball', 1, 0, { eightRules: 'pub' })
    const rp = brk(p)
    if (!rp.ok) throw new Error(rp.reason)
    expect(rp.verdict.notes).toContain('groupAssigned')
    expect(p.rules).toMatchObject({ phase: 'groups', groups: ['stripes', 'solids'], turn: 0, variant: 'pub' })
    expect(hashWorld(p.world)).toBe(hashWorld(w.world))
  })
})
