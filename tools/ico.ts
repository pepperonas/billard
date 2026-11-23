// A multi-size favicon.ico from PNG images (PNG-in-ICO, read by every browser since IE 9 / Vista). No dependency.

export interface IcoImage {
  /** Edge length in px (square), 1–256. */
  size: number
  /** The PNG file's bytes, copied as they are. */
  png: Uint8Array
}

/** ICONDIR (6 bytes) + one ICONDIRENTRY (16 bytes) per image + the PNG data, in the given order. */
export function encodeIco(images: readonly IcoImage[]): Uint8Array {
  if (images.length === 0) throw new Error('ico: no images')
  for (const i of images) if (!Number.isInteger(i.size) || i.size < 1 || i.size > 256) throw new Error(`ico: size ${i.size} out of 1–256`)
  const head = 6 + 16 * images.length
  const out = new Uint8Array(head + images.reduce((n, i) => n + i.png.length, 0))
  const v = new DataView(out.buffer)
  v.setUint16(0, 0, true) // reserved
  v.setUint16(2, 1, true) // type 1 = icon
  v.setUint16(4, images.length, true)
  let offset = head
  images.forEach((img, k) => {
    const e = 6 + 16 * k
    v.setUint8(e, img.size === 256 ? 0 : img.size) // width (0 = 256)
    v.setUint8(e + 1, img.size === 256 ? 0 : img.size) // height
    v.setUint8(e + 2, 0) // palette colours
    v.setUint8(e + 3, 0) // reserved
    v.setUint16(e + 4, 1, true) // colour planes
    v.setUint16(e + 6, 32, true) // bits per pixel
    v.setUint32(e + 8, img.png.length, true)
    v.setUint32(e + 12, offset, true)
    out.set(img.png, offset)
    offset += img.png.length
  })
  return out
}
