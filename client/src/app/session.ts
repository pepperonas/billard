import { Vector3, type PerspectiveCamera } from 'three'
import type { Table, Vec2 } from '../../../shared/sim/index.ts'
import type { GameKind } from '../../../shared/game/index.ts'
import { firstContact, guideLines } from '../aim/predict.ts'
import type { GuideData } from '../render/guides.ts'
import { aimable, autoInput, prepare } from '../game/autoplay.ts'
import { ShotController, type ShotRunner } from '../game/controller.ts'
import { Aim, aimToShot, CANCEL_PULL, defaultAim, ELEV_MAX, minElevation, PULL_MAX, PullGesture, REST_GAP, SPIN_MAX, tapGuard } from '../input/aim.ts'
import { pollGamepad } from '../input/gamepad.ts'
import { mergeIntents, type Intents } from '../input/intents.ts'
import { KeyInput } from '../input/keys.ts'
import { bindPointer } from '../input/pointer.ts'
import type { Demo } from '../params.ts'
import type { Playback, Snapshot } from '../playback.ts'
import type { CameraRig, CamMode } from '../render/camera.ts'
import { toThree } from '../render/coords.ts'
import { cueAxis, type CueView } from '../render/cue.ts'
import { ballOnScreen, clothPoint, toScreen } from '../render/picking.ts'
import { demoShot, PAUSE } from './demo.ts'

/** Seconds the end of a shot stays as it was before the rest position (with a cue ball in hand) is shown. */
export const SETTLE_AFTER = 0.5
/** The forward stroke of the cue from its pull to the ball (s); the playback starts after it (and the result). */
export const STRIKE_TIME = 0.09
/** Time to draw the cue fully back with Space / button A held (s). */
export const KEY_PULL_TIME = 1.2
/** Rates of the held keys / sticks: turn (rad/s), elevation (sine/s), spin (offset/s). */
const TURN_RATE = 0.7
const ELEV_RATE = 0.4
const SPIN_RATE = 0.8
/** At most this share of the window's short side for a full pull, so it fits on screen in every camera. */
const PULL_REACH = 0.25

export interface SessionDeps {
  canvas: HTMLCanvasElement
  camera: PerspectiveCamera
  rig: CameraRig
  table: Table
  kind: GameKind
  /** Simulates the strokes (a worker, or the main thread). */
  runner: ShotRunner
  demo: Demo | null
  /** `&freeze=`: the playback clock stops there. */
  freezeAt: number | null
  /** No input while the graphics context is gone. */
  lost: () => boolean
  setCam: (m: CamMode) => void
  /** The camera the player picked (the aim camera hands over to tv during a shot). */
  chosenCam: () => CamMode
  /** A short note to the player (no cue path in this direction). */
  note: (text: 'cueBlocked') => void
}

/**
 * What is on the table: the demo shot in a loop (`&demo=`), or the game: the cue is aimed (pointer, keys, gamepad,
 * the spin/elevation controls) and struck by the pull-back; strokes are played through the shot controller. What the
 * rules ask besides the stroke is still answered by `game/autoplay.ts` (temporary). `advance` moves the playback on
 * by a frame; `snap` is the picture of the balls now; `cueView` where the cue is drawn.
 */
export function createSession(d: SessionDeps) {
  const { canvas, camera, rig, table } = d
  let demoPlayback: Playback | null = null
  if (d.demo) {
    try {
      demoPlayback = demoShot(d.demo, d.kind, table)
    } catch (e) {
      // a demo that cannot be played (rejected, no ball off the table): the game instead of a dead page
      console.warn(`?demo=${d.demo} could not be played, using the game`, e)
    }
  }
  const interactive = demoPlayback === null
  const shots = new ShotController(d.kind, 1, d.runner)
  if (interactive) prepare(shots)
  let snap: Snapshot = shots.snapshot(0)
  let playT = 0
  let strikes = 0
  const listeners = new Set<() => void>()
  const cuePos = (): Vec2 => snap.balls.find((b) => b.id === 0)!
  const aim = new Aim(defaultAim(shots.game, cuePos()))
  const atRest = (t: number) => {
    snap = shots.snapshot(t)
  }
  /** The stroke between the release and the playback: the cue moves forward from `from` (pull, m). */
  let strike: { t: number; from: number; ready: boolean } | null = null
  /** The pull being drawn (pointer or key). */
  let gesture: PullGesture | null = null
  let keyPulling = false
  /** Space / A still held from before (a stroke, the playback): a new pull needs a fresh press. */
  let needFresh = false
  let pointer: { active(): boolean } | null = null

  let guide: GuideData | null = null
  function changed(): void {
    for (const cb of listeners) cb()
  }
  /** After the direction, the spin or the balls changed: the lowest elevation, the aim camera. */
  function aimChanged(): void {
    const s = aim.state
    // the cue ball as shown (a placed ball in hand is not in the world yet); a shallow copy, the game is not touched
    const w = shots.game.world
    const p = cuePos()
    const balls = w.balls.map((b) => (b.id === 0 ? { ...b, p: { x: p.x, y: p.y }, z: 0, potted: false } : b))
    const wasBlocked = aim.blocked
    aim.setMin(minElevation({ ...w, balls }, 0, s.dir, undefined, { a: s.a, b: s.b }))
    // the guides: recomputed only here (the aim or the balls changed), a new object each time (the layer rebuilds on identity)
    const c = firstContact({ balls }, table, 0, s.dir, p)
    guide = { from: { x: p.x, y: p.y }, lines: guideLines(p, c, s.dir), ghost: c?.kind === 'ball' ? c.ghost : null }
    if (aim.blocked && !wasBlocked) d.note('cueBlocked')
    rig.aim(p, s.dir, s.elev)
    changed()
  }
  function newAim(): void {
    aim.setDir(defaultAim(shots.game, cuePos()))
    aim.setPull(0)
    aimChanged()
  }
  if (interactive) newAim()

  const canAim = () => interactive && strike === null && aimable(shots.phase) && !d.lost()

  function fire(pull: number, shownPull: number): void {
    const shot = aimToShot({ ...aim.state, pull })
    const input = autoInput(shots.game, shot, shots.placement)
    strike = { t: 0, from: shownPull, ready: false }
    aim.setPull(0)
    const failed = () => {
      strike = null
      prepare(shots)
      atRest(snap.t)
      aimChanged()
    }
    shots.strike(input).then(
      (r) => {
        if (!r.ok) {
          if (r.reason === 'busy') {
            strike = null // a stroke is already on its way: this one is ignored
            return
          }
          console.warn('stroke rejected', r)
          return failed()
        }
        if (strike) strike.ready = true
      },
      (e) => {
        console.warn('stroke failed', e) // a simulation timeout: start afresh rather than stop the page
        shots.reset((shots.game.seed + 1) >>> 0)
        prepare(shots)
        atRest(0)
        strike = null
        newAim()
      },
    )
  }
  const pull = {
    begin(min = CANCEL_PULL): void {
      gesture = new PullGesture(min)
    },
    move(m: number): void {
      if (!gesture) gesture = new PullGesture()
      gesture.move(m)
      aim.setPull(gesture.now)
    },
    release(): void {
      const g = gesture
      gesture = null
      const p = g?.release() ?? null
      if (p === null || !canAim()) {
        aim.setPull(0)
        return
      }
      if (aim.blocked) {
        // no elevation up to the cap clears the rails / balls in this direction: no stroke
        aim.setPull(0)
        d.note('cueBlocked')
        return
      }
      fire(p, g!.now)
    },
    cancel(): void {
      gesture = null
      keyPulling = false
      aim.setPull(0)
    },
  }

  /** After a shot: the rules settle (decision, new game), the balls rest, the camera goes back to the player's choice. */
  function shotDone(): void {
    shots.finish()
    prepare(shots)
    atRest(playT)
    newAim()
    d.setCam(d.chosenCam())
  }

  const cueOnScreen = () => ballOnScreen(canvas, camera, table.R, cuePos())
  function view(back: number): CueView {
    const p = cuePos()
    const s = aim.state
    return { ball: p, z: 0, dir: s.dir, elev: s.elev, a: s.a, b: s.b, back }
  }
  function cueView(): CueView | null {
    if (!interactive) return null
    if (strike) {
      const k = Math.min(1, strike.t / STRIKE_TIME)
      return view((REST_GAP + strike.from) * (1 - k * k)) // accelerates into the ball
    }
    return canAim() ? view(REST_GAP + aim.state.pull) : null
  }
  /** The backward cue axis on screen at the cue ball (unit) and pixels per metre of pull (capped so a full pull fits). */
  function pullAxis(): { back: { x: number; y: number }; pxPerM: number } {
    const p = cuePos()
    const c = toThree(p, 0, table.R)
    const { toButt } = cueAxis(view(0), table.R)
    const a = toScreen(canvas, camera, c)
    const b = toScreen(canvas, camera, c.clone().addScaledVector(toButt, 0.1))
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    const reach = (PULL_REACH * Math.min(window.innerWidth, window.innerHeight)) / PULL_MAX
    if (len < 1) return { back: { x: 0, y: 1 }, pxPerM: reach }
    return { back: { x: (b.x - a.x) / len, y: (b.y - a.y) / len }, pxPerM: Math.min(len / 0.1, reach) }
  }

  let keys: KeyInput | null = null
  if (interactive) {
    pointer = bindPointer({
      canvas,
      canAim,
      keysBusy: () => keyPulling,
      beginPull: (pxPerM) => pull.begin(tapGuard(pxPerM)),
      aimCam: () => rig.mode === 'aim',
      cueBall: cueOnScreen,
      cueOnScreen: () => {
        const v = cueView()
        if (!v) return null
        const { tip, toButt } = cueAxis(v, table.R)
        return { a: toScreen(canvas, camera, tip), b: toScreen(canvas, camera, tip.clone().addScaledVector(toButt, 0.6)), r: 6 }
      },
      pullAxis,
      cloth: (e) => clothPoint(canvas, camera, table.R, e),
      cueSim: cuePos,
      turn(angle, fine) {
        aim.turn(angle, fine)
        aimChanged()
      },
      pull: (m) => pull.move(m),
      release: () => pull.release(),
      cancel: () => pull.cancel(),
    })
    keys = new KeyInput()
  }

  /** Held keys and the gamepad, once per frame. */
  function controls(dt: number): void {
    if (!keys) return
    const it: Intents = mergeIntents(keys.intents(), pollGamepad())
    if (!canAim() || pointer?.active()) {
      // held through a stroke or a pointer drag: the next pull needs a fresh press
      if (it.pull) needFresh = true
      if (keyPulling) pull.cancel()
      keyPulling = false
      return
    }
    if (!it.pull) needFresh = false
    const s = aim.state
    let moved = false
    if (it.turn) {
      aim.turn(it.turn * TURN_RATE * dt, it.fine)
      moved = true
    }
    if (it.spinX || it.spinY) {
      aim.setSpin(s.a + it.spinX * SPIN_RATE * dt, s.b + it.spinY * SPIN_RATE * dt)
      moved = true
    }
    if (it.elev) {
      aim.setElev(Math.min(ELEV_MAX, Math.max(0, s.elev + it.elev * ELEV_RATE * dt)))
      moved = true
    }
    if (moved) aimChanged()
    if (it.pull && !needFresh) {
      if (!keyPulling) {
        keyPulling = true
        pull.begin()
      }
      pull.move(s.pull + (PULL_MAX / KEY_PULL_TIME) * dt)
    } else if (keyPulling) {
      keyPulling = false
      pull.release()
    }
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
    /** The game is played (false: the demo loop). */
    interactive,
    shots,
    aim,
    get snap(): Snapshot {
      return snap
    },
    get strikes(): number {
      return strikes
    },
    get playT(): number {
      return playT
    },
    get striking(): boolean {
      return strike !== null
    },
    /** A shot is being played back (the demo always). */
    playing: () => demoPlayback !== null || (shots.playback !== null && strike === null),
    canAim,
    /** The aim guides for the frame (null outside the aim phase: during a stroke, the playback, the demo). */
    guide: (): GuideData | null => (canAim() ? guide : null),
    cueOnScreen,
    cueView,
    pullAxis,
    action,
    /** Spin (clamped to the disc) and the wished elevation (sine) from the on-screen controls. */
    setSpin(a: number, b: number): void {
      if (!interactive) return
      aim.setSpin(a, b)
      aimChanged()
    },
    setElev(e: number): void {
      if (!interactive) return
      aim.setElev(e)
      aimChanged()
    },
    /** Debug (`__billard.aim`): place the cue ball for ball in hand, set direction / pull / spin / elevation. */
    debugAim(p: { place?: Vec2; dir?: Vec2; pull?: number; a?: number; b?: number; elev?: number }): boolean {
      if (p.place && !shots.placeCue(p.place)) return false
      atRest(snap.t)
      if (p.dir) aim.setDir(p.dir)
      if (p.a !== undefined || p.b !== undefined) aim.setSpin(p.a ?? aim.state.a, p.b ?? aim.state.b)
      if (p.elev !== undefined) aim.setElev(p.elev)
      aimChanged()
      if (p.pull !== undefined) aim.setPull(p.pull)
      return true
    },
    /** Called when the aim, spin, elevation or its minimum changed. */
    onChange(cb: () => void): void {
      listeners.add(cb)
    },
    spinMax: SPIN_MAX,
    /** For the spin/elevation controls: spin, elevation and its minimum (sines). */
    read: () => ({ a: aim.state.a, b: aim.state.b, elev: aim.state.elev, min: aim.min }),
    /** Debug: the aim state, the pull axis on screen, whether the cue is drawn, whether a stroke is on its way. */
    debugState: () => (interactive ? { ...aim.state, min: aim.min, ...pullAxis(), cueVisible: cueView() !== null, striking: strike !== null } : null),
    /**
     * Moves the playback on by `dt` (capped frame step). Returns the step the balls moved by (0 while frozen) and
     * whether a playback ran this frame (the game at rest, or the cue's forward stroke: `played` false).
     */
    advance(dt: number): { step: number; played: boolean } {
      controls(dt)
      if (strike) {
        strike.t += dt
        if (strike.t < STRIKE_TIME || !strike.ready) return { step: dt, played: false }
        // the tip has reached the ball and the result is there: the balls run
        strike = null
        playT = 0
        strikes++
        if (rig.mode === 'aim') d.setCam('tv') // the aim camera hands over to the tv camera while the balls run
        changed()
      }
      const pb = demoPlayback ?? shots.playback
      if (!pb) return { step: dt, played: false }
      const step = d.freezeAt !== null ? Math.max(0, Math.min(playT + dt, d.freezeAt) - playT) : dt
      playT += step
      if (!interactive && playT > pb.duration + PAUSE) playT = 0
      snap = interactive ? shots.snapshot(playT) : pb.sample(playT)
      if (interactive && playT > pb.duration + SETTLE_AFTER) shotDone()
      return { step, played: true }
    },
  }
}
