import { Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Scene, WebGLRenderer } from 'three'
import { advance, type Clock } from './clock.ts'
import { langFrom, setLang, t } from './i18n.ts'

setLang(langFrom(navigator.language))
document.documentElement.lang = langFrom(navigator.language)
const canvas = document.getElementById('view') as HTMLCanvasElement
canvas.setAttribute('aria-label', t('page.table'))
const loading = document.getElementById('loading')!
loading.textContent = t('loading')

const renderer = new WebGLRenderer({ canvas, antialias: true })
const scene = new Scene()
// Placeholder: the real table arrives with the scene task.
scene.add(new Mesh(new PlaneGeometry(2.54, 1.27).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: 0x1b6b4a })))
const camera = new PerspectiveCamera(45, 1, 0.05, 50)
camera.position.set(0, 2.2, 1.6)
camera.lookAt(0, 0, 0)

function resize(): void {
  const w = window.innerWidth
  const h = window.innerHeight
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
}
window.addEventListener('resize', resize)
resize()

const clock: Clock = { last: null }
function frame(now: number): void {
  advance(clock, now) // dt (capped) drives playback in later tasks
  renderer.render(scene, camera)
  loading.classList.add('done') // after the first rendered frame
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
