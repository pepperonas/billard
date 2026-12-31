import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { canDecodeAside, file, picture, preload } from './fetch-media.ts'
import { halfSize, propFiles, type PropName } from './prop-files.ts'
import type { Quality } from './quality.ts'
import { releaseAfterUpload } from './textures.ts'

/**
 * Furniture modelled by hand (Poly Haven, CC0; made by tools/assets/props.mjs): loaded when a room asks for it and kept
 * for the next visit. Every model stands on y = 0 (hanging ones hang from it) and faces +z.
 */
export interface PropPart {
  geometry: THREE.BufferGeometry
  material: THREE.MeshStandardMaterial
}
export type PropLoader = ((name: string, q: Quality) => Promise<PropPart[]>) & {
  /** The model if it is here already. A room takes it at once: the room it replaces frees whatever the new one does not hold. */
  now?: (name: string, q: Quality) => PropPart[] | undefined
}

const cache = new Map<string, Promise<PropPart[]>>()
const here = new Map<string, PropPart[]>()
const keyOf = (name: string, q: Quality) => `${name}@${halfSize(q) ? 'half' : 'full'}`

export const loadProp: PropLoader = (name: string, q: Quality) => {
  // medium (phones) takes the textures at half their size
  const half = halfSize(q)
  const key = keyOf(name, q)
  let p = cache.get(key)
  if (!p) {
    const mine: Promise<PropPart[]> = (p = read(name, half, () => {
      if (cache.get(key) !== mine) return
      cache.delete(key)
      here.delete(key)
    }))
    cache.set(key, p)
    p.then((parts) => {
      if (cache.get(key) === mine) here.set(key, parts)
    }, () => undefined)
    // a failed load (offline) is tried again on the next visit
    p.catch(() => cache.delete(key))
  }
  return p
}

loadProp.now = (name, q) => here.get(keyOf(name, q))

/** After a lost context (see textures.ts): the models' pictures are gone, they are read again. */
export const forgetProps = (): void => {
  cache.clear()
  here.clear()
}

async function read(name: string, half: boolean, forget: () => void): Promise<PropPart[]> {
  const dir = `assets/prop/${name}/`
  // all at once: read one after the other, each file would only be asked for when the last one had named it
  preload(propFiles(name as PropName, half))
  const [{ GLTFLoader }, text, aside] = await Promise.all([import('three/addons/loaders/GLTFLoader.js'), file(`${dir}${name}.gltf`).then((b) => b.text()), canDecodeAside()])
  let failed = false
  const loader = new GLTFLoader()
  loader.register((parser) => {
    // the loader's own fetching replaced by the files on their way here
    const p = parser as unknown as { fileLoader: unknown; textureLoader: unknown }
    p.fileLoader = { load: (url: string, ok: (b: ArrayBuffer) => void, _: unknown, bad: (e: unknown) => void) => void file(url).then((b) => b.arrayBuffer()).then(ok, bad) }
    if (aside)
      p.textureLoader = {
        isImageBitmapLoader: true,
        load: (url: string, ok: (b: ImageBitmap) => void, _: unknown, bad: (e: unknown) => void) =>
          void picture(half ? url.replace(/-(\d+)\.webp$/, (_m, s: string) => `-${Number(s) / 2}.webp`) : url, false).then(ok, (e) => {
            failed = true
            bad(e)
          }),
      }
    return { name: 'files' }
  })
  if (!aside) {
    loader.manager = new THREE.LoadingManager()
    loader.manager.setURLModifier((url) => (half ? url.replace(/-(\d+)\.webp$/, (_, s: string) => `-${Number(s) / 2}.webp`) : url))
    loader.manager.onError = () => {
      failed = true
    }
  }
  const gltf = await loader.parseAsync(text, dir)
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
  // the pictures are let go once the graphics card has them: a model whose textures were freed is read anew next time
  for (const m of by.keys())
    for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap, m.aoMap, m.emissiveMap])
      if (t) {
        releaseAfterUpload(t)
        t.addEventListener('dispose', forget)
      }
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
