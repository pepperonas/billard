import type { Quality } from './quality.ts'

/**
 * The media files each quality level loads, without Three.js: the page reads them through textures.ts and lighting.ts,
 * the build reads them to decide what the service worker installs up front (tools/sw-precache.ts).
 */

/** The room's light map (every level). */
export const ENV_FILE = 'assets/env/warm_bar-512.hdr'

/**
 * Surface textures made by tools/assets/build.mjs from CC0 sources (Poly Haven). `cloth` ships only a normal map
 * (fibre and nap), the colour comes from the material.
 */
export type TexName = 'wood' | 'cloth' | 'leather' | 'floor'
const HAS_COLOR: Record<TexName, boolean> = { wood: true, cloth: false, leather: true, floor: true }
/** The lacquered wood's normal map is practically flat: it is not shipped (the clearcoat does the work). */
const HAS_NORMAL: Record<TexName, boolean> = { wood: false, cloth: true, leather: true, floor: false }
/** Roughness maps (the floor reads in the dark only through its sheen). */
const HAS_ROUGH: Record<TexName, boolean> = { wood: false, cloth: false, leather: false, floor: true }
/** Largest size shipped per surface (the floor is never seen close up). */
const MAX_SIZE: Record<TexName, 256 | 512 | 1024> = { wood: 1024, cloth: 1024, leather: 1024, floor: 512 }

/** What each level loads: the lowest takes small maps and no normal maps. */
export function texSpec(q: Quality): { size: 256 | 512 | 1024; normals: boolean; anisotropy: number } {
  if (q === 'low') return { size: 256, normals: false, anisotropy: 1 }
  if (q === 'medium') return { size: 512, normals: true, anisotropy: 4 }
  return { size: 1024, normals: true, anisotropy: 8 }
}

/** Paths (relative to the page) of the files a surface needs on a level; `null` where it has none. */
export function texFiles(name: TexName, q: Quality): { map: string | null; normal: string | null; rough: string | null } {
  const s = texSpec(q)
  const size = Math.min(s.size, MAX_SIZE[name])
  return {
    map: HAS_COLOR[name] ? `assets/tex/${name}-${size}.webp` : null,
    normal: s.normals && HAS_NORMAL[name] ? `assets/tex/${name}-${size}-n.webp` : null,
    rough: q !== 'low' && HAS_ROUGH[name] ? `assets/tex/${name}-${size}-r.webp` : null,
  }
}


export const TEX_NAMES: readonly TexName[] = ['wood', 'cloth', 'leather', 'floor']

/** Every media file a level loads (paths relative to the page, sorted, no duplicates). */
export function levelMedia(q: Quality): string[] {
  const out = new Set<string>([ENV_FILE])
  for (const n of TEX_NAMES) for (const f of Object.values(texFiles(n, q))) if (f) out.add(f)
  return [...out].sort()
}
