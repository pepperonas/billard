import { Color, PerspectiveCamera, Scene, Vector3 } from 'three'
import { makeTable } from '../../shared/sim/index.ts'
import type { GameKind } from '../../shared/game/index.ts'
import { advance, type Clock } from './clock.ts'
import { langFrom, setLang, t } from './i18n.ts'
import { CAM_MODES, CameraRig, type CamMode } from './render/camera.ts'
import { readParams } from './params.ts'
import { loadEnvironment, updateLamp } from './render/lighting.ts'
import { Post } from './render/post.ts'
import { QUALITY, type Quality } from './render/quality.ts'
import { watchContext } from './app/context.ts'
import { installDebug } from './app/debug.ts'
import { bindCameraKey, bindGuideKey, createHud } from './app/hud.ts'
import { loadingScreen } from './app/loading.ts'
import { createRenderer } from './app/renderer.ts'
import { createSession } from './app/session.ts'
import { SyncRunner } from './game/controller.ts'
import { browserWorker, WorkerRunner } from './sim/runner.ts'
import { GuideLayer } from './render/guides.ts'
import { GUIDE_LEVELS, type GuideLevel } from './params.ts'
import { createLevels, type Stage } from './app/stage.ts'
import { placeView } from './app/views.ts'
import { createSpinUi } from './ui/spin.ts'

// Thin wiring. The parts: app/ (renderer, stage per quality level, fixed views, the session = demo or game, HUD,
// context loss, debug hooks), game/controller.ts (strokes), render/ (the picture). URL parameters: params.ts and
// CLAUDE.md (?table, ?q, ?cam, &view, &demo, &freeze, &hud; debug hooks only with ?debug=1).
setLang(langFrom(navigator.language))
document.documentElement.lang = langFrom(navigator.language)
const canvas = document.getElementById('view') as HTMLCanvasElement
canvas.setAttribute('aria-label', t('page.table'))
const loading = loadingScreen(document.getElementById('loading')!)
const params = new URLSearchParams(location.search)
const { kind, freezeAt, view, demo, guides: guidesParam } = readParams(params)
const gameKind: GameKind = kind === 'pool' ? '8ball' : 'snooker'
const { renderer, auto } = createRenderer(canvas, params, () => loading.fail('error.webgl'))
const scene = new Scene()
scene.background = new Color(0x050404)
const table = makeTable(kind)
const camera = new PerspectiveCamera(40, 1, 0.02, 50)
// the aim guides live in the scene itself (not in a stage): a quality swap leaves them as they are
const guideLayer = new GuideLayer(table.R, kind === 'snooker')
scene.add(guideLayer.group)
let guideLevel: GuideLevel = guidesParam
const levels = createLevels({ renderer, scene, camera, table, kind: gameKind }, auto.level)
let stage: Stage = levels.current
scene.add(stage.root)
// the pre-filtered HDRI (shared by every level); pagehide frees it, a return from the back/forward cache (the page
// and its context live on) loads it again — a lost context reloads it on restore itself
let disposeEnvironment = loadEnvironment(renderer, scene)
window.addEventListener('pagehide', () => disposeEnvironment())
window.addEventListener('pageshow', (e) => {
  if (e.persisted && !context.lost) disposeEnvironment = loadEnvironment(renderer, scene)
})

// --- camera, post-processing, the in-game camera rig (none for a fixed screenshot view) ---------------------------
const post = new Post(renderer, scene, camera)
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const rig = new CameraRig(camera, () => reducedMotion.matches)
rig.mode = CAM_MODES.find((m) => m === params.get('cam')) ?? 'aim'
/** The camera mode the player picked (key C); during a shot from the aim camera the tv camera watches. */
let chosenCam: CamMode = rig.mode
// depth of field only in the spectator views, and never for viewers who asked for reduced motion
const spectator = () => (view === null ? rig.mode === 'tv' : view === 'angle' || view === 'film' || view === 'wide')
function configure(q: Quality): void {
  renderer.shadowMap.enabled = QUALITY[q].shadowMap > 0
  post.configure(QUALITY[q], { dof: spectator() && !reducedMotion.matches })
}
function setCam(m: CamMode): void {
  if (rig.mode === m) return
  rig.mode = m
  configure(levels.level) // switches depth of field on or off; the chain itself is not rebuilt
  hud.update()
}
function resize(): void {
  const [w, h] = [window.innerWidth, window.innerHeight]
  const ratio = Math.min(window.devicePixelRatio, QUALITY[levels.level].pixelRatio)
  renderer.setPixelRatio(ratio)
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  if (view === null) {
    rig.fit(table, w / h)
    rig.update(0)
  } else placeView(camera, table, kind, view, w / h)
  post.setSize(w, h, ratio)
  guideLayer.setResolution(w * ratio, h * ratio, ratio)
  // the spectator views keep the table sharp: focus at the table centre's depth along the view direction
  post.setFocus(-camera.position.dot(camera.getWorldDirection(new Vector3())))
}

// --- what is on the table, the buttons, the debug hooks ------------------------------------------------------------
// strokes are simulated in a worker; `?debug=1&sync=1` forces the main thread (the e2e counter run proves the check sees a blocking stroke)
const noteEl = document.getElementById('note')!
let noteTimer = 0
function note(k: 'workerFallback' | 'cueBlocked', ms = 8000): void {
  noteEl.textContent = t(`note.${k}`)
  noteEl.hidden = false
  clearTimeout(noteTimer)
  noteTimer = window.setTimeout(() => (noteEl.hidden = true), ms)
}
const workerRunner = new WorkerRunner(browserWorker, () => note('workerFallback'))
const runner = params.get('debug') === '1' && params.get('sync') === '1' ? new SyncRunner() : workerRunner
const session = createSession({ canvas, camera, rig, table, kind: gameKind, runner, demo, freezeAt, lost: () => context.lost, setCam, chosenCam: () => chosenCam, note: (k) => note(k, 3500) })
stage.balls.update(session.snap, 0)
function cycleCam(): void {
  if (view !== null) return
  chosenCam = CAM_MODES[(CAM_MODES.indexOf(chosenCam) + 1) % CAM_MODES.length]!
  if (!session.playing() || chosenCam !== 'aim') setCam(chosenCam)
  hud.update()
}
const hudHidden = view !== null || params.get('hud') === '0'
const hud = createHud({ kind, hidden: hudHidden, hint: session.interactive, chosenCam: () => chosenCam, cycleCam, guideLevel: () => guideLevel })
bindGuideKey(() => {
  guideLevel = GUIDE_LEVELS[(GUIDE_LEVELS.indexOf(guideLevel) + 1) % GUIDE_LEVELS.length]!
  hud.update()
})
const spinUi = createSpinUi(document.getElementById('spin-ui')!, session)
bindCameraKey(cycleCam)
let frames = 0
const debug = installDebug({
  params, scene, renderer, camera, canvas, table, kind: gameKind, post, levels,
  stage: () => stage, shots: () => session.strikes, playing: session.playing, frames: () => frames,
  lost: () => context.lost, settled: () => view !== null || rig.settled,
  sim: () => (runner === workerRunner ? workerRunner.stats : { mode: 'sync' }),
  cue: () => (session.interactive ? session.cueOnScreen() : null), snap: () => session.snap,
  aim: session.debugState, debugAim: session.debugAim,
  mode: () => (view === null ? rig.mode : null), rig, rigActive: view === null,
})
reducedMotion.addEventListener('change', () => configure(levels.level))
window.addEventListener('resize', resize)
resize()
configure(levels.level)

// --- stage swaps: a new quality level, or a lost WebGL context rebuilt -----------------------------------------------
/** Frames not counted by automatic quality after a level change (the new level's shaders compile on its first frames). */
const SETTLE = 30
let settle = SETTLE
/** A new stage into the scene; orientations, running drops and flights carry over from the old one. */
function swapIn(next: Stage, old: Stage): void {
  next.balls.carry(old.balls)
  old.root.removeFromParent()
  scene.add(next.root)
  stage = next
}
const context = watchContext(canvas, {
  lost() {
    // the GL calls are no-ops now: free what lived on the GPU, build the stage anew on the CPU side
    disposeEnvironment()
    post.dispose()
    const old = stage
    swapIn(levels.reset(), old)
    stage.balls.update(session.snap, 0)
    debug.applyHide()
  },
  restored() {
    loading.clearError()
    disposeEnvironment = loadEnvironment(renderer, scene)
    configure(levels.level)
    resize()
    settle = SETTLE
  },
  giveUp: () => loading.fail('error.contextLost'),
})
function onSwap(next: Stage, q: Quality): void {
  swapIn(next, stage)
  configure(q)
  resize()
  debug.swapped()
  settle = SETTLE
}

const clock: Clock = { last: null }
let lastNow: number | null = null
function frame(now: number): void {
  // automatic quality sees the real frame time (it ignores pauses over half a second); playback gets the capped step
  const raw = lastNow === null ? 0 : (now - lastNow) / 1000
  lastNow = now
  const dt = advance(clock, now)
  const { step, played } = session.advance(dt)
  if (played || session.interactive) stage.balls.update(session.snap, step)
  stage.cue.pose(view === null ? session.cueView() : null)
  guideLayer.set(view === null ? session.guide() : null, guideLevel)
  guideLayer.update(camera)
  spinUi.update(!hudHidden && session.canAim())
  if (played) debug.balls(session.playT, freezeAt !== null && session.playT >= freezeAt)
  // a stage being prepared for a new level follows the playback, so it is in step when it is swapped in
  levels.preparing?.balls.update(session.snap, step)
  if (view === null) {
    // during a shot the tv camera leans towards the moving balls (and stays when they stop); at rest: the table centre
    const a = session.action()
    if (!session.playing()) rig.follow(null)
    else if (a) rig.follow(a)
    rig.update(dt)
    if (rig.mode === 'tv') post.setFocus(rig.focusDistance())
  }
  if (!context.lost) {
    levels.tick(onSwap)
    updateLamp(stage.lamp, table, camera.position.y, dt)
    post.render()
    frames++
    // automatic quality: the frame time decides; nothing is measured while a level change is on its way
    if (settle > 0) settle--
    else if (!levels.pending && auto.frame(raw)) levels.request(auto.level)
  }
  if (frames > 0) loading.firstFrame()
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
