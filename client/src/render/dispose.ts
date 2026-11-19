import * as THREE from 'three'
import { forgetTexture } from './textures.ts'

/**
 * Frees everything a scene subtree holds on the GPU: geometries, materials and every texture any material slot
 * refers to (shared ones only once), the shadow maps of its lights and the instance buffers of instanced meshes. Cached textures are dropped from the
 * texture cache, so a later build makes fresh ones.
 */
export function disposeTree(root: THREE.Object3D): void {
  const geoms = new Set<THREE.BufferGeometry>()
  const mats = new Set<THREE.Material>()
  const lights = new Set<THREE.Light>()
  const instanced = new Set<THREE.InstancedMesh>()
  root.traverse((o) => {
    if ((o as THREE.InstancedMesh).isInstancedMesh) instanced.add(o as THREE.InstancedMesh)
    if ((o as THREE.Light).isLight) lights.add(o as THREE.Light)
    const m = o as THREE.Mesh
    if (!m.isMesh) return
    geoms.add(m.geometry)
    for (const x of Array.isArray(m.material) ? m.material : [m.material]) mats.add(x)
  })
  const texs = new Set<THREE.Texture>()
  for (const m of mats)
    for (const v of Object.values(m)) if (v && (v as THREE.Texture).isTexture) texs.add(v as THREE.Texture)
  for (const g of geoms) g.dispose()
  for (const m of mats) m.dispose()
  for (const t of texs) {
    t.dispose()
    forgetTexture(t)
  }
  for (const l of lights) l.dispose()
  for (const i of instanced) i.dispose()
}
