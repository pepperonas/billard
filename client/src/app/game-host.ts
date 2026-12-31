import { refillPint } from '../render/pint-world.ts'
import { stageReady } from './stage.ts'
import type { EightRules, GameKind } from '../../../shared/game/index.ts'
import { createSession, type Mode, type Session, type SessionDeps } from './session.ts'
import { attachTableScene, buildTableScene, disposeTableScene, type SceneDeps, type TableScene } from './table-scene.ts'
import type { Quality } from '../render/quality.ts'
import type { Location } from '../render/room.ts'

/**
 * The game on the table: the table scene of the current game and the session playing on it. `setGame` starts a fresh
 * game — another table first if the game changed (built beside the old one, the old freed with the keep set; no page
 * reload), then a new session with the next seed; the old session's input is unbound and its pending stroke ignored.
 */
export function createGameHost(o: {
  scene: SceneDeps
  kind: GameKind
  location?: Location
  level: Quality
  session: (ts: TableScene, mode: Mode, seed: number, eightRules: EightRules) => Omit<SessionDeps, never>
  /** After a new session went live (balls reset, camera and sizes). */
  started: (tableChanged: boolean) => void
  locationChanged: () => void
  /** Nothing is on screen yet (the loading screen covers it). */
  hidden: () => boolean
}) {
  let loc: Location = o.location ?? 'club'
  let ts = buildTableScene(o.scene, o.kind, o.level, loc)
  let pending: TableScene | null = null
  const discardPending = () => {
    if (pending) disposeTableScene(pending, ts)
    pending = null
  }
  let seed = 1
  /** The 8-ball rules of the games set up here; kept until a game names others ("again" plays the same rules). */
  let rules: EightRules = 'wpa'
  let session: Session = createSession(o.session(ts, 'match', seed, rules))
  return {
    get ts(): TableScene {
      return ts
    },
    get session(): Session {
      return session
    },
    /** The 8-ball rules the current (and the next "again") game is set up with. */
    get eightRules(): EightRules {
      return rules
    },
    setGame(kind: GameKind, mode: Mode, eightRules: EightRules = rules): void {
      rules = eightRules
      discardPending()
      const changed = kind !== ts.kind || loc !== ts.location
      if (changed) {
        const old = ts
        ts = buildTableScene(o.scene, kind, ts.levels.preparing?.q ?? ts.levels.level, loc, true, !o.hidden())
        disposeTableScene(old, ts)
      }
      refillPint(ts.table)
      session.dispose()
      seed = (seed + 1) >>> 0
      session = createSession(o.session(ts, mode, seed, rules))
      ts.levels.current.balls.setReturn(session.returnList())
      ts.levels.current.balls.reset()
      ts.levels.current.balls.update(session.snap, 0)
      o.started(changed)
    },
    setLocation(next: Location): void {
      if (next === loc) return
      loc = next
      discardPending()
      // Preserve the existing instant rules update for offline play.
      if (session.mode !== 'online') session.setWorn(loc === 'dive')
    },
    /** Keep the active room visible while the next room uploads and compiles. */
    tickLocation(lost: boolean): void {
      if (lost || ts.levels.pending) {
        discardPending()
        return
      }
      if (ts.location === loc) return
      if (!pending) {
        pending = buildTableScene(o.scene, ts.kind, ts.levels.level, loc, false)
        pending.levels.current.balls.carry(ts.levels.current.balls)
      }
      const next = pending
      const stage = next.levels.current
      if (!stageReady({ ...o.scene, location: loc }, stage)) return
      const previous = ts
      stage.balls.carry(previous.levels.current.balls)
      ts = next
      pending = null
      attachTableScene(o.scene.scene, ts)
      disposeTableScene(previous, ts)
      o.locationChanged()
    },
  }
}
