import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** A browser that decodes pictures aside, just enough of it. */
class Bitmap {
  closed = false
  constructor(
    readonly url: string,
    readonly width = 8,
    readonly height = 8,
  ) {}
  close() {
    this.closed = true
  }
}
const asked: string[] = []
beforeEach(() => {
  vi.resetModules()
  asked.length = 0
  const g = { fillRect() {}, clearRect() {}, drawImage() {}, getImageData: () => ({ data: [255] }) }
  vi.stubGlobal('ImageBitmap', Bitmap)
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => g, toBlob: (f: (b: unknown) => void) => f({ url: 'probe' }) }) })
  vi.stubGlobal('createImageBitmap', async (b: { url: string }) => new Bitmap(b.url))
  vi.stubGlobal('fetch', async (url: string) => (asked.push(url), { ok: true, blob: async () => ({ url }) }))
})
afterEach(() => vi.unstubAllGlobals())
const settle = () => new Promise((r) => setTimeout(r, 5))

describe('one picture on several surfaces', () => {
  it('a surface that joins later shares the picture without marking it as new: it was let go after the upload', async () => {
    const t = await import('../../client/src/render/textures.ts')
    const a = t.loadSurface('veneer', 'high', 1).map!
    await settle()
    const image = a.image as unknown as Bitmap
    a.onUpdate!(a)
    expect(image.closed).toBe(true)
    const sent = a.source.version
    const b = t.loadSurface('veneer', 'high', 2).map!
    expect(b).not.toBe(a)
    expect(b.source).toBe(a.source)
    expect(b.source.version).toBe(sent)
    // three.js keeps one texture per picture and settings: any difference would send the empty picture again
    for (const k of ['flipY', 'wrapS', 'wrapT', 'magFilter', 'minFilter', 'anisotropy', 'colorSpace', 'format', 'type', 'generateMipmaps', 'premultiplyAlpha', 'unpackAlignment', 'internalFormat'] as const) expect(b[k], k).toBe(a[k])
    expect(b.version).toBeGreaterThan(0)
    expect(asked.filter((u) => /veneer-2048\.webp/.test(u)).length).toBe(1)
  })

  it('freed by the last surface that shows it, the picture is loaded again', async () => {
    const t = await import('../../client/src/render/textures.ts')
    const a = t.loadSurface('veneer', 'high', 1).map!
    const b = t.loadSurface('veneer', 'high', 2).map!
    await settle()
    t.forgetTexture(a)
    expect(t.loadSurface('veneer', 'high', 1).map!.source).toBe(b.source)
    for (const x of [t.loadSurface('veneer', 'high', 1).map!, b]) t.forgetTexture(x)
    expect(t.loadSurface('veneer', 'high', 1).map!.source).not.toBe(b.source)
  })

  it('a first visit starts at half size and gets the full one when nothing moves', async () => {
    const t = await import('../../client/src/render/textures.ts')
    t.startSmall(true)
    const a = t.loadSurface('veneer', 'high', 1).map!
    await settle()
    expect(asked).toContain('assets/tex/veneer-1024.webp')
    expect(asked).not.toContain('assets/tex/veneer-2048.webp')
    t.startSmall(false)
    const freed = vi.fn()
    a.addEventListener('dispose', freed)
    let calm = false
    const up = vi.fn()
    while (t.sharpenNext(() => calm, up)) {
      await settle()
      if (!calm) expect(up).not.toHaveBeenCalled()
      calm = true
      await new Promise((r) => setTimeout(r, 260))
    }
    expect((a.image as unknown as Bitmap).url).toBe('assets/tex/veneer-2048.webp')
    expect(freed).toHaveBeenCalledTimes(1)
    expect(up).toHaveBeenCalledWith(a)
  })
})
