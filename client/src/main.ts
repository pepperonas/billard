import { ACESFilmicToneMapping, Color, DefaultLoadingManager, Group, HalfFloatType, PCFShadowMap, PerspectiveCamera, Plane, Raycaster, Scene, type Texture, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget } from 'three'
import { makeTable, type Vec2 } from '../../shared/sim/index.ts'
import { baulkX, newGame, type Game, type GameKind } from '../../shared/game/index.ts'
import { advance, type Clock } from './clock.ts'
import { recordShot, type Playback, type Snapshot } from './playback.ts'
import { BallSet } from './render/balls.ts'
import { langFrom, setLang, t, type Key } from './i18n.ts'
import { CAM_MODES, CameraRig, tableCorners, type CamMode } from './render/camera.ts'
import { fromThree, toThree } from './render/coords.ts'
import { readParams, type View } from './params.ts'
import { aimDir, dragToShot, freeSpot, grabs, ready, sandboxInput } from './sandbox.ts'
import { rendererName, startLevel } from './render/gpu.ts'
import { buildLighting, EXPOSURE, loadEnvironment, updateLamp } from './render/lighting.ts'
import { disposeTree, texturesOf } from './render/dispose.ts'
import { LevelSwap } from './render/levels.ts'
import { passesFor, Post } from './render/post.ts'
import { AUTO_MAX, AutoQuality, QUALITY, type Quality } from './render/quality.ts'
import { buildRoom } from './render/room.ts'
import { buildTable, tableStats } from './render/table.ts'

setLang(langFrom(navigator.language))
document.documentElement.lang = langFrom(navigator.language)
const canvas = document.getElementById('view') as HTMLCanvasElement
canvas.setAttribute('aria-label', t('page.table'))
const loading = document.getElementById('loading')!
loading.textContent = t('loading')
/** A message the page cannot recover from by itself (no WebGL, the graphics context gone): shown in place of the loading text. */
function fail(key: Key): void {
  loading.textContent = t(key)
  loading.classList.remove('done')
  loading.classList.add('error')
  loading.hidden = false
}

// ?table=pool|snooker&q=low|medium|high|ultra&cam=aim|top|tv (the in-game cameras, key C cycles them).
// Fixed views for the screenshot and perf scripts: &view=top|angle|pocket|middle|rail|rack|wide|film (no camera rig);
// &demo=break plays a fixed break in a loop, &demo=jump a jump shot off the table (pool); &freeze=<s> stops the
// playback clock at that time (screenshots); &hud=0 hides the buttons. Without a demo the sandbox stroke is live.
// Wrong values are dropped with a console warning (params.ts), never thrown.
const params = new URLSearchParams(location.search)
const page = readParams(params)
const { kind, freezeAt } = page
/** A fixed screenshot view, or null: the camera rig. */
const view: View | null = page.view
/** The demo shot played in a loop, or null: the sandbox (also when the demo cannot be played, see below). */
let demo = page.demo

// antialias (MSAA on the default framebuffer) is only used on low, where the scene draws straight to the screen;
// with a chain only the final full-screen pass lands there and the MSAA is wasted. It is fixed at context creation, so
// switching it per level would mean recreating the renderer (and everything on the GPU) — not done, see the task-5 report.
// So it stays on for every level (low is the level of the weakest devices, where the jagged edges would show most).
// high-performance: on a laptop with two GPUs, the dedicated one.
let renderer: WebGLRenderer
try {
  renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
} catch (e) {
  // no WebGL at all (switched off, blocked, unsupported): say so instead of a black page with an eternal loading text
  fail('error.webgl')
  throw e
}
// ?q= pins a level; without it the start level is judged by the graphics chip and automatic quality moves on from there
const asked = (['low', 'medium', 'high', 'ultra'] as const).find((q) => q === params.get('q'))
const mobile = /Mobi|Android|iPhone|iPad/.test(navigator.userAgent)
// phones step up to medium at most (the spec: no ambient occlusion, no depth of field on phones); ?q= still pins any level
const auto = new AutoQuality(asked, startLevel(rendererName(renderer.getContext()), mobile), mobile ? 'medium' : AUTO_MAX)
// the renderer tone-maps only when it draws to the screen (low); with a chain the OutputPass applies the same ACES
renderer.toneMapping = ACESFilmicToneMapping
renderer.toneMappingExposure = EXPOSURE
renderer.shadowMap.type = PCFShadowMap
const scene = new Scene()
scene.background = new Color(0x050404)
const table = makeTable(kind)
const gameKind: GameKind = kind === 'pool' ? '8ball' : 'snooker'

// --- one stage per quality level: table, the dark club's lighting, the room, the balls ------------------------------
type Stage = { q: Quality; root: Group; table: Group; lamp: Group; balls: BallSet; buildMs: number; compiled: 'no' | 'pending' | 'yes'; upload: Texture[] | null }
function buildStage(q: Quality): Stage {
  const root = new Group()
  root.name = `stage-${q}`
  const tableGroup = buildTable(table, q)
  const lighting = buildLighting(table, q)
  const t0 = performance.now()
  const balls = new BallSet(gameKind, table.R, q, table)
  const buildMs = performance.now() - t0
  root.add(tableGroup, lighting.group, buildRoom(table, q), balls.group)
  return { q, root, table: tableGroup, lamp: lighting.lamp, balls, buildMs, compiled: 'no', upload: null }
}
/**
 * Ready to be shown: every texture has its image, every ball its number, then its shaders are compiled (in the
 * background where the browser can, KHR_parallel_shader_compile) and its textures uploaded a few per frame, so the
 * swap does not stall on its first frame.
 */
function stageReady(s: Stage): boolean {
  if (s.compiled === 'pending' || s.balls.unpainted > 0) return false
  if (s.compiled === 'yes') {
    // then the textures go up to the GPU, two per frame, instead of all on the swap frame
    s.upload ??= [...texturesOf(s.root)]
    for (let i = 0; i < 2 && s.upload.length; i++) renderer.initTexture(s.upload.pop()!)
    return s.upload.length === 0
  }
  for (const t of texturesOf(s.root)) if (t.image == null) return false
  s.compiled = 'pending'
  // compiled as it will be drawn: in a scene with the same environment and only its own lights (the old stage's
  // lights in the real scene would change the light counts, and with them the programs), with its level's shadow switch
  const target = new Scene()
  target.environment = scene.environment
  target.environmentIntensity = scene.environmentIntensity
  // and into the kind of target it will draw to: with a chain the scene goes into a linear half-float target and is
  // not tone-mapped there (the programs differ from the ones for the screen)
  const shadows = renderer.shadowMap.enabled
  const before = renderer.getRenderTarget()
  const into = passesFor(QUALITY[s.q]).length ? new WebGLRenderTarget(1, 1, { type: HalfFloatType }) : null
  renderer.shadowMap.enabled = QUALITY[s.q].shadowMap > 0
  renderer.setRenderTarget(into)
  const done = () => {
    s.compiled = 'yes'
  }
  try {
    renderer.compileAsync(s.root, camera, target).then(done, done)
  } catch {
    done()
  } finally {
    renderer.setRenderTarget(before)
    renderer.shadowMap.enabled = shadows
    into?.dispose()
  }
  return false
}
function disposeStage(s: Stage, keep: Stage | null): void {
  s.root.removeFromParent()
  s.balls.dispose()
  s.root.remove(s.balls.group)
  disposeTree(s.root, keep ? texturesOf(keep.root) : new Set())
}
const levels = new LevelSwap<Stage>(auto.level, buildStage, stageReady, disposeStage)
let stage = levels.current
scene.add(stage.root)
// the handle frees the pre-filtered HDRI (shared by every level; a context loss rebuilds it, Task 6)
let disposeEnvironment = loadEnvironment(renderer, scene)
window.addEventListener('pagehide', () => disposeEnvironment())
// back from the back/forward cache: the page and its context live on, but the environment was freed on pagehide (the
// balls would lose their reflections). Load it again; a lost context reloads it on restore itself.
window.addEventListener('pageshow', (e) => {
  if (e.persisted && !lost) disposeEnvironment = loadEnvironment(renderer, scene)
})

// debug hooks (the screenshot, perf and e2e scripts pass ?debug=1): the scene, &hide=name,name hides objects by name
const debug = params.get('debug') === '1'
function applyHide(): void {
  for (const name of (params.get('hide') ?? '').split(',').filter(Boolean)) scene.traverse((o) => {
    if (o.name === name) o.visible = false
  })
}
if (debug) {
  ;(window as unknown as { __scene?: Scene }).__scene = scene
  applyHide()
}

const camera = new PerspectiveCamera(40, 1, 0.02, 50)
const look = (x: number, y: number, z: number) => camera.lookAt(x, y, z)
function place(aspect: number): void {
  if (view === null) return
  const L = table.length + 0.35
  const W = table.width + 0.35
  const vfov = (camera.fov * Math.PI) / 180
  const fitH = (h: number, w: number) => Math.max(h / 2 / Math.tan(vfov / 2), w / 2 / (Math.tan(vfov / 2) * aspect))
  if (view === 'top') {
    camera.position.set(0, fitH(W, L) * 1.04, 0.0001)
    look(0, 0, 0)
  } else if (view === 'pocket') {
    // close look into a corner pocket from the playing surface
    const c = table.pockets[0]!.c
    camera.position.set(c.x + 0.62, 0.34, -c.y - 0.5)
    look(c.x + 0.06, -0.02, -c.y - 0.06)
  } else if (view === 'middle') {
    const c = table.pockets[4]!.c
    camera.position.set(c.x + 0.42, 0.3, -c.y - 0.5)
    look(c.x, -0.02, -c.y - 0.03)
  } else if (view === 'rack') {
    // close look at the rack (pool: foot spot, snooker: the reds behind the pink) from a low angle
    const fx = kind === 'pool' ? table.length / 4 + 0.08 : table.length / 4 + 0.12
    camera.position.set(fx - 0.52, 0.2, 0.3)
    look(fx, 0.02, 0)
  } else if (view === 'film') {
    // the spectator view at a lower pitch, below the lamp: its glowing underside across the top of the frame
    camera.position.set(-table.length * 0.95, 0.62, table.width * 1.3)
    look(table.length * 0.12, 0.2, -table.width * 0.25)
  } else if (view === 'wide') {
    // from behind the near-left corner, low, across the table towards the bar on the far wall
    camera.position.set(-table.length / 2 - 0.9, 0.75, table.width / 2 + 1.5)
    look(table.length * 0.25, 0.15, -table.width / 2 - 1.2)
  } else if (view === 'rail') {
    // along the near long cushion: profile, diamonds, rail
    camera.position.set(-table.length / 2 + 0.25, 0.2, table.width / 2 - 0.28)
    look(0.1, 0, table.width / 2 + 0.03)
  } else {
    // 'angle'
    const d = fitH(W, L) * 1.05
    camera.position.set(-table.length * 0.62, d * 0.62, d * 0.78)
    look(0, -0.12, 0)
  }
}

// --- the picture's last stage: post-processing per level --------------------------------------------------------
const post = new Post(renderer, scene, camera)
if (params.get('debug') === '1' && params.has('msaa')) post.samplesOverride = Number(params.get('msaa'))
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
// the in-game cameras (without a fixed screenshot view)
const rig = new CameraRig(camera, () => reducedMotion.matches)
const askedCam = CAM_MODES.find((m) => m === params.get('cam'))
rig.mode = askedCam ?? 'aim'
/** The camera mode the player picked (key C); during a shot from the aim camera the tv camera watches. */
let chosenCam: CamMode = rig.mode
// depth of field only in the spectator views, and never for viewers who asked for reduced motion
const spectator = () => (view === null ? rig.mode === 'tv' : view === 'angle' || view === 'film' || view === 'wide')
const ratioFor = (q: Quality) => Math.min(window.devicePixelRatio, QUALITY[q].pixelRatio)
function configure(q: Quality): void {
  const s = QUALITY[q]
  renderer.shadowMap.enabled = s.shadowMap > 0
  post.configure(s, { dof: spectator() && !reducedMotion.matches })
}
reducedMotion.addEventListener('change', () => configure(levels.level))
function setCam(m: CamMode): void {
  if (rig.mode === m) return
  rig.mode = m
  configure(levels.level) // switches depth of field on or off; the chain itself is not rebuilt
  hud.update()
}

function resize(): void {
  const w = window.innerWidth
  const h = window.innerHeight
  const ratio = ratioFor(levels.level)
  renderer.setPixelRatio(ratio)
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  if (view === null) {
    rig.fit(table, w / h)
    rig.update(0)
  } else place(w / h)
  post.setSize(w, h, ratio)
  // the spectator views keep the table sharp: the focus is the table centre's depth along the view direction (what
  // the bokeh shader compares with), the room before and behind it softens
  post.setFocus(-camera.position.dot(camera.getWorldDirection(new Vector3())))
}
window.addEventListener('resize', resize)
resize()
configure(levels.level)

// Test hook for the screenshot script (debug only): textures loaded, plus table statistics.
const hook = window as unknown as { __table?: { ready: boolean; stats: ReturnType<typeof tableStats> } }
if (debug) hook.__table = { ready: false, stats: tableStats(stage.table) }
DefaultLoadingManager.onLoad = () => {
  if (hook.__table) hook.__table.ready = true
}

// --- balls: the opening position, or with ?demo=break a fixed break played in a loop ---------------------------------
const rest = (g: Game): Snapshot => ({
  t: 0,
  balls: g.world.balls.map((b) => ({ id: b.id, x: b.p.x, y: b.p.y, z: b.z, wx: 0, wy: 0, wz: 0, potted: b.potted, out: false })),
})
/** The demo shot. Break: cue ball behind the head string (pool) or in the D (snooker), centred hit at power 8 into
 * the rack. Jump (pool): elevated cue (0.6) at power 6, 45° towards the near long cushion, the cue ball leaves the table. */
function demoShot(): Playback {
  if (demo === 'jump') {
    const g = newGame(gameKind, 1, 0)
    const r = recordShot(g, { shot: { dir: { x: 1, y: -1 }, power: 6, a: 0, b: 0, elev: 0.6 }, place: { x: -table.length / 4 - 0.05, y: 0 } })
    if (!r.playback || !r.result.ok || !r.result.events.some((e) => e.type === 'offTable')) throw new Error('demo jump: no ball left the table')
    return r.playback
  }
  const g = newGame(gameKind, 1, 0)
  const place = kind === 'pool' ? { x: -table.length / 4 - 0.05, y: -0.2 } : { x: baulkX(table) - 0.1, y: 0.06 }
  const apex = kind === 'pool' ? { x: table.length / 4, y: 0 } : { x: table.length / 4 + 2 * table.R, y: 0 }
  const dir = { x: apex.x - place.x, y: apex.y - place.y }
  const r = recordShot(g, { shot: { dir, power: 8, a: 0, b: 0, elev: 0.087 }, place })
  if (!r.playback) throw new Error('demo break rejected')
  return r.playback
}
const PAUSE = 2.5
/** The demo's recorded shot: simulated once and replayed in a loop (sampling handles time going back). */
let demoPlayback: Playback | null = null
if (demo) {
  try {
    demoPlayback = demoShot()
  } catch (e) {
    // a demo that cannot be played (rejected, no ball off the table): the sandbox instead of a dead page
    console.warn(`?demo=${demo} could not be played, using the sandbox`, e)
    demo = null
  }
}
let playback: Playback | null = demoPlayback
let playT = 0

// --- the sandbox (temporary, replaced by the real cue controls in step 5): one game, strokes by dragging --------
const sandbox = demo === null
let game = newGame(gameKind, 1, 0)
/** Where the cue ball waits when the rules give ball in hand (placed automatically, passed with the stroke). */
let inHand: Vec2 | null = null
/** Snapshot of the game at rest at time `t` (the cue ball shown at its automatic place when it is in hand). */
function restOf(g: Game, t: number): Snapshot {
  inHand = freeSpot(g)
  return {
    t,
    balls: g.world.balls.map((b) => {
      const p = b.id === 0 && inHand ? inHand : b.p
      const potted = b.id === 0 && inHand ? false : b.potted
      return { id: b.id, x: p.x, y: p.y, z: b.z, wx: 0, wy: 0, wz: 0, potted, out: false }
    }),
  }
}
const cuePos = (): Vec2 => {
  const c = snap.balls.find((b) => b.id === 0)!
  return { x: c.x, y: c.y }
}
function aimRig(): void {
  const c = cuePos()
  rig.aim(c, aimDir(game, c))
}
let snap = sandbox ? restOf(game, 0) : rest(newGame(gameKind, 1, 0))
stage.balls.update(snap, 0)
if (sandbox) aimRig()
/** Seconds the end of a shot stays as it was before the rest position (with a cue ball in hand) is shown. */
const SETTLE_AFTER = 0.5
let shots = 0

function strike(pointer: Vec2): void {
  const shot = dragToShot(cuePos(), pointer)
  if (!shot) return
  game = ready(game)
  try {
    const r = recordShot(game, sandboxInput(game, shot, inHand))
    if (!r.playback) {
      console.warn('sandbox stroke rejected', r.result)
      snap = restOf(game, snap.t)
      return
    }
    playback = r.playback
    playT = 0
    shots++
    // the aim camera hands over to the tv camera while the balls run
    if (rig.mode === 'aim') setCam('tv')
  } catch (e) {
    // a simulation timeout: start afresh rather than stop the page
    console.warn('sandbox stroke failed', e)
    game = newGame(gameKind, (game.seed + 1) >>> 0, 0)
    snap = restOf(game, 0)
  }
}
/** After a shot: the rules settle (decision, new game), the balls rest, the camera goes back to the player's choice. */
function shotDone(): void {
  playback = null
  game = ready(game)
  snap = restOf(game, playT)
  aimRig()
  setCam(chosenCam)
}

// pointer: press on (or near) the cue ball, drag away, release — on the cloth plane through the balls' centres
const ray = new Raycaster()
const clothPlane = new Plane(new Vector3(0, 1, 0), -table.R)
function onCloth(e: { clientX: number; clientY: number }): Vec2 | null {
  const r = canvas.getBoundingClientRect()
  ray.setFromCamera(new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera)
  const hit = ray.ray.intersectPlane(clothPlane, new Vector3())
  return hit ? fromThree(hit, table.R).p : null
}
/** The cue ball on screen (CSS px) and its radius there. */
function cueOnScreen(): { x: number; y: number; r: number } {
  const c = cuePos()
  const r = canvas.getBoundingClientRect()
  const centre = toThree(c, 0, table.R)
  const p = centre.clone().project(camera)
  const edge = centre.clone().addScaledVector(new Vector3().setFromMatrixColumn(camera.matrixWorld, 0), table.R).project(camera)
  const x = r.left + ((p.x + 1) / 2) * r.width
  const y = r.top + ((1 - p.y) / 2) * r.height
  return { x, y, r: Math.abs(edge.x - p.x) * 0.5 * r.width }
}
let drag: { id: number } | null = null
if (sandbox) {
  canvas.addEventListener('pointerdown', (e) => {
    // the primary button only (a right or middle press is no stroke); no input while the balls run
    if (e.button !== 0 || playback || drag || lost) return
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
    const p = onCloth(e)
    if (p) strike(p)
  })
  window.addEventListener('pointercancel', (e) => {
    if (drag && e.pointerId === drag.id) drag = null
  })
}

// --- buttons: camera mode and the table (8-ball / snooker) -------------------------------------------------------
const camKey: Record<CamMode, Key> = { aim: 'cam.aim', top: 'cam.top', tv: 'cam.tv' }
function cycleCam(): void {
  if (view !== null) return
  chosenCam = CAM_MODES[(CAM_MODES.indexOf(chosenCam) + 1) % CAM_MODES.length]!
  if (!playback || chosenCam !== 'aim') setCam(chosenCam)
  hud.update()
}
const hud = (() => {
  const box = document.getElementById('hud')!
  const camBtn = document.getElementById('cam-btn') as HTMLButtonElement
  const tableBtn = document.getElementById('table-btn') as HTMLButtonElement
  const hint = document.getElementById('hint')!
  box.hidden = view !== null || params.get('hud') === '0'
  hint.hidden = !sandbox || box.hidden
  hint.textContent = t('hint.drag')
  tableBtn.textContent = t(kind === 'pool' ? 'hud.toSnooker' : 'hud.toPool')
  tableBtn.title = t('hud.tableKey')
  tableBtn.addEventListener('click', () => {
    const q = new URLSearchParams(location.search)
    q.set('table', kind === 'pool' ? 'snooker' : 'pool')
    location.search = q.toString()
  })
  camBtn.addEventListener('click', cycleCam)
  const update = () => {
    camBtn.textContent = `${t('hud.camera')}: ${t(camKey[chosenCam])}`
    camBtn.title = t('hud.cameraKey')
  }
  update()
  return { update }
})()
/** Typing into a field (later: names, chat) must not switch the camera. */
function editable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
}
window.addEventListener('keydown', (e) => {
  // a held key repeats: one press, one camera step
  if ((e.key === 'c' || e.key === 'C') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !editable(e.target)) cycleCam()
})

// --- a lost WebGL context (GPU reset, driver update, too many contexts): rebuild everything on the GPU ----------
let lost = false
/** Milliseconds without a restored context before the page asks for a reload. */
const LOST_MESSAGE_AFTER = 4000
let lostTimer: ReturnType<typeof setTimeout> | undefined
canvas.addEventListener('webglcontextlost', (e) => {
  // without preventDefault the browser never restores the context
  e.preventDefault()
  lost = true
  // most losses come back within a second or two; one that does not needs a reload, and the page says so
  lostTimer = setTimeout(() => fail('error.contextLost'), LOST_MESSAGE_AFTER)
  // free while the context is gone (the GL calls are silent no-ops then), build the CPU side anew
  disposeEnvironment()
  post.dispose()
  const old = stage
  old.root.removeFromParent()
  stage = levels.reset()
  // the old balls are freed but their state is plain data: orientations and running drops carry over
  stage.balls.carry(old.balls)
  scene.add(stage.root)
  stage.balls.update(snap, 0)
  if (debug) applyHide()
})
canvas.addEventListener('webglcontextrestored', () => {
  clearTimeout(lostTimer)
  if (loading.classList.contains('error')) {
    loading.classList.remove('error')
    loading.textContent = t('loading')
    loading.hidden = true
  }
  // three.js has reset its own GL state by now (its listener came first); our part: the composer, the environment
  disposeEnvironment = loadEnvironment(renderer, scene)
  configure(levels.level)
  resize()
  settle = SETTLE
  lost = false
})

const ballHook = window as unknown as { __balls?: { t: number; frozen: boolean; buildMs: number; paintMs: () => number; unpainted: () => number } }
const hookInfo = { buildMs: stage.buildMs, paintMs: () => stage.balls.paintMs, unpainted: () => stage.balls.unpainted }
if (debug) ballHook.__balls = { t: 0, frozen: false, ...hookInfo }
type QualityHook = {
  level: () => Quality
  passes: () => string[]
  pending: () => boolean
  swaps: number
  /** Ask for a level as automatic quality would (debug: level-change tests). */
  request: (q: Quality) => void
  memory: () => { geometries: number; textures: number; programs: number }
}
const qualityHook = window as unknown as { __quality?: QualityHook }
if (debug)
  qualityHook.__quality = {
    level: () => levels.level,
    passes: () => post.passes,
    pending: () => levels.pending,
    swaps: 0,
    request: (q) => levels.request(q),
    memory: () => ({ ...renderer.info.memory, programs: renderer.info.programs?.length ?? 0 }),
  }
let frames = 0
// e2e hook (debug only): the game state, the table corners on screen, the camera mode
type BillardHook = {
  state: () => unknown
  cornersOnScreen: () => { corners: { x: number; y: number }[]; width: number; height: number; cameraAspect: number; canvasAspect: number }
  mode: () => CamMode | null
}
if (debug)
  (window as unknown as { __billard?: BillardHook }).__billard = {
    state: () => ({
      kind: gameKind,
      shots,
      playing: playback !== null,
      frames,
      contextLost: lost,
      settled: view !== null || rig.settled,
      ready: hook.__table?.ready === true && stage.balls.unpainted === 0,
      cue: sandbox ? cueOnScreen() : null,
      balls: snap.balls.map((b) => ({ id: b.id, x: b.x, y: b.y, potted: b.potted })),
    }),
    cornersOnScreen: () => {
      const r = canvas.getBoundingClientRect()
      const corners = tableCorners(table).map((p) => {
        const q = p.project(camera)
        return { x: r.left + ((q.x + 1) / 2) * r.width, y: r.top + ((1 - q.y) / 2) * r.height }
      })
      return { corners, width: window.innerWidth, height: window.innerHeight, cameraAspect: camera.aspect, canvasAspect: r.width / r.height }
    },
    mode: () => (view === null ? rig.mode : null),
  }

/** Frames not counted by automatic quality after a level change (the new level's shaders compile on its first frames). */
const SETTLE = 30
let settle = SETTLE
function onSwap(next: Stage, q: Quality): void {
  // the numbers keep facing where they did, a falling ball keeps falling
  next.balls.carry(stage.balls)
  stage.root.removeFromParent()
  scene.add(next.root)
  stage = next
  configure(q)
  resize()
  if (hook.__table) hook.__table.stats = tableStats(next.table)
  if (debug) {
    applyHide()
    qualityHook.__quality!.swaps++
  }
  settle = SETTLE
}

/** The tv camera leans towards the moving balls (their centre, three space), or the table centre when all rest. */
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

let loaded = false
const clock: Clock = { last: null }
let lastNow: number | null = null
function frame(now: number): void {
  // automatic quality sees the real frame time (it ignores pauses over half a second); playback gets the capped step
  const raw = lastNow === null ? 0 : (now - lastNow) / 1000
  lastNow = now
  const dt = advance(clock, now)
  let step = dt
  if (playback) {
    if (freezeAt !== null) step = Math.max(0, Math.min(playT + dt, freezeAt) - playT)
    playT += step
    if (!sandbox && playT > playback.duration + PAUSE) playT = 0
    snap = playback.sample(playT)
    if (sandbox && playT > playback.duration + SETTLE_AFTER) shotDone()
    stage.balls.update(snap, step)
    if (debug) ballHook.__balls = { t: playT, frozen: freezeAt !== null && playT >= freezeAt, ...hookInfo }
  } else if (sandbox) stage.balls.update(snap, step)
  // a stage being prepared for a new level follows the playback, so it is in step when it is swapped in
  levels.preparing?.balls.update(snap, step)
  if (view === null) {
    // during a shot the tv camera leans towards the moving balls (and stays when they stop); at rest: the table centre
    const a = action()
    if (!playback) rig.follow(null)
    else if (a) rig.follow(a)
    rig.update(dt)
    if (rig.mode === 'tv') post.setFocus(rig.focusDistance())
  }
  if (!lost) {
    levels.tick(onSwap)
    updateLamp(stage.lamp, table, camera.position.y, dt)
    post.render()
    frames++
    // automatic quality: the frame time decides; nothing is measured while a level change is on its way
    if (settle > 0) settle--
    else if (!levels.pending && auto.frame(raw)) levels.request(auto.level)
  }
  if (!loaded && frames > 0) {
    // after the first rendered frame: fade out, then leave the page (and the accessibility tree) for good
    loaded = true
    loading.classList.add('done')
    setTimeout(() => {
      if (!loading.classList.contains('error')) loading.hidden = true
    }, 400)
  }
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
