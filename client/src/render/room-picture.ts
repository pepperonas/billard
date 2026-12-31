import * as THREE from 'three'
import { refreshRoomOccluders } from './room-fade.ts'
import { PICTURE_STEEP } from './env-picture.ts'
import { alone, PICTURE_TOP } from './room-env.ts'

/**
 * Takes the picture a room mirrors (room-env.ts) and returns it as a PNG data URL: all round, 1024 × 512, brightness
 * logarithmic. Only tools/room-env.mjs asks for it, through the debug hooks; the page loads this file for nobody else.
 * The room's own reflections are off meanwhile, as they are when the page takes the picture itself.
 */
export function roomPicture(renderer: THREE.WebGLRenderer, room: THREE.Object3D): { url: string; top: number } {
  const W = 1024
  const H = 512
  // whatever is faded because it stood in the camera's way is back in the picture
  refreshRoomOccluders(room)
  const own: [THREE.MeshStandardMaterial, THREE.Texture | null, number][] = []
  room.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined
    if (m && !Array.isArray(m) && m.envMap) {
      own.push([m, m.envMap, m.envMapIntensity])
      m.envMap = null
      m.envMapIntensity = 1
      m.needsUpdate = true
    }
  })
  const cube = new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType, generateMipmaps: false })
  const before = renderer.getRenderTarget()
  const tone = renderer.toneMapping
  renderer.toneMapping = THREE.NoToneMapping
  alone(room, (scene, eye) => {
    const cam = new THREE.CubeCamera(0.05, 30, cube)
    cam.position.copy(eye)
    scene.add(cam)
    cam.update(renderer, scene)
  })
  for (const [m, t, i] of own) {
    m.envMap = t
    m.envMapIntensity = i
    m.needsUpdate = true
  }
  const flat = new THREE.WebGLRenderTarget(W, H)
  const measure = new THREE.WebGLRenderTarget(W, H, { type: THREE.FloatType })
  const quad = (body: string) =>
    new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms: { cube: { value: cube.texture } },
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
        fragmentShader: `uniform samplerCube cube; varying vec2 vUv;
          void main() {
            float a = (vUv.x - .5) * 6.283185307, b = (vUv.y - .5) * 3.141592654;
            vec3 c = texture(cube, vec3(cos(b) * cos(a), sin(b), cos(b) * sin(a))).rgb;
            ${body}
          }`,
      }),
    )
  const shot = (body: string, into: THREE.WebGLRenderTarget) => {
    const s = new THREE.Scene()
    s.add(quad(body))
    renderer.setRenderTarget(into)
    renderer.render(s, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1))
  }
  shot('gl_FragColor = vec4(c, 1.);', measure)
  const raw = new Float32Array(W * H * 4)
  renderer.readRenderTargetPixels(measure, 0, 0, W, H, raw)
  let top = 0
  for (let i = 0; i < raw.length; i++) if (i % 4 < 3) top = Math.max(top, raw[i]!)
  shot(`gl_FragColor = vec4(log(1. + ${PICTURE_STEEP.toFixed(1)} * clamp(c, 0., ${PICTURE_TOP.toFixed(1)})) / log(${(1 + PICTURE_STEEP * PICTURE_TOP).toFixed(1)}), 1.);`, flat)
  const px = new Uint8Array(W * H * 4)
  renderer.readRenderTargetPixels(flat, 0, 0, W, H, px)
  renderer.setRenderTarget(before)
  renderer.toneMapping = tone
  for (const t of [cube, flat, measure]) t.dispose()
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  const img = g.createImageData(W, H)
  // the graphics card's first row is the bottom one
  for (let y = 0; y < H; y++) img.data.set(px.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4)
  g.putImageData(img, 0, 0)
  return { url: c.toDataURL('image/png'), top }
}
