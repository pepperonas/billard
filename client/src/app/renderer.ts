import { ACESFilmicToneMapping, PCFShadowMap, WebGLRenderer } from 'three'
import { rendererName, startLevel } from '../render/gpu.ts'
import { EXPOSURE } from '../render/lighting.ts'
import { AutoQuality } from '../render/quality.ts'
import { Sharpness } from '../render/sharpness.ts'
import { deviceClass, qualityCeiling } from './device.ts'

/**
 * The renderer and automatic quality. antialias (MSAA on the default framebuffer) is fixed at context creation, so it
 * stays on for every level (low draws straight to the screen, there the jagged edges would show most; see the task-5
 * report); high-performance: on a laptop with two GPUs, the dedicated one. Without WebGL `noWebgl` is called (the
 * page says so) and the renderer's error is rethrown: the page cannot go on.
 */
export function createRenderer(canvas: HTMLCanvasElement, params: URLSearchParams, noWebgl: () => void): { renderer: WebGLRenderer; auto: AutoQuality; sharpness: Sharpness | null } {
  let renderer: WebGLRenderer
  try {
    renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  } catch (e) {
    noWebgl()
    throw e
  }
  // ?q= pins a level; without it the graphics chip picks the start level and automatic quality moves on from there;
  // phones step up to medium at most (the spec: no ambient occlusion, no depth of field on phones)
  const asked = (['low', 'medium', 'high', 'ultra'] as const).find((q) => q === params.get('q'))
  const device = deviceClass(navigator)
  const auto = new AutoQuality(asked, startLevel(rendererName(renderer.getContext()), device !== 'desktop'), qualityCeiling(device))
  // the renderer tone-maps only when it draws to the screen (low); with a chain the OutputPass applies the same ACES
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.toneMappingExposure = EXPOSURE
  renderer.shadowMap.type = PCFShadowMap
  // only phones: their level stops at medium, so there is room left for a finer picture
  return { renderer, auto, sharpness: device === 'phone' && !asked ? new Sharpness() : null }
}
