import { describe, expect, it } from 'vitest'
import { ACHIEVEMENTS, GROUPS, reached } from '../../client/src/achievements/defs.ts'
import { cleanStats, emptyStats, mergeStats, STAT_KEYS, strokeShape, type Stats } from '../../client/src/achievements/stats.ts'
import { applyStroke, newSeatFrame, type StrokeInfo } from '../../client/src/achievements/track.ts'
import { award, cleanProfiles, mergeProfile, newProfile, ProfileStore, PROFILES_KEY } from '../../client/src/achievements/profiles.ts'
import { Achiever } from '../../client/src/achievements/index.ts'
import { ANIM_KINDS, animOf, medalSvg, ribbonOf, tierOf, TIERS } from '../../client/src/ui/ach-badge.ts'
import { newGame, type EightState, type SnookerState } from '../../shared/game/index.ts'
import type { SimEvent } from '../../shared/sim/index.ts'

const eight = (o: Partial<EightState> = {}): EightState => ({ ...(newGame('8ball', 1, 0).rules as EightState), ...o })
const snooker = (o: Partial<SnookerState> = {}): SnookerState => ({ ...(newGame('snooker', 1, 0).rules as SnookerState), ...o })
const shape = (potted: number[] = [], o: Partial<ReturnType<typeof strokeShape>> = {}) => ({ potted, bank: false, combo: false, kick: false, jump: false, firstDist: 0.5, ...o })
const shot = { power: 3, a: 0, b: 0, elev: 0.087 }
const info = (o: Partial<StrokeInfo>): StrokeInfo => ({ mode: 'match', before: eight({ phase: 'open' }), after: eight({ phase: 'open' }), shooter: 0, foul: false, shape: shape(), shot, hour: 14, ...o })

class Mem implements Storage {
  m = new Map<string, string>()
  get length() {
    return this.m.size
  }
  clear() {
    this.m.clear()
  }
  getItem(k: string) {
    return this.m.get(k) ?? null
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null
  }
  removeItem(k: string) {
    this.m.delete(k)
  }
  setItem(k: string, v: string) {
    this.m.set(k, v)
  }
}

describe('achievement list', () => {
  it('has exactly 100, unique keys, both languages, a known group and counter, goal ≥ 1', () => {
    expect(ACHIEVEMENTS.length).toBe(100)
    expect(new Set(ACHIEVEMENTS.map((a) => a.key)).size).toBe(100)
    for (const a of ACHIEVEMENTS) {
      expect(GROUPS).toContain(a.group)
      expect(STAT_KEYS).toContain(a.stat)
      expect(a.goal).toBeGreaterThanOrEqual(1)
      for (const l of ['de', 'en'] as const) for (const s of a[l]) expect(s.trim().length).toBeGreaterThan(0)
    }
    for (const g of GROUPS) expect(ACHIEVEMENTS.some((a) => a.group === g)).toBe(true)
  })
  it('reached = every achievement whose counter meets its goal', () => {
    const s = emptyStats()
    expect(reached(s)).toEqual([])
    s.pots = 10
    expect(reached(s)).toEqual(expect.arrayContaining(['firstPot', 'pots10']))
    expect(reached(s)).not.toContain('pots50')
  })
})

describe('stats', () => {
  it('cleanStats keeps whole numbers ≥ 0, drops the rest', () => {
    const s = cleanStats({ pots: 3.7, wins: -1, frames: 'x', strokes: Infinity, foo: 5 })
    expect(s.pots).toBe(3)
    expect(s.wins).toBe(0)
    expect(s.frames).toBe(0)
    expect(s.strokes).toBe(0)
    expect('foo' in s).toBe(false)
  })
  it('mergeStats takes the larger value per field', () => {
    const a = { ...emptyStats(), pots: 5, wins: 1 }
    const b = { ...emptyStats(), pots: 2, wins: 4 }
    expect(mergeStats(a, b)).toMatchObject({ pots: 5, wins: 4 })
  })
})

describe('stroke shape', () => {
  const ev = (type: SimEvent['type'], a: number, b?: number, more: Partial<SimEvent> = {}): SimEvent => ({ t: 0, type, a, ...(b !== undefined ? { b } : {}), speed: 1, ...more })
  const pos = (id: number) => (id === 1 ? { x: 1, y: 0 } : null)
  it('a plain pot: no bank, no combo, no kick; the first ball\'s distance', () => {
    const s = strokeShape([ev('ball', 0, 1), ev('pocket', 1, undefined, { pocket: 0 })], 'pool', { x: -1, y: 0 }, pos)
    expect(s).toMatchObject({ potted: [1], bank: false, combo: false, kick: false, jump: false })
    expect(s.firstDist).toBeCloseTo(2)
  })
  it('a bank: the potted ball touched a cushion (not a jaw) after it was hit', () => {
    expect(strokeShape([ev('ball', 0, 1), ev('cushion', 1, undefined, { seg: 0 }), ev('pocket', 1)], 'pool', { x: 0, y: 0 }, pos).bank).toBe(true)
  })
  it('a combination: the potted ball was hit only by another object ball', () => {
    expect(strokeShape([ev('ball', 0, 1), ev('ball', 1, 2), ev('pocket', 2)], 'pool', { x: 0, y: 0 }, pos).combo).toBe(true)
    expect(strokeShape([ev('ball', 0, 1), ev('ball', 1, 2), ev('pocket', 1)], 'pool', { x: 0, y: 0 }, pos).combo).toBe(false)
  })
  it('a kick and a jump: the cue ball off a cushion / in the air before its first ball', () => {
    expect(strokeShape([ev('cushion', 0, undefined, { seg: 0 }), ev('ball', 0, 1), ev('pocket', 1)], 'pool', { x: 0, y: 0 }, pos).kick).toBe(true)
    expect(strokeShape([ev('ball', 0, 1), ev('cushion', 0, undefined, { seg: 0 })], 'pool', { x: 0, y: 0 }, pos).kick).toBe(false)
    expect(strokeShape([ev('land', 0), ev('ball', 0, 1)], 'pool', { x: 0, y: 0 }, pos).jump).toBe(true)
  })
})

describe('applyStroke', () => {
  it('counts the shooter\'s legal pots, not a foul\'s, not the other seat\'s', () => {
    const s = emptyStats()
    const f = newSeatFrame()
    applyStroke(s, f, 0, info({ shape: shape([3, 5]) }))
    expect(s).toMatchObject({ strokes: 1, pots: 2, multi2: 1, multi3: 0 })
    applyStroke(s, f, 0, info({ shape: shape([4]), foul: true }))
    expect(s).toMatchObject({ strokes: 2, pots: 2, fouls: 1, cleanStreak: 0, bestCleanStreak: 1 })
    const o = emptyStats()
    applyStroke(o, newSeatFrame(), 1, info({ shape: shape([3]) }))
    expect(o.strokes).toBe(0)
    expect(o.pots).toBe(0)
  })
  it('technique counters only on a legal pot', () => {
    const s = emptyStats()
    applyStroke(s, newSeatFrame(), 0, info({ shape: shape([2], { bank: true, combo: true, kick: true, jump: true, firstDist: 1.8 }), shot: { power: 7.8, a: 0.4, b: -0.5, elev: 0.7 } }))
    expect(s).toMatchObject({ banks: 1, combos: 1, kicks: 1, jumps: 1, longPots: 1, powerPots: 1, masses: 1, draws: 1 })
    const z = emptyStats()
    applyStroke(z, newSeatFrame(), 0, info({ shape: shape([], { bank: true }) }))
    expect(z.banks).toBe(0)
  })
  it('8-ball: break pots, the visit, the win with the 8 from the break (break and run, clearance)', () => {
    const s = emptyStats()
    const f = newSeatFrame()
    applyStroke(s, f, 0, info({ before: eight({ phase: 'break' }), after: eight({ phase: 'open', turn: 0 }), shape: shape([2, 9]) }))
    expect(s.bestBreakPots).toBe(2)
    for (const id of [1, 3, 4, 5, 6, 7]) applyStroke(s, f, 0, info({ after: eight({ phase: 'groups', turn: 0 }), shape: shape([id]) }))
    applyStroke(s, f, 0, info({ before: eight({ phase: 'groups', turn: 0 }), after: eight({ phase: 'over', winner: 0, turn: 0 }), shape: shape([8]) }))
    expect(s).toMatchObject({ frames: 1, wins: 1, poolWins: 1, eightWins: 1, breakAndRun: 1, clearances: 1, bestPoolVisit: 9, noFoulWins: 1, bestWinStreak: 1 })
  })
  it('the turn passing ends the visit and the run from the break', () => {
    const s = emptyStats()
    const f = newSeatFrame()
    applyStroke(s, f, 0, info({ before: eight({ phase: 'break' }), after: eight({ turn: 1 }), shape: shape([]) }))
    applyStroke(s, f, 0, info({ shooter: 1, before: eight({ turn: 1 }), after: eight({ turn: 0 }) }))
    applyStroke(s, f, 0, info({ before: eight({ phase: 'groups', turn: 0 }), after: eight({ phase: 'over', winner: 0, turn: 0 }), shape: shape([8]) }))
    expect(s.breakAndRun).toBe(0)
    expect(s.clearances).toBe(0)
  })
  it('the losing seat: a frame, no win, the streak broken', () => {
    const s = { ...emptyStats(), winStreak: 3, bestWinStreak: 3 }
    applyStroke(s, newSeatFrame(), 1, info({ before: eight({ phase: 'groups' }), after: eight({ phase: 'over', winner: 0 }), shape: shape([8]) }))
    expect(s).toMatchObject({ frames: 1, wins: 0, winStreak: 0, bestWinStreak: 3 })
  })
  it('snooker: reds, colours, blacks, the break and a century crossing once', () => {
    const s = emptyStats()
    const f = newSeatFrame()
    applyStroke(s, f, 0, info({ before: snooker({ turn: 0, breakPoints: 92 }), after: snooker({ turn: 0, breakPoints: 100 }), shape: shape([21]) }))
    expect(s).toMatchObject({ colours: 1, blacks: 1, bestSnookerBreak: 100, centuries: 1 })
    applyStroke(s, f, 0, info({ before: snooker({ turn: 0, breakPoints: 100 }), after: snooker({ turn: 0, breakPoints: 101 }), shape: shape([4]) }))
    expect(s).toMatchObject({ reds: 1, centuries: 1, bestSnookerBreak: 101 })
  })
  it('snooker: winning by 50 counts a big win', () => {
    const s = emptyStats()
    applyStroke(s, newSeatFrame(), 0, info({ before: snooker({ turn: 0 }), after: snooker({ phase: 'over', winner: 0, scores: [80, 20] }), shape: shape([21]) }))
    expect(s).toMatchObject({ snookerWins: 1, bigWins: 1 })
  })
  it('against the computer: the win at its level, the clean pro win', () => {
    const s = emptyStats()
    applyStroke(s, newSeatFrame(), 0, info({ mode: 'ai', ai: { player: 1, level: 3 }, before: eight({ phase: 'groups' }), after: eight({ phase: 'over', winner: 0 }), shape: shape([8]) }))
    expect(s).toMatchObject({ aiWin3: 1, aiWins: 1, aiCleanWin3: 1, aiWin2: 0 })
  })
  it('online: frames and wins', () => {
    const s = emptyStats()
    applyStroke(s, newSeatFrame(), 0, info({ mode: 'online', before: eight({ phase: 'groups' }), after: eight({ phase: 'over', winner: 0 }), shape: shape([8]) }))
    expect(s).toMatchObject({ onlineFrames: 1, onlineWins: 1 })
  })
  it('training counts only the training counters', () => {
    const s = emptyStats()
    applyStroke(s, newSeatFrame(), 0, info({ mode: 'training', shape: shape([1, 2]) }))
    expect(s).toMatchObject({ trainingStrokes: 1, trainingPots: 2, strokes: 0, pots: 0 })
  })
  it('a stroke after midnight is a night owl', () => {
    const s = emptyStats()
    applyStroke(s, newSeatFrame(), 0, info({ hour: 1 }))
    expect(s.nightOwl).toBe(1)
  })
})

describe('profiles', () => {
  const at = (iso: string) => new Date(iso)
  it('award marks the reached achievements once, with the date', () => {
    const p = newProfile('Ana', at('2026-12-01T10:00:00Z'))
    p.stats.pots = 1
    expect(award(p, at('2026-12-01T10:00:00Z'))).toContain('firstPot')
    expect(award(p, at('2026-12-02T10:00:00Z'))).toEqual([])
    expect(p.unlocked.firstPot).toBe('2026-12-01T10:00:00.000Z')
  })
  it('merge: counters max, unlocks union with the earlier date, the newer name', () => {
    const a = newProfile('ana', at('2026-01-01T00:00:00Z'))
    const b = newProfile('Ana', at('2026-02-01T00:00:00Z'))
    a.stats.pots = 9
    b.stats.wins = 2
    a.unlocked = { firstPot: '2026-03-01T00:00:00.000Z' }
    b.unlocked = { firstPot: '2026-02-01T00:00:00.000Z', firstWin: '2026-02-02T00:00:00.000Z' }
    b.updated = a.updated + 1
    const m = mergeProfile(a, b)
    expect(m.name).toBe('Ana')
    expect(m.stats).toMatchObject({ pots: 9, wins: 2 })
    expect(m.unlocked).toEqual({ firstPot: '2026-02-01T00:00:00.000Z', firstWin: '2026-02-02T00:00:00.000Z' })
    expect(mergeProfile(b, a)).toEqual(m)
  })
  it('cleanProfiles drops bad entries and unknown achievements, merges same names', () => {
    const l = cleanProfiles([{ name: '  Bo ' , unlocked: { firstPot: '2026-01-01T00:00:00Z', nope: '2026-01-01T00:00:00Z' } }, { name: '' }, 7, { name: 'bo', stats: { pots: 4 } }])
    expect(l.length).toBe(1)
    expect(l[0]!.name).toBe('Bo')
    expect(Object.keys(l[0]!.unlocked)).toEqual(['firstPot'])
    expect(l[0]!.stats.pots).toBe(4)
  })
  it('the store keeps profiles across a reload, creates, renames and deletes', () => {
    const mem = new Mem()
    const st = new ProfileStore(mem)
    expect(st.create('  ')).toBeNull()
    const created = st.create('  Ada  ')
    expect(created?.name).toBe('Ada')
    expect(st.create('ada')).toBeNull()
    let calls = 0
    const unsub = st.onChange(() => calls++)
    st.get('Ana', new Date()).stats.pots = 3
    st.save()
    expect(calls).toBe(1)
    unsub()
    st.save()
    expect(calls).toBe(1)
    const again = new ProfileStore(mem)
    expect(again.find('ana')?.stats.pots).toBe(3)
    expect(again.find('ada')?.name).toBe('Ada')
    expect(again.rename('Ana', 'Anna')).toBe(true)
    again.remove('Anna')
    again.remove('Ada')
    expect(new ProfileStore(mem).list).toEqual([])
    mem.setItem(PROFILES_KEY, '{broken')
    expect(new ProfileStore(mem).list).toEqual([])
  })
})

describe('Achiever', () => {
  it('feeds both seats, tells the unlocks once', () => {
    const st = new ProfileStore(new Mem())
    const ach = new Achiever(st, () => new Date('2026-12-01T12:00:00Z'))
    const seen: string[] = []
    ach.onUnlock((u) => seen.push(...u.map((x) => `${x.profile}:${x.key}`)))
    const base = { input: { shot: { dir: { x: 1, y: 0 }, ...shot } }, cueStart: { x: 0, y: 0 }, posOf: () => null, foul: false }
    const ev: SimEvent[] = [{ t: 0, type: 'ball', a: 0, b: 1, speed: 1 }, { t: 1, type: 'pocket', a: 1, pocket: 0, speed: 1 }]
    ach.stroke({ ...base, before: eight({ phase: 'open', turn: 0 }), after: eight({ phase: 'open', turn: 0 }), events: ev }, 'match', ['Ana', 'Bo'], null)
    expect(seen).toEqual(expect.arrayContaining(['Ana:firstStroke', 'Ana:firstPot']))
    expect(seen.some((s) => s.startsWith('Bo:'))).toBe(false)
    const n = seen.length
    ach.stroke({ ...base, before: eight({ phase: 'open', turn: 0 }), after: eight({ phase: 'open', turn: 0 }), events: ev }, 'match', ['Ana', 'Bo'], null)
    expect(seen.length).toBe(n)
    expect(st.find('Ana')!.stats.pots).toBe(2)
    expect(st.find('Bo')).not.toBeNull()
  })
  it('a frame end starts the frame state afresh: a foul in frame 1 does not spoil a clean win in frame 2', () => {
    const st = new ProfileStore(new Mem())
    const ach = new Achiever(st)
    const base = { input: { shot: { dir: { x: 1, y: 0 }, ...shot } }, cueStart: { x: 0, y: 0 }, posOf: () => null }
    const potEight: SimEvent[] = [{ t: 0, type: 'ball', a: 0, b: 8, speed: 1 }, { t: 1, type: 'pocket', a: 8, pocket: 0, speed: 1 }]
    ach.stroke({ ...base, foul: true, before: eight({ phase: 'groups', turn: 0 }), after: eight({ phase: 'groups', turn: 1 }), events: [] }, 'match', ['Ana', 'Bo'], null)
    ach.stroke({ ...base, foul: false, before: eight({ phase: 'groups', turn: 1 }), after: eight({ phase: 'over', winner: 1, turn: 1 }), events: potEight }, 'match', ['Ana', 'Bo'], null)
    ach.stroke({ ...base, foul: false, before: eight({ phase: 'groups', turn: 0 }), after: eight({ phase: 'over', winner: 0, turn: 0 }), events: potEight }, 'match', ['Ana', 'Bo'], null)
    expect(st.find('Ana')!.stats.noFoulWins).toBe(1)
  })
  it('a camera counts once per mode', () => {
    const st = new ProfileStore(new Mem())
    const ach = new Achiever(st)
    ach.camera(['Ana', null], 'top')
    ach.camera(['Ana', null], 'top')
    ach.camera(['Ana', null], 'tv')
    expect(st.find('Ana')!.stats.cameras).toBe(2)
  })
  it('flags frameEnd unlocks separately from mid-game unlocks', () => {
    const st = new ProfileStore(new Mem())
    const ach = new Achiever(st, () => new Date('2026-12-01T12:00:00Z'))
    const log: { frameEnd: boolean; keys: string[] }[] = []
    ach.onUnlock((u, meta) => log.push({ frameEnd: meta.frameEnd, keys: u.map((x) => x.key) }))
    const base = { input: { shot: { dir: { x: 1, y: 0 }, ...shot } }, cueStart: { x: 0, y: 0 }, posOf: () => null, foul: false }
    const potOne: SimEvent[] = [{ t: 0, type: 'ball', a: 0, b: 1, speed: 1 }, { t: 1, type: 'pocket', a: 1, pocket: 0, speed: 1 }]
    const potEight: SimEvent[] = [{ t: 0, type: 'ball', a: 0, b: 8, speed: 1 }, { t: 1, type: 'pocket', a: 8, pocket: 0, speed: 1 }]
    ach.stroke({ ...base, before: eight({ phase: 'open', turn: 0 }), after: eight({ phase: 'open', turn: 0 }), events: potOne }, 'match', ['Ana', null], null)
    ach.stroke({ ...base, before: eight({ phase: 'groups', turn: 0 }), after: eight({ phase: 'over', winner: 0, turn: 0 }), events: potEight }, 'match', ['Ana', null], null)
    expect(log).toHaveLength(2)
    expect(log[0]!.frameEnd).toBe(false)
    expect(log[0]!.keys).toContain('firstPot')
    expect(log[1]!.frameEnd).toBe(true)
    expect(log[1]!.keys).toEqual(expect.arrayContaining(['firstFrame', 'firstWin', 'firstPoolWin']))
  })
})

describe('achievement medals & animations', () => {
  it('every achievement has a valid tier, thematic animation, and unlocked/locked SVG', () => {
    for (const a of ACHIEVEMENTS) {
      expect(TIERS).toContain(tierOf(a))
      expect(ANIM_KINDS).toContain(animOf(a))
      const on = medalSvg(a)
      const off = medalSvg(a, { locked: true })
      expect(on.startsWith('<svg ')).toBe(true)
      expect(on.endsWith('</svg>')).toBe(true)
      expect(off).toContain('tier-locked')
    }
  })
  it('generates unique gradient IDs across multiple medal instances', () => {
    const a = ACHIEVEMENTS.find((x) => x.key === 'maximum')!
    const s1 = medalSvg(a)
    const s2 = medalSvg(a)
    const id1 = s1.match(/id="(ar-[^"]+)"/)?.[1]
    const id2 = s2.match(/id="(ar-[^"]+)"/)?.[1]
    expect(id1).toBeTruthy()
    expect(id2).toBeTruthy()
    expect(id1).not.toBe(id2)
    expect(tierOf(a)).toBe('legend')
    expect(animOf(a)).toBe('century')
    expect(ribbonOf(a)).toBeNull()
  })
  it('formats count ribbons cleanly and omits them for number emblems', () => {
    expect(ribbonOf(ACHIEVEMENTS.find((x) => x.key === 'pots100')!)).toBe('100')
    expect(ribbonOf(ACHIEVEMENTS.find((x) => x.key === 'pots2500')!)).toBe('2,5K')
    expect(ribbonOf(ACHIEVEMENTS.find((x) => x.key === 'break50')!)).toBeNull()
    expect(ribbonOf(ACHIEVEMENTS.find((x) => x.key === 'firstPot')!)).toBeNull()
  })
})

// keep the Stats type in use (the counters are a closed set)
const _s: Stats = emptyStats()
void _s
