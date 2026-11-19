import * as THREE from 'three'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Table } from '../../../shared/sim/index.ts'
import { QUALITY, type Quality } from './quality.ts'

/**
 * The dark club: one rectangular billiard lamp over the table, warm white (~3200 K). Three.js space, cloth at y = 0
 * (see coords.ts). The light that does the work is a SpotLight high above the lamp (a single source, so ball shadows
 * fall slightly outwards from the centre and stay short even at the snooker table's ends); its shadow camera is
 * fitted tightly round the table. From `high` a RectAreaLight the size of the lamp's diffuser adds the broad soft
 * highlights on the balls. The room gets only the light that spills past the table and a dim HDRI for reflections.
 */

/** How far the shadow camera reaches beyond the cloth on every side (m). */
export const SHADOW_MARGIN = 0.1
/** Colour temperature of the lamp. */
export const LAMP_KELVIN = 3200
/** Room HDRI (Poly Haven "Warm Bar", CC0), only for reflections and a faint fill. */
export const ENV_FILE = 'assets/env/warm_bar-512.hdr'
export const ENV_INTENSITY = 0.16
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
    bottom: t.kind === 'pool' ? 0.92 : 1.0,
    depth: 0.17,
  }
}

/** Height of the shadow-casting spot above the cloth (m). */
export function spotHeight(t: Table): number {
  return t.kind === 'pool' ? 2.3 : 2.9
}

/**
 * A camera above the lamp (the top view, the high spectator view) would see only the shade's roof, a large dark box
 * across the picture, or look straight through it: the lamp is hidden then. From below and beside it (low views
 * across the table) it stays, glowing underside and all.
 */
export function lampHidden(t: Table, pos: { x: number; y: number; z: number }): boolean {
  const l = lampSize(t)
  return pos.y > l.bottom + l.depth
}

let areaLib = false

export function buildLighting(t: Table, q: Quality): { group: THREE.Group; shadowLight: THREE.SpotLight; lamp: THREE.Group } {
  const s = QUALITY[q]
  const group = new THREE.Group()
  group.name = 'lighting'
  const warm = kelvinColor(LAMP_KELVIN)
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
  spot.intensity = 8 * H * H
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
    sh.blurSamples = 12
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
    const area = new THREE.RectAreaLight(warm, 2.2, l.length * 0.94, l.width * 0.86)
    area.name = 'lamp-area'
    area.position.set(0, l.bottom + 0.03, 0)
    area.lookAt(0, 0, 0)
    group.add(area)
  }

  const lamp = buildLamp(t, warm)
  group.add(lamp)
  return { group, shadowLight: spot, lamp }
}

/** The shade: an open sheet-metal box (deep green enamel, brass trim) with a recessed glowing diffuser and two rods. */
function buildLamp(t: Table, warm: THREE.Color): THREE.Group {
  const l = lampSize(t)
  const g = new THREE.Group()
  g.name = 'lamp'
  const th = 0.012
  const y0 = l.bottom
  const yTop = l.bottom + l.depth
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) =>
    new THREE.BoxGeometry(w, h, d).translate(x, y, z)
  const ym = (y0 + yTop) / 2
  const shadeGeo = mergeGeometries([
    box(l.length, th, l.width, 0, yTop - th / 2, 0), // top
    box(l.length, l.depth, th, 0, ym, l.width / 2 - th / 2), // long sides
    box(l.length, l.depth, th, 0, ym, -l.width / 2 + th / 2),
    box(th, l.depth, l.width, l.length / 2 - th / 2, ym, 0), // ends
    box(th, l.depth, l.width, -l.length / 2 + th / 2, ym, 0),
    // the tapered roof: a lower, narrower box on top
    box(l.length * 0.94, 0.05, l.width * 0.7, 0, yTop + 0.025, 0),
  ])!
  const shade = new THREE.Mesh(
    shadeGeo,
    new THREE.MeshPhysicalMaterial({ name: 'lamp-enamel', color: 0x0b2216, metalness: 0.3, roughness: 0.45, clearcoat: 0.5, clearcoatRoughness: 0.3 }),
  )
  shade.name = 'lamp-shade'

  const tr = 0.016
  const trimGeo = mergeGeometries([
    box(l.length + 0.008, tr, 0.008, 0, y0 + tr / 2, l.width / 2 + 0.002),
    box(l.length + 0.008, tr, 0.008, 0, y0 + tr / 2, -l.width / 2 - 0.002),
    box(0.008, tr, l.width + 0.012, l.length / 2 + 0.002, y0 + tr / 2, 0),
    box(0.008, tr, l.width + 0.012, -l.length / 2 - 0.002, y0 + tr / 2, 0),
  ])!
  const trim = new THREE.Mesh(trimGeo, new THREE.MeshStandardMaterial({ name: 'lamp-brass', color: 0xc9953f, metalness: 1, roughness: 0.3 }))
  trim.name = 'lamp-trim'

  // the diffuser, recessed so the bright panel is hidden from low side views
  const diffuser = new THREE.Mesh(
    new THREE.PlaneGeometry(l.length - 2 * th, l.width - 2 * th).rotateX(Math.PI / 2).translate(0, y0 + 0.02, 0),
    new THREE.MeshStandardMaterial({ name: 'lamp-diffuser', color: 0x000000, emissive: warm, emissiveIntensity: 6, side: THREE.DoubleSide }),
  )
  diffuser.name = 'lamp-diffuser'

  const rodGeo = mergeGeometries(
    [-1, 1].map((sx) => new THREE.CylinderGeometry(0.006, 0.006, 3, 8).translate((sx * l.length) / 3, yTop + 1.5, 0)),
  )!
  const rods = new THREE.Mesh(rodGeo, new THREE.MeshStandardMaterial({ name: 'lamp-rod', color: 0x1a1a1a, metalness: 0.8, roughness: 0.4 }))
  rods.name = 'lamp-rods'

  for (const m of [shade, trim, diffuser, rods]) {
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
  const pmrem = new THREE.PMREMGenerator(renderer)
  let target: THREE.WebGLRenderTarget | null = null
  let disposed = false
  new HDRLoader().load(ENV_FILE, (tex) => {
    if (!disposed) {
      target = pmrem.fromEquirectangular(tex)
      scene.environment = target.texture
      scene.environmentIntensity = ENV_INTENSITY
    }
    tex.dispose()
    pmrem.dispose()
  })
  return () => {
    disposed = true
    if (scene.environment === target?.texture) scene.environment = null
    target?.dispose()
  }
}
