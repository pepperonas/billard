import * as THREE from 'three'
import { refreshRoomOccluders } from './room-fade.ts'
import type { PropState } from './room-kit.ts'

/** How strongly a room's own reflections light it (above 1: the light that bounces more than once). */
const BOUNCE = 1.35

/**
 * Everything of the room is there: its models stand in place of their stand-ins, and its reflections were taken — one
 * picture of the room from its middle, so brass, lacquer and the polished floor mirror this room and not a stock photo.
 * Call it until it says true (a few frames; the models come over the network). A room without models is done at once.
 */
export function roomReady(renderer: THREE.WebGLRenderer, room: THREE.Object3D, mirrors?: THREE.Object3D): boolean {
  if (room.userData.env) return true
  const props = room.userData.props as PropState | undefined
  if (props && props.pending > 0) return false
  // a picture taken before the wall textures arrive would be white
  let waiting = false
  room.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined
    if (m && !Array.isArray(m)) for (const t of [m.map, m.normalMap, m.roughnessMap, m.emissiveMap]) if (t && t.image == null) waiting = true
  })
  if (waiting) return false
  refreshRoomOccluders(room)
  props?.reveal()
  take(renderer, room)
  // the balls mirror the room they lie in
  const tex = (room.userData.env as THREE.WebGLRenderTarget).texture
  mirrors?.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshPhysicalMaterial | undefined
    if (m?.isMeshPhysicalMaterial) m.envMap = tex
  })
  return true
}

function take(renderer: THREE.WebGLRenderer, room: THREE.Object3D): void {
  const pmrem = new THREE.PMREMGenerator(renderer)
  const parent = room.parent
  const scene = new THREE.Scene()
  // smoke and light beams have no place in a reflection
  const hidden: THREE.Object3D[] = []
  room.traverse((o) => {
    if (o.visible && (o.name === 'dive-smoke' || o.name === 'wash-disco-beam')) {
      o.visible = false
      hidden.push(o)
    }
  })
  scene.add(room)
  const before = renderer.getRenderTarget()
  const target = pmrem.fromScene(scene, 0, 0.05, 30, { size: 256, position: new THREE.Vector3(0, room.userData.eye ?? 0.75, 0) })
  renderer.setRenderTarget(before)
  scene.remove(room)
  parent?.add(room)
  for (const o of hidden) o.visible = true
  pmrem.dispose()
  room.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined
    if (!m || Array.isArray(m) || !(m.userData.baked || (o.userData.moves && m.isMeshStandardMaterial))) return
    m.envMap = target.texture
    m.envMapIntensity = BOUNCE * ((m.userData.shine as number | undefined) ?? 1)
    m.needsUpdate = true
  })
  room.userData.env = target
  room.userData.freeEnv = () => target.dispose()
}
