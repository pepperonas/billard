import { describe, expect, it } from 'vitest'
import { ACHIEVEMENTS } from '../../client/src/achievements/defs.ts'
import { emptyStats, STAT_KEYS, type Stats } from '../../client/src/achievements/stats.ts'
import { cleanHistory, cleanRow, DUEL, HISTORY_MAX, mergeHistory, ONLINE, readRow, type GameRow } from '../../client/src/achievements/history.ts'
import { cleanProfile, mergeProfile, newProfile, ProfileStore, type Profile } from '../../client/src/achievements/profiles.ts'
import { overview, record, spanParts, trend, TREND_SPAN } from '../../client/src/achievements/overview.ts'
import { Account, syncParts, SYNC_BYTES } from '../../client/src/achievements/account.ts'
import { Achiever, FRAME_KEY, IDLE_MAX } from '../../client/src/achievements/index.ts'
import { duration, percent } from '../../client/src/ui/stats.ts'
import { setLang } from '../../client/src/i18n.ts'
import { newGame, type EightState } from '../../shared/game/index.ts'
import type { SimEvent } from '../../shared/sim/index.ts'

class Mem {
  m = new Map<string, string>()
  length = 0
  clear() { this.m.clear() }
  key() { return null }
  getItem(k: string) { return this.m.get(k) ?? null }
  setItem(k: string, v: string) { this.m.set(k, v) }
  removeItem(k: string) { this.m.delete(k) }
}
const T0 = 1_796_000_000
const row = (i: number, o: Partial<{ id: string; at: number; game: 0 | 1; opp: GameRow[3]; won: 0 | 1; pots: number; strokes: number; fouls: number; best: number; secs: number }> = {}): GameRow =>
  [o.id ?? `game-${i}`, o.at ?? T0 + i * 100, o.game ?? 0, o.opp ?? 1, o.won ?? 0, o.pots ?? 5, o.strokes ?? 20, o.fouls ?? 1, o.best ?? 3, o.secs ?? 300]
const stats = (o: Partial<Stats> = {}): Stats => ({ ...emptyStats(), ...o })
const prof = (name: string, o: Partial<Profile> = {}): Profile => ({ ...newProfile(name, new Date('2026-12-01T00:00:00Z')), ...o })
/** What a version before the statistics stored: no history, no `since`, only the old counters. */
const oldJson = (s: Record<string, number> = {}) => ({ name: 'Ana', created: '2026-12-01T00:00:00.000Z', updated: 5, stats: { strokes: 40, pots: 12, frames: 3, wins: 2, poolFrames: 3, poolWins: 2, aiWin1: 2, fouls: 4, ...s }, unlocked: {}, cams: [], lastDay: '' })

describe('history rows', () => {
  it('a good row passes unchanged and reads back', () => {
    expect(cleanRow(row(1))).toEqual(row(1))
    expect(readRow(row(1, { opp: 3, won: 1, game: 1 }))).toMatchObject({ kind: 'snooker', won: true, opponent: { type: 'ai', level: 3 }, pots: 5, strokes: 20, whole: true })
    expect(readRow(row(1, { opp: DUEL })).opponent).toEqual({ type: 'duel' })
    expect(readRow(row(1, { opp: ONLINE })).opponent).toEqual({ type: 'online' })
    expect(readRow(row(1, { strokes: 0 })).whole).toBe(false)
  })
  it('junk is dropped, too large figures are cut', () => {
    const bad = [null, 'x', [], row(1).slice(0, 9), [1, ...row(1).slice(1)], ['<b>x</b>', ...row(1).slice(1)], ['game-1', 5, ...row(1).slice(2)], ['game-1', T0 + 0.5, ...row(1).slice(2)], ['game-1', T0, 2, 1, 0, 5, 20, 1, 3, 1], ['game-1', T0, 0, 6, 0, 5, 20, 1, 3, 1], ['game-1', T0, 0, 1, true, 5, 20, 1, 3, 1], ['game-1', T0, 0, 1, 0, -1, 20, 1, 3, 1], ['game-1', T0, 0, 1, 0, 5, Number.NaN, 1, 3, 1], ['game-1', T0, 0, 1, 0, 5, 20, 1, 3, '9']]
    for (const b of bad) expect(cleanRow(b), JSON.stringify(b)).toBeNull()
    expect(cleanRow(row(1, { pots: 1e9, secs: 1e9 }))).toEqual(row(1, { pots: 9999, secs: 86400 }))
    expect(cleanHistory([row(1), 'x', row(2)])).toEqual([row(2), row(1)])
    expect(cleanHistory({ 0: row(1) })).toEqual([])
  })
  it('merge: union by id, newest first, bounded, whatever the order or repetition', () => {
    const a = Array.from({ length: 70 }, (_, i) => row(i))
    const b = Array.from({ length: 70 }, (_, i) => row(i + 50))
    const c = [row(300), row(1, { id: 'same-time-a', at: T0 }), row(1, { id: 'same-time-b', at: T0 })]
    const ab = mergeHistory(a, b)
    expect(ab).toHaveLength(HISTORY_MAX)
    expect(new Set(ab.map((r) => r[0])).size).toBe(HISTORY_MAX)
    expect(ab[0]![0]).toBe('game-119')
    expect(ab.at(-1)![0]).toBe('game-20')
    expect(mergeHistory(b, a)).toEqual(ab)
    expect(mergeHistory(ab, a, b)).toEqual(ab)
    expect(mergeHistory(mergeHistory(a, b), c)).toEqual(mergeHistory(a, mergeHistory(b, c)))
    expect(mergeHistory([row(1)], [row(1, { pots: 9 })])).toEqual(mergeHistory([row(1, { pots: 9 })], [row(1)]))
  })
})

describe('profiles of older versions', () => {
  it('load without games and `since`; the view says what is missing', () => {
    const p = cleanProfile(oldJson())!
    expect(p.history).toEqual([])
    expect(p.since).toBeNull()
    const o = overview(p)
    expect(o.gap).toBe(true)
    expect(o.total).toEqual({ games: 3, wins: 2, rate: 2 / 3 })
    expect(o.foulsPerGame).toBeNull()
    expect(o.opponents.find((x) => x.key === 'ai1')).toEqual({ key: 'ai1', record: { games: 0, wins: 0, rate: null }, earlier: 2 })
    // strokes since the update alone do not close the gap: games are still missing
    expect(overview(prof('Bo', { stats: stats({ strokes: 5, poolStrokes: 5, frames: 3, duelFrames: 1 }) })).gap).toBe(true)
    // the old counters stay exact, so the achievements lose nothing
    expect(p.stats.aiWin1).toBe(2)
  })
  it('an old copy takes nothing away from a new one, in either order', () => {
    const now = prof('Ana', { updated: 9, stats: stats({ strokes: 50, playSeconds: 100, aiPlayed1: 4 }), history: [row(1)], since: { at: '2026-12-20T00:00:00.000Z', v: '1.32.0' } })
    const old = cleanProfile({ ...oldJson(), updated: 99 })!
    for (const m of [mergeProfile(now, old), mergeProfile(old, now)]) {
      expect(m.history).toEqual([row(1)])
      expect(m.since?.v).toBe('1.32.0')
      expect(m.stats).toMatchObject({ strokes: 50, playSeconds: 100, aiPlayed1: 4, frames: 3 })
    }
    const two = mergeProfile(now, { ...now, since: { at: '2026-12-10T00:00:00.000Z', v: '1.31.5' } })
    expect(two.since?.v).toBe('1.31.5')
  })
  it('`since` with junk is dropped', () => {
    for (const since of ['x', {}, { at: 'never', v: '1' }, { at: '2026-12-10T00:00:00Z', v: '<img>' }, { at: '2026-12-10T00:00:00Z', v: 3 }]) expect(cleanProfile({ ...oldJson(), since })!.since).toBeNull()
  })
})

describe('overview', () => {
  it('no game, no rate: never a made-up 0 %', () => {
    const o = overview(prof('Ana'))
    expect(o.empty).toBe(true)
    expect(o.gap).toBe(false)
    expect([o.total.rate, o.potRate, o.foulsPerGame, o.pool.potRate, o.training.potRate]).toEqual([null, null, null, null, null])
    expect(record(0, 4).rate).toBe(0)
    expect(overview(prof('Ana', { stats: stats({ trainingStrokes: 1 }) })).empty).toBe(false)
  })
  it('rates per game and opponent', () => {
    const o = overview(prof('Ana', { stats: stats({ strokes: 30, pots: 12, poolStrokes: 20, poolPots: 10, snookerStrokes: 10, snookerPots: 2, frames: 4, wins: 1, fouls: 9, wholeFouls: 6, wholeFrames: 3, aiPlayed3: 3, aiBeat3: 1, aiWin3: 1, duelFrames: 1 }) }))
    expect([o.potRate, o.pool.potRate, o.snooker.potRate, o.foulsPerGame]).toEqual([0.4, 0.5, 0.2, 2])
    expect(o.opponents.map((x) => x.record.games)).toEqual([0, 0, 0, 3, 1, 0])
    expect(o.gap).toBe(false)
  })
  it('trend: oldest first, wins over 10 games, pots weighed by strokes, unknown games left out', () => {
    const games = cleanHistory(Array.from({ length: 12 }, (_, i) => row(i, { won: i < 2 ? 1 : 0, game: i % 2 ? 1 : 0 }))).map(readRow)
    const w = trend(games, 'wins')
    expect(w.map((p) => p.game.id)[0]).toBe('game-0')
    expect(w[0]!.avg).toBe(1)
    expect(w[9]!.avg).toBeCloseTo(0.2)
    expect(w[11]!.avg).toBe(0)
    expect(TREND_SPAN.wins).toBe(10)
    expect(trend(games, 'wins', 'snooker')).toHaveLength(6)
    const p = trend(cleanHistory([row(0, { pots: 1, strokes: 2 }), row(1, { pots: 0, strokes: 0 }), row(2, { pots: 2, strokes: 8 })]).map(readRow), 'pots')
    expect(p.map((x) => x.value)).toEqual([0.5, 0.25])
    expect(p[1]!.avg).toBeCloseTo(0.3)
  })
  it('numbers as people write them', () => {
    setLang('de')
    expect([percent(0.494), percent(null)]).toEqual(['49\u00a0%', '–'])
    setLang('en')
    expect(percent(0.494)).toBe('49%')
    expect(spanParts(33120)).toEqual({ h: 9, min: 12, s: 0 })
    expect(spanParts(3599)).toEqual({ h: 1, min: 0, s: 0 })
    expect(spanParts(40)).toEqual({ h: 0, min: 0, s: 40 })
    expect(duration(3600)).toMatch(/1.h/)
  })
})

describe('sync', () => {
  const full = (name: string) => prof(name, {
    stats: Object.fromEntries(STAT_KEYS.map((k) => [k, 99999])) as Stats,
    unlocked: Object.fromEntries(ACHIEVEMENTS.map((a) => [a.key, '2026-12-01T10:00:00.000Z'])),
    history: Array.from({ length: HISTORY_MAX }, (_, i) => row(i, { id: `t9abcde-${(4e9 + i).toString(36)}`, pots: 147, strokes: 199, fouls: 22, best: 147, secs: 5000 })),
  })
  const size = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).length
  it('the fullest profile fits one request, many go in parts below the proxy limit, none is lost', () => {
    expect(size(full('Maximilian Weiß'))).toBeLessThan(14_000)
    const list = Array.from({ length: 6 }, (_, i) => full(`Spieler ${i}`))
    const parts = syncParts(list, 200)
    expect(parts.flat()).toEqual(list)
    for (const profiles of parts) expect(size({ profiles, tombstones: {} })).toBeLessThan(16_384)
    expect(syncParts([], 40)).toEqual([[]])
    expect(syncParts([prof('A'), prof('B')], 40)).toHaveLength(1)
    expect(SYNC_BYTES).toBeLessThan(16_384)
  })
  it('a reply from an older server (no games) and strokes played meanwhile keep this device’s data', async () => {
    const st = new ProfileStore(new Mem() as unknown as Storage)
    st.list = [prof('Ana', { updated: 10, stats: stats({ strokes: 7, playSeconds: 60 }), history: [row(1)] })]
    st.save()
    const sent: unknown[] = []
    const f = async (url: string, init?: RequestInit) => {
      if (url.endsWith('google')) return new Response('{"enabled":true}')
      if (url.endsWith('me')) return new Response('{"signedIn":true}')
      sent.push(JSON.parse(String(init!.body)))
      st.find('Ana')!.stats.strokes = 8
      return new Response(JSON.stringify({ profiles: [oldJson({ strokes: 7 })] }))
    }
    await new Account(st, f).init()
    expect(sent).toHaveLength(1)
    expect(st.find('Ana')!.history).toEqual([row(1)])
    expect(st.find('Ana')!.stats).toMatchObject({ strokes: 8, playSeconds: 60 })
  })
})

describe('games at the table', () => {
  const eight = (o: Partial<EightState>): EightState => ({ ...(newGame('8ball', 1, 0).rules as EightState), phase: 'groups', ...o })
  const pot: SimEvent[] = [{ t: 0, type: 'ball', a: 0, b: 1, speed: 1 }, { t: 1, type: 'pocket', a: 1, pocket: 0, speed: 1 }]
  const base = { input: { shot: { dir: { x: 1, y: 0 }, power: 3, a: 0, b: 0, elev: 0.087 } }, cueStart: { x: 0, y: 0 }, posOf: () => null, foul: false, events: pot }
  function table(session = new Mem()) {
    let t = Date.parse('2026-12-31T20:00:00Z')
    const st = new ProfileStore(new Mem() as unknown as Storage)
    const make = () => new Achiever(st, () => new Date(t), session)
    const a = make()
    const ai = { player: 1 as const, level: 2 }
    const go = (who: Achiever, shotNo: number, secs: number, o: { over?: boolean; foul?: boolean; turn?: 0 | 1 } = {}) => {
      t += secs * 1000
      const turn = o.turn ?? 0
      who.stroke({ ...base, foul: o.foul ?? false, before: eight({ turn }), after: eight(o.over ? { phase: 'over', winner: 0, turn } : { turn }), game: { seed: 77, shotNo } }, 'ai', ['Ana', null], ai)
    }
    return { st, a, make, go, session }
  }
  it('a finished game is one row; idle time is capped', () => {
    const { st, a, go } = table()
    go(a, 1, 10)
    go(a, 2, 3600, { foul: true })
    go(a, 3, 20, { over: true })
    const p = st.find('Ana')!
    expect(p.history).toHaveLength(1)
    const g = readRow(p.history[0]!)
    expect(g).toMatchObject({ kind: '8ball', opponent: { type: 'ai', level: 2 }, won: true, pots: 2, strokes: 3, fouls: 1, secs: 10 + IDLE_MAX + 20 })
    expect(p.stats).toMatchObject({ aiPlayed2: 1, aiBeat2: 1, wholeFrames: 1, wholeFouls: 1, poolStrokes: 3, poolPots: 2, playSeconds: 150 })
  })
  it('a reload in the middle of a game takes its counts up again', () => {
    const { st, a, make, go, session } = table()
    go(a, 1, 5)
    go(a, 2, 5)
    expect(session.getItem(FRAME_KEY)).not.toBeNull()
    go(make(), 3, 5, { over: true })
    expect(readRow(st.find('Ana')!.history[0]!)).toMatchObject({ strokes: 3, pots: 3, whole: true })
    expect(session.getItem(FRAME_KEY)).toBeNull()
  })
  it('without those counts the result counts, the figures stay unknown', () => {
    const { st, a, make, go, session } = table()
    go(a, 1, 5)
    go(a, 2, 5)
    session.clear()
    go(make(), 3, 5, { over: true, foul: true })
    const p = st.find('Ana')!
    expect(readRow(p.history[0]!)).toMatchObject({ won: true, strokes: 0, pots: 0, whole: false })
    expect(p.stats.wholeFrames).toBe(0)
    expect(p.stats.aiPlayed2).toBe(1)
  })
})
