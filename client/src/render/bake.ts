import * as THREE from 'three'

/**
 * The rooms' light, worked out once when a room is built: any number of practicals (sconces, chandeliers, neon, the
 * table lamp's spill) with soft falloff and shadows of the big furniture, stored per vertex. Nothing of it costs a
 * light in the shader; the table's own shaders never see it. Each vertex carries
 *   bakeA  light without a direction (bounce, sky of the room), irradiance
 *   bakeD  light with a direction, irradiance on the vertex normal
 *   bakeL  where most of it comes from (room space)
 * so relief in a normal map and polished surfaces still answer to it: the shader feeds bakeD back in as one direct light.
 */
export interface BakeLight {
  at: readonly [number, number, number]
  color: THREE.Color
  /** Candela, like a PointLight's intensity. */
  power: number
  /** A shade: only this direction is lit, `cone` = cosine of the half angle where it ends. */
  aim?: readonly [number, number, number]
  cone?: number
  /** Metres; the light has died away there. */
  reach?: number
  /** Throws no shadows (a wash too close to its own fitting). */
  soft?: boolean
}
/** A piece of furniture for shadows: min and max corner. */
export type BakeBox = readonly [number, number, number, number, number, number]

export interface BakeScene {
  lights: BakeLight[]
  boxes: BakeBox[]
  /** Bounce light everywhere (irradiance), tinted by the room. */
  ambient: THREE.Color
  /** The room: half sizes, floor and ceiling height (for the darkening of corners). */
  hx: number
  hz: number
  floor: number
  ceiling: number
}

/** Longest edge of a baked surface (m): light changes over this distance. */
export const BAKE_EDGE = 0.32
const GRAZE = 2e-3

/** Does the segment a → a + d meet a box (that does not hold a itself)? */
function hidden(ax: number, ay: number, az: number, dx: number, dy: number, dz: number, boxes: readonly BakeBox[]): boolean {
  for (const b of boxes) {
    if (ax > b[0] - 0.03 && ax < b[3] + 0.03 && ay > b[1] - 0.03 && ay < b[4] + 0.03 && az > b[2] - 0.03 && az < b[5] + 0.03) continue
    let t0 = 0
    let t1 = 0.97
    let lo = (b[0] - ax) / dx
    let hi = (b[3] - ax) / dx
    if (lo > hi) [lo, hi] = [hi, lo]
    t0 = Math.max(t0, lo)
    t1 = Math.min(t1, hi)
    if (!(t0 <= t1)) continue
    lo = (b[1] - ay) / dy
    hi = (b[4] - ay) / dy
    if (lo > hi) [lo, hi] = [hi, lo]
    t0 = Math.max(t0, lo)
    t1 = Math.min(t1, hi)
    if (!(t0 <= t1)) continue
    lo = (b[2] - az) / dz
    hi = (b[5] - az) / dz
    if (lo > hi) [lo, hi] = [hi, lo]
    if (Math.max(t0, lo) <= Math.min(t1, hi)) return true
  }
  return false
}

/** Light at one point: writes ambient, directed light and its main direction (9 numbers) into `out` at `o`. */
export function bakePoint(s: BakeScene, x: number, y: number, z: number, nx: number, ny: number, nz: number, out: Float32Array, o: number): void {
  // corners and the foot of a wall see less of the room
  const edge = (d: number) => 1 - 0.42 * Math.exp(-Math.max(0, d) / 0.28)
  const ax = 1 - Math.abs(nx)
  const ay = 1 - Math.abs(ny)
  const az = 1 - Math.abs(nz)
  const ao =
    (1 - ay + ay * edge(y - s.floor) * edge(s.ceiling - y)) *
    (1 - ax + ax * edge(s.hx - Math.abs(x))) *
    (1 - az + az * edge(s.hz - Math.abs(z)))
  let ar = s.ambient.r * ao
  let ag = s.ambient.g * ao
  let ab = s.ambient.b * ao
  let dr = 0
  let dg = 0
  let db = 0
  let lx = 0
  let ly = 0
  let lz = 0
  for (const l of s.lights) {
    const vx = l.at[0] - x
    const vy = l.at[1] - y
    const vz = l.at[2] - z
    const d2 = vx * vx + vy * vy + vz * vz
    const reach = l.reach ?? 9
    if (d2 > reach * reach) continue
    const d = Math.sqrt(d2) || 1e-4
    const cos = (vx * nx + vy * ny + vz * nz) / d
    if (cos < -0.35) continue
    // a source is never a point: no spike right beside it
    let e = l.power / (d2 + 0.03)
    const fade = 1 - (d / reach) ** 4
    e *= fade * fade
    if (l.aim) {
      const c = -(vx * l.aim[0] + vy * l.aim[1] + vz * l.aim[2]) / d
      const edge0 = l.cone ?? 0
      const k = Math.min(1, Math.max(0, (c - edge0) / Math.max(0.05, (1 - edge0) * 0.7)))
      e *= k * k * (3 - 2 * k)
    }
    if (e < 0.004) continue
    let lit = 1
    if (!l.soft && e * Math.max(cos, 0.1) > 0.02) {
      // three points of the source: a soft edge
      const px = x + nx * 0.02
      const py = y + ny * 0.02
      const pz = z + nz * 0.02
      const r = 0.11
      lit = 0
      if (!hidden(px, py, pz, vx + r + GRAZE, vy, vz - r, s.boxes)) lit += 1 / 3
      if (!hidden(px, py, pz, vx - r, vy + r * 0.5 + GRAZE, vz - r * 0.3 + GRAZE, s.boxes)) lit += 1 / 3
      if (!hidden(px, py, pz, vx + GRAZE, vy - r * 0.5, vz + r + GRAZE, s.boxes)) lit += 1 / 3
      lit = 0.06 + 0.94 * lit
    }
    const direct = e * lit * Math.max(0, cos)
    // a little wraps round edges and comes back from the surroundings
    const wrap = e * (0.25 + 0.75 * lit) * 0.16 * ((cos + 0.35) / 1.35)
    ar += l.color.r * wrap
    ag += l.color.g * wrap
    ab += l.color.b * wrap
    dr += l.color.r * direct
    dg += l.color.g * direct
    db += l.color.b * direct
    lx += (vx / d) * direct
    ly += (vy / d) * direct
    lz += (vz / d) * direct
  }
  const n = Math.hypot(lx, ly, lz)
  out[o] = ar
  out[o + 1] = ag
  out[o + 2] = ab
  out[o + 3] = dr
  out[o + 4] = dg
  out[o + 5] = db
  // no direct light: along the normal (never a zero vector, the shader normalizes it)
  out[o + 6] = n > 1e-5 ? lx / n : nx
  out[o + 7] = n > 1e-5 ? ly / n : ny
  out[o + 8] = n > 1e-5 ? lz / n : nz || 1e-3
}

/** Adds the light attributes to a geometry whose positions are room coordinates. */
export function bakeGeometry(geo: THREE.BufferGeometry, s: BakeScene): void {
  const p = geo.attributes.position!
  const n = geo.attributes.normal!
  const data = new Float32Array(p.count * 9)
  // Neighbours in a triangle list repeat their corners: the light at a corner (to 5 mm and a few degrees) is worked out
  // once. An open hash table over whole numbers; text keys in a Map cost as much as the light itself.
  let size = 64
  while (size < p.count * 2) size *= 2
  const slots = new Int32Array(size).fill(-1)
  const keys = new Int32Array(p.count * 4)
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i)
    const y = p.getY(i)
    const z = p.getZ(i)
    const nx = n.getX(i)
    const ny = n.getY(i)
    const nz = n.getZ(i)
    const kx = Math.round(x * 200)
    const ky = Math.round(y * 200)
    const kz = Math.round(z * 200)
    const kn = Math.round(nx * 6) + 8 + (Math.round(ny * 6) + 8) * 32 + (Math.round(nz * 6) + 8) * 1024
    let h = (Math.imul(kx, 73856093) ^ Math.imul(ky, 19349663) ^ Math.imul(kz, 83492791) ^ Math.imul(kn, 2654435761 | 0)) & (size - 1)
    let from = -1
    for (; (from = slots[h]!) >= 0; h = (h + 1) & (size - 1)) {
      const k = from * 4
      if (keys[k] === kx && keys[k + 1] === ky && keys[k + 2] === kz && keys[k + 3] === kn) break
    }
    if (from < 0) {
      slots[h] = i
      keys[i * 4] = kx
      keys[i * 4 + 1] = ky
      keys[i * 4 + 2] = kz
      keys[i * 4 + 3] = kn
      bakePoint(s, x, y, z, nx, ny, nz, data, i * 9)
    } else data.copyWithin(i * 9, from * 9, from * 9 + 9)
  }
  setBake(geo, new THREE.InterleavedBuffer(data, 9))
}

function setBake(geo: THREE.BufferGeometry, buf: THREE.InterleavedBuffer): void {
  geo.setAttribute('bakeA', new THREE.InterleavedBufferAttribute(buf, 3, 0))
  geo.setAttribute('bakeD', new THREE.InterleavedBufferAttribute(buf, 3, 3))
  geo.setAttribute('bakeL', new THREE.InterleavedBufferAttribute(buf, 3, 6))
}

/** Instanced parts (bottles, coasters): one light per instance, seen from its middle towards the room. */
export function bakeInstances(mesh: THREE.InstancedMesh, s: BakeScene): void {
  const data = new Float32Array(mesh.count * 9)
  const m = new THREE.Matrix4()
  mesh.geometry.computeBoundingBox()
  const c0 = mesh.geometry.boundingBox!.getCenter(new THREE.Vector3())
  const c = new THREE.Vector3()
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m)
    c.copy(c0).applyMatrix4(m)
    const l = Math.hypot(c.x, c.z) || 1
    bakePoint(s, c.x, c.y, c.z, (-c.x / l) * 0.8, 0.6, (-c.z / l) * 0.8, data, i * 9)
  }
  setBake(mesh.geometry, new THREE.InstancedInterleavedBuffer(data, 9, 1))
}

/** What every baked material of a room shares: the box its reflections are projected onto. */
export interface ReflectionBox {
  min: THREE.Vector3
  max: THREE.Vector3
  eye: THREE.Vector3
}

/**
 * The lights of the table (key spot, area light, their shadow) end at the table: its spill is part of the baked light,
 * and the spot hangs above the ceiling, where it burnt white patches into the beams. Leaving them out also saves every
 * wall pixel the shadow map.
 */
const ROOM_LIGHTS = THREE.ShaderChunk.lights_fragment_begin
  .replace(/#if \( NUM_(SPOT|RECT_AREA)_LIGHTS > 0 \)/g, '#if 0 && ( NUM_$1_LIGHTS > 0 )')
  .replace(/geometryClearcoatNormal, material, reflectedLight/g, 'geometryClearcoatNormal, broad, reflectedLight')
  .replace('IncidentLight directLight;', `
    // Lamps and tubes have a size: their mirror image on varnish is broad, never a burning point. Copied here, after
    // the chunk has worked out what the metals need for direct light.
    PhysicalMaterial broad = material;
    broad.roughness = max(broad.roughness, .34);
    #ifdef USE_CLEARCOAT
      broad.clearcoatRoughness = max(broad.clearcoatRoughness, .34);
    #endif
    #ifdef STANDARD
      broad.dfg = texture2D(dfgLUT, vec2(broad.roughness, dotNVms)).rg;
      broad.multiScatteringCompensation = 1. + broad.specularColorBlended * (1. / (broad.dfg.x + broad.dfg.y) - 1.);
    #endif
    IncidentLight directLight;`)

/**
 * Teaches a standard/physical material to read the light attributes, and (with an environment map taken in the room)
 * to look up reflections where the walls really are instead of infinitely far away.
 */
export function bakeMaterial(m: THREE.MeshStandardMaterial, box: ReflectionBox): void {
  if (m.userData.baked) return
  m.userData.baked = true
  /** Glass lit from behind. */
  const glow = (m.userData.glow as number | undefined) ?? 0
  m.onBeforeCompile = (shader) => {
    shader.uniforms.roomMin = { value: box.min }
    shader.uniforms.roomMax = { value: box.max }
    shader.uniforms.roomEye = { value: box.eye }
    shader.vertexShader =
      `attribute vec3 bakeA, bakeD, bakeL;
      varying vec3 vBakeA, vBakeD, vBakeL, vRoomAt;
      ` +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vBakeA = bakeA; vBakeD = bakeD; vBakeL = bakeL;
        vec4 roomAt = vec4(transformed, 1.);
        #ifdef USE_INSTANCING
          roomAt = instanceMatrix * roomAt;
        #endif
        vRoomAt = (modelMatrix * roomAt).xyz;`,
      )
    shader.fragmentShader =
      `varying vec3 vBakeA, vBakeD, vBakeL, vRoomAt;
      uniform vec3 roomMin, roomMax, roomEye;
      ` +
      shader.fragmentShader
        .replace(
          '#include <envmap_physical_pars_fragment>',
          THREE.ShaderChunk.envmap_physical_pars_fragment.replace(
            'reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );',
            `reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );
            {
              vec3 safe = mix(vec3(1e-4), reflectVec, step(vec3(1e-4), abs(reflectVec)));
              vec3 far = max((roomMax - vRoomAt) / safe, (roomMin - vRoomAt) / safe);
              reflectVec = normalize(vRoomAt + reflectVec * max(.05, min(far.x, min(far.y, far.z))) - roomEye);
            }`,
          ),
        )
        .replace(
          '#include <emissivemap_fragment>',
          glow > 0
            ? `#include <emissivemap_fragment>
          {
            // light from behind through coloured glass: strongest where one looks straight through it
            float through = saturate(dot(normal, normalize(vViewPosition)));
            totalEmissiveRadiance += diffuseColor.rgb * ${glow.toFixed(3)} * (.25 + .75 * through * through);
          }`
            : '#include <emissivemap_fragment>',
        )
        .replace(
          '#include <lights_fragment_begin>',
          `${ROOM_LIGHTS}
          {
            IncidentLight bakeLight;
            bakeLight.direction = normalize((viewMatrix * vec4(vBakeL, 0.)).xyz);
            bakeLight.color = vBakeD / max(.16, dot(nonPerturbedNormal, bakeLight.direction));
            bakeLight.visible = true;
            RE_Direct(bakeLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, broad, reflectedLight);
            irradiance += vBakeA;
          }`,
        )
  }
  m.customProgramCacheKey = () => `room-bake-${glow}`
}

/**
 * Splits every triangle edge longer than `max` at its middle until none is left. The choice depends on the edge alone,
 * so neighbouring triangles split alike and no gaps open. Takes and returns a triangle list.
 */
export function splitEdges(geo: THREE.BufferGeometry, max: number): THREE.BufferGeometry {
  const src = geo.index ? geo.toNonIndexed() : geo
  const names = Object.keys(src.attributes)
  const sizes = names.map((k) => src.attributes[k]!.itemSize)
  const stride = sizes.reduce((a, b) => a + b, 0)
  const at = names.indexOf('position')
  const off = sizes.slice(0, at).reduce((a, b) => a + b, 0)
  const count = src.attributes.position!.count
  let need = false
  const read = (i: number): Float32Array => {
    const v = new Float32Array(stride)
    let o = 0
    for (let k = 0; k < names.length; k++) {
      const a = src.attributes[names[k]!]!
      for (let c = 0; c < sizes[k]!; c++) v[o++] = a.getComponent(i, c)
    }
    return v
  }
  const m2 = max * max
  const long = (a: Float32Array, b: Float32Array) =>
    (a[off]! - b[off]!) ** 2 + (a[off + 1]! - b[off + 1]!) ** 2 + (a[off + 2]! - b[off + 2]!) ** 2 > m2
  const mid = (a: Float32Array, b: Float32Array) => a.map((v, i) => (v + b[i]!) / 2)
  const done: Float32Array[] = []
  const work: Float32Array[] = []
  for (let i = 0; i < count; i++) work.push(read(i))
  while (work.length) {
    const c = work.pop()!
    const b = work.pop()!
    const a = work.pop()!
    const ab = long(a, b) ? mid(a, b) : null
    const bc = long(b, c) ? mid(b, c) : null
    const ca = long(c, a) ? mid(c, a) : null
    const n = (ab ? 1 : 0) + (bc ? 1 : 0) + (ca ? 1 : 0)
    if (n === 0) {
      done.push(a, b, c)
      continue
    }
    need = true
    if (n === 3) work.push(a, ab!, ca!, ab!, b, bc!, ca!, bc!, c, ab!, bc!, ca!)
    else if (n === 1) {
      if (ab) work.push(a, ab, c, ab, b, c)
      else if (bc) work.push(b, bc, a, bc, c, a)
      else work.push(c, ca!, b, ca!, a, b)
    } else if (!ab) work.push(a, b, bc!, a, bc!, ca!, ca!, bc!, c)
    else if (!bc) work.push(b, c, ca!, b, ca!, ab, ab, ca!, a)
    else work.push(c, a, ab, c, ab, bc, bc, ab, b)
  }
  if (!need) return src
  const out = new THREE.BufferGeometry()
  let o = 0
  names.forEach((k, j) => {
    const s = sizes[j]!
    const arr = new Float32Array(done.length * s)
    done.forEach((v, i) => arr.set(v.subarray(o, o + s), i * s))
    out.setAttribute(k, new THREE.BufferAttribute(arr, s))
    o += s
  })
  return out
}
