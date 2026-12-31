import * as THREE from 'three'
import { bakeArrays, bakePoint, splitArrays, type Arrays, type BakeScene } from './bake-core.ts'

export { BAKE_EDGE, bakePoint, type BakeBox, type BakeLight, type BakeScene } from './bake-core.ts'

/**
 * The rooms' light, worked out once when a room is built: any number of practicals (sconces, chandeliers, neon, the
 * table lamp's spill) with soft falloff and shadows of the big furniture, stored per vertex. Nothing of it costs a
 * light in the shader; the table's own shaders never see it. Each vertex carries
 *   bakeA  light without a direction (bounce, sky of the room), irradiance
 *   bakeD  light with a direction, irradiance on the vertex normal
 *   bakeL  where most of it comes from (room space)
 * so relief in a normal map and polished surfaces still answer to it: the shader feeds bakeD back in as one direct light.
 */

/**
 * A geometry's attributes as plain float arrays (the geometry's own where possible): as a triangle list, or per vertex
 * with the index left aside (`indexed`: a model keeps its shared vertices).
 */
export function toArrays(geo: THREE.BufferGeometry, indexed = false): Arrays {
  const src = geo.index && !indexed ? geo.toNonIndexed() : geo
  const out: Arrays = {}
  for (const [name, a] of Object.entries(src.attributes)) {
    if (a instanceof THREE.BufferAttribute && a.array instanceof Float32Array && !a.normalized && a.array.length === a.count * a.itemSize) {
      out[name] = { size: a.itemSize, data: a.array }
      continue
    }
    const data = new Float32Array(a.count * a.itemSize)
    for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) data[i * a.itemSize + c] = a.getComponent(i, c)
    out[name] = { size: a.itemSize, data }
  }
  return out
}

/** The way back; `light` = what bakeArrays worked out for it. */
export function fromArrays(a: Arrays, light?: Float32Array): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry()
  for (const [name, x] of Object.entries(a)) geo.setAttribute(name, new THREE.BufferAttribute(x.data, x.size))
  if (light) setBake(geo, new THREE.InterleavedBuffer(light, 9))
  return geo
}

/** Adds the light attributes to a geometry whose positions are room coordinates. */
export function bakeGeometry(geo: THREE.BufferGeometry, s: BakeScene): void {
  const p = geo.attributes.position!
  const n = geo.attributes.normal!
  const flat = (a: typeof p): Float32Array => {
    if (a instanceof THREE.BufferAttribute && a.array instanceof Float32Array && a.array.length === a.count * 3) return a.array
    const out = new Float32Array(a.count * 3)
    for (let i = 0; i < a.count; i++) out.set([a.getX(i), a.getY(i), a.getZ(i)], i * 3)
    return out
  }
  setBake(geo, new THREE.InterleavedBuffer(bakeArrays(flat(p), flat(n), s), 9))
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

/** `splitArrays` on a geometry. Takes and returns a triangle list. */
export function splitEdges(geo: THREE.BufferGeometry, max: number): THREE.BufferGeometry {
  const src = geo.index ? geo.toNonIndexed() : geo
  const a = toArrays(src)
  const b = splitArrays(a, max)
  return a === b ? src : fromArrays(b)
}
