import { Color, PerspectiveCamera, Scene, Vector3 } from 'three'
import type { GameKind } from '../../shared/game/index.ts'
import { advance, type Clock } from './clock.ts'
import { setLang, t } from './i18n.ts'
import { CAM_MODES, CameraRig, type CamMode } from './render/camera.ts'
import { readParams, GUIDE_LEVELS, type GuideLevel } from './params.ts'
import { loadEnvironment, updateLamp } from './render/lighting.ts'
import { Post } from './render/post.ts'
import { QUALITY, type Quality } from './render/quality.ts'
import { watchContext } from './app/context.ts'
import { installDebug } from './app/debug.ts'
import { bindCameraKey, bindGuideKey, createHud } from './app/hud.ts'
import { loadingScreen } from './app/loading.ts'
import { createRenderer } from './app/renderer.ts'
import { createSession, type Mode, type Session } from './app/session.ts'
import { createFlow } from './app/flow.ts'
import { buildTableScene, disposeTableScene, type TableScene } from './app/table-scene.ts'
import { SyncRunner } from './game/controller.ts'
import { SyncTrainer } from './game/training.ts'
import { browserWorker, WorkerRunner } from './sim/runner.ts'
import type { Stage } from './app/stage.ts'
import { placeView } from './app/views.ts'
import { createSpinUi } from './ui/spin.ts'
import { modalOpen } from './ui/dialogs.ts'
import { loadSettings } from './ui/settings.ts'

// Thin wiring. The parts: app/ (renderer, the table scene per game, stage per quality level, fixed views, the session =
// demo or game, the flow = menus, dialogs, scoreboard, HUD, context loss, debug hooks), game/ (strokes: rules or
// training), render/ (the picture), ui/ (menus, dialogs, scoreboard, settings). URL parameters: params.ts / CLAUDE.md.
const settings = loadSettings()
setLang(settings.lang)
document.documentElement.lang = settings.lang
const canvas = document.getElementById('view') as HTMLCanvasElement
canvas.setAttribute('aria-label', t('page.table'))
const loading = loadingScreen(document.getElementById('loading')!)
const params = new URLSearchParams(location.search)
const { kind: tableParam, freezeAt, view, demo, guides: guidesParam, guidesGiven, direct } = readParams(params)
const { renderer, auto } = createRenderer(canvas, params, () => loading.fail('error.webgl'))
if (!params.has('q') && settings.quality !== 'auto') auto.pin(settings.quality)
const scene = new Scene()
scene.background = new Color(0x050404)
const camera = new PerspectiveCamera(40, 1, 0.02, 50)
const sceneDeps = { renderer, scene, camera }
let ts: TableScene = buildTableScene(sceneDeps, tableParam === 'pool' ? '8ball' : 'snooker', auto.level)
const stage = (): Stage => ts.levels.current
let guideLevel: GuideLevel = guidesGiven ? guidesParam : settings.guides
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
let chosenCam: CamMode = rig.mode
const spectator = () => (view === null ? rig.mode === 'tv' : view === 'angle' || view === 'film' || view === 'wide')
function configure(q: Quality): void {
  renderer.shadowMap.enabled = QUALITY[q].shadowMap > 0
  post.configure(QUALITY[q], { dof: spectator() && !reducedMotion.matches })
}
function setCam(m: CamMode): void {
  if (rig.mode === m) return
  rig.mode = m
  configure(ts.levels.level)
  hud.update()
}
function resize(): void {
  const [w, h] = [window.innerWidth, window.innerHeight]
  const ratio = Math.min(window.devicePixelRatio, QUALITY[ts.levels.level].pixelRatio)
  renderer.setPixelRatio(ratio)
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  if (view === null) {
    rig.fit(ts.table, w / h)
    rig.update(0)
  } else placeView(camera, ts.table, ts.kind === '8ball' ? 'pool' : 'snooker', view, w / h)
  post.setSize(w, h, ratio)
  ts.guides.setResolution(w * ratio, h * ratio, ratio)
  post.setFocus(-camera.position.dot(camera.getWorldDirection(new Vector3())))
}

// --- what is on the table ------------------------------------------------------------------------------------------
const noteEl = document.getElementById('note')!
let noteTimer = 0
function note(k: 'workerFallback' | 'cueBlocked' | 'placeInvalid' | 'moveInvalid', ms = 8000): void {
  const key = k === 'placeInvalid' ? 'place.invalid' : k === 'moveInvalid' ? 'move.invalid' : (`note.${k}` as const)
  noteEl.textContent = t(key)
  noteEl.hidden = false
  clearTimeout(noteTimer)
  noteTimer = window.setTimeout(() => (noteEl.hidden = true), ms)
}
const workerRunner = new WorkerRunner(browserWorker, () => note('workerFallback'))
const syncRunner = Object.assign(new SyncRunner(), { train: (w: Parameters<SyncTrainer['train']>[0], i: Parameters<SyncTrainer['train']>[1]) => new SyncTrainer().train(w, i) })
const runner = params.get('debug') === '1' && params.get('sync') === '1' ? syncRunner : workerRunner
const hudHidden = view !== null || params.get('hud') === '0'
/** The start menu waits over the table (no input on it) until a game is chosen. */
let menuUp = !direct && !hudHidden
let seed = 1
function newSession(mode: Mode): Session {
  return createSession({
    canvas, camera, rig, table: ts.table, kind: ts.kind, mode, seed, runner, demo, freezeAt,
    lost: () => context.lost, blocked: () => menuUp || modalOpen(), setCam, chosenCam: () => chosenCam,
    note: (k) => note(k, 3500), result: (r) => flow.result(r),
  })
}
let session = newSession('match')
stage().balls.update(session.snap, 0)

/** A new game on the table: another table first if the game changed (no reload), then a fresh session. */
function setGame(kind: GameKind, mode: Mode): void {
  if (kind !== ts.kind) {
    const old = ts
    ts = buildTableScene(sceneDeps, kind, ts.levels.level)
    disposeTableScene(old, ts)
    debug.swapped()
  }
  session.dispose()
  seed = (seed + 1) >>> 0
  session = newSession(mode)
  stage().balls.reset()
  stage().balls.update(session.snap, 0)
  setCam(chosenCam)
  rig.follow(null)
  resize()
  configure(ts.levels.level)
}

function cycleCam(): void {
  if (view !== null) return
  chosenCam = CAM_MODES[(CAM_MODES.indexOf(chosenCam) + 1) % CAM_MODES.length]!
  if (!session.playing() || chosenCam !== 'aim') setCam(chosenCam)
  hud.update()
}
const blocked = () => menuUp || modalOpen()
const hud = createHud({
  hidden: hudHidden, chosenCam: () => chosenCam, cycleCam, guideLevel: () => guideLevel,
  menu: () => flow.pause(), undo: () => session.undo(), rerack: () => session.rerack(), replace: () => session.replace(),
})
const flow = createFlow({
  session: () => session,
  table: () => ts.table,
  camera,
  canvas,
  hidden: hudHidden,
  settings,
  start(c) {
    menuUp = false
    setGame(c.kind, c.mode)
  },
  preview(kind) {
    if (kind !== ts.kind) setGame(kind, 'match')
  },
  restart: () => setGame(ts.kind, session.mode),
  mainMenu() {
    menuUp = true
    setGame(ts.kind, 'match')
  },
  apply(s, prev) {
    if (s.lang !== prev.lang) setLang(s.lang)
    if (s.guides !== prev.guides) guideLevel = s.guides
    if (s.quality !== prev.quality && !params.has('q') && auto.pin(s.quality === 'auto' ? null : s.quality)) ts.levels.request(auto.level)
    hud.update()
  },
  menuOpen: () => menuUp,
})
if (menuUp) flow.openStart(tableParam === 'snooker' ? 'snooker' : '8ball')
bindGuideKey(() => {
  guideLevel = GUIDE_LEVELS[(GUIDE_LEVELS.indexOf(guideLevel) + 1) % GUIDE_LEVELS.length]!
  hud.update()
}, blocked)
const spinUi = createSpinUi(document.getElementById('spin-ui')!, { read: () => session.read(), setSpin: (a, b) => session.setSpin(a, b), setElev: (e) => session.setElev(e), spinMax: session.spinMax })
bindCameraKey(cycleCam, blocked)
let frames = 0
const debug = installDebug({
  params, scene, renderer, camera, canvas, table: () => ts.table, kind: () => ts.kind, post, levels: () => ts.levels,
  stage, shots: () => session.strikes, playing: () => session.playing(), frames: () => frames,
  lost: () => context.lost, settled: () => view !== null || rig.settled,
  sim: () => (runner === workerRunner ? workerRunner.stats : { mode: 'sync' }),
  cue: () => (session.interactive ? session.cueOnScreen() : null), snap: () => session.snap,
  aim: () => session.debugState(), debugAim: (p) => session.debugAim(p),
  mode: () => (view === null ? rig.mode : null), rig, rigActive: view === null,
  game: () => flow.debugState(), flow: flow.debug, setGame: (k, m) => flow.debug.start(k === 'snooker' ? 'snooker' : '8ball', m),
})
reducedMotion.addEventListener('change', () => configure(ts.levels.level))
window.addEventListener('resize', resize)
resize()
configure(ts.levels.level)

// --- stage swaps: a new quality level, or a lost WebGL context rebuilt -----------------------------------------------
const SETTLE = 30
let settle = SETTLE
function swapIn(next: Stage, old: Stage): void {
  next.balls.carry(old.balls)
  old.root.removeFromParent()
  scene.add(next.root)
}
const context = watchContext(canvas, {
  lost() {
    disposeEnvironment()
    post.dispose()
    const old = stage()
    swapIn(ts.levels.reset(), old)
    stage().balls.update(session.snap, 0)
    debug.applyHide()
  },
  restored() {
    loading.clearError()
    disposeEnvironment = loadEnvironment(renderer, scene)
    configure(ts.levels.level)
    resize()
    settle = SETTLE
  },
  giveUp: () => loading.fail('error.contextLost'),
})
function onSwap(next: Stage, q: Quality): void {
  // `tick` has already made `next` the current stage; the old one (`prevStage`) is still in the scene
  swapIn(next, prevStage)
  configure(q)
  resize()
  debug.swapped()
  settle = SETTLE
}
let prevStage: Stage = stage()

const clock: Clock = { last: null }
let lastNow: number | null = null
let time = 0
function frame(now: number): void {
  const raw = lastNow === null ? 0 : (now - lastNow) / 1000
  lastNow = now
  const dt = advance(clock, now)
  time += dt
  const { step, played } = session.advance(dt)
  const st = stage()
  if (played || session.interactive) st.balls.update(session.snap, step)
  st.cue.pose(view === null ? session.cueView() : null)
  ts.guides.set(view === null ? session.guide() : null, guideLevel)
  ts.guides.update(camera)
  const mk = view === null ? session.marker() : null
  ts.marker.show(mk?.p ?? null, mk?.state)
  ts.marker.setZone(mk?.zone ?? null)
  ts.marker.update(time, reducedMotion.matches)
  spinUi.update(!hudHidden && session.canAim())
  flow.frame()
  hud.frame({
    hint: session.canAim() && !session.rules()?.callDue && !menuUp,
    training: session.mode === 'training' && !menuUp,
    undo: session.undoable() > 0 && !session.striking && !session.playing(),
    replace: session.canReplace() && !menuUp,
    menu: menuUp,
    busy: session.striking || session.playing(),
  })
  if (played) debug.balls(session.playT, freezeAt !== null && session.playT >= freezeAt)
  ts.levels.preparing?.balls.update(session.snap, step)
  if (view === null) {
    // ball in hand from the aim camera: the top view while placing (the cue ball is dragged across the whole table),
    // the player's camera again once it is placed
    if (!session.playing() && !session.striking && chosenCam === 'aim') setCam(session.placing() ? 'top' : 'aim')
    const a = session.action()
    if (!session.playing()) rig.follow(null)
    else if (a) rig.follow(a)
    rig.update(dt)
    if (rig.mode === 'tv') post.setFocus(rig.focusDistance())
  }
  if (!context.lost) {
    prevStage = stage()
    ts.levels.tick(onSwap)
    updateLamp(stage().lamp, ts.table, camera.position.y, dt)
    post.render()
    frames++
    if (settle > 0) settle--
    else if (!ts.levels.pending && auto.frame(raw)) ts.levels.request(auto.level)
  }
  if (frames > 0) loading.firstFrame()
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
