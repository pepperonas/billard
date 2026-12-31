import * as THREE from 'three'
import { canDecodeAside, picture } from './fetch-media.ts'
import type { Quality } from './quality.ts'

export { texFiles, texSpec, type TexName } from './media.ts'
import type { TexName } from './media.ts'
import { texFiles, texSpec } from './media.ts'

/**
 * Textures are shared between tables of the same kind and level (a rebuild after a quality change or a context loss
 * reuses them). `disposeTree` (dispose.ts) frees them and drops them from the cache, so the next build creates fresh ones.
 */
const cache = new Map<string, THREE.Texture>()
function cached<T extends THREE.Texture>(key: string, make: () => T): T {
  const hit = cache.get(key)
  if (hit) return hit as T
  const t = make()
  cache.set(key, t)
  return t
}
/** Forget a texture (after it was disposed). */
export function forgetTexture(t: THREE.Texture): void {
  for (const [k, v] of cache) if (v === t) cache.delete(k)
  for (const [k, f] of loaded) if (f.users.delete(t) && !f.users.size) loaded.delete(k)
}
/** After a lost context: nothing on the graphics card is left, and the pictures were let go once they were there. */
export function forgetAllTextures(): void {
  cache.clear()
  loaded.clear()
}

/** One picture and the textures that show it (the same boards at two scales share it, also on the graphics card). */
interface Loaded {
  /** A larger picture that takes this one's place later (see `sharpenNext`). */
  later: string | null
  source: THREE.TextureSource<unknown>
  users: Set<THREE.Texture>
  here: boolean
  /** Its textures that are on the graphics card. When the last one goes, the picture (let go long since) must be loaded again. */
  live: Set<THREE.Texture>
}
const loaded = new Map<string, Loaded>()

/** A texture of a picture file; one that cannot be had (offline) becomes one plain pixel, so nobody waits for it forever. */
function fromFile(url: string, plain: string): THREE.Texture {
  let f = loaded.get(url)
  if (!f) {
    const first = firstSize(url)
    const mine: Loaded = (f = { source: new THREE.TextureSource<unknown>(null), users: new Set(), here: false, live: new Set(), later: first === url ? null : url })
    loaded.set(url, mine)
    read(first).then(
      (image) => show(mine, image),
      () => {
        mine.later = null
        const [c, g] = canvas(1, 1)
        g.fillStyle = plain
        g.fillRect(0, 0, 1, 1)
        show(mine, c)
      },
    )
  }
  const t = new THREE.Texture()
  t.source = f.source as THREE.TextureSource<never>
  f.users.add(t)
  if (f.here) {
    // it joins the texture that is on the graphics card: every setting alike (three.js would make another one of a
    // picture that has been let go), and not `needsUpdate`, which marks the shared picture itself as changed
    t.flipY = turned(f.source.data)
    t.version++
  }
  const mine = f
  releaseAfterUpload(t, () => mine.live.add(t))
  t.addEventListener('dispose', () => {
    if (!mine.live.delete(t) || mine.live.size || sizing) return
    // the last copy on the graphics card is gone: whoever comes next starts anew, whoever still waits gets it again
    if (loaded.get(url) === mine) loaded.delete(url)
    mine.users.delete(t)
    if (mine.users.size) read(url).then((image) => show(mine, image), () => undefined)
  })
  return t
}
/** A picture is being exchanged for a larger one: its textures are freed for that alone. */
let sizing = false

/** Whether WebGL still has to turn the picture over (a bitmap was, when it was decoded). */
const turned = (image: unknown): boolean => !(typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap)

function show(f: Loaded, image: unknown): void {
  f.source.data = image
  f.here = true
  for (const t of f.users) {
    t.flipY = turned(image)
    t.needsUpdate = true
  }
}

/**
 * A first visit over the network: the rooms' largest surfaces (2048, up to 1.5 MB each) start at half their size, and the
 * full one follows once the game is on screen — on a table seen from two metres nobody can tell in the meantime. Where
 * the files are at hand (stored by the service worker, inside the app) they come in full at once.
 */
let halfFirst = false
export const startSmall = (on: boolean): void => {
  halfFirst = on
}
export const firstSize = (url: string): string => (halfFirst ? url.replace(/-2048(-[nr])?\.webp$/, '-1024$1.webp') : url)

let sharpening = false
/**
 * Brings the next surface to its full size: fetched and decoded aside, then handed to `upload` when `calm` says a few
 * milliseconds do not matter. Call it now and then; false when there is nothing (more) to do.
 */
export function sharpenNext(calm: () => boolean, upload: (t: THREE.Texture) => void): boolean {
  if (sharpening) return true
  const next = [...loaded.values()].find((f) => f.later && f.here)
  if (!next) return false
  const url = next.later!
  next.later = null
  sharpening = true
  const put = (image: ImageBitmap | HTMLImageElement) => {
    // freed meanwhile (another room)
    if (!next.users.size) {
      sharpening = false
      if ('close' in image) image.close()
    } else if (!calm()) setTimeout(() => put(image), 250)
    else {
      sharpening = false
      // another size needs its own room on the graphics card
      sizing = true
      for (const t of next.users) t.dispose()
      sizing = false
      show(next, image)
      for (const t of next.users) upload(t)
    }
  }
  read(url).then(put, () => {
    sharpening = false
  })
  return true
}

/** The decoded picture (up to 16 MB) is let go once the graphics card has it. */
export function releaseAfterUpload(t: THREE.Texture, there?: () => void): void {
  t.onUpdate = () => {
    there?.()
    const image = t.image as unknown
    if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) image.close()
  }
}

async function read(url: string): Promise<ImageBitmap | HTMLImageElement> {
  if (await canDecodeAside()) return picture(url, true)
  const img = new Image()
  img.src = url
  await img.decode()
  return img
}
/** Number of cached textures (for tests). */
export const cachedTextureCount = (): number => cache.size

/**
 * A surface's colour map and (from medium up) normal map, `perMetre` tiles per metre of UV (all table geometry has
 * UVs in metres). The textures fill in when loaded; until then the material shows its plain colour.
 */
export function loadSurface(
  name: TexName,
  q: Quality,
  perMetre: number,
): { readonly map: THREE.Texture | null; readonly normalMap: THREE.Texture | null; readonly roughnessMap?: THREE.Texture | null } {
  const f = texFiles(name, q)
  const s = texSpec(q)
  const load = fromFile
  const setup = (t: THREE.Texture, color: boolean) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.repeat.set(perMetre, perMetre)
    t.anisotropy = s.anisotropy
    if (color) t.colorSpace = THREE.SRGBColorSpace
    return t
  }
  // made when asked for: a ceiling that takes only the colour loads no relief
  return {
    get map() {
      return f.map ? cached(`${f.map}@${perMetre}`, () => setup(load(f.map!, '#808080'), true)) : null
    },
    get normalMap() {
      return f.normal ? cached(`${f.normal}@${perMetre}`, () => setup(load(f.normal!, '#8080ff'), false)) : null
    },
    get roughnessMap() {
      return f.rough ? cached(`${f.rough}@${perMetre}`, () => setup(load(f.rough!, '#b0b0b0'), false)) : null
    },
  }
}

/** Seeded so the table looks the same on every visit. */
function rand(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d')!]
}

/** A soft blob of the given grey and opacity. */
function blob(g: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, grey: number, a: number): void {
  g.save()
  g.translate(x, y)
  g.scale(1, ry / rx)
  const grad = g.createRadialGradient(0, 0, 0, 0, 0, rx)
  grad.addColorStop(0, `rgba(${grey},${grey},${grey},${a})`)
  grad.addColorStop(1, `rgba(${grey},${grey},${grey},0)`)
  g.fillStyle = grad
  g.fillRect(-rx, -rx, 2 * rx, 2 * rx)
  g.restore()
}

/**
 * Wear of the cloth over the whole table (uv1 spans the table once: u along x, v along y). A slightly lighter haze
 * where balls are racked and broken, along the head string and in front of the pockets; faint brushing streaks along
 * the nap. The map multiplies the cloth colour: mostly ~0.9, worn places up to ~1.
 */
export function clothWearTexture(kind: 'pool' | 'snooker', q: Quality): THREE.CanvasTexture {
  return cached(`wear-${kind}-${q}`, () => makeWear(kind, q))
}

function makeWear(kind: 'pool' | 'snooker', q: Quality): THREE.CanvasTexture {
  const w = q === 'low' ? 512 : 1024
  const h = w / 2
  const [c, g] = canvas(w, h)
  const r = rand(kind === 'pool' ? 7 : 13)
  g.fillStyle = 'rgb(226,226,226)'
  g.fillRect(0, 0, w, h)
  // low-frequency unevenness of the dye and the stretch
  for (let i = 0; i < 70; i++) blob(g, r() * w, r() * h, w * (0.05 + r() * 0.12), h * (0.08 + r() * 0.2), r() < 0.5 ? 205 : 245, 0.18)
  // the nap: long soft streaks along the table (brushed from baulk to top) and shorter dashes of fibre direction
  for (let i = 0; i < 90; i++) blob(g, r() * w, r() * h, w * (0.15 + r() * 0.35), h * (0.004 + r() * 0.012), r() < 0.5 ? 255 : 200, 0.22)
  g.globalAlpha = 0.07
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = r() < 0.5 ? '#fff' : '#a8a8a8'
    g.fillRect(r() * w, r() * h, 6 + r() * 40, 0.6 + r() * 0.8)
  }
  g.globalAlpha = 1
  // play wear: racking/break area at the foot (pool) or the reds (snooker), the head/baulk area, the pocket fronts
  const fx = kind === 'pool' ? 0.75 : 0.7
  blob(g, fx * w, 0.5 * h, 0.09 * w, 0.18 * h, 255, 0.55)
  blob(g, 0.25 * w, 0.5 * h, 0.1 * w, 0.32 * h, 255, 0.35)
  for (const [px, py] of [[0.03, 0.06], [0.5, 0.03], [0.97, 0.06], [0.03, 0.94], [0.5, 0.97], [0.97, 0.94]])
    blob(g, px! * w, py! * h, 0.05 * w, 0.1 * h, 255, 0.4)
  // Broader wear stays visible in the overview. The fine interlaced strokes disappear through mipmapping.
  for (const [u, v] of [[fx, 0.5], [0.25, 0.5], [0.33, 0.09], [0.67, 0.91]] as const) {
    for (let i = 0; i < 20; i++) {
      const along = (r() - 0.5) * w * 0.072
      const across = (r() - 0.5) * h * 0.065
      blob(g, u * w + along, v * h + across, w * 0.013, h * 0.014, 248, 0.07)
    }
  }
  if (q !== 'low') {
    g.fillStyle = 'rgba(255,255,255,0.036)'
    for (let y = 0; y < h; y += 3)
      for (let x = (y % 2) * 4; x < w; x += 8) g.fillRect(x, y, 5, 0.65)
  }
  const edge = g.createLinearGradient(0, 0, 0, h)
  edge.addColorStop(0, 'rgba(39,29,25,0.10)')
  edge.addColorStop(0.1, 'rgba(39,29,25,0)')
  edge.addColorStop(0.9, 'rgba(39,29,25,0)')
  edge.addColorStop(1, 'rgba(39,29,25,0.10)')
  g.fillStyle = edge
  g.fillRect(0, 0, w, h)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.channel = 1
  t.anisotropy = texSpec(q).anisotropy
  return t
}

/** Pocket net: a diamond lattice of dark cord on transparent ground (used with alphaTest), `perMetre` cells. */
export function netTexture(perMetre: number): THREE.CanvasTexture {
  return cached(`net-${perMetre}`, () => makeNet(perMetre))
}

function makeNet(perMetre: number): THREE.CanvasTexture {
  const s = 64
  const [c, g] = canvas(s, s)
  g.clearRect(0, 0, s, s)
  g.strokeStyle = 'rgb(255,255,255)'
  g.lineWidth = 5
  g.lineCap = 'round'
  g.beginPath()
  g.moveTo(0, 0)
  g.lineTo(s, s)
  g.moveTo(s, 0)
  g.lineTo(0, s)
  g.stroke()
  // knots
  g.fillStyle = 'rgb(255,255,255)'
  for (const [x, y] of [[0, 0], [s, 0], [0, s], [s, s], [s / 2, s / 2]]) {
    g.beginPath()
    g.arc(x!, y!, 4.5, 0, Math.PI * 2)
    g.fill()
  }
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.set(perMetre, perMetre)
  return t
}

/**
 * Roughness for metal fittings: brushed along u with faint scratches and a few polished spots (green channel is
 * read by three.js), so edges and flats catch highlights unevenly.
 */
export function brushedTexture(): THREE.CanvasTexture {
  return cached('brushed', () => {
    const s = 256
    const [c, g] = canvas(s, s)
    const r = rand(29)
    g.fillStyle = 'rgb(84,84,84)'
    g.fillRect(0, 0, s, s)
    for (let i = 0; i < 900; i++) {
      const v = 60 + Math.floor(r() * 70)
      g.fillStyle = `rgba(${v},${v},${v},0.35)`
      g.fillRect(r() * s, r() * s, 20 + r() * 120, 0.7)
    }
    for (let i = 0; i < 14; i++) blob(g, r() * s, r() * s, 10 + r() * 30, 10 + r() * 30, 40, 0.5)
    const t = new THREE.CanvasTexture(c)
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.repeat.set(12, 12)
    return t
  })
}

