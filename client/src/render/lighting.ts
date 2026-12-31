import { lampAtmosphere } from './atmosphere.ts'
import * as THREE from 'three'
import { develop, envPicture } from './env-picture.ts'
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Table } from '../../../shared/sim/index.ts'
import { QUALITY, type Quality } from './quality.ts'
import type { P3 } from './table-geom.ts'
import { SKIP_OVERRIDE } from './post.ts'
import type { Location } from './room.ts'

/**
 * The dark club: one rectangular billiard lamp over the table. The key light is a neutral warm white (3800 K) so the
 * cloth keeps its tournament green; the warmth of the room comes from the practicals (diffuser, bar, sconces: 2700 K). Three.js space, cloth at y = 0
 * (see coords.ts). The light that does the work is a SpotLight high above the lamp (a single source, so ball shadows
 * fall slightly outwards from the centre and stay short even at the snooker table's ends); its shadow camera is
 * fitted tightly round the table. From `high` a RectAreaLight the size of the lamp's diffuser adds the broad soft
 * highlights on the balls. The room gets only the light that spills past the table and a dim HDRI for reflections.
 */

/** How far the shadow camera reaches beyond the cloth on every side (m). */
export const SHADOW_MARGIN = 0.1
/** Colour temperature of the key light on the table. */
export const LAMP_KELVIN = 3800
/** Colour temperature of everything that glows visibly: the lamp's diffuser, bar lights, sconces. */
export const PRACTICAL_KELVIN = 2700
/** Room HDRI (Poly Haven "Warm Bar", CC0), only for reflections and a faint fill. */
import { ENV_FILE } from './media.ts'
export { ENV_FILE }
export const ENV_INTENSITY = 0.16
/** The brightest lamp in it (tools/assets/env.mjs prints it). */
const ENV_TOP = 4787
/** Tone mapping exposure for the whole scene (ACES Filmic). */
export const EXPOSURE = 1.0

/**
 * Black-body colour (Tanner Helland's fit), in linear RGB, red channel 1 for warm sources.
 */
export function kelvinColor(k: number): THREE.Color {
  const t = k / 100
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592)
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492)
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307
  const c = (v: number) => Math.min(255, Math.max(0, v)) / 255
  return new THREE.Color().setRGB(c(r), c(g), c(b), THREE.SRGBColorSpace)
}

/** The lamp: shade length and width (m) and the height of its lower edge above the cloth. */
export function lampSize(t: Table): { length: number; width: number; bottom: number; depth: number } {
  return {
    length: 0.72 * t.length,
    width: 0.36 * t.width,
    // high enough that the aim camera's stroke pose looks under it in most strokes (it used to hang at 0.92 / 1.0 m
    // and covered the far half of a long stroke); where it still stands in the way it fades (lampBlocks)
    bottom: t.kind === 'pool' ? 1.2 : 1.3,
    depth: 0.17,
  }
}

/** Height of the shadow-casting spot above the cloth (m): it moved up with the lamp (by 0.28 / 0.3 m). */
export function spotHeight(t: Table): number {
  return t.kind === 'pool' ? 2.58 : 3.2
}

/** Padding round the lamp's box (m) for lampBlocks: the hood's rim, the bridge bar, a little air. */
export const LAMP_PAD = 0.05

/** The lamp's box in three.js space (y up, cloth at 0): the hoods with their bridge bar, padded by LAMP_PAD. */
export function lampBox(t: Table): { min: THREE.Vector3; max: THREE.Vector3 } {
  const l = lampSize(t)
  return {
    min: new THREE.Vector3(-l.length / 2 - LAMP_PAD, l.bottom - LAMP_PAD, -l.width / 2 - LAMP_PAD),
    max: new THREE.Vector3(l.length / 2 + LAMP_PAD, l.bottom + l.depth + 0.025 + LAMP_PAD, l.width / 2 + LAMP_PAD),
  }
}

/**
 * Whether the lamp stands between the camera and what it shows (pure, three.js space, y up): true when the segment
 * from `cam` to `target` crosses the lamp's padded box (slab test). The thin suspension rods above are not counted.
 */
export function lampBlocks(cam: P3, target: P3, t: Table): boolean {
  const b = lampBox(t)
  let t0 = 0
  let t1 = 1
  for (const k of ['x', 'y', 'z'] as const) {
    const o = cam[k]
    const d = target[k] - o
    const lo = b.min[k]
    const hi = b.max[k]
    if (Math.abs(d) < 1e-12) {
      if (o < lo || o > hi) return false
      continue
    }
    let a = (lo - o) / d
    let c = (hi - o) / d
    if (a > c) [a, c] = [c, a]
    t0 = Math.max(t0, a)
    t1 = Math.min(t1, c)
    if (t0 > t1) return false
  }
  return true
}

/**
 * What the camera shows: the point where its line of sight meets the cloth (three.js, y = 0), or a point 10 m ahead
 * when it looks level or up.
 */
export function cameraTarget(cam: THREE.Camera, out = new THREE.Vector3()): THREE.Vector3 {
  cam.getWorldDirection(out)
  const pos = cam.position
  if (out.y < -1e-3) return out.multiplyScalar(-pos.y / out.y).add(pos)
  return out.multiplyScalar(10).add(pos)
}

/**
 * Fading the lamp out for cameras above it (the top view, the high spectator view): seen from above it is only a
 * dark roof across the picture. The fade starts as the camera reaches the rim, so the backs of the hoods stay out of wide views.
 */
export const LAMP_FADE = { start: -0.15, band: 0.3, tau: 0.1, hideBelow: 0.01, showAbove: 0.03 } as const

/** Target opacity of the lamp for a camera at height `y` (three.js, cloth at 0). */
export function lampTarget(t: Table, y: number): number {
  const l = lampSize(t)
  const k = (y - (l.bottom + l.depth + LAMP_FADE.start)) / LAMP_FADE.band
  if (k <= 0) return 1
  if (k >= 1) return 0
  return 1 - k * k * (3 - 2 * k)
}

/**
 * The lamp's opacity over time: follows the target with a short time constant (a camera cut does not pop the lamp,
 * a smooth move fades it), starts at the target on the first frame, and switches the lamp off (not drawn) only below
 * `hideBelow`, back on above `showAbove` (hysteresis: no flicker of the draw state at the edge).
 */
export class LampFade {
  opacity = -1
  visible = true
  update(target: number, dt: number): void {
    if (this.opacity < 0) this.opacity = target
    else this.opacity += (target - this.opacity) * (1 - Math.exp(-Math.max(0, dt) / LAMP_FADE.tau))
    if (this.visible && this.opacity < LAMP_FADE.hideBelow) this.visible = false
    else if (!this.visible && this.opacity > LAMP_FADE.showAbove) this.visible = true
  }
}

const look = new THREE.Vector3()
const lampSightline = new THREE.Vector3()
const lampBackdrop = new THREE.Vector3()
const TABLE_SIGHTLINES = [[-.42, -.42], [-.42, .42], [.42, -.42], [.42, .42]] as const

/**
 * Per frame: fade the lamp for a camera above it and for a camera it stands in front of (lampBlocks between the camera
 * and the point it looks at on the cloth, or across the upper wall backdrop when zoomed back), through the same smoothing.
 * Every lamp material is transparent from the start (no recompile).
 */
export function updateLamp(lamp: THREE.Object3D, t: Table, camera: THREE.Camera, dt: number, animate = true): void {
  const f = (lamp.userData.fade ??= new LampFade()) as LampFade
  const l = lampSize(t)
  let upperBlocked = false
  if (camera.position.y > 0.92) {
    camera.getWorldDirection(lampBackdrop)
    const hLen = Math.hypot(lampBackdrop.x, lampBackdrop.z)
    if (hLen > 1e-4) {
      lampBackdrop.set(
        camera.position.x + (lampBackdrop.x / hLen) * 10,
        l.bottom + l.depth * 0.5,
        camera.position.z + (lampBackdrop.z / hLen) * 10,
      )
      upperBlocked = lampBlocks(camera.position, lampBackdrop, t)
    }
  }
  const blocked = upperBlocked
    || lampBlocks(camera.position, cameraTarget(camera, look), t)
    || TABLE_SIGHTLINES.some(([x, z]) => lampBlocks(camera.position, lampSightline.set(x * t.length, t.R, z * t.width), t))
  f.update(Math.min(lampTarget(t, camera.position.y), blocked ? 0 : 1), dt)
  lamp.visible = f.visible
  // fading: out of the passes that redraw the scene with an override material (they ignore opacity, see post.ts)
  lamp.userData[SKIP_OVERRIDE] = f.opacity < 0.999
  lamp.traverse((o) => {
    if (o.name === 'lamp-atmosphere') o.userData.update(f.opacity, animate ? dt : 0)
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined
    if (!m) return
    const base = m.userData.base as number | undefined
    if (base === undefined) return
    m.opacity = base * f.opacity
    m.depthWrite = f.opacity >= .995
    // the diffuser glows at several times white (HDR): blended at opacity α it would still add α × that over the cloth,
    // a bright lamp-shaped patch while the lamp fades; its glow fades too, so it adds α² × that
    if (m.userData.baseEmissive !== undefined) m.emissiveIntensity = m.userData.baseEmissive * f.opacity
  })
}

let areaLib = false

export function buildLighting(t: Table, q: Quality, location: Location = 'club'): { group: THREE.Group; shadowLight: THREE.SpotLight; lamp: THREE.Group } {
  const s = QUALITY[q]
  const group = new THREE.Group()
  group.name = 'lighting'
  const warm = kelvinColor(location === 'miami' ? 4500 : location === 'dive' ? 3250 : LAMP_KELVIN)
  const H = spotHeight(t)

  // --- the shadow-casting key light ---------------------------------------------------------------------------
  const spot = new THREE.SpotLight(warm, 1, 0, 1, 0.3, 2)
  spot.name = 'lamp-spot'
  spot.position.set(0, H, 0)
  spot.target.position.set(0, 0, 0)
  // the cone: the cloth's ends inside the full-strength core, the corners (and rails) inside the cone, the light
  // fades out just past the table (a pool of light on the floor, the room stays dark)
  const half = (x: number, z: number) => Math.atan(Math.hypot(x, z) / H)
  const corner = half(t.length / 2 + 0.15, t.width / 2 + 0.15)
  spot.angle = corner * 1.1
  spot.penumbra = Math.min(0.5, Math.max(0.12, 1 - (half(t.length / 2, 0) * 1.06) / spot.angle))
  // illuminance on the cloth's centre ≈ intensity / H² (physical units, candela)
  spot.intensity = (location === 'dive' ? 6.1 : 7) * H * H
  group.add(spot, spot.target)

  spot.castShadow = s.shadowMap > 0
  if (spot.castShadow) {
    // non-square map, long side along the table; the camera is fitted round the cloth plus the margin, measured at
    // the highest point that casts onto it (rail top / a resting ball's top), where the frustum is narrowest
    const sh = spot.shadow
    sh.mapSize.set(s.shadowMap, s.shadowMap / 2)
    const top = Math.max(t.railH, 2 * t.R) + 0.005
    const reach = H - top
    const hx = Math.atan((t.length / 2 + SHADOW_MARGIN + 0.01) / reach)
    const hz = Math.atan((t.width / 2 + SHADOW_MARGIN + 0.01) / reach)
    sh.focus = hz / spot.angle
    sh.aspect = Math.tan(hx) / Math.tan(hz) / (sh.mapSize.x / sh.mapSize.y)
    // camera x = table length, camera y = table width (the up vector picks the roll when looking straight down)
    sh.camera.up.set(0, 0, -1)
    sh.camera.near = 0.5
    sh.camera.far = H + 1.2
    sh.radius = s.shadowRadius
    sh.bias = -0.00015
    sh.normalBias = 0.004
  }

  // --- broad highlights: the diffuser as an area light (from high) ---------------------------------------------
  const l = lampSize(t)
  if (s.areaLight) {
    if (!areaLib) {
      RectAreaLightUniformsLib.init()
      areaLib = true
    }
    const area = new THREE.RectAreaLight(warm, 2.35, l.length * 0.95, l.width * 0.83)
    area.name = 'lamp-area'
    area.position.set(0, l.bottom + 0.03, 0)
    area.lookAt(0, 0, 0)
    group.add(area)
  }

  const lamp = buildLamp(t, location)
  if (s.areaLight) lamp.add(lampAtmosphere(t.length, t.width, l.bottom, warm, location === 'dive'))
  group.add(lamp)
  return { group, shadowLight: spot, lamp }
}

/**
 * Rounded-rectangle ring (corner radius r, k segments per corner), counter-clockwise seen from above (+y).
 */
function ring(w: number, d: number, r: number, k: number): [number, number][] {
  const pts: [number, number][] = []
  const c: [number, number, number][] = [
    [w / 2 - r, -d / 2 + r, -Math.PI / 2],
    [w / 2 - r, d / 2 - r, 0],
    [-w / 2 + r, d / 2 - r, Math.PI / 2],
    [-w / 2 + r, -d / 2 + r, Math.PI],
  ]
  for (const [cx, cz, a0] of c)
    for (let i = 0; i <= k; i++) {
      const a = a0 + (i / k) * (Math.PI / 2)
      pts.push([cx + r * Math.cos(a), cz + r * Math.sin(a)])
    }
  return pts
}

/**
 * One hood: a rounded-rectangle shell open at the bottom, flaring outwards towards the lower edge, with a flat roof.
 * The vertex colour carries a height gradient (1 at the rim, low at the roof): outside it darkens the enamel towards
 * the top, inside it is the light from the diffuser fading up the hood.
 */
function hood(w: number, d: number, h: number, x: number, y0: number): THREE.BufferGeometry {
  const levels: [number, number, number][] = [
    // [height fraction, scale of the ring, gradient]
    [0, 1, 1],
    [0.12, 0.985, 0.8],
    [0.55, 0.86, 0.45],
    [1, 0.66, 0.25],
  ]
  const r = Math.min(0.05, d * 0.15)
  const base = ring(w, d, r, 4)
  const m = base.length
  const pos: number[] = []
  const col: number[] = []
  const idx: number[] = []
  for (const [fy, sc, gr] of levels)
    for (const [px, pz] of base) {
      // the long sides taper more than the ends (a hood, not a cone)
      pos.push(x + px * (1 - (1 - sc) * 0.35), y0 + fy * h, pz * sc)
      col.push(gr, gr, gr)
    }
  for (let l = 0; l < levels.length - 1; l++)
    for (let i = 0; i < m; i++) {
      const a = l * m + i
      const b = l * m + ((i + 1) % m)
      const c = a + m
      const e = b + m
      idx.push(a, e, b, a, c, e)
    }
  // roof: a fan to the centre
  const top = (levels.length - 1) * m
  const centre = pos.length / 3
  pos.push(x, y0 + h, 0)
  col.push(0.2, 0.2, 0.2)
  for (let i = 0; i < m; i++) idx.push(top + ((i + 1) % m), top + i, centre)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.setIndex(idx)
  return g
}

/** Material helper: transparent from the start (the lamp fades), its own opacity kept as the base. */
function fading<T extends THREE.Material>(m: T): T {
  m.transparent = true
  m.userData.base = m.opacity
  if ((m as unknown as THREE.MeshStandardMaterial).isMeshStandardMaterial) m.userData.baseEmissive = (m as unknown as THREE.MeshStandardMaterial).emissiveIntensity
  return m
}

/**
 * The lamp: three hoods side by side under a bridge bar, each flaring towards its lower edge with rounded corners,
 * a glowing diffuser recessed inside. The shells are unlit (MeshBasic): the key light sits above them and would
 * otherwise paint their roofs; outside they are near-black green enamel catching a little light at the rim, inside
 * warm and brightest near the diffuser. The light comes from inside the lamp.
 */
function buildLamp(t: Table, location: Location = 'club'): THREE.Group {
  const l = lampSize(t)
  const g = new THREE.Group()
  g.name = 'lamp'
  const hoods = 3
  const gap = 0.05
  const hw = (l.length - (hoods - 1) * gap) / hoods
  const geos: THREE.BufferGeometry[] = []
  const diffs: THREE.BufferGeometry[] = []
  for (let i = 0; i < hoods; i++) {
    const x = -l.length / 2 + hw / 2 + i * (hw + gap)
    geos.push(hood(hw, l.width, l.depth, x, l.bottom))
    diffs.push(new THREE.PlaneGeometry(hw - 0.05, l.width - 0.05).rotateX(Math.PI / 2).translate(x, l.bottom + 0.035, 0))
  }
  const miami = location === 'miami'
  const dive = location === 'dive'
  const shell = mergeGeometries(geos)!
  const outer = new THREE.Mesh(shell, fading(new THREE.MeshBasicMaterial({ name: 'lamp-enamel', color: miami ? 0x1b122b : dive ? 0x171816 : 0x1e3b2b, vertexColors: true, side: THREE.FrontSide })))
  outer.name = 'lamp-shade'
  const inner = new THREE.Mesh(
    shell,
    fading(new THREE.MeshBasicMaterial({ name: 'lamp-inside', color: miami ? new THREE.Color(0xd8e8ff) : kelvinColor(dive ? 2350 : PRACTICAL_KELVIN).multiplyScalar(dive ? 0.72 : 0.9), vertexColors: true, side: THREE.BackSide })),
  )
  inner.name = 'lamp-inside'
  const diffuser = new THREE.Mesh(
    mergeGeometries(diffs)!,
    fading(new THREE.MeshStandardMaterial({ name: 'lamp-diffuser', color: 0x000000, emissive: miami ? new THREE.Color(0xe6f2ff) : kelvinColor(dive ? 2350 : PRACTICAL_KELVIN), emissiveIntensity: dive ? 4.2 : 6, side: THREE.DoubleSide })),
  )
  diffuser.name = 'lamp-diffuser'
  const top = l.bottom + l.depth
  const rods = new THREE.Mesh(
    mergeGeometries([
      new THREE.BoxGeometry(l.length * 0.92, 0.025, 0.05).translate(0, top + 0.0125, 0),
      ...[-1, 1].map((sx) => new THREE.CylinderGeometry(0.006, 0.006, 3, 8).translate((sx * l.length) / 3, top + 1.5, 0)),
    ].map((x) => x.toNonIndexed()))!,
    fading(new THREE.MeshBasicMaterial({ name: 'lamp-rod', color: miami ? 0x2a2438 : dive ? 0x221c17 : 0x0c0c0c })),
  )
  rods.name = 'lamp-rods'
  const parts: THREE.Mesh[] = [outer, inner, diffuser, rods]
  if (miami) {
    // subtle neon accent strips on the front and back rims of the nightclub lamp
    const rimPink = new THREE.Mesh(
      new THREE.BoxGeometry(l.length * 0.96, 0.012, 0.012).translate(0, l.bottom + 0.01, l.width / 2 + 0.006),
      fading(new THREE.MeshStandardMaterial({ name: 'lamp-neon-pink', color: 0x000000, emissive: new THREE.Color(0xff2a85), emissiveIntensity: 4 })),
    )
    const rimCyan = new THREE.Mesh(
      new THREE.BoxGeometry(l.length * 0.96, 0.012, 0.012).translate(0, l.bottom + 0.01, -l.width / 2 - 0.006),
      fading(new THREE.MeshStandardMaterial({ name: 'lamp-neon-cyan', color: 0x000000, emissive: new THREE.Color(0x00f0ff), emissiveIntensity: 4 })),
    )
    parts.push(rimPink, rimCyan)
  }
  if (dive) {
    // vintage aged-brass rim trims around the 3 dark industrial enamel tavern hoods
    const brassTrimGeos: THREE.BufferGeometry[] = []
    for (let i = 0; i < hoods; i++) {
      const x = -l.length / 2 + hw / 2 + i * (hw + gap)
      brassTrimGeos.push(
        new THREE.BoxGeometry(hw + 0.008, 0.012, 0.01).translate(x, l.bottom + 0.004, l.width / 2 + 0.002),
        new THREE.BoxGeometry(hw + 0.008, 0.012, 0.01).translate(x, l.bottom + 0.004, -l.width / 2 - 0.002),
        new THREE.BoxGeometry(0.01, 0.012, l.width + 0.008).translate(x - hw / 2 - 0.002, l.bottom + 0.004, 0),
        new THREE.BoxGeometry(0.01, 0.012, l.width + 0.008).translate(x + hw / 2 + 0.002, l.bottom + 0.004, 0),
      )
    }
    const trim = new THREE.Mesh(
      mergeGeometries(brassTrimGeos)!,
      fading(new THREE.MeshBasicMaterial({ name: 'lamp-brass-rim', color: 0x8f6b36 })),
    )
    trim.name = 'lamp-brass-rim'
    parts.push(trim)
  }
  for (const m of parts) {
    // the key light sits above the shade: the lamp must not throw its own shadow on the table
    m.castShadow = false
    m.receiveShadow = false
    g.add(m)
  }
  return g
}

/**
 * Loads the room HDRI into `scene.environment` (pre-filtered, for reflections) at a low intensity. Returns a function
 * that frees it.
 */
export function loadEnvironment(renderer: THREE.WebGLRenderer, scene: THREE.Scene): () => void {
  let target: THREE.WebGLRenderTarget | null = null
  let disposed = false
  envPicture(ENV_FILE).then(
    (b) => {
      if (disposed) return b.bitmap.close()
      target = develop(renderer, b, ENV_TOP, 128)
      scene.environment = target.texture
      scene.environmentIntensity = ENV_INTENSITY
    },
    (e: unknown) => console.warn('no light map', e),
  )
  return () => {
    disposed = true
    if (scene.environment === target?.texture) scene.environment = null
    target?.dispose()
  }
}
