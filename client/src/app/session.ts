import { Vector3, type PerspectiveCamera } from 'three'
import type { Table, Vec2 } from '../../../shared/sim/index.ts'
import type { GameKind } from '../../../shared/game/index.ts'
import { ShotController, SyncRunner } from '../game/controller.ts'
import type { Demo } from '../params.ts'
import type { Playback, Snapshot } from '../playback.ts'
import type { CameraRig, CamMode } from '../render/camera.ts'
import { toThree } from '../render/coords.ts'
import { ballOnScreen, clothPoint } from '../render/picking.ts'
import { aimDir, dragToShot, grabs, prepare, sandboxInput } from '../sandbox.ts'
import { demoShot, PAUSE } from './demo.ts'

/** Seconds the end of a shot stays as it was before the rest position (with a cue ball in hand) is shown. */
export const SETTLE_AFTER = 0.5

export interface SessionDeps {
  canvas: HTMLCanvasElement
  camera: PerspectiveCamera
  rig: CameraRig
  table: Table
  kind: GameKind
  demo: Demo | null
  /** `&freeze=`: the playback clock stops there. */
  freezeAt: number | null
  /** No input while the graphics context is gone. */
  lost: () => boolean
  setCam: (m: CamMode) => void
  /** The camera the player picked (the aim camera hands over to tv during a shot). */
  chosenCam: () => CamMode
}

/**
 * What is on the table: the demo shot in a loop (`&demo=`), or the sandbox game (temporary until the real cue
 * controls): strokes by dragging from the cue ball, played through the shot controller. `advance` moves the playback
 * on by a frame; `snap` is the picture of the balls now.
 */
export function createSession(d: SessionDeps) {
  const { canvas, camera, rig, table } = d
  let demoPlayback: Playback | null = null
  if (d.demo) {
    try {
      demoPlayback = demoShot(d.demo, d.kind, table)
    } catch (e) {
      // a demo that cannot be played (rejected, no ball off the table): the sandbox instead of a dead page
      console.warn(`?demo=${d.demo} could not be played, using the sandbox`, e)
    }
  }
  const sandbox = demoPlayback === null
  const shots = new ShotController(d.kind, 1, new SyncRunner())
  if (sandbox) prepare(shots)
  let snap: Snapshot = shots.snapshot(0)
  let playT = 0
  let strikes = 0
  const cuePos = (): Vec2 => snap.balls.find((b) => b.id === 0)!
  const aimRig = () => rig.aim(cuePos(), aimDir(shots.game, cuePos()))
  const atRest = (t: number) => {
    snap = shots.snapshot(t)
  }
  const cueOnScreen = () => ballOnScreen(canvas, camera, table.R, cuePos())

  function strike(pointer: Vec2): void {
    const shot = dragToShot(cuePos(), pointer)
    if (!shot) return
    prepare(shots)
    shots.strike(sandboxInput(shots.game, shot, shots.placement)).then(
      (r) => {
        if (!r.ok) {
          if (r.reason === 'busy') return // a stroke is already on its way: this one is ignored
          console.warn('sandbox stroke rejected', r)
          prepare(shots)
          return atRest(snap.t)
        }
        playT = 0
        strikes++
        if (rig.mode === 'aim') d.setCam('tv') // the aim camera hands over to the tv camera while the balls run
      },
      (e) => {
        console.warn('sandbox stroke failed', e) // a simulation timeout: start afresh rather than stop the page
        shots.reset((shots.game.seed + 1) >>> 0)
        prepare(shots)
        atRest(0)
      },
    )
  }
  /** After a shot: the rules settle (decision, new game), the balls rest, the camera goes back to the player's choice. */
  function shotDone(): void {
    shots.finish()
    prepare(shots)
    atRest(playT)
    aimRig()
    d.setCam(d.chosenCam())
  }

  let drag: { id: number } | null = null
  if (sandbox) {
    // press on (or near) the cue ball with the primary button, drag away, release; no input while the balls run
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || shots.phase === 'running' || drag || d.lost()) return
      const c = cueOnScreen()
      if (!grabs(Math.hypot(e.clientX - c.x, e.clientY - c.y), c.r)) return
      drag = { id: e.pointerId }
      canvas.setPointerCapture?.(e.pointerId)
      e.preventDefault()
    })
    // on the window, not the canvas: a capture lost on the way must not leave a drag hanging
    window.addEventListener('pointerup', (e) => {
      if (!drag || e.pointerId !== drag.id) return
      drag = null
      const p = clothPoint(canvas, camera, table.R, e)
      if (p) strike(p)
    })
    window.addEventListener('pointercancel', (e) => {
      if (drag && e.pointerId === drag.id) drag = null
    })
  }

  /** The tv camera leans towards the moving balls (their centre, three space); null when all rest. */
  const lastPos = new Map<number, Vec2>()
  function action(): Vector3 | null {
    let n = 0
    const c = new Vector3()
    for (const b of snap.balls) {
      const p = lastPos.get(b.id)
      if (!b.potted && p && Math.hypot(b.x - p.x, b.y - p.y) > 1e-5) {
        c.add(toThree(b, 0, table.R))
        n++
      }
      lastPos.set(b.id, { x: b.x, y: b.y })
    }
    return n ? c.divideScalar(n) : null
  }

  return {
    sandbox,
    shots,
    get snap(): Snapshot {
      return snap
    },
    get strikes(): number {
      return strikes
    },
    get playT(): number {
      return playT
    },
    /** A shot is being played back (the demo always). */
    playing: () => demoPlayback !== null || shots.playback !== null,
    cueOnScreen,
    action,
    /**
     * Points the aim camera at the cue ball (sandbox). Called once after the first resize, as before the split: the
     * rig starts at its default pose and swings to the cue ball (the e2e camera checks rely on that start).
     */
    aimAtCue: () => sandbox && aimRig(),
    /**
     * Moves the playback on by `dt` (capped frame step). Returns the step the balls moved by (0 while frozen) and
     * whether a playback ran this frame (the sandbox at rest: `played` false).
     */
    advance(dt: number): { step: number; played: boolean } {
      const pb = demoPlayback ?? shots.playback
      if (!pb) return { step: dt, played: false }
      const step = d.freezeAt !== null ? Math.max(0, Math.min(playT + dt, d.freezeAt) - playT) : dt
      playT += step
      if (!sandbox && playT > pb.duration + PAUSE) playT = 0
      snap = sandbox ? shots.snapshot(playT) : pb.sample(playT)
      if (sandbox && playT > pb.duration + SETTLE_AFTER) shotDone()
      return { step, played: true }
    },
  }
}
