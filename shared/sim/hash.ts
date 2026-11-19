import type { World } from './world.ts'

const buf = new DataView(new ArrayBuffer(8))

/**
 * FNV-1a (32 bit) over the Float64 bytes (little endian) of p.x, p.y, v.x, v.y, w.x, w.y,
 * w.z, z, vz and one byte for `potted` (1/0) of every ball in id order. 8-digit lowercase hex.
 */
export function hashWorld(w: World): string {
  let h = 0x811c9dc5
  const byte = (x: number) => {
    h ^= x
    // h *= 16777619 (mod 2^32) using shifts, exact in integer arithmetic
    h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0
  }
  const f64 = (x: number) => {
    buf.setFloat64(0, x + 0, true) // x + 0 turns -0 into +0 so JSON round-trips keep the hash
    for (let i = 0; i < 8; i++) byte(buf.getUint8(i))
  }
  for (const b of [...w.balls].sort((a, c) => a.id - c.id)) {
    f64(b.p.x)
    f64(b.p.y)
    f64(b.v.x)
    f64(b.v.y)
    f64(b.w.x)
    f64(b.w.y)
    f64(b.w.z)
    f64(b.z)
    f64(b.vz)
    byte(b.potted ? 1 : 0)
  }
  return h.toString(16).padStart(8, '0')
}
