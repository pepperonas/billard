import * as THREE from 'three'
import type { Quality } from './quality.ts'
import { clothWearTexture, loadSurface } from './textures.ts'

/** Tournament green (pool) and the slightly darker snooker green, both towards blue-green: the 3800 K key pulls them warm. */
export const CLOTH_COLOR = { pool: 0x145a48, snooker: 0x124e3a } as const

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
export function clothMaterial(kind: 'pool' | 'snooker', q: Quality, normalScale: number = CLOTH_NORMAL.bed): THREE.MeshPhysicalMaterial {
  const base = new THREE.Color(CLOTH_COLOR[kind])
  // sheen in the cloth's own hue, a little lighter: a rim glow along the fibres, not a pale haze
  const sheen = base.clone().multiplyScalar(1.35)
  const { normalMap } = loadSurface('cloth', q, 5)
  const m = new THREE.MeshPhysicalMaterial({
    color: base,
    roughness: 0.93,
    metalness: 0,
    sheen: 0.5,
    sheenColor: sheen,
    sheenRoughness: 0.55,
    map: clothWearTexture(kind, q),
    vertexColors: true,
  })
  if (normalMap) {
    m.normalMap = normalMap
    m.normalScale.set(normalScale, normalScale)
  }
  m.name = `cloth-${kind}`
  return m
}
