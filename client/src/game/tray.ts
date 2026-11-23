import { POTS_MAX, potsOf, trimPots, type Game, type Player, type PotEntry } from '../../../shared/game/index.ts'

export { potsOf }

/**
 * The tray of potted balls under each player's scoreboard entry. The game state does not know who potted a ball, so the
 * client keeps a log of its strokes (`PotLog`, fed by the shot controller); the tray is a pure function of the game and
 * that log.
 *
 * - 8-ball with a group: the group's seven balls, then the 8; potted ones filled (`on`), the rest dimmed — from the
 *   table, whoever potted them.
 * - 8-ball without a group (the open table): what that player potted last and is still down, filled (the 8 and the cue ball
 *   never: the 8 is spotted after the break). Each player is judged by his own state, so a rule variant that gives
 *   only one player a group still shows both rightly.
 * - Snooker: the reds as one icon with a count, then each colour with its count, from the strokes without a foul (a
 *   ball potted on a foul scores nothing).
 *
 * A log that does not reach back to the frame's start (`complete` false: an offline position adopted mid-frame,
 * `PotLog.forget`) shows nothing rather than partial counts: snooker trays are empty, an 8-ball open table's trays are
 * empty (a group's tray comes from the table and stays). Online the server keeps the frame's list and sends it with
 * every `start` / `state` (`PotLog.seed`), so a reload or resync shows the whole tray.
 */
export type TrayBall = { id: number; on: boolean; n?: number }
export type Tray = [TrayBall[], TrayBall[]]
/**
 * A logged stroke: its number (`Game.shotNo` before it, the key), who shot, what went down, whether it was a foul; and,
 * when the page saw the stroke itself, what it did to the ball return (`drop`, `off`: return-order.ts).
 */
export type PotStroke = PotEntry & { drop?: number[]; off?: number[] }
/** What the trays read of a stroke. */
export type TrayStroke = Pick<PotEntry, 'shooter' | 'ids' | 'foul'>

/**
 * The strokes of the game at this table: who shot, what went down, whether it was a foul. Keyed by the stroke number:
 * a stroke already in the log is not added again, so a stroke the page played and the server's list (`seed`) never
 * count twice.
 */
export class PotLog {
  private list: PotStroke[] = []
  private whole = true
  static readonly MAX = POTS_MAX
  get strokes(): readonly PotStroke[] {
    return this.list
  }
  /** False when the log does not reach back to the frame's start (see `forget`). */
  get complete(): boolean {
    return this.whole
  }
  /** Logs a stroke; one whose `shotNo` is already logged is ignored (the server's word, seeded, stays). */
  add(s: PotStroke): void {
    if (this.list.some((x) => x.shotNo === s.shotNo)) return
    this.list.push(copyStroke(s))
    trimPots(this.list)
  }
  /**
   * The server's list of the frame (online `start` / `state`): it replaces the log and makes it complete. The page's own
   * picture of a stroke the server also lists gives way to the server's.
   */
  seed(list: readonly PotEntry[]): void {
    // the page's own picture of a stroke (the cue ball's place among the drops, the balls that left the table) is kept
    // where the server lists the same stroke with the same balls; the server's list knows neither
    const mine = new Map(this.list.map((s) => [s.shotNo, s]))
    this.list = list
      .map((s) => {
        const m = mine.get(s.shotNo)
        const same = m && m.ids.length === s.ids.length && m.ids.every((id, i) => id === s.ids[i])
        return copyStroke(same && m ? { ...s, drop: m.drop, off: m.off } : s)
      })
      .sort((a, b) => a.shotNo - b.shotNo)
    trimPots(this.list)
    this.whole = true
  }
  /** A new frame (or a re-rack): empty and complete. */
  clear(): void {
    this.list = []
    this.whole = true
  }
  /** The game jumped to a position the log did not see (reload, resync mid-frame): empty and incomplete. */
  forget(): void {
    this.list = []
    this.whole = false
  }
}

function copyStroke(s: PotStroke): PotStroke {
  const c: PotStroke = { shotNo: s.shotNo, shooter: s.shooter, ids: [...s.ids], foul: s.foul }
  if (s.drop) c.drop = [...s.drop]
  if (s.off) c.off = [...s.off]
  return c
}

const SOLIDS = [1, 2, 3, 4, 5, 6, 7]
const STRIPES = [9, 10, 11, 12, 13, 14, 15]
const COLOURS = [16, 17, 18, 19, 20, 21]

export function trayModel(g: Game, log: readonly TrayStroke[], complete = true): Tray {
  const r = g.rules
  if (r.kind === '8ball') {
    const down = new Set(g.world.balls.filter((b) => b.potted).map((b) => b.id))
    const last = new Map<number, Player>()
    for (const s of log) for (const id of s.ids) last.set(id, s.shooter)
    const tray = (p: Player): TrayBall[] => {
      const group = r.groups[p]
      if (group) return [...(group === 'solids' ? SOLIDS : STRIPES), 8].map((id) => ({ id, on: down.has(id) }))
      if (!complete) return []
      // a ball belongs to the LAST stroke that potted it (a re-racked ball potted again by the other player moves over)
      const mine = [...last].filter(([id, who]) => who === p && id !== 0 && id !== 8 && down.has(id)).map(([id]) => id)
      return mine.sort((a, b) => a - b).map((id) => ({ id, on: true }))
    }
    return [tray(0), tray(1)]
  }
  if (!complete) return [[], []]
  const tray = (p: Player): TrayBall[] => {
    const count = new Map<number, number>()
    for (const s of log)
      if (s.shooter === p && !s.foul)
        for (const id of s.ids) {
          const k = id >= 1 && id <= 15 ? 1 : id
          if (k === 1 || COLOURS.includes(k)) count.set(k, (count.get(k) ?? 0) + 1)
        }
    return [1, ...COLOURS].filter((id) => count.has(id)).map((id) => ({ id, on: true, n: count.get(id)! }))
  }
  return [tray(0), tray(1)]
}
