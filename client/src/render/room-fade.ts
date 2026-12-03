import * as THREE from 'three'
import { SKIP_OVERRIDE } from './post.ts'

/**
 * Dynamic room-occluder fader: any room prop (bar pendants, overhead stemware rack, disco ball,
 * bar stools, palms, ceiling beams, lounge furniture, etc.) that steps between the camera and the
 * cue ball / cue stick / aim direction smoothly fades to strong transparency (`MIN_OPACITY`) —
 * including its emissive glow and depth write — and fades back in once the sightline clears.
 */

export const ROOM_FADE_MIN = 0.1
const FADE_TAU = 0.11

/** Structural shells & additive washes that should never fade (they form the outer room envelope). */
const NEVER_FADE = new Set([
  'floor',
  'floor-shadow',
  'floor-inlay',
  'floor-rug',
  'walls',
  'ceiling',
  'panelling',
  'cap-rail',
  'dado-brass',
  'dive-smoke',
  'sconce-wash',
  'wash-pink',
  'wash-cyan',
  'wash-red',
  'wash-juke',
])

/** Maps a room mesh name to a logical fade group so multi-part props (e.g. pendant cap + bulb + glass) fade as one. */
export function occluderGroupKey(name: string): string | null {
  if (!name || NEVER_FADE.has(name) || name.startsWith('wash-')) return null
  if (
    name.startsWith('bar-pendant') ||
    name === 'bar-bulbs' ||
    name === 'bar-cords' ||
    name === 'bar-stemware-rack' ||
    name === 'bar-hung-stemware'
  ) {
    return 'bar-overhead'
  }
  if (name.startsWith('disco-')) return 'disco'
  if (name.startsWith('palm-')) return 'palms'
  if (name.startsWith('bar-stool') || name.startsWith('stool-')) return 'stools'
  if (name.startsWith('bar-') || name === 'beer-taps' || name === 'tip-jar' || name === 'ashtrays' || name.startsWith('cig-') || name === 'shelf-rails' || name === 'club-shelf-rails') {
    return 'bar'
  }
  if (name.startsWith('vip-') || name.startsWith('dive-booth') || name.startsWith('dive-table') || name.startsWith('club-sofa') || name.startsWith('club-side-table') || name.startsWith('club-lamp')) {
    return 'lounge'
  }
  if (name.startsWith('dj-') || name.startsWith('jukebox') || name === 'guitar-amp' || name === 'amp-grille') return 'dj'
  if (name === 'ceiling-beams' || name === 'beams' || name === 'hvac-duct' || name === 'architecture') return 'ceiling'
  return name
}

type MatSnap = {
  mat: THREE.Material & { opacity: number; transparent: boolean; depthWrite: boolean; emissiveIntensity?: number }
  baseOpacity: number
  baseTransparent: boolean
  baseDepthWrite: boolean
  baseEmissive: number | undefined
}

type FadeGroup = {
  key: string
  meshes: THREE.Mesh[]
  mats: MatSnap[]
  fade: number
}

type RoomCache = {
  groups: FadeGroup[]
  meshToGroup: Map<THREE.Object3D, FadeGroup>
  rayTargets: THREE.Object3D[]
}

function buildCache(room: THREE.Object3D): RoomCache {
  const byKey = new Map<string, FadeGroup>()
  const meshToGroup = new Map<THREE.Object3D, FadeGroup>()
  const rayTargets: THREE.Object3D[] = []

  room.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    const key = occluderGroupKey(obj.name)
    if (!key) return
    let grp = byKey.get(key)
    if (!grp) {
      grp = { key, meshes: [], mats: [], fade: 1 }
      byKey.set(key, grp)
    }
    grp.meshes.push(obj)
    meshToGroup.set(obj, grp)
    rayTargets.push(obj)

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
    for (const m of mats) {
      if (!m || grp.mats.some((s) => s.mat === m)) continue
      const std = m as MatSnap['mat']
      grp.mats.push({
        mat: std,
        baseOpacity: std.opacity ?? 1,
        baseTransparent: std.transparent,
        baseDepthWrite: std.depthWrite,
        baseEmissive: typeof std.emissiveIntensity === 'number' ? std.emissiveIntensity : undefined,
      })
    }
  })

  return { groups: [...byKey.values()], meshToGroup, rayTargets }
}

const raycaster = new THREE.Raycaster()
const dirTmp = new THREE.Vector3()
const rightTmp = new THREE.Vector3()
const upVec = new THREE.Vector3(0, 1, 0)
const targetsTmp = Array.from({ length: 10 }, () => new THREE.Vector3())

/** Overhead groups that sit near the ceiling and must always fade out in high / top / TV views. */
const OVERHEAD_GROUPS = new Set(['ceiling', 'bar-overhead', 'disco'])

/**
 * Per-frame update: checks sightlines from `camera` to the cue ball, cue stick, and aim line
 * (three.js space, y up). Any room prop group obstructing those sightlines fades smoothly to
 * `ROOM_FADE_MIN` and smoothly returns to `1` once clear.
 */
export function updateRoomOccluders(
  room: THREE.Object3D,
  camera: THREE.Camera,
  dt: number,
  cue?: { x: number; y: number; z: number },
  aimDir?: { x: number; y: number; z: number },
): void {
  const cache = (room.userData._occluders ??= buildCache(room)) as RoomCache
  if (!cache.rayTargets.length) return

  const camPos = camera.position
  let count = 0
  if (cue) {
    // 1. Cue ball centre
    targetsTmp[count++]!.set(cue.x, cue.y, cue.z)
    if (aimDir) {
      // 2. Cue stick behind the cue ball
      targetsTmp[count++]!.set(cue.x - aimDir.x * 0.55, cue.y + 0.08, cue.z - aimDir.z * 0.55)
      // 3. Aim line ahead of the cue ball
      targetsTmp[count++]!.set(cue.x + aimDir.x * 0.75, cue.y, cue.z + aimDir.z * 0.75)
      // 4 & 5. Slight left/right corridor around cue ball so props grazing the stick fade cleanly too
      rightTmp.set(aimDir.x, 0, aimDir.z).cross(upVec).normalize()
      if (rightTmp.lengthSq() > 0.5) {
        targetsTmp[count++]!.set(cue.x + rightTmp.x * 0.14, cue.y + 0.05, cue.z + rightTmp.z * 0.14)
        targetsTmp[count++]!.set(cue.x - rightTmp.x * 0.14, cue.y + 0.05, cue.z - rightTmp.z * 0.14)
      }
    }
  }
  // Always include a 5-point cross across the table bed so ceiling beams, pendants or props blocking any part
  // of the table (near or far half, in singleplayer or multiplayer) never slip between rays.
  targetsTmp[count++]!.set(0, 0.03, 0)
  targetsTmp[count++]!.set(-0.6, 0.03, 0)
  targetsTmp[count++]!.set(0.6, 0.03, 0)
  targetsTmp[count++]!.set(0, 0.03, -0.45)
  targetsTmp[count++]!.set(0, 0.03, 0.45)

  const blocked = new Set<FadeGroup>()
  const hideOverhead = camPos.y > 1.35
  // High / top / TV cameras look down from near or above the ceiling rafters: fade overhead ceiling structures out
  // completely, just like the overhead billiard lamp fades in lighting.ts.
  if (hideOverhead) {
    for (const grp of cache.groups) if (OVERHEAD_GROUPS.has(grp.key)) blocked.add(grp)
  }
  for (let i = 0; i < count; i++) {
    const tgt = targetsTmp[i]!
    dirTmp.subVectors(tgt, camPos)
    const dist = dirTmp.length()
    if (dist < 0.15) continue
    dirTmp.divideScalar(dist)
    raycaster.set(camPos, dirTmp)
    raycaster.near = 0.05
    raycaster.far = dist - 0.06
    const hits = raycaster.intersectObjects(cache.rayTargets, false)
    for (const h of hits) {
      const grp = cache.meshToGroup.get(h.object)
      if (grp) blocked.add(grp)
    }
  }

  const alpha = 1 - Math.exp(-Math.max(0, dt) / FADE_TAU)
  for (const grp of cache.groups) {
    const overheadHidden = hideOverhead && OVERHEAD_GROUPS.has(grp.key)
    const goal = overheadHidden ? 0 : blocked.has(grp) ? ROOM_FADE_MIN : 1
    if (Math.abs(grp.fade - goal) < 0.002) grp.fade = goal
    else grp.fade += (goal - grp.fade) * alpha

    const faded = grp.fade < 0.995
    const visible = grp.fade > 0.01
    for (const mesh of grp.meshes) {
      mesh.visible = visible
      mesh.userData[SKIP_OVERRIDE] = faded
    }
    for (const s of grp.mats) {
      s.mat.opacity = s.baseOpacity * grp.fade
      const wantTransparent = faded ? true : s.baseTransparent
      if (s.mat.transparent !== wantTransparent) {
        s.mat.transparent = wantTransparent
        s.mat.needsUpdate = true
      }
      s.mat.depthWrite = faded ? false : s.baseDepthWrite
      if (s.baseEmissive !== undefined) {
        // Fade emissive intensity faster so bright filaments don't bloom through at low opacity
        s.mat.emissiveIntensity = s.baseEmissive * (grp.fade * grp.fade)
      }
    }
  }
}
