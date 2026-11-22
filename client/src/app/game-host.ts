import type { GameKind } from '../../../shared/game/index.ts'
import { createSession, type Mode, type Session, type SessionDeps } from './session.ts'
import { buildTableScene, disposeTableScene, type SceneDeps, type TableScene } from './table-scene.ts'
import type { Quality } from '../render/quality.ts'

/**
 * The game on the table: the table scene of the current game and the session playing on it. `setGame` starts a fresh
 * game — another table first if the game changed (built beside the old one, the old freed with the keep set; no page
 * reload), then a new session with the next seed; the old session's input is unbound and its pending stroke ignored.
 */
export function createGameHost(o: {
  scene: SceneDeps
  kind: GameKind
  level: Quality
  session: (ts: TableScene, mode: Mode, seed: number) => Omit<SessionDeps, never>
  /** After a new session went live (balls reset, camera and sizes). */
  started: (tableChanged: boolean) => void
}) {
  let ts = buildTableScene(o.scene, o.kind, o.level)
  let seed = 1
  let session: Session = createSession(o.session(ts, 'match', seed))
  return {
    get ts(): TableScene {
      return ts
    },
    get session(): Session {
      return session
    },
    setGame(kind: GameKind, mode: Mode): void {
      const changed = kind !== ts.kind
      if (changed) {
        const old = ts
        ts = buildTableScene(o.scene, kind, ts.levels.level)
        disposeTableScene(old, ts)
      }
      session.dispose()
      seed = (seed + 1) >>> 0
      session = createSession(o.session(ts, mode, seed))
      ts.levels.current.balls.reset()
      ts.levels.current.balls.update(session.snap, 0)
      o.started(changed)
    },
  }
}
