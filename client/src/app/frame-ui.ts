import type { PerspectiveCamera } from 'three'
import type { GuideLevel } from '../params.ts'
import type { CamMode } from '../render/camera.ts'
import type { createFlow } from './flow.ts'
import type { createHud } from './hud.ts'
import type { Session } from './session.ts'
import type { TableScene } from './table-scene.ts'
import { isBreakPlacement } from '../ui/hint.ts'
import type { TrajOverlay } from '../ui/traj-overlay.ts'

export interface FrameUiDeps {
  camera: PerspectiveCamera
  /** A fixed screenshot view: no guides, no markers. */
  fixedView: boolean
  hudHidden: boolean
  reduced: () => boolean
  guideLevel: () => GuideLevel
  /** Secret full-trajectory preview toggle (keyboard X / controller RB+LT). */
  cheat?: () => boolean
  trajOverlay?: TrajOverlay
  menuUp: () => boolean
  opponentOverview: (on: boolean) => void
  chosenCam: () => CamMode
  /** The camera for the opponent's turn, and whether the person picked it (then the zoom counts as well). */
  watchCam: () => CamMode
  watchFree: () => boolean
  setCam: (m: CamMode) => void
  hud: ReturnType<typeof createHud>
  flow: ReturnType<typeof createFlow>
  spin: { update(visible: boolean): void }
  badges: { frame(s: { slow: boolean; replaying: boolean }): void }
  /** Measures the HUD over the picture for the overview cameras (not while a stroke plays: nothing moves then). */
  measureSafe: () => void
  /** Rewrites the scoreboard's pocket windows when the camera, the view or the scoreboard changed (reads layout, writes only on a change). */
  pocketMask: () => void
}

/**
 * Everything on the table and round it that follows the session once per frame: the cue guides, the place marker and
 * the called pocket, the spin panel, the flow (scoreboard, prompt, dialogs) and the HUD buttons. The camera shows the
 * whole table while placing the cue ball or calling the 8, then restores the selected camera. While the opponent plays it
 * is the one picked for that (the table from above, until the person picks another).
 * While a stroke starts and runs (`busy`) the page's DOM stays as it is (flow and HUD hold their state).
 */
export function frameUi(d: FrameUiDeps, ts: TableScene, s: Session, time: number): void {
  const busy = s.striking || s.playing()
  const traj = !d.fixedView && d.cheat?.() && !s.aiOwns() ? s.trajectory() : null
  ts.guides.set(d.fixedView ? null : s.guide(), d.guideLevel(), traj)
  ts.guides.update(d.camera)
  d.trajOverlay?.update(s.kind, d.hudHidden || d.menuUp() ? null : traj)
  const mk = d.fixedView ? null : s.marker()
  ts.marker.show(mk?.p ?? null, mk?.state)
  ts.marker.setZone(mk?.zone ?? null)
  ts.marker.showPocket(d.fixedView || busy ? null : s.calledPocket())
  ts.marker.update(time, d.reduced())
  d.spin.update(!d.hudHidden && s.canAim())
  if (!d.hudHidden) d.badges.frame({ slow: s.slow, replaying: s.replaying })
  d.flow.frame(busy)
  const menu = d.menuUp()
  d.hud.frame({
    // the aiming hint gives way to a prompt, except the reminder that the placed cue ball can still be moved
    hint: s.canAim() && !d.flow.promptShown() && !menu,
    repick: { movable: s.canReplace() && !d.flow.promptShown(), situation: `${s.kind}:${s.shots.game.seed}:${s.shots.game.shotNo}`, breakPlacement: isBreakPlacement(s.shots.game) },
    training: s.mode === 'training' && !menu,
    undo: s.undoable() > 0,
    replace: s.canReplace() && !menu,
    recall: s.canRecall() && !menu,
    replay: s.canReplay() && !menu,
    menu,
    busy,
  })
  // the place / call top view waits for the camera's hold after a stroke
  // (a drag that picked the placed cue ball up again holds the camera and its framing until it is let go)
  const hold = s.holdView()
  const opponent = !d.fixedView && !menu && s.watchingOpponent()
  if (!s.camHeld()) {
    const tableTask = !d.fixedView && !menu && !busy && !hold && (s.placing() || s.calling())
    d.opponentOverview(tableTask || (opponent && !d.watchFree()))
    if (tableTask) d.setCam('top')
    else if (opponent) d.setCam(d.watchCam())
    else if (!d.fixedView && !busy && !hold) d.setCam(d.chosenCam())
  }
  if (!busy && !hold) {
    d.measureSafe()
    d.pocketMask()
  }
}
