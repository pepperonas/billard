import { describe, expect, it } from 'vitest'
import { encodeIco } from '../../tools/ico.ts'

/** A fake PNG of `n` bytes: the encoder copies the data, it never decodes it. */
const png = (n: number, fill: number) => new Uint8Array(n).fill(fill)

/** Reads an ICO back: header, one directory entry per image, the image data at its offset. */
function parseIco(b: Uint8Array) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const count = v.getUint16(4, true)
  const entries = []
  for (let i = 0; i < count; i++) {
    const o = 6 + 16 * i
    const size = v.getUint32(o + 8, true)
    const offset = v.getUint32(o + 12, true)
    entries.push({ w: v.getUint8(o) || 256, h: v.getUint8(o + 1) || 256, colors: v.getUint8(o + 2), reserved: v.getUint8(o + 3), planes: v.getUint16(o + 4, true), bpp: v.getUint16(o + 6, true), size, offset, data: b.subarray(offset, offset + size) })
  }
  return { reserved: v.getUint16(0, true), type: v.getUint16(2, true), count, entries }
}

describe('encodeIco', () => {
  it('writes the ICO header and one entry per image, the PNG data after the directory', () => {
    const images = [{ size: 16, png: png(10, 1) }, { size: 32, png: png(20, 2) }, { size: 48, png: png(30, 3) }]
    const ico = encodeIco(images)
    const p = parseIco(ico)
    expect([p.reserved, p.type, p.count]).toEqual([0, 1, 3])
    expect(ico.length).toBe(6 + 16 * 3 + 60)
    let offset = 6 + 16 * 3
    for (const [i, e] of p.entries.entries()) {
      const img = images[i]!
      expect([e.w, e.h, e.colors, e.reserved, e.planes, e.bpp]).toEqual([img.size, img.size, 0, 0, 1, 32])
      expect(e.offset).toBe(offset)
      expect(e.size).toBe(img.png.length)
      expect([...e.data]).toEqual([...img.png])
      offset += e.size
    }
  })

  it('256 px is written as 0 in the one-byte size fields', () => {
    const ico = encodeIco([{ size: 256, png: png(4, 9) }])
    expect([ico[6], ico[7]]).toEqual([0, 0])
    expect(parseIco(ico).entries[0]!.w).toBe(256)
  })

  it('refuses sizes an ICO cannot hold and an empty list', () => {
    expect(() => encodeIco([])).toThrow()
    expect(() => encodeIco([{ size: 0, png: png(1, 0) }])).toThrow()
    expect(() => encodeIco([{ size: 257, png: png(1, 0) }])).toThrow()
  })
})
