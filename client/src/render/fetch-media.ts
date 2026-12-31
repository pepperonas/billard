/**
 * The game's files, fetched once and early: `preload` starts them all side by side the moment the page knows what it
 * needs (app/preload.ts), whoever needs one later takes it from here. Pictures are decoded away from the main thread
 * (createImageBitmap); a plain <img> is decoded while it goes to the graphics card, with everything standing still.
 */
const files = new Map<string, Promise<Blob>>()
/** What the loading screen counts: files asked for and files here. */
const count = { asked: 0, here: 0 }
/** Every file the page has loaded (for the offline store, app/pwa.ts). */
const seen = new Set<string>()
export const loadedFiles = (): string[] => [...seen]

function get(url: string): Promise<Blob> {
  count.asked++
  return fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error(`${url}: ${r.status}`)
      seen.add(url)
      return r.blob()
    })
    .finally(() => count.here++)
}

/** Fetches ahead; a file that fails is asked for again by whoever needs it. */
export function preload(urls: Iterable<string>): void {
  for (const url of urls) {
    if (files.has(url)) continue
    const p = get(url)
    files.set(url, p)
    p.catch(() => files.delete(url))
  }
}

/** The file: the one fetched ahead (handed out once, then forgotten), or from the network. */
export function file(url: string): Promise<Blob> {
  const p = files.get(url)
  files.delete(url)
  return p ? p.catch(() => get(url)) : get(url)
}

/** Share of the files asked for so far that have arrived (1 when nothing is under way). */
export const arrived = (): number => (count.asked ? count.here / count.asked : 1)

/** `flip`: upside down, the way WebGL's textures start at the bottom (a bitmap cannot be turned at the upload). */
export async function picture(url: string, flip: boolean): Promise<ImageBitmap> {
  return createImageBitmap(await file(url), { imageOrientation: flip ? 'flipY' : 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
}

let turns: Promise<boolean> | null = null
/** Whether the browser turns bitmaps over (older ones ignore the option silently): tried once on a two-pixel picture. */
export function canDecodeAside(): Promise<boolean> {
  return (turns ??= (async () => {
    if (typeof createImageBitmap === 'undefined' || typeof document === 'undefined') return false
    try {
      const c = document.createElement('canvas')
      c.width = 1
      c.height = 2
      const g = c.getContext('2d', { willReadFrequently: true })!
      g.fillStyle = '#fff'
      g.fillRect(0, 0, 1, 1)
      const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok))
      const b = await createImageBitmap(blob!, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
      g.clearRect(0, 0, 1, 2)
      g.drawImage(b, 0, 0)
      return g.getImageData(0, 1, 1, 1).data[0]! > 128
    } catch {
      return false
    }
  })())
}
