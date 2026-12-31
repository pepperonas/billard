// The room light map as an ordinary picture (client/src/render/env-picture.ts explains the format): reads the Radiance
// file tools/assets/build.mjs left in temp/assets-src and writes client/public/assets/env/<name>-512.webp.
// node tools/assets/env.mjs <file.hdr> <name>   Needs ImageMagick. Prints the brightest value: ENV_TOP in lighting.ts.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { FloatType } from 'three'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'

const STEEP = 16
/** Writes the picture; returns the brightest value it holds. */
export function writeEnv(hdr, name) {
  const b = readFileSync(hdr)
  const h = new HDRLoader().setDataType(FloatType).parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))
  let top = 0
  for (let i = 0; i < h.data.length; i++) if (i % 4 < 3) top = Math.max(top, h.data[i])
  top = Math.ceil(top)
  const raw = Buffer.alloc(h.width * h.height * 3)
  for (let i = 0, j = 0; i < h.data.length; i++) if (i % 4 < 3) raw[j++] = Math.round((255 * Math.log(1 + STEEP * h.data[i])) / Math.log(1 + STEEP * top))
  execFileSync('magick', ['-size', `${h.width}x${h.height}`, '-depth', '8', 'rgb:-', '-quality', '95', '-define', 'webp:method=6', '-define', 'webp:use-sharp-yuv=1', `client/public/assets/env/${name}-512.webp`], { input: raw })
  return top
}
if (process.argv[3]) console.log(`${process.argv[3]}: ENV_TOP ${writeEnv(process.argv[2], process.argv[3])}`)
