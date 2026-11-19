import { ACESFilmicToneMapping, Color, DefaultLoadingManager, PCFShadowMap, PerspectiveCamera, Scene, WebGLRenderer } from 'three'
import { makeTable } from '../../shared/sim/index.ts'
import { baulkX, newGame, type Game, type GameKind } from '../../shared/game/index.ts'
import { advance, type Clock } from './clock.ts'
import { recordShot, type Playback, type Snapshot } from './playback.ts'
import { BallSet } from './render/balls.ts'
import { langFrom, setLang, t } from './i18n.ts'
import { rendererName, startLevel } from './render/gpu.ts'
import { buildLighting, EXPOSURE, loadEnvironment, updateLamp } from './render/lighting.ts'
import { QUALITY, type Quality } from './render/quality.ts'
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

const renderer = new WebGLRenderer({ canvas, antialias: true })
// without ?q= the level is picked by the graphics chip (automatic adjustment while playing comes with the post chain)
const asked = params.get('q')
const quality: Quality = (['low', 'medium', 'high', 'ultra'] as const).find((q) => q === asked) ??
  startLevel(rendererName(renderer.getContext()), /Mobi|Android|iPhone|iPad/.test(navigator.userAgent))
renderer.toneMapping = ACESFilmicToneMapping
const scene = new Scene()
const table = makeTable(kind)
const tableGroup = buildTable(table, quality)
scene.add(tableGroup)

// --- the dark club: one lamp over the table, the room in half-darkness, a dim HDRI for reflections ------------------
const settings = QUALITY[quality]
renderer.shadowMap.enabled = settings.shadowMap > 0
renderer.shadowMap.type = PCFShadowMap
renderer.toneMappingExposure = EXPOSURE
scene.background = new Color(0x050404)
const lighting = buildLighting(table, quality)
scene.add(lighting.group, buildRoom(table, quality))
// the handle frees the pre-filtered HDRI (a rebuild after a level change or a context loss uses it, Task 5/6)
const disposeEnvironment = loadEnvironment(renderer, scene)
window.addEventListener('pagehide', disposeEnvironment)

;(window as unknown as { __scene?: Scene }).__scene = scene
// debug: &hide=name,name hides scene objects by name (bisecting render artefacts)
for (const name of (params.get('hide') ?? '').split(',').filter(Boolean)) scene.traverse((o) => {
  if (o.name === name) o.visible = false
})

const camera = new PerspectiveCamera(40, 1, 0.02, 50)
function place(aspect: number): void {
  const L = table.length + 0.35
  const W = table.width + 0.35
  const vfov = (camera.fov * Math.PI) / 180
  const fitH = (h: number, w: number) => Math.max(h / 2 / Math.tan(vfov / 2), w / 2 / (Math.tan(vfov / 2) * aspect))
  if (view === 'top') {
    camera.position.set(0, fitH(W, L) * 1.04, 0.0001)
    camera.lookAt(0, 0, 0)
  } else if (view === 'pocket') {
    // close look into a corner pocket from the playing surface
    const c = table.pockets[0]!.c
    camera.position.set(c.x + 0.62, 0.34, -c.y - 0.5)
    camera.lookAt(c.x + 0.06, -0.02, -c.y - 0.06)
  } else if (view === 'middle') {
    const c = table.pockets[4]!.c
    camera.position.set(c.x + 0.42, 0.3, -c.y - 0.5)
    camera.lookAt(c.x, -0.02, -c.y - 0.03)
  } else if (view === 'rack') {
    // close look at the rack (pool: foot spot, snooker: the reds behind the pink) from a low angle
    const fx = kind === 'pool' ? table.length / 4 + 0.08 : table.length / 4 + 0.12
    camera.position.set(fx - 0.52, 0.2, 0.3)
    camera.lookAt(fx, 0.02, 0)
  } else if (view === 'film') {
    // the spectator view at a lower pitch, below the lamp: its glowing underside across the top of the frame
    camera.position.set(-table.length * 0.95, 0.62, table.width * 1.3)
    camera.lookAt(table.length * 0.12, 0.2, -table.width * 0.25)
  } else if (view === 'wide') {
    // from behind the near-left corner, low, across the table towards the bar on the far wall
    camera.position.set(-table.length / 2 - 0.9, 0.75, table.width / 2 + 1.5)
    camera.lookAt(table.length * 0.25, 0.15, -table.width / 2 - 1.2)
  } else if (view === 'rail') {
    // along the near long cushion: profile, diamonds, rail
    camera.position.set(-table.length / 2 + 0.25, 0.2, table.width / 2 - 0.28)
    camera.lookAt(0.1, 0, table.width / 2 + 0.03)
  } else {
    const d = fitH(W, L) * 1.05
    camera.position.set(-table.length * 0.62, d * 0.62, d * 0.78)
    camera.lookAt(0, -0.12, 0)
  }
}

function resize(): void {
  const w = window.innerWidth
  const h = window.innerHeight
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, settings.pixelRatio))
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  place(w / h)
}
window.addEventListener('resize', resize)
resize()

// Test hook for the screenshot script: textures loaded, plus table statistics.
const hook = window as unknown as { __table?: { ready: boolean; stats: ReturnType<typeof tableStats> } }
hook.__table = { ready: false, stats: tableStats(tableGroup) }
DefaultLoadingManager.onLoad = () => {
  hook.__table!.ready = true
}

// --- balls: the opening position, or with ?demo=break a fixed break played in a loop ---------------------------------
const gameKind: GameKind = kind === 'pool' ? '8ball' : 'snooker'
const buildStart = performance.now()
const balls = new BallSet(gameKind, table.R, quality, table)
const buildMs = performance.now() - buildStart
scene.add(balls.group)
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
balls.update(rest(newGame(gameKind, 1, 0)), 0)

const ballHook = window as unknown as { __balls?: { t: number; frozen: boolean; buildMs: number; paintMs: () => number; unpainted: () => number } }
const hookInfo = { buildMs, paintMs: () => balls.paintMs, unpainted: () => balls.unpainted }
ballHook.__balls = { t: 0, frozen: false, ...hookInfo }

const clock: Clock = { last: null }
function frame(now: number): void {
  const dt = advance(clock, now)
  if (playback) {
    let step = dt
    if (freezeAt !== null) step = Math.max(0, Math.min(playT + dt, freezeAt) - playT)
    playT += step
    if (playT > playback.duration + PAUSE) {
      playback = demoShot()
      playT = 0
    }
    balls.update(playback.sample(playT), step)
    ballHook.__balls = { t: playT, frozen: freezeAt !== null && playT >= freezeAt, ...hookInfo }
  }
  updateLamp(lighting.lamp, table, camera.position.y, dt)
  renderer.render(scene, camera)
  loading.classList.add('done') // after the first rendered frame
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
