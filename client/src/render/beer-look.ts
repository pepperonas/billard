/** How the beer of pint-world.ts looks: in the glass, as a stream in the air, as a film on wood, floor and cloth. */
import * as THREE from 'three'
import { SOAK_FULL, type Film } from './beer-film.ts'
import { inner, PINT, type Bead, type Drop } from './pint-world.ts'
import { SKIP_OVERRIDE } from './post.ts'

const NOISE = /* glsl */ `
float bHash(vec2 p){ p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float bNoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(bHash(i), bHash(i + vec2(1, 0)), f.x), mix(bHash(i + vec2(0, 1)), bHash(i + vec2(1, 1)), f.x), f.y);
}
// bubbles: distance to the nearest centre and to the wall between two (x, y), a number per bubble (z)
vec3 bCells(vec2 p){
  vec2 i = floor(p), f = fract(p); float a = 9., b = 9., id = 0.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(x, y); float h = bHash(i + g);
    vec2 r = g + .5 + .42 * vec2(sin(h * 6.283), cos(h * 41.)) - f; float d = dot(r, r);
    if (d < a) { b = a; a = d; id = h; } else if (d < b) b = d;
  }
  a = sqrt(a); b = sqrt(b); return vec3(a, b - a, id);
}
// a head of beer at p (metres): brightness of its fine bubbles
float bFroth(vec2 p){
  vec3 c = bCells(p * 420.), d = bCells(p * 1100. + 7.);
  return .80 + .13 * smoothstep(.0, .3, c.y) * (.6 + .4 * c.z) + .07 * d.y - .16 * smoothstep(.45, .1, c.x) * step(.86, c.z);
}
`

/** Clear things: what they mirror is not dimmed by how little they cover (glass, drops). */
export function clear<T extends THREE.MeshPhysicalMaterial>(m: T): T {
  m.transparent = true
  m.blending = THREE.CustomBlending
  m.blendSrc = THREE.OneFactor
  m.blendDst = THREE.OneMinusSrcAlphaFactor
  m.blendSrcAlpha = THREE.ZeroFactor
  m.blendDstAlpha = THREE.OneFactor
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', 'gl_FragColor = vec4(totalDiffuse * diffuseColor.a + max(vec3(0.), outgoingLight - totalDiffuse), diffuseColor.a);')
  }
  m.customProgramCacheKey = () => 'clear'
  return m
}

/** The films share one program; each has its own picture of depth, head and wetness. */
function filmMaterial(film: Film, data: THREE.DataTexture, along: THREE.Vector3, across: THREE.Vector3, wood: number): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ name: 'beer-film', color: 0xffffff, roughness: 0.07, metalness: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })
  // the mirror on top is not dimmed by how thin the beer is
  m.blending = THREE.CustomBlending
  m.blendSrc = THREE.OneFactor
  m.blendDst = THREE.OneMinusSrcAlphaFactor
  m.blendSrcAlpha = THREE.ZeroFactor
  m.blendDstAlpha = THREE.OneFactor
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, {
      uBeer: { value: data }, uGrid: { value: new THREE.Vector3(film.nx, film.ny, film.dx) }, uAlong: { value: along }, uAcross: { value: across }, uWood: { value: wood },
    })
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uAlong, uAcross;\nvarying vec2 vBeer;\nvarying vec3 vAlong, vAcross;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBeer = uv;\nvAlong = normalMatrix * uAlong;\nvAcross = normalMatrix * uAcross;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D uBeer; uniform vec3 uGrid; uniform float uWood; varying vec2 vBeer; varying vec3 vAlong, vAcross;
${NOISE}
// smooth across the grid: a cubic B-spline in four looks
vec4 bLook(vec2 uv){
  vec2 t = uv * uGrid.xy - .5, i = floor(t), f = t - i, g = 1. - f;
  vec2 w0 = g * g * g / 6., w1 = (4. - 6. * f * f + 3. * f * f * f) / 6., w3 = f * f * f / 6., w2 = 1. - w0 - w1 - w3;
  vec2 a = w0 + w1, b = w2 + w3; vec2 p = (i - .5 + w1 / a) / uGrid.xy, q = (i + 1.5 + w3 / b) / uGrid.xy;
  return a.y * (a.x * texture2D(uBeer, p) + b.x * texture2D(uBeer, vec2(q.x, p.y))) + b.y * (a.x * texture2D(uBeer, vec2(p.x, q.y)) + b.x * texture2D(uBeer, q));
}
float bWet, bHead, bBody, bCloth;
vec2 bSlope;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec2 m = vBeer * uGrid.xy * uGrid.z;
  vec4 c = bLook(vBeer);
  if (c.r + c.g + c.b < .004) discard;
  vec2 e = 1. / uGrid.xy;
  vec2 dh = vec2(bLook(vBeer + vec2(e.x, 0.)).r - bLook(vBeer - vec2(e.x, 0.)).r, bLook(vBeer + vec2(0., e.y)).r - bLook(vBeer - vec2(0., e.y)).r) / (2. * uGrid.z * 1000.);
  // the outline is finer than the grid
  float rag = .085 + .05 * bNoise(m * 95.) + .03 * bNoise(m * 330.);
  bWet = smoothstep(rag - .05, rag + .05, c.r);
  // the edge stands up round, the middle is a mirror with a faint life in it
  float edge = bWet * smoothstep(.05, .26, length(dh));
  bSlope = dh * (.75 + 1.6 * edge) + .010 * (vec2(bNoise(m * 90.), bNoise(m * 90. + 9.)) - .5);
  // the head: closed where it is thick, then nets, then single bubbles along the edge
  float f = c.g + .10 * edge * step(.02, c.g);
  vec3 net = bCells(m * 170. + 3. * bNoise(m * 40.));
  float hole = smoothstep(.0, .55, net.x) * (.35 + .65 * net.z) + .55 * bNoise(m * 55.);
  bHead = smoothstep(.0, .13, f - .10 - .46 * hole) * smoothstep(.05, .14, f) * max(bWet, smoothstep(.10, .25, c.r));
  float d = c.r;
  // light goes through it twice: gold where thin, chestnut where deep
  vec3 gold = exp(-vec3(.22, .72, 2.3) * (.5 + .5 * d));
  // on cloth that has not had enough yet it is wetness, no puddle
  float drunk = smoothstep(.12, .5, c.b) * (1. - smoothstep(2.4, 4.6, d));
  bWet *= 1. - .94 * drunk;
  bCloth = smoothstep(.03, .42, c.b + .10 * (bNoise(m * 130.) - .5)) * (1. - bWet * .5);
  // wet wood is darker wood: what shows of the beer itself is little where it is thin
  bBody = bWet * (.30 * (1. - exp(-3. * d)) + .36 * (1. - exp(-.28 * d)) + .06 * edge);
  vec3 beer = gold * mix(vec3(.085, .060, .034), vec3(.24, .17, .10), smoothstep(.5, 2.2, d)) * (1. + 1.1 * edge);
  // bare boards drink a little and go dark; the lamp stands in them as in a mirror
  beer = mix(beer, gold * vec3(.050, .026, .010) * (1. + 2.2 * edge), uWood);
  bBody = mix(bBody, bWet * (.60 + .22 * (1. - exp(-.6 * d))), uWood);
  vec3 froth = vec3(.90, .82, .64) * bFroth(m) * mix(1., .62, uWood);
  float a = mix(bBody, .97, bHead);
  vec3 col = mix(beer, froth, bHead);
  // soaked cloth: darker, without a shine
  float s = bCloth * .60;
  float all = a + s * (1. - a);
  diffuseColor.rgb = (col * a + vec3(.004, .009, .003) * s * (1. - a)) / max(all, 1e-4);
  diffuseColor.a = all;
  if (all < .004) discard;
}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .92, max(bHead, bCloth * (1. - bWet)));')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
normal = normalize(normal - (normalize(vAlong) * bSlope.x + normalize(vAcross) * bSlope.y) * faceDirection);`)
      .replace('#include <opaque_fragment>', 'gl_FragColor = vec4(totalDiffuse * diffuseColor.a + min(totalSpecular, vec3(1.15, 1.05, .95)) * max(bWet, bHead * .4), diffuseColor.a);')
  }
  m.customProgramCacheKey = () => 'beer-film'
  return m
}

/**
 * The film as a mesh: a strip `film.nx · dx` long whose rows lie where `at(row edge)` says (position of the row's edge
 * relative to the mesh, three space). `along` / `across`: the grid's directions.
 */
export class FilmView {
  readonly mesh: THREE.Mesh
  private readonly data: Uint16Array
  private readonly tex: THREE.DataTexture
  private seen = -1
  constructor(name: string, private readonly film: Film, rows: number, at: (v: number) => THREE.Vector3, along: THREE.Vector3, across: THREE.Vector3, /** 1: raw boards (the floor), 0: varnish and cloth. */ wood = 0) {
    const { nx, ny, dx } = film
    this.data = new Uint16Array(4 * nx * ny)
    this.tex = new THREE.DataTexture(this.data, nx, ny, THREE.RGBAFormat, THREE.HalfFloatType)
    this.tex.minFilter = this.tex.magFilter = THREE.LinearFilter
    this.tex.needsUpdate = true
    const pos: number[] = []
    const uv: number[] = []
    const idx: number[] = []
    for (let j = 0; j <= rows; j++) {
      const v = j / rows
      const p = at(v * ny * dx)
      for (const u of [0, 1]) {
        pos.push(p.x + along.x * u * nx * dx, p.y + along.y * u * nx * dx, p.z + along.z * u * nx * dx)
        uv.push(u, v)
      }
      if (j) {
        const k = 2 * j
        // faces across × along
        idx.push(k - 2, k, k - 1, k, k + 1, k - 1)
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    g.setIndex(idx)
    g.computeVertexNormals()
    this.mesh = new THREE.Mesh(g, filmMaterial(film, this.tex, along, across, wood))
    this.mesh.name = name
    this.mesh.receiveShadow = true
    this.mesh.renderOrder = 1
    this.mesh.userData[SKIP_OVERRIDE] = true
  }

  update(): void {
    const { film } = this
    if (film.version === this.seen) return
    this.seen = film.version
    const { h, foam, soak } = film
    const d = this.data
    const half = THREE.DataUtils.toHalfFloat
    let any = false
    for (let k = 0; k < h.length; k++) {
      const a = h[k]!
      const b = foam[k]!
      const c = soak[k]!
      if (a + b + c > 0) {
        any = true
        d[4 * k] = half(a * 1000)
        d[4 * k + 1] = half(b * 1000)
        d[4 * k + 2] = half(c / SOAK_FULL)
      } else d[4 * k] = d[4 * k + 1] = d[4 * k + 2] = 0
    }
    this.mesh.visible = any
    this.tex.needsUpdate = true
  }
}

const RING = 9
const MAX_RINGS = 640

/** The beer in the air: a skin round the parcels that hang together, small beads for the rest. */
export class StreamView {
  readonly mesh: THREE.Mesh
  readonly drops: THREE.InstancedMesh
  private readonly pos = new Float32Array(3 * RING * MAX_RINGS)
  private readonly nor = new Float32Array(3 * RING * MAX_RINGS)
  private readonly col = new Float32Array(3 * RING * MAX_RINGS)
  private readonly idx = new Uint16Array(6 * RING * MAX_RINGS)
  private readonly geo = new THREE.BufferGeometry()

  constructor(mat: THREE.Material, dropMat: THREE.Material, fine: boolean, private readonly max: number) {
    const dyn = (a: Float32Array) => new THREE.BufferAttribute(a, 3).setUsage(THREE.DynamicDrawUsage)
    this.geo.setAttribute('position', dyn(this.pos))
    this.geo.setAttribute('normal', dyn(this.nor))
    this.geo.setAttribute('color', dyn(this.col))
    this.geo.setIndex(new THREE.BufferAttribute(this.idx, 1).setUsage(THREE.DynamicDrawUsage))
    this.geo.setDrawRange(0, 0)
    this.mesh = new THREE.Mesh(this.geo, mat)
    this.mesh.name = 'beer-stream'
    this.drops = new THREE.InstancedMesh(new THREE.SphereGeometry(1, fine ? 10 : 7, fine ? 7 : 5), dropMat, max)
    this.drops.name = 'beer-drops'
    // (from the start: the first colour would otherwise ask for another program)
    for (let i = 0; i < max; i++) this.drops.setColorAt(i, DROP)
    this.drops.count = 0
    for (const m of [this.mesh, this.drops]) {
      m.frustumCulled = false
      m.userData[SKIP_OVERRIDE] = true
      m.renderOrder = 2
    }
    this.mesh.castShadow = fine
  }

  /** `flowing`: the chain still coming out of the glass; `landed`: chains whose first parcels have reached something. */
  update(all: readonly Drop[], flowing: number, landed: ReadonlySet<number>, streak = 1): void {
    // parcels lie in the order they left: neighbours of a chain follow each other
    const live = all.filter((d) => d.alive)
    const chains = new Map<number, Drop[]>()
    const loose: Drop[] = []
    for (const d of live) {
      if (d.wide < 0) {
        // the crown is its skin (CrownView) with beads along its fringe; torn, it is all drops
        if (d.seq > 4 || d.age > 0.41) loose.push(d)
      } else if (d.chain < 0) loose.push(d)
      else {
        const c = chains.get(d.chain)
        if (c) c.push(d)
        else chains.set(d.chain, [d])
      }
    }
    let ring = 0
    let ni = 0
    for (const c of chains.values()) {
      let from = 0
      const down = landed.has(c[0]!.chain)
      for (let i = 1; i <= c.length; i++) {
        if (i < c.length && c[i]!.seq - c[i - 1]!.seq < 3 && c[i]!.p.distanceToSquared(c[i - 1]!.p) < tear(c[i]!.volume) ** 2) continue
        const run = c.slice(from, i)
        const first = from === 0
        from = i
        if (run.length < 4 || ring + run.length + 2 > MAX_RINGS) loose.push(...run)
        else {
          // an end that hangs on the glass or stands in the puddle is no tip
          ni = this.skin(run, ring, ni, first && down, i === c.length && c[0]!.chain === flowing)
          ring += run.length
        }
      }
    }
    this.geo.setDrawRange(0, ni)
    if (ni > 0) {
      for (const k of ['position', 'normal', 'color']) this.geo.attributes[k]!.needsUpdate = true
      this.geo.index!.needsUpdate = true
    }
    let n = 0
    for (const d of loose) {
      if (n >= this.max) break
      const r = Math.cbrt((3 * d.volume) / (4 * Math.PI))
      const v = d.v.length()
      // it quivers, and is drawn out a little along its way
      const w = 1 + 0.16 * Math.sin(d.age * 95 + d.seq) + Math.min(0.5, v * 0.12)
      Q.setFromUnitVectors(UP, v > 0.05 ? P.copy(d.v).divideScalar(v) : UP)
      this.drops.setMatrixAt(n, M.compose(d.p, Q, S.set((0.86 * r) / Math.sqrt(w), r * (w + v * 0.75 * streak), (0.86 * r) / Math.sqrt(w))))
      this.drops.setColorAt(n++, C.copy(DROP).lerp(CREAM, Math.min(1, d.foam)))
    }
    this.drops.count = n
    this.drops.visible = n > 0
    this.drops.instanceMatrix.needsUpdate = true
    if (this.drops.instanceColor) this.drops.instanceColor.needsUpdate = true
  }

  private skin(run: Drop[], ring: number, ni: number, stands: boolean, hangs: boolean): number {
    const { pos, nor, col, idx } = this
    const last = run.length - 1
    // a stream is smoother than its parcels
    const line = run.map((d, i) => {
      const k = Math.min(3, i, last - i)
      const p = d.p.clone()
      for (let j = 1; j <= k; j++) p.add(run[i - j]!.p).add(run[i + j]!.p)
      return p.divideScalar(2 * k + 1)
    })
    for (let i = 0; i <= last; i++) {
      const reach = Math.min(5, Math.max(2, last >> 1))
      let ia = Math.max(0, i - reach)
      let ib = Math.min(last, i + reach)
      // (where the parcels crowd, look further along it: a gush is one thick stream, not a row of beads)
      for (let k = 0; k < 14 && line[ib]!.distanceToSquared(line[ia]!) < 0.024 ** 2 && (ia > 0 || ib < last); k++) {
        if (ia > 0) ia--
        if (ib < last) ib++
      }
      T.copy(line[ib]!).sub(line[ia]!)
      const len = T.length()
      // as thick as the beer in it demands
      let vol = 0
      for (let k = ia; k <= ib; k++) vol += run[k]!.volume
      const d = run[i]!
      let r = Math.sqrt((vol * (ib - ia)) / (ib - ia + 1) / (Math.PI * Math.max(0.006, len)))
      r = Math.min(0.017, r) * (1 + 0.06 * Math.sin(d.seq * 0.31 + d.age * 40))
      // thin beer is pale beer
      const thin = Math.max(0, 1 - r / 0.0055)
      const end = Math.min(stands ? 9 : i, hangs ? 9 : last - i)
      if (end < 4) r *= [0.1, 0.5, 0.78, 0.94][end]!
      if (len < 1e-6) T.copy(d.v)
      T.normalize()
      A.copy(d.side).addScaledVector(T, -d.side.dot(T))
      if (A.lengthSq() < 0.01) A.set(1, 0, 0).addScaledVector(T, -T.x)
      if (A.lengthSq() < 0.01) A.set(0, 0, 1)
      A.normalize()
      B.crossVectors(T, A)
      // a sheet at the lip that draws together on its way down
      const flat = d.wide > 0 ? 1 + Math.min(1.3, Math.max(0, (0.42 * d.wide) / Math.max(0.001, r) - 1)) * Math.exp(-d.age / 0.07) : 1
      const f = Math.min(1, d.foam)
      C.copy(AMBER).lerp(PALE, 0.8 * thin).lerp(CREAM, f)
      const o = ring + i
      for (let k = 0; k < RING; k++) {
        const t = (k / RING) * 2 * Math.PI
        const c = Math.cos(t)
        const s = Math.sin(t)
        const w = 1 + 0.08 * Math.sin(3 * t + d.seq * 0.18)
        const v = 3 * (o * RING + k)
        P.copy(A).multiplyScalar(c * r * flat * w).addScaledVector(B, (s * r * w) / flat)
        const at = line[i]!
        pos[v] = at.x + P.x
        pos[v + 1] = at.y + P.y
        pos[v + 2] = at.z + P.z
        P.copy(A).multiplyScalar(c / flat).addScaledVector(B, s * flat).normalize()
        nor[v] = P.x
        nor[v + 1] = P.y
        nor[v + 2] = P.z
        col[v] = C.r
        col[v + 1] = C.g
        col[v + 2] = C.b
        if (i < last) {
          const x = o * RING + k
          const y = o * RING + ((k + 1) % RING)
          idx[ni++] = x
          idx[ni++] = y
          idx[ni++] = x + RING
          idx[ni++] = x + RING
          idx[ni++] = y
          idx[ni++] = y + RING
        }
      }
    }
    return ni
  }
}

const JETS = 26
/** Columns of the skin from one jet to the next, rows up it. */
const ACROSS = 4
const ROWS = 8
/** The skin of beer between the jets of the burst: it stretches with them, and tears where it gets too wide. */
export class CrownView {
  readonly mesh: THREE.Mesh
  private readonly pos = new Float32Array(3 * JETS * ACROSS * ROWS)
  private readonly col = new Float32Array(4 * JETS * ACROSS * ROWS)
  private readonly there = new Uint8Array(JETS * ACROSS * ROWS)
  private readonly idx = new Uint16Array(6 * JETS * ACROSS * ROWS)
  private readonly geo = new THREE.BufferGeometry()

  constructor(mat: THREE.Material) {
    const dyn = (a: Float32Array, n: number) => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage)
    this.geo.setAttribute('position', dyn(this.pos, 3))
    this.geo.setAttribute('normal', dyn(new Float32Array(this.pos.length), 3))
    this.geo.setAttribute('color', dyn(this.col, 4))
    this.geo.setIndex(new THREE.BufferAttribute(this.idx, 1).setUsage(THREE.DynamicDrawUsage))
    this.geo.setDrawRange(0, 0)
    this.mesh = new THREE.Mesh(this.geo, mat)
    this.mesh.name = 'beer-skin'
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 2
    this.mesh.userData[SKIP_OVERRIDE] = true
  }

  update(ribs: readonly (readonly Drop[])[]): void {
    const m = Math.min(JETS, ribs.length)
    if (m < 3 && this.geo.drawRange.count === 0) return
    const cols = m * ACROSS
    for (let c = 0; c < cols; c++) {
      const j = Math.floor(c / ACROSS)
      const f = (c % ACROSS) / ACROSS
      const r = [ribs[(j + m - 1) % m]!, ribs[j]!, ribs[(j + 1) % m]!, ribs[(j + 2) % m]!]
      for (let i = 0; i < ROWS; i++) {
        const o = c * ROWS + i
        const [a, p, q, b] = [r[0]![i], r[1]![i], r[2]![i], r[3]![i]]
        const wide = p && q ? p.p.distanceTo(q.p) : 9
        // the top frays first, then it opens between the jets
        const fray = bite(j * 3.7 + i * 1.9) * 0.4 + 0.6
        this.there[o] = a && p && q && b && p.alive && q.alive && wide < 0.042 * fray * (1.25 - 0.45 * (i / ROWS)) ? 1 : 0
        if (!this.there[o]) continue
        for (let k = 0; k < 3; k++) {
          const [w, x, y, z] = [a!.p.getComponent(k), p!.p.getComponent(k), q!.p.getComponent(k), b!.p.getComponent(k)]
          this.pos[3 * o + k] = x + 0.5 * f * (y - w + f * (2 * w - 5 * x + 4 * y - z + f * (3 * (x - y) + z - w)))
        }
        // it hangs through a little between two jets, and quivers
        this.pos[3 * o + 1] = this.pos[3 * o + 1]! - wide * 0.5 * f * (1 - f) * (i / ROWS) + 0.0009 * Math.sin(c * 1.9 + i * 2.3 + p!.age * 60)
        // stretched thin it is nearly clear
        const thin = Math.min(1, 0.012 / Math.max(0.004, wide))
        this.col.set([1, 1, 1, 0.35 + 0.65 * thin * (1 - 0.5 * (i / ROWS))], 4 * o)
      }
    }
    let n = 0
    for (let c = 0; c < cols; c++) {
      const d = ((c + 1) % cols) * ROWS
      for (let i = 1; i < ROWS; i++) {
        const o = c * ROWS + i
        const u = d + i
        if (!this.there[o] || !this.there[o - 1] || !this.there[u] || !this.there[u - 1]) continue
        for (const k of [o - 1, o, u - 1, o, u, u - 1]) this.idx[n++] = k
      }
    }
    this.geo.setDrawRange(0, n)
    this.mesh.visible = n > 0
    if (n === 0) return
    for (const k of ['position', 'color']) this.geo.attributes[k]!.needsUpdate = true
    this.geo.index!.needsUpdate = true
    this.geo.computeVertexNormals()
  }
}
const bite = (x: number) => 0.5 + 0.5 * Math.sin(x * 12.99) * Math.cos(x * 4.1)

/** Drops that lie where they fell: flat domes. */
export function placeBeads(m: THREE.InstancedMesh, beads: readonly Bead[]): void {
  m.count = beads.length
  m.visible = beads.length > 0
  beads.forEach((b, i) => m.setMatrixAt(i, M.compose(b.p, Q.setFromAxisAngle(UP, b.turn), S.set(b.r * b.flat, b.r * 0.42, b.r))))
  m.instanceMatrix.needsUpdate = true
}

/**
 * The beer in the glass: the inside of the glass, cut off at the level — the beer below it, the head on top — and the
 * surface itself as a lid across the glass, level however the glass lies.
 */
export class GlassBeer {
  readonly group = new THREE.Group()
  private readonly wall: THREE.Mesh
  private readonly lid: THREE.Mesh
  private readonly pos: Float32Array
  private readonly nor: Float32Array
  private readonly cut = { value: new THREE.Vector4(0, 1, 0, 0) }
  private readonly head = { value: 0 }
  private readonly left = { value: 1 }

  constructor(private readonly seg: number, shadow: boolean) {
    const mat = (name: string, lid: boolean) => {
      const m = new THREE.MeshPhysicalMaterial({ name, color: 0xffffff, roughness: 0.09, clearcoat: 1, clearcoatRoughness: 0.06, side: THREE.DoubleSide })
      m.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, { uCut: this.cut, uHead: this.head, uLeft: this.left })
        s.vertexShader = s.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vIn;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvIn = position;')
        s.fragmentShader = s.fragmentShader
          .replace('#include <common>', `#include <common>\nvarying vec3 vIn; uniform vec4 uCut; uniform float uHead, uLeft;\n${NOISE}`)
          .replace('#include <color_fragment>', `#include <color_fragment>
float up = dot(uCut.xyz, vIn) - uCut.w;
vec2 round = vec2(atan(vIn.z, vIn.x) * .032, vIn.y);
${lid ? '' : 'if (up > uHead) discard;'}
float froth = ${lid ? 'step(.0006, uHead)' : 'smoothstep(-.0009, .0004, up + .0012 * (bNoise(round * 260.) - .5)) * step(.0006, uHead)'};
// chestnut at the bottom, golden towards the light, bubbles on their way up
float deep = clamp(-up / .085, 0., 1.);
vec3 beer = mix(vec3(.46, .185, .022), vec3(.21, .066, .008), deep * .8);
beer += vec3(.10, .055, .012) * smoothstep(.10, .02, bCells(round * vec2(330., 210.)).x) * step(.62, bHash(floor(round * vec2(330., 210.))));
diffuseColor.rgb = mix(beer, vec3(.90, .825, .655) * bFroth(${lid ? 'vIn.xz' : 'round'}), froth *= smoothstep(-.12, .10, uLeft * 1.5 - .15 - bNoise(${lid ? 'vIn.xz' : 'round'} * 130.)));`)
          .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .93, froth);')
          .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += beer * (1. - froth) * .22;')
          .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.clearcoat *= 1. - froth;')
      }
      m.customProgramCacheKey = () => `pint-beer-${lid}`
      return m
    }
    const gap = 0.0004
    const top = PINT.height - 0.0004
    // (the corner at the bottom doubled, so its shading does not run round it)
    const prof: THREE.Vector2[] = [new THREE.Vector2(0, PINT.inside + 0.0003), new THREE.Vector2(inner(PINT.inside) - gap - 0.0002, PINT.inside + 0.0003), new THREE.Vector2(inner(PINT.inside) - gap, PINT.inside + 0.0005), new THREE.Vector2(inner(PINT.inside) - gap, PINT.inside + 0.0012)]
    for (let k = 1; k <= 14; k++) {
      const y = PINT.inside + ((top - PINT.inside) * k) / 14
      prof.push(new THREE.Vector2(inner(y) - gap, y))
    }
    this.wall = new THREE.Mesh(new THREE.LatheGeometry(prof, seg), mat('rail-beer', false))
    this.wall.name = 'rail-beer'
    const n = 1 + seg * LID.length
    this.pos = new Float32Array(3 * n)
    this.nor = new Float32Array(3 * n)
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage))
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor, 3).setUsage(THREE.DynamicDrawUsage))
    const idx: number[] = []
    for (let k = 0; k < seg; k++) {
      const b = (k + 1) % seg
      idx.push(0, 1 + k, 1 + b)
      for (let i = 1; i < LID.length; i++) {
        const o = 1 + seg * (i - 1)
        idx.push(o + k, o + seg + k, o + b, o + b, o + seg + k, o + seg + b)
      }
    }
    g.setIndex(idx)
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, PINT.height / 2, 0), PINT.height)
    this.lid = new THREE.Mesh(g, mat('rail-foam', true))
    this.lid.name = 'rail-foam'
    this.wall.castShadow = shadow
    for (const m of [this.wall, this.lid]) m.userData[SKIP_OVERRIDE] = true
    this.group.add(this.wall, this.lid)
  }

  /** `n`: the world's up in the glass's frame; the beer lies below y·n = `c`, measured from the inside's bottom. */
  update(n: THREE.Vector3, c: number, volume: number, foam: number, time: number): void {
    this.group.visible = volume > 0
    if (volume <= 0) return
    const level = c + n.y * PINT.inside
    const head = foam > 0.02 ? 0.0145 * foam * Math.max(0.35, Math.abs(n.y)) : 0
    this.cut.value.set(n.x, n.y, n.z, level)
    this.head.value = head
    this.left.value = foam
    const ring = lidOutline(n, level + head, this.seg)
    this.lid.visible = ring !== null
    if (!ring) return
    const { pos, nor, seg } = this
    const put = (i: number, p: THREE.Vector3, up: number) => {
      pos[3 * i] = p.x + n.x * up
      pos[3 * i + 1] = p.y + n.y * up
      pos[3 * i + 2] = p.z + n.z * up
      nor[3 * i] = n.x
      nor[3 * i + 1] = n.y
      nor[3 * i + 2] = n.z
    }
    put(0, ring.middle, head * 0.12)
    for (let k = 0; k < seg; k++)
      LID.forEach((f, i) => {
        P.copy(ring.middle).lerp(ring.pts[k]!, f)
        // the head is uneven; bare beer only creeps up the glass at its edge
        const lump = head * 0.14 * (noise1(k * 0.9 + i * 2.1) - 0.5 + 0.7 * (1 - f)) * (f < 1 ? 1 : 0.2)
        put(1 + seg * i + k, P, head > 0 ? lump : f === 1 ? 0.0005 : 0.00012 * Math.sin(k * 0.7 + time * 9))
      })
    this.lid.geometry.attributes.position!.needsUpdate = true
    this.lid.geometry.attributes.normal!.needsUpdate = true
  }
}
const LID = [0.35, 0.65, 0.88, 1] as const
const noise1 = (x: number) => 0.5 + 0.5 * Math.sin(x * 2.3) * Math.cos(x * 1.1 + 2)

/**
 * Where the plane p·n = `level` cuts the glass's inside (glass frame, foot at 0): `seg` points round its middle, or null
 * where it misses it.
 */
export function lidOutline(n: THREE.Vector3, level: number, seg: number): { middle: THREE.Vector3; pts: THREE.Vector3[] } | null {
  const lo = PINT.inside + 0.0003
  const hi = PINT.height - 0.0005
  const rad = (y: number) => inner(y) - 0.0005
  const side = Math.hypot(n.x, n.z)
  const middle = new THREE.Vector3()
  const ex = side > 1e-5 ? n.x / side : 1
  const ez = side > 1e-5 ? n.z / side : 0
  // in the upright cut through the axis that holds n: the chord's middle
  if (side < 1e-4) {
    const y = level / n.y
    if (y <= lo || y >= hi) return null
    middle.set(0, y, 0)
  } else {
    // points (s across, y) with side·s + n.y·y = level; walk along the line and keep what is inside
    const dir = { s: n.y, y: -side }
    const s0 = side * level
    const y0 = n.y * level
    let a = Infinity
    let b = -Infinity
    for (let t = -0.2; t <= 0.2; t += 0.0008) {
      const y = y0 + dir.y * t
      if (y < lo || y > hi || Math.abs(s0 + dir.s * t) > rad(y)) continue
      a = Math.min(a, t)
      b = Math.max(b, t)
    }
    if (b - a < 0.002) return null
    const t = (a + b) / 2
    middle.set((s0 + dir.s * t) * ex, y0 + dir.y * t, (s0 + dir.s * t) * ez)
  }
  // two directions in the plane
  const u = new THREE.Vector3(-ez, 0, ex)
  const w = new THREE.Vector3().crossVectors(n, u).normalize()
  const pts: THREE.Vector3[] = []
  const inside = (p: THREE.Vector3) => p.y >= lo && p.y <= hi && Math.hypot(p.x, p.z) <= rad(p.y)
  for (let k = 0; k < seg; k++) {
    const t = (k / seg) * 2 * Math.PI
    const d = new THREE.Vector3().addScaledVector(u, Math.cos(t)).addScaledVector(w, Math.sin(t))
    let x = 0
    let y = 0.16
    for (let i = 0; i < 16; i++) {
      const m = (x + y) / 2
      if (inside(P.copy(middle).addScaledVector(d, m))) x = m
      else y = m
    }
    pts.push(middle.clone().addScaledVector(d, x))
  }
  return { middle, pts }
}

/** Further apart than this (m) two parcels of a stream have torn: a thin thread tears sooner. */
const tear = (volume: number) => Math.min(0.026, 5.2 * Math.cbrt((3 * volume) / (4 * Math.PI)))
const PALE = new THREE.Color(0xe6b45c)
const AMBER = new THREE.Color(0xb8690f)
const DROP = new THREE.Color(0xb9741c)
const CREAM = new THREE.Color(0xf1e4c2)
const UP = new THREE.Vector3(0, 1, 0)
const M = new THREE.Matrix4()
const Q = new THREE.Quaternion()
const P = new THREE.Vector3()
const S = new THREE.Vector3()
const T = new THREE.Vector3()
const A = new THREE.Vector3()
const B = new THREE.Vector3()
const C = new THREE.Color()
