import { HEAVY_PROPS, halfSize, propFiles, ROOM_PROPS } from './prop-files.ts'
import type { Quality } from './quality.ts'

/**
 * The media files each quality level loads, without Three.js: the page reads them through textures.ts and lighting.ts,
 * the build reads them to decide what the service worker installs up front (tools/sw-precache.ts).
 */

/** The room's light map (every level). */
export const ENV_FILE = 'assets/env/warm_bar-512.webp'

/**
 * Surface textures made by tools/assets/build.mjs from CC0 sources (Poly Haven). `cloth` ships only a normal map
 * (fibre and nap), the colour comes from the material.
 */
export type TableTex = 'wood' | 'cloth' | 'leather' | 'floor'
/** The rooms' own surfaces: colour, relief and roughness, from 512 to 2048 (a wall is seen whole and from close by). */
export const ROOM_TEX = ['herringbone', 'veneer', 'brick', 'oldboards', 'planks', 'hide', 'plaster', 'rust', 'velvet'] as const
export type RoomTex = (typeof ROOM_TEX)[number]
export type TexName = TableTex | RoomTex
const isRoomTex = (n: TexName): n is RoomTex => (ROOM_TEX as readonly string[]).includes(n)
const HAS_COLOR: Record<TableTex, boolean> = { wood: true, cloth: false, leather: true, floor: true }
/** The lacquered wood's normal map is practically flat: it is not shipped (the clearcoat does the work). */
const HAS_NORMAL: Record<TableTex, boolean> = { wood: false, cloth: true, leather: true, floor: false }
/** Roughness maps (the floor reads in the dark only through its sheen). */
const HAS_ROUGH: Record<TableTex, boolean> = { wood: false, cloth: false, leather: false, floor: true }
/** Largest size shipped per surface (the floor is never seen close up). */
const MAX_SIZE: Record<TableTex, 256 | 512 | 1024> = { wood: 1024, cloth: 1024, leather: 1024, floor: 512 }

/** What each level loads: the lowest takes small maps and no normal maps. */
export function texSpec(q: Quality): { size: 256 | 512 | 1024; normals: boolean; anisotropy: number } {
  if (q === 'low') return { size: 256, normals: false, anisotropy: 1 }
  if (q === 'medium') return { size: 512, normals: true, anisotropy: 4 }
  return { size: 1024, normals: true, anisotropy: 8 }
}

/** Paths (relative to the page) of the files a surface needs on a level; `null` where it has none. */
export function texFiles(name: TexName, q: Quality): { map: string | null; normal: string | null; rough: string | null } {
  const s = texSpec(q)
  if (isRoomTex(name)) {
    const px = q === 'low' ? 512 : q === 'medium' ? 1024 : 2048
    return {
      map: `assets/tex/${name}-${px}.webp`,
      normal: q === 'low' ? null : `assets/tex/${name}-${px}-n.webp`,
      rough: q === 'low' ? null : `assets/tex/${name}-${px}-r.webp`,
    }
  }
  const size = Math.min(s.size, MAX_SIZE[name])
  return {
    map: HAS_COLOR[name] ? `assets/tex/${name}-${size}.webp` : null,
    normal: s.normals && HAS_NORMAL[name] ? `assets/tex/${name}-${size}-n.webp` : null,
    rough: q !== 'low' && HAS_ROUGH[name] ? `assets/tex/${name}-${size}-r.webp` : null,
  }
}


/** The table's surfaces: installed up front for low and medium. A room's surfaces and furniture are stored on first use. */
export const TEX_NAMES: readonly TableTex[] = ['wood', 'cloth', 'leather', 'floor']

/** Every media file a level loads (paths relative to the page, sorted, no duplicates). */
export function levelMedia(q: Quality): string[] {
  const out = new Set<string>([ENV_FILE])
  for (const n of TEX_NAMES) for (const f of Object.values(texFiles(n, q))) if (f) out.add(f)
  return [...out].sort()
}

type Place = 'club' | 'miami' | 'dive'
/**
 * The surfaces each room is made of and what it takes of them (m colour, n relief, r roughness), so they can be fetched
 * before it is built (a test compares it with the rooms).
 */
export const ROOM_SURFACES: Record<Place, Partial<Record<TexName, string>>> = {
  club: { brick: 'mn', herringbone: 'mnr', hide: 'mn', planks: 'mn', plaster: 'm', veneer: 'mnr' },
  miami: { plaster: 'm', velvet: 'n', veneer: 'mn' },
  dive: { brick: 'mnr', hide: 'mn', oldboards: 'mnr', planks: 'mn', rust: 'mn' },
}

/** What the room mirrors in brass, lacquer and balls: a picture from its middle (tools/room-env.mjs). */
export const roomEnvFile = (room: Place, table: 'pool' | 'snooker'): string => `assets/env/${room}-${table}.webp`

/** Every media file one table in one room needs: fetched side by side the moment the page knows which. */
export function stageFiles(room: Place, table: 'pool' | 'snooker', q: Quality): string[] {
  const out = new Set<string>([...levelMedia(q), roomEnvFile(room, table)])
  for (const [n, takes] of Object.entries(ROOM_SURFACES[room]) as [TexName, string][]) {
    const f = texFiles(n, q)
    for (const [k, url] of [['m', f.map], ['n', f.normal], ['r', f.rough]] as const) if (url && takes.includes(k)) out.add(url)
  }
  if (q !== 'low') for (const n of ROOM_PROPS[room]) if (!HEAVY_PROPS.includes(n) || !halfSize(q)) for (const f of propFiles(n, halfSize(q))) out.add(f)
  return [...out]
}
