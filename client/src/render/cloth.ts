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
export function clothMaterial(kind: 'pool' | 'snooker', q: Quality, normalScale: number = CLOTH_NORMAL.bed): THREE.MeshPhysicalMaterial {
  const base = new THREE.Color(CLOTH_COLOR[kind])
  // sheen in the cloth's own hue, a little lighter: a rim glow along the fibres, not a pale haze
  const sheen = base.clone().multiplyScalar(1.35)
  const { normalMap } = loadSurface('cloth', q, 5)
  const m = new THREE.MeshPhysicalMaterial({
    color: base,
    roughness: 0.93,
    metalness: 0,
    // wool fibres scatter, they do not mirror: at grazing angles a full Fresnel specular laid the warm key and the
    // bar HDRI over the green as a grey-orange film (the olive drift seen in low spectator views)
    specularIntensity: 0.35,
    envMapIntensity: 0.5,
    sheen: CLOTH_SHEEN[kind],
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
