import {
  ACESFilmicToneMapping,
  AmbientLight,
  CircleGeometry,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  SpotLight,
  WebGLRenderer,
  Color,
  DefaultLoadingManager,
} from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { makeTable } from '../../shared/sim/index.ts'
import { advance, type Clock } from './clock.ts'
import { langFrom, setLang, t } from './i18n.ts'
import type { Quality } from './render/quality.ts'
import { buildTable, tableStats } from './render/table.ts'

setLang(langFrom(navigator.language))
document.documentElement.lang = langFrom(navigator.language)
const canvas = document.getElementById('view') as HTMLCanvasElement
canvas.setAttribute('aria-label', t('page.table'))
const loading = document.getElementById('loading')!
loading.textContent = t('loading')

// ?table=pool|snooker&view=top|angle|pocket|middle|rail&q=low|medium|high|ultra (views for the screenshot script)
const params = new URLSearchParams(location.search)
const kind = params.get('table') === 'snooker' ? 'snooker' : 'pool'
const view = params.get('view') ?? 'angle'
const quality = (['low', 'medium', 'high', 'ultra'].includes(params.get('q') ?? '') ? params.get('q') : 'high') as Quality

const renderer = new WebGLRenderer({ canvas, antialias: true })
renderer.toneMapping = ACESFilmicToneMapping
const scene = new Scene()
const table = makeTable(kind)
const tableGroup = buildTable(table, quality)
scene.add(tableGroup)

// --- TEMPORARY lighting (replaced by render/lighting.ts + room.ts in Task 4) --------------------------------------
scene.background = new Color(0x07090a)
const pmrem = new PMREMGenerator(renderer)
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
scene.environmentIntensity = 0.28
scene.add(new AmbientLight(0xffffff, 0.05))
// a club hood: one lamp per half of the table
for (const x of [-table.length / 4, table.length / 4]) {
  const lamp = new SpotLight(0xfff4e6, 11, 6, 0.9, 0.65, 1.6)
  lamp.position.set(x, 1.5, 0)
  lamp.target.position.set(x, 0, 0)
  scene.add(lamp, lamp.target)
}
const floor = new Mesh(new CircleGeometry(5, 48).rotateX(-Math.PI / 2), new MeshStandardMaterial({ color: 0x15100d, roughness: 0.85 }))
floor.position.y = kind === 'pool' ? -0.79 : -0.835
scene.add(floor)
// -------------------------------------------------------------------------------------------------------------------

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
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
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

const clock: Clock = { last: null }
function frame(now: number): void {
  advance(clock, now) // dt (capped) drives playback in later tasks
  renderer.render(scene, camera)
  loading.classList.add('done') // after the first rendered frame
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
