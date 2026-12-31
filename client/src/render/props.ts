import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Quality } from './quality.ts'

/**
 * Furniture modelled by hand (Poly Haven, CC0; made by tools/assets/props.mjs): loaded when a room asks for it and kept
 * for the next visit. Every model stands on y = 0 (hanging ones hang from it) and faces +z.
 */
export interface PropPart {
  geometry: THREE.BufferGeometry
  material: THREE.MeshStandardMaterial
}
export type PropLoader = (name: string, q: Quality) => Promise<PropPart[]>

const cache = new Map<string, Promise<PropPart[]>>()

export const loadProp: PropLoader = (name, q) => {
  // medium (phones) takes the textures at half their size
  const half = q === 'low' || q === 'medium'
  const key = `${name}@${half ? 'half' : 'full'}`
  let p = cache.get(key)
  if (!p) {
    p = read(name, half)
    cache.set(key, p)
    // a failed load (offline) is tried again on the next visit
    p.catch(() => cache.delete(key))
  }
  return p
}

async function read(name: string, half: boolean): Promise<PropPart[]> {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
  const manager = new THREE.LoadingManager()
  manager.setURLModifier((url) => (half ? url.replace(/-(\d+)\.webp$/, (_, s: string) => `-${Number(s) / 2}.webp`) : url))
  let failed = false
  manager.onError = () => {
    failed = true
  }
  const gltf = await new GLTFLoader(manager).loadAsync(`assets/prop/${name}/${name}.gltf`)
  if (failed) throw new Error(`prop ${name}: a texture is missing`)
  gltf.scene.updateMatrixWorld(true)
  const by = new Map<THREE.MeshStandardMaterial, THREE.BufferGeometry[]>()
  gltf.scene.traverse((o) => {
    const m = o as THREE.Mesh
    if (!m.isMesh) return
    const mat = m.material as THREE.MeshStandardMaterial
    const list = by.get(mat) ?? []
    list.push(plain(m.geometry).applyMatrix4(m.matrixWorld))
    by.set(mat, list)
  })
  return [...by].map(([material, geos]) => ({ geometry: geos.length > 1 ? mergeGeometries(geos)! : geos[0]!, material: opaqueGlass(material) }))
}

/** Position, normal and uv as plain floats: the files store them quantized, and the room bakes light into the result. */
function plain(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry()
  const n = g.attributes.position!.count
  for (const [k, size] of [['position', 3], ['normal', 3], ['uv', 2]] as const) {
    const src = g.attributes[k]
    const arr = new Float32Array(n * size)
    if (src) for (let i = 0; i < n; i++) for (let c = 0; c < size; c++) arr[i * size + c] = src.getComponent(i, c)
    out.setAttribute(k, new THREE.BufferAttribute(arr, size))
  }
  if (!g.attributes.normal) out.computeVertexNormals()
  if (g.index) out.setIndex(g.index.clone())
  return out
}

/** Glass as a thin clear film: real transmission would draw the whole scene a second time. */
function opaqueGlass(m: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  const p = m as THREE.MeshPhysicalMaterial
  if (p.isMeshPhysicalMaterial && p.transmission > 0) {
    p.transmission = 0
    p.transparent = true
    p.opacity = 0.16
    p.roughness = Math.min(p.roughness, 0.08)
    p.depthWrite = false
  }
  // vertex colours are not kept (see plain)
  m.vertexColors = false
  for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap]) if (t) t.anisotropy = 4
  return m
}
