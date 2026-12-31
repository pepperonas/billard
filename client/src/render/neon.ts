import * as THREE from 'three'
import { join, rod } from './room-kit.ts'

/**
 * Neon signs from bent glass: letters and figures as single strokes, swept into tubes. Letters stand in a box 1 high;
 * strokes are lists of points, `~` smooth ones are bent, the others keep their corners.
 */
type Pt = readonly [number, number]
type Stroke = { pts: Pt[]; smooth?: boolean }
const arc = (cx: number, cy: number, rx: number, ry: number, from: number, to: number, n = 10): Pt[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = ((from + ((to - from) * i) / n) * Math.PI) / 180
    return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry] as const
  })

const GLYPHS: Record<string, { w: number; strokes: Stroke[] }> = {
  A: { w: 0.62, strokes: [{ pts: [[0, 0], [0.31, 1], [0.62, 0]] }, { pts: [[0.13, 0.36], [0.49, 0.36]] }] },
  B: { w: 0.52, strokes: [{ pts: [[0, 0.02], [0, 0.98], [0.26, 0.98], ...arc(0.26, 0.75, 0.22, 0.23, 80, -80, 6), [0.05, 0.52]] }, { pts: [[0.05, 0.47], [0.28, 0.47], ...arc(0.28, 0.24, 0.24, 0.23, 80, -80, 6), [0.02, 0.01]] }] },
  C: { w: 0.6, strokes: [{ pts: arc(0.32, 0.5, 0.32, 0.5, 48, 312, 16), smooth: true }] },
  D: { w: 0.58, strokes: [{ pts: [[0.02, 0], [0.02, 1], [0.24, 1], ...arc(0.24, 0.5, 0.34, 0.5, 80, -80, 10), [0.05, 0]] }] },
  E: { w: 0.48, strokes: [{ pts: [[0.48, 1], [0, 1], [0, 0], [0.48, 0]] }, { pts: [[0.04, 0.5], [0.38, 0.5]] }] },
  G: { w: 0.64, strokes: [{ pts: [...arc(0.32, 0.5, 0.32, 0.5, 48, 330, 16), [0.62, 0.44], [0.38, 0.44]], smooth: true }] },
  I: { w: 0.04, strokes: [{ pts: [[0.02, 0], [0.02, 1]] }] },
  K: { w: 0.54, strokes: [{ pts: [[0, 0], [0, 1]] }, { pts: [[0.52, 1], [0.05, 0.5], [0.54, 0]] }] },
  L: { w: 0.46, strokes: [{ pts: [[0, 1], [0, 0], [0.46, 0]] }] },
  H: { w: 0.56, strokes: [{ pts: [[0, 0], [0, 1]] }, { pts: [[0.56, 0], [0.56, 1]] }, { pts: [[0.03, 0.5], [0.53, 0.5]] }] },
  M: { w: 0.7, strokes: [{ pts: [[0, 0], [0.06, 1], [0.35, 0.3], [0.64, 1], [0.7, 0]] }] },
  N: { w: 0.58, strokes: [{ pts: [[0, 0], [0, 1], [0.58, 0], [0.58, 1]] }] },
  O: { w: 0.68, strokes: [{ pts: arc(0.34, 0.5, 0.34, 0.5, 95, 440, 20), smooth: true }] },
  P: { w: 0.52, strokes: [{ pts: [[0, 0], [0, 1], [0.26, 1], ...arc(0.26, 0.74, 0.25, 0.26, 80, -80, 7), [0.04, 0.48]] }] },
  R: { w: 0.55, strokes: [{ pts: [[0, 0], [0, 1], [0.27, 1], ...arc(0.27, 0.74, 0.25, 0.26, 80, -80, 7), [0.05, 0.48]] }, { pts: [[0.26, 0.45], [0.55, 0]] }] },
  S: { w: 0.52, strokes: [{ pts: [...arc(0.27, 0.75, 0.24, 0.25, 35, 230, 9), [0.28, 0.5], ...arc(0.26, 0.25, 0.26, 0.25, 50, -145, 9)], smooth: true }] },
  T: { w: 0.56, strokes: [{ pts: [[0, 1], [0.56, 1]] }, { pts: [[0.28, 0.96], [0.28, 0]] }] },
  U: { w: 0.58, strokes: [{ pts: [[0, 1], [0, 0.3], ...arc(0.29, 0.29, 0.29, 0.29, 190, 350, 9), [0.58, 1]] }] },
  '&': { w: 0.66, strokes: [{ pts: [[0.66, 0], [0.16, 0.66], ...arc(0.29, 0.82, 0.15, 0.17, 200, -20, 8), [0.1, 0.4], ...arc(0.24, 0.23, 0.22, 0.23, 150, 330, 8), [0.62, 0.42]], smooth: true }] },
  ' ': { w: 0.24, strokes: [] },
}

function sweep(pts: Pt[], smooth: boolean, r: number, z: number): THREE.BufferGeometry {
  const v = pts.map(([x, y]) => new THREE.Vector3(x, y, z))
  // corners of bent glass are never sharp: short bends
  const curve = new THREE.CurvePath<THREE.Vector3>()
  if (smooth) return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(v, false, 'centripetal'), v.length * 5, r, 8)
  let from = v[0]!
  for (let i = 1; i < v.length; i++) {
    const here = v[i]!
    const next = v[i + 1]
    if (!next) {
      curve.add(new THREE.LineCurve3(from, here))
      break
    }
    const cut = Math.min(r * 4, here.distanceTo(from) * 0.45, here.distanceTo(next) * 0.45)
    const a = here.clone().add(from.clone().sub(here).setLength(cut))
    const b = here.clone().add(next.clone().sub(here).setLength(cut))
    curve.add(new THREE.LineCurve3(from, a))
    curve.add(new THREE.QuadraticBezierCurve3(a, here, b))
    from = b
  }
  return new THREE.TubeGeometry(curve, Math.max(12, v.length * 10), r, 8)
}

/** A line of letters, `h` high, centred on (0, 0) in the xy plane at height z over the board. */
export function neonText(text: string, h: number, r = 0.008, z = 0.035, slant = 0): THREE.BufferGeometry {
  const gap = 0.2
  const list = [...text].map((c) => GLYPHS[c] ?? GLYPHS[' ']!)
  const total = list.reduce((s, g) => s + g.w + gap, -gap)
  const out: THREE.BufferGeometry[] = []
  let x = -total / 2
  for (const g of list) {
    for (const s of g.strokes) out.push(sweep(s.pts.map(([px, py]) => [(x + px + (py - 0.5) * slant) * h, (py - 0.5) * h] as const), s.smooth ?? false, r, z))
    x += g.w + gap
  }
  return join(out)
}
export const neonWidth = (text: string, h: number): number => ([...text].reduce((s, c) => s + (GLYPHS[c] ?? GLYPHS[' ']!).w + 0.2, -0.2)) * h

/** Any figure from strokes, in metres. */
export function neonShape(strokes: { pts: Pt[]; smooth?: boolean }[], r = 0.008, z = 0.035): THREE.BufferGeometry {
  return join(strokes.map((s) => sweep(s.pts, s.smooth ?? false, r, z)))
}

/** Rounded frame of one tube, open by a finger's width at the bottom. */
export function neonFrame(w: number, h: number, c: number, r = 0.008, z = 0.035): THREE.BufferGeometry {
  const x = w / 2
  const y = h / 2
  return sweep([[0.02, -y], [x - c, -y], ...arc(x - c, -y + c, c, c, -80, -10, 4), [x, y - c], ...arc(x - c, y - c, c, c, 10, 80, 4), [-x + c, y], ...arc(-x + c, y - c, c, c, 100, 170, 4), [-x, -y + c], ...arc(-x + c, -y + c, c, c, 190, 260, 4), [-0.02, -y]], false, r, z)
}

/** Glass stand-offs and black end caps behind a sign: `at` in the sign's plane. */
export function neonPins(at: readonly Pt[], z = 0.035): THREE.BufferGeometry {
  return join(at.map(([x, y]) => rod([x, y, 0], [x, y, z], 0.004, 6)))
}
