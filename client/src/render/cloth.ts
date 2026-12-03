import * as THREE from 'three'
import type { Quality } from './quality.ts'
import { clothWearTexture, loadSurface } from './textures.ts'

/** Tournament green (pool) and the slightly darker snooker green, both towards blue-green: the 3800 K key pulls them warm. */
export const CLOTH_COLOR = { pool: 0x175f40, snooker: 0x114f42 } as const
/** Sheen strength: the snooker cloth's sheen drifted it towards olive under the warm key, it gets less. */
export const CLOTH_SHEEN = { pool: 0.5, snooker: 0.4 } as const

/**
 * Strength of the fibre normal map: the bed, and the cushion faces, which are seen at steep angles under the lamp
 * where the full strength reads as speckle.
 */
export const CLOTH_NORMAL = { bed: 1.5, cushion: 0.7 } as const

/**
 * The cloth: a dense worsted with a short nap. Sheen gives the velvety rim light along the fibres, the normal map
 * (CC0 velvet, tiled finely) the fibre structure close up, the wear map (uv1, once over the table) the lighter
 * haze where it is played on most. Vertex colours carry the darker fold where the cloth wraps the cushion rubber.
 */
/** Grungy, worn dive-bar felt map: faded patches, dried beer rings, chalk smudges, cigarette burns & cue scratches. */
function diveWearTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 256
  const g = c.getContext('2d')!
  let seed = 1337
  const r = () => {
    seed = (seed + 0x6d2b79f5) >>> 0
    let x = seed
    x = Math.imul(x ^ (x >>> 15), x | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
  g.fillStyle = '#cfcab6'
  g.fillRect(0, 0, 512, 256)

  // faded worn play traffic lane in the middle & near break zone
  for (let i = 0; i < 42; i++) {
    const x = 40 + r() * 432
    const y = 30 + r() * 196
    const rad = 18 + r() * 54
    const gr = g.createRadialGradient(x, y, 2, x, y, rad)
    gr.addColorStop(0, r() > 0.45 ? 'rgba(245, 240, 222, 0.24)' : 'rgba(65, 58, 42, 0.24)')
    gr.addColorStop(1, 'rgba(200, 195, 175, 0)')
    g.fillStyle = gr
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2)
  }

  // dried dark beer stains & mug rings soaked into the cloth
  for (const [bx, by, br] of [[118, 72, 22], [356, 178, 28], [268, 54, 15]] as const) {
    const gr = g.createRadialGradient(bx, by, br * 0.2, bx, by, br)
    gr.addColorStop(0, 'rgba(58, 42, 24, 0.34)')
    gr.addColorStop(0.75, 'rgba(42, 30, 16, 0.45)')
    gr.addColorStop(1, 'rgba(58, 42, 24, 0)')
    g.fillStyle = gr
    g.beginPath()
    g.arc(bx, by, br, 0, Math.PI * 2)
    g.fill()
  }

  // faint blue-white chalk dust smudges around the break spot & rails
  for (let i = 0; i < 28; i++) {
    const x = 32 + r() * 448
    const y = 18 + r() * 220
    const rad = 6 + r() * 16
    const gr = g.createRadialGradient(x, y, 1, x, y, rad)
    gr.addColorStop(0, 'rgba(210, 232, 245, 0.22)')
    gr.addColorStop(1, 'rgba(210, 232, 245, 0)')
    g.fillStyle = gr
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2)
  }

  // tiny dark cigarette burn marks with pale singed rims
  for (const [cx, cy] of [[148, 198], [392, 68], [218, 114], [442, 164]] as const) {
    g.fillStyle = 'rgba(210, 190, 150, 0.45)'
    g.beginPath()
    g.arc(cx, cy, 4.5, 0, Math.PI * 2)
    g.fill()
    g.fillStyle = 'rgba(26, 20, 14, 0.82)'
    g.beginPath()
    g.arc(cx, cy, 2.3, 0, Math.PI * 2)
    g.fill()
  }

  // subtle pale cue-drag scuff marks
  g.strokeStyle = 'rgba(235, 232, 218, 0.16)'
  g.lineWidth = 1.2
  for (let i = 0; i < 22; i++) {
    const x = 40 + r() * 420
    const y = 24 + r() * 208
    const a = r() * Math.PI * 2
    const len = 10 + r() * 24
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len)
    g.stroke()
  }

  const tex = new THREE.CanvasTexture(c)
  tex.channel = 1
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

export function clothMaterial(
  kind: 'pool' | 'snooker',
  q: Quality,
  normalScale: number = CLOTH_NORMAL.bed,
  style: 'club' | 'dive' | 'miami' | boolean = 'club',
): THREE.MeshPhysicalMaterial {
  const mode = style === true ? 'dive' : style === false ? 'club' : style
  const worn = mode === 'dive'
  const miami = mode === 'miami'
  const base = new THREE.Color(
    worn
      ? kind === 'pool'
        ? 0x264830
        : 0x1f3f2c
      : miami
        ? kind === 'pool'
          ? 0x1482a8
          : 0x107196
        : CLOTH_COLOR[kind],
  )
  // sheen in the cloth's own hue, a little lighter: a rim glow along the fibres, not a pale haze
  const sheen = base.clone().multiplyScalar(worn ? 1.15 : miami ? 1.45 : 1.35)
  const { normalMap } = loadSurface('cloth', q, 5)
  const m = new THREE.MeshPhysicalMaterial({
    color: base,
    roughness: worn ? 0.98 : miami ? 0.9 : 0.93,
    metalness: 0,
    // wool fibres scatter, they do not mirror: at grazing angles a full Fresnel specular laid the warm key and the
    // bar HDRI over the green as a grey-orange film (the olive drift seen in low spectator views)
    specularIntensity: worn ? 0.2 : miami ? 0.42 : 0.35,
    envMapIntensity: worn ? 0.32 : 0.5,
    sheen: worn ? 0.2 : miami ? 0.62 : CLOTH_SHEEN[kind],
    sheenColor: sheen,
    sheenRoughness: worn ? 0.8 : miami ? 0.48 : 0.55,
    map: worn ? diveWearTexture() : clothWearTexture(kind, q),
    vertexColors: true,
  })
  if (normalMap) {
    m.normalMap = normalMap
    m.normalScale.set(normalScale, normalScale)
  }
  m.name = `cloth-${kind}`
  return m
}
