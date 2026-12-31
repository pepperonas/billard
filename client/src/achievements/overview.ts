import type { GameKind } from '../../../shared/game/index.ts'
import { readRow, type PlayedGame } from './history.ts'
import type { Profile } from './profiles.ts'

/** Wins out of games; `rate` null without a game (never a made-up 0 %). */
export type Tally = { games: number; wins: number; rate: number | null }
export const record = (wins: number, games: number): Tally => ({ games, wins, rate: games > 0 ? Math.min(1, wins / games) : null })
const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null)

/**
 * What the statistics show, from a profile's counters and its last games (pure). Counters that began with a later version
 * are marked by `gap`: the profile played before them, so those figures cover only the time since `profile.since`; every
 * other figure covers everything.
 */
export type Overview = {
  /** Nothing to show yet: neither a stroke nor a finished game. */
  empty: boolean
  total: Tally
  streak: { now: number; best: number }
  strokes: number
  pots: number
  /** Balls potted without a foul per stroke. */
  potRate: number | null
  fouls: number
  /** Fouls per finished game (games seen from their start), counted with the new counters. */
  foulsPerGame: number | null
  secs: number
  pool: { record: Tally; bestVisit: number; clearances: number; breakAndRun: number; potRate: number | null }
  snooker: { record: Tally; bestBreak: number; fifties: number; centuries: number; maximums: number; potRate: number | null }
  /** The computer's four strengths, two players, online. `earlier`: wins from before the new counters. */
  opponents: { key: 'ai0' | 'ai1' | 'ai2' | 'ai3' | 'duel' | 'online'; record: Tally; earlier: number }[]
  shots: { key: 'banks' | 'combos' | 'kicks' | 'jumps' | 'masses' | 'draws' | 'follows' | 'longPots'; n: number }[]
  training: { strokes: number; pots: number; potRate: number | null }
  /** Played before the new counters began: the first wins, strokes … are missing in them. */
  gap: boolean
  games: PlayedGame[]
}

export function overview(p: Profile): Overview {
  const s = p.stats
  return {
    empty: s.strokes === 0 && s.frames === 0 && s.trainingStrokes === 0,
    total: record(s.wins, s.frames),
    streak: { now: s.winStreak, best: s.bestWinStreak },
    strokes: s.strokes,
    pots: s.pots,
    potRate: ratio(s.pots, s.strokes),
    fouls: s.fouls,
    foulsPerGame: ratio(s.wholeFouls, s.wholeFrames),
    secs: s.playSeconds,
    pool: { record: record(s.poolWins, s.poolFrames), bestVisit: s.bestPoolVisit, clearances: s.clearances, breakAndRun: s.breakAndRun, potRate: ratio(s.poolPots, s.poolStrokes) },
    snooker: { record: record(s.snookerWins, s.snookerFrames), bestBreak: s.bestSnookerBreak, fifties: s.breaks50, centuries: s.centuries, maximums: s.maximums, potRate: ratio(s.snookerPots, s.snookerStrokes) },
    opponents: [
      ...([0, 1, 2, 3] as const).map((l) => ({ key: `ai${l}` as const, record: record(s[`aiBeat${l}`], s[`aiPlayed${l}`]), earlier: Math.max(0, s[`aiWin${l}`] - s[`aiBeat${l}`]) })),
      { key: 'duel', record: record(s.duelWins, s.duelFrames), earlier: 0 },
      { key: 'online', record: record(s.onlineWins, s.onlineFrames), earlier: 0 },
    ],
    shots: (['banks', 'combos', 'kicks', 'jumps', 'masses', 'draws', 'follows', 'longPots'] as const).map((key) => ({ key, n: s[key] })),
    training: { strokes: s.trainingStrokes, pots: s.trainingPots, potRate: ratio(s.trainingPots, s.trainingStrokes) },
    gap: s.strokes > s.poolStrokes + s.snookerStrokes || s.frames > sum(s.aiPlayed0, s.aiPlayed1, s.aiPlayed2, s.aiPlayed3, s.duelFrames, s.onlineFrames),
    games: p.history.map(readRow),
  }
}
const sum = (...n: number[]) => n.reduce((a, b) => a + b, 0)

export type Measure = 'wins' | 'pots'
/** A point of the development: the game, its own value (null for wins: a win or a loss is no rate) and the running average. */
export type TrendPoint = { game: PlayedGame; value: number | null; avg: number }
/** Games the running average looks back over. */
export const TREND_SPAN: Record<Measure, number> = { wins: 10, pots: 5 }
/** Fewer points than this make no line. */
export const TREND_MIN = 3

/**
 * The development over the stored games, oldest first. `wins`: the share of wins in the last 10 games up to each one.
 * `pots`: potted balls per stroke over the last 5 (balls and strokes added up, so a long game weighs more than a short
 * one); games whose figures are unknown are left out.
 */
export function trend(games: readonly PlayedGame[], measure: Measure, kind: GameKind | 'all' = 'all'): TrendPoint[] {
  const list = [...games].reverse().filter((g) => (kind === 'all' || g.kind === kind) && (measure === 'wins' || g.whole))
  const span = TREND_SPAN[measure]
  return list.map((game, i) => {
    const w = list.slice(Math.max(0, i - span + 1), i + 1)
    return measure === 'wins'
      ? { game, value: null, avg: w.filter((g) => g.won).length / w.length }
      : { game, value: game.pots / game.strokes, avg: sum(...w.map((g) => g.pots)) / sum(...w.map((g) => g.strokes)) }
  })
}

/** "3 h 12 min", "12 min", "40 s": the parts of a time span (seconds), the largest two that matter. */
export function spanParts(secs: number): { h: number; min: number; s: number } {
  const s = Math.max(0, Math.round(secs))
  if (s < 60) return { h: 0, min: 0, s }
  const m = Math.round(s / 60)
  return { h: Math.floor(m / 60), min: m % 60, s: 0 }
}
