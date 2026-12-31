import * as THREE from 'three'
import { canDecodeAside, picture } from './fetch-media.ts'

/**
 * Environment maps as ordinary pictures: all round (width = 2 × height), brightness logarithmic from black to `top`, so
 * eight bits hold a lamp and the dark corner beside it. A tenth of the size of a Radiance file, and the browser decodes
 * it aside. v = log(1 + STEEP · x) / log(1 + STEEP · top).
 */
export const PICTURE_STEEP = 16

/** Loads such a picture: turned over by the browser, or (`over` false: it cannot) by the shader. */
export async function envPicture(url: string): Promise<EnvPicture> {
  const over = await canDecodeAside()
  return { bitmap: await picture(url, over), over }
}
export interface EnvPicture {
  bitmap: ImageBitmap
  over: boolean
}

/** The picture as an environment map (cube faces of `size`); the bitmap is closed. */
export function develop(renderer: THREE.WebGLRenderer, { bitmap, over }: EnvPicture, top: number, size: number): THREE.WebGLRenderTarget {
  const map = new THREE.Texture(bitmap as never)
  map.flipY = false
  map.minFilter = map.magFilter = THREE.NearestFilter
  map.generateMipmaps = false
  map.needsUpdate = true
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(5, 48, 32),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      toneMapped: false,
      uniforms: { map: { value: map } },
      vertexShader: 'varying vec3 vAt; void main() { vAt = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      // blended after decoding: between a lamp and the dark beside it the logarithm's middle is far too dark
      fragmentShader: `uniform sampler2D map; varying vec3 vAt;
        vec3 at(ivec2 p, ivec2 s) {
          vec3 c = texelFetch(map, ivec2((p.x + s.x) % s.x, ${over ? 'clamp(p.y, 0, s.y - 1)' : 's.y - 1 - clamp(p.y, 0, s.y - 1)'}), 0).rgb;
          return (pow(vec3(${(1 + PICTURE_STEEP * top).toFixed(1)}), c) - 1.) / ${PICTURE_STEEP.toFixed(1)};
        }
        void main() {
          vec3 d = normalize(vAt);
          ivec2 s = textureSize(map, 0);
          vec2 uv = vec2(atan(d.z, d.x) / 6.283185307 + .5, asin(clamp(d.y, -1., 1.)) / 3.141592654 + .5) * vec2(s) - .5;
          ivec2 p = ivec2(floor(uv));
          vec2 k = uv - vec2(p);
          gl_FragColor = vec4(mix(mix(at(p, s), at(p + ivec2(1, 0), s), k.x), mix(at(p + ivec2(0, 1), s), at(p + ivec2(1, 1), s), k.x), k.y), 1.);
        }`,
    }),
  )
  const scene = new THREE.Scene()
  scene.add(sky)
  const target = shoot(renderer, scene, new THREE.Vector3(), size)
  sky.geometry.dispose()
  sky.material.dispose()
  map.dispose()
  bitmap.close()
  return target
}

/** Photographs a scene all round from `position`, pre-filtered for reflections. */
export function shoot(renderer: THREE.WebGLRenderer, scene: THREE.Scene, position: THREE.Vector3, size = 256): THREE.WebGLRenderTarget {
  const pmrem = new THREE.PMREMGenerator(renderer)
  const before = renderer.getRenderTarget()
  const target = pmrem.fromScene(scene, 0, 0.05, 30, { size, position })
  renderer.setRenderTarget(before)
  pmrem.dispose()
  return target
}
