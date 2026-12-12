import * as THREE from 'three'
import { forgetTexture } from './textures.ts'

/**
 * Frees everything a scene subtree holds on the GPU: geometries, materials and every texture any material slot
 * refers to (shared ones only once), the shadow maps of its lights and the instance buffers of instanced meshes. Cached textures are dropped from the
 * texture cache, so a later build makes fresh ones. Textures in `keep` (still used by a stage that replaces this one,
 * see levels.ts) stay alive and cached.
 */
export function disposeTree(root: THREE.Object3D, keep: Set<THREE.Texture> = new Set()): void {
  const geoms = new Set<THREE.BufferGeometry>()
  const mats = new Set<THREE.Material>()
  const lights = new Set<THREE.Light>()
  const instanced = new Set<THREE.InstancedMesh>()
  root.traverse((o) => {
    if ((o as THREE.InstancedMesh).isInstancedMesh) instanced.add(o as THREE.InstancedMesh)
    if ((o as THREE.Light).isLight) lights.add(o as THREE.Light)
    const m = o as THREE.Mesh
    if (!m.isMesh && !(o as THREE.Points).isPoints) return
    geoms.add(m.geometry)
    for (const x of Array.isArray(m.material) ? m.material : [m.material]) mats.add(x)
  })
  const texs = new Set<THREE.Texture>()
  for (const m of mats) for (const t of materialTextures(m)) if (!keep.has(t)) texs.add(t)
  for (const g of geoms) g.dispose()
  for (const m of mats) m.dispose()
  for (const t of texs) {
    t.dispose()
    forgetTexture(t)
  }
  for (const l of lights) l.dispose()
  for (const i of instanced) i.dispose()
}

function materialTextures(m: THREE.Material): THREE.Texture[] {
  const out: THREE.Texture[] = []
  for (const v of Object.values(m)) if (v && (v as THREE.Texture).isTexture) out.push(v as THREE.Texture)
  const u = (m as THREE.ShaderMaterial).uniforms
  if (u) for (const x of Object.values(u)) if (x?.value && (x.value as THREE.Texture).isTexture) out.push(x.value as THREE.Texture)
  return out
}

/** Every texture the materials of a subtree refer to. */
export function texturesOf(root: THREE.Object3D): Set<THREE.Texture> {
  const out = new Set<THREE.Texture>()
  root.traverse((o) => {
    const m = (o as THREE.Mesh).material
    if (!m) return
    for (const x of Array.isArray(m) ? m : [m]) for (const t of materialTextures(x)) out.add(t)
  })
  return out
}
