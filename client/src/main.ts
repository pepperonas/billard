import { ACESFilmicToneMapping, Color, DefaultLoadingManager, Group, HalfFloatType, PCFShadowMap, PerspectiveCamera, Scene, type Texture, Vector3, WebGLRenderer, WebGLRenderTarget } from 'three'
import { makeTable } from '../../shared/sim/index.ts'
import { baulkX, newGame, type Game, type GameKind } from '../../shared/game/index.ts'
import { advance, type Clock } from './clock.ts'
import { recordShot, type Playback, type Snapshot } from './playback.ts'
import { BallSet } from './render/balls.ts'
import { langFrom, setLang, t } from './i18n.ts'
import { rendererName, startLevel } from './render/gpu.ts'
import { buildLighting, EXPOSURE, loadEnvironment, updateLamp } from './render/lighting.ts'
import { disposeTree, texturesOf } from './render/dispose.ts'
import { LevelSwap } from './render/levels.ts'
import { passesFor, Post } from './render/post.ts'
import { AutoQuality, QUALITY, type Quality } from './render/quality.ts'
import { buildRoom } from './render/room.ts'
import { buildTable, tableStats } from './render/table.ts'

setLang(langFrom(navigator.language))
document.documentElement.lang = langFrom(navigator.language)
const canvas = document.getElementById('view') as HTMLCanvasElement
canvas.setAttribute('aria-label', t('page.table'))
const loading = document.getElementById('loading')!
loading.textContent = t('loading')

// ?table=pool|snooker&view=top|angle|pocket|middle|rail|rack|wide|film&q=low|medium|high|ultra (views for the screenshot script)
// &demo=break plays a fixed break in a loop, &demo=jump a jump shot off the table (pool); &freeze=<s> stops the playback clock at that time (screenshots)
const params = new URLSearchParams(location.search)
const kind = params.get('table') === 'snooker' ? 'snooker' : 'pool'
const view = params.get('view') ?? 'angle'

const demo = (['break', 'jump'] as const).find((d) => d === params.get('demo')) ?? null
const freezeAt = params.has('freeze') ? Number(params.get('freeze')) : null

// antialias (MSAA on the default framebuffer) is only used on low, where the scene draws straight to the screen;
// with a chain only the final full-screen pass lands there and the MSAA is wasted. It is fixed at context creation, so
// switching it per level would mean recreating the renderer (and everything on the GPU) — not done, see the task-5 report
const renderer = new WebGLRenderer({ canvas, antialias: true })
// ?q= pins a level; without it the start level is judged by the graphics chip and automatic quality moves on from there
const asked = (['low', 'medium', 'high', 'ultra'] as const).find((q) => q === params.get('q'))
const auto = new AutoQuality(asked, startLevel(rendererName(renderer.getContext()), /Mobi|Android|iPhone|iPad/.test(navigator.userAgent)))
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
const disposeEnvironment = loadEnvironment(renderer, scene)
window.addEventListener('pagehide', disposeEnvironment)

// debug hooks (screenshot and perf scripts pass ?debug=1): the scene, &hide=name,name hides objects by name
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
    const d = fitH(W, L) * 1.05
    camera.position.set(-table.length * 0.62, d * 0.62, d * 0.78)
    look(0, -0.12, 0)
  }
}

// --- the picture's last stage: post-processing per level --------------------------------------------------------
const post = new Post(renderer, scene, camera)
if (params.get('debug') === '1' && params.has('msaa')) post.samplesOverride = Number(params.get('msaa'))
// depth of field only in the spectator views, and never for viewers who asked for reduced motion
const spectator = view === 'angle' || view === 'film' || view === 'wide'
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const ratioFor = (q: Quality) => Math.min(window.devicePixelRatio, QUALITY[q].pixelRatio)
function configure(q: Quality): void {
  const s = QUALITY[q]
  renderer.shadowMap.enabled = s.shadowMap > 0
  post.configure(s, { dof: spectator && !reducedMotion.matches })
}
reducedMotion.addEventListener('change', () => configure(levels.level))

function resize(): void {
  const w = window.innerWidth
  const h = window.innerHeight
  const ratio = ratioFor(levels.level)
  renderer.setPixelRatio(ratio)
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  place(w / h)
  post.setSize(w, h, ratio)
  // the spectator views keep the table sharp: the focus is the table centre's depth along the view direction (what
  // the bokeh shader compares with), the room before and behind it softens
  post.setFocus(-camera.position.dot(camera.getWorldDirection(new Vector3())))
}
window.addEventListener('resize', resize)
resize()
configure(levels.level)

// Test hook for the screenshot script: textures loaded, plus table statistics.
const hook = window as unknown as { __table?: { ready: boolean; stats: ReturnType<typeof tableStats> } }
hook.__table = { ready: false, stats: tableStats(stage.table) }
DefaultLoadingManager.onLoad = () => {
  hook.__table!.ready = true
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
let playback: Playback | null = demo ? demoShot() : null
let playT = 0
let snap = rest(newGame(gameKind, 1, 0))
stage.balls.update(snap, 0)

const ballHook = window as unknown as { __balls?: { t: number; frozen: boolean; buildMs: number; paintMs: () => number; unpainted: () => number } }
const hookInfo = { buildMs: stage.buildMs, paintMs: () => stage.balls.paintMs, unpainted: () => stage.balls.unpainted }
ballHook.__balls = { t: 0, frozen: false, ...hookInfo }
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

/** Frames not counted by automatic quality after a level change (the new level's shaders compile on its first frames). */
const SETTLE = 30
let settle = SETTLE
function onSwap(next: Stage, q: Quality): void {
  stage.root.removeFromParent()
  scene.add(next.root)
  stage = next
  configure(q)
  resize()
  hook.__table!.stats = tableStats(next.table)
  if (debug) {
    applyHide()
    qualityHook.__quality!.swaps++
  }
  settle = SETTLE
}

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
    if (playT > playback.duration + PAUSE) {
      playback = demoShot()
      playT = 0
    }
    snap = playback.sample(playT)
    stage.balls.update(snap, step)
    ballHook.__balls = { t: playT, frozen: freezeAt !== null && playT >= freezeAt, ...hookInfo }
  }
  // a stage being prepared for a new level follows the playback, so it is in step when it is swapped in
  levels.preparing?.balls.update(snap, step)
  levels.tick(onSwap)
  updateLamp(stage.lamp, table, camera.position.y, dt)
  post.render()
  // automatic quality: the frame time decides; nothing is measured while a level change is on its way
  if (settle > 0) settle--
  else if (!levels.pending && auto.frame(raw)) levels.request(auto.level)
  loading.classList.add('done') // after the first rendered frame
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
