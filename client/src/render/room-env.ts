import * as THREE from 'three'
import { develop, envPicture, shoot, type EnvPicture } from './env-picture.ts'
import { roomEnvFile } from './media.ts'
import { refreshRoomOccluders } from './room-fade.ts'
import type { PropState } from './room-kit.ts'

/** How strongly a room's own reflections light it (above 1: the light that bounces more than once). */
const BOUNCE = 1.35
/** The brightest a room's picture holds (a lamp seen directly). */
export const PICTURE_TOP = 64

/**
 * What brass, lacquer, the polished floor and the balls of a room mirror: one picture of this very room from its middle.
 * It is taken once, when the room is made (tools/room-env.mjs), and comes as a file, so the page knows from the start
 * what everything mirrors and builds its shaders once. Without the file (offline before it was ever stored) the page
 * takes the picture itself as soon as the room is complete.
 */
interface Picture {
  state: 'coming' | 'here' | 'none'
  taken?: EnvPicture
}
export function askRoomPicture(room: THREE.Object3D, place: 'club' | 'miami' | 'dive', table: 'pool' | 'snooker'): void {
  const p: Picture = { state: 'coming' }
  room.userData.picture = p
  envPicture(roomEnvFile(place, table)).then(
    (b) => {
      p.taken = b
      p.state = 'here'
    },
    () => {
      p.state = 'none'
    },
  )
}

/**
 * True once everything built so far mirrors the room (or it is clear that only the finished room can be pictured, see
 * roomReady): from here on the shader programs are the final ones, whatever furniture still arrives.
 */
export function roomMirrored(renderer: THREE.WebGLRenderer, room: THREE.Object3D, mirrors?: THREE.Object3D): boolean {
  if (room.userData.env) return true
  const p = room.userData.picture as Picture | undefined
  if (!p || p.state === 'none') return true
  if (p.state === 'coming') return false
  keep(room, develop(renderer, p.taken!, PICTURE_TOP, 256))
  p.taken = undefined
  dress(room, mirrors)
  return true
}

/**
 * Everything of the room is there: its light is worked out and its models stand in place of their stand-ins. Call it
 * until it says true (a few frames; the models come over the network). A room without models is done at once.
 */
export function roomReady(renderer: THREE.WebGLRenderer, room: THREE.Object3D, mirrors?: THREE.Object3D): boolean {
  if (room.userData.ready) return true
  const props = room.userData.props as PropState | undefined
  if (props && (props.pending > 0 || props.baking > 0)) return false
  if (!roomMirrored(renderer, room, mirrors)) return false
  if (!room.userData.env) {
    // a picture taken before the wall textures arrive would be white
    let waiting = false
    room.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined
      if (m && !Array.isArray(m)) for (const t of [m.map, m.normalMap, m.roughnessMap, m.emissiveMap]) if (t && t.image == null) waiting = true
    })
    if (waiting) return false
  }
  refreshRoomOccluders(room)
  props?.reveal()
  if (!room.userData.env) keep(room, take(renderer, room))
  dress(room, mirrors)
  room.userData.ready = true
  return true
}

function keep(room: THREE.Object3D, target: THREE.WebGLRenderTarget): void {
  room.userData.env = target
  room.userData.freeEnv = () => target.dispose()
}

/** Gives the room's reflections to all of its surfaces, and to the balls that lie in it. */
function dress(room: THREE.Object3D, mirrors?: THREE.Object3D): void {
  const tex = (room.userData.env as THREE.WebGLRenderTarget).texture
  mirrors?.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshPhysicalMaterial | undefined
    if (m?.isMeshPhysicalMaterial) m.envMap = tex
  })
  room.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined
    if (!m || Array.isArray(m) || m.envMap === tex || !(m.userData.baked || (o.userData.moves && m.isMeshStandardMaterial))) return
    m.envMap = tex
    m.envMapIntensity = BOUNCE * ((m.userData.shine as number | undefined) ?? 1)
    m.needsUpdate = true
  })
}

/** Runs `f` with the room alone in a scene, without what has no place in a reflection (smoke, light beams). */
export function alone<T>(room: THREE.Object3D, f: (scene: THREE.Scene, eye: THREE.Vector3) => T): T {
  const parent = room.parent
  const scene = new THREE.Scene()
  const hidden: THREE.Object3D[] = []
  room.traverse((o) => {
    if (o.visible && (o.name === 'dive-smoke' || o.name === 'wash-disco-beam')) {
      o.visible = false
      hidden.push(o)
    }
  })
  scene.add(room)
  try {
    return f(scene, new THREE.Vector3(0, room.userData.eye ?? 0.75, 0))
  } finally {
    scene.remove(room)
    parent?.add(room)
    for (const o of hidden) o.visible = true
  }
}

const take = (renderer: THREE.WebGLRenderer, room: THREE.Object3D): THREE.WebGLRenderTarget => alone(room, (scene, eye) => shoot(renderer, scene, eye))
