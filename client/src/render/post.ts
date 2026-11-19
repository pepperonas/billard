import * as THREE from 'three'
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import type { Pass } from 'three/addons/postprocessing/Pass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import type { QualitySettings } from './quality.ts'

/**
 * Post-processing per quality level. The chain works on the linear HDR picture (half-float targets) and tone-maps
 * once at the end (OutputPass: the renderer's ACES Filmic and exposure, then sRGB); `low` has no chain at all and
 * the renderer draws to the screen, tone-mapping there itself.
 *
 *   render → gtao (from high) → bloom (from medium) → bokeh (ultra, spectator view, no reduced motion) → smaa (from
 *   high) → vignette → output
 */
export type PassName = 'render' | 'gtao' | 'bloom' | 'bokeh' | 'smaa' | 'vignette' | 'output'

export interface PostOptions {
  /** Depth of field allowed: the spectator camera, and the viewer has not asked for reduced motion. */
  dof: boolean
}

/** The passes of a level, in order; empty = draw straight to the screen. */
export function passesFor(q: QualitySettings, opts: PostOptions = { dof: false }): PassName[] {
  if (!q.bloom && !q.ao && !q.smaa && !q.dof) return []
  const p: PassName[] = ['render']
  if (q.ao) p.push('gtao')
  if (q.bloom) p.push('bloom')
  if (q.dof && opts.dof) p.push('bokeh')
  if (q.smaa) p.push('smaa')
  p.push('vignette', 'output')
  return p
}

/** Tuning, measured on the screenshots (see the step-4 task-5 report). */
export const POST = {
  /** Only what is brighter than the lit cloth blooms: the diffuser, bulbs, sconces, specular glints. */
  bloom: { strength: 0.12, radius: 0.15, threshold: 1.6 },
  /** Ambient occlusion in metres: contact darkening under balls and along the cushions, not a dirty halo. */
  gtao: { radius: 0.09, distanceExponent: 1.4, thickness: 0.6, scale: 1, samples: 16, blend: 0.75 },
  /** Depth of field: blur per metre off the focus distance (UV units), capped. */
  bokeh: { aperture: 0.0012, maxblur: 0.005 },
  vignette: { strength: 0.32, inner: 0.35, outer: 0.95 },
  /** MSAA samples on the chain's scene target where it is needed (see `msaaSamples`). */
  samples: 4,
  /** From this pixel ratio on, SMAA alone is enough. */
  smaaAloneFrom: 1.5,
} as const

/** Darkens the corners a little (linear HDR, before tone mapping), aspect-corrected so it is round, not oval. */
const VignetteShader = {
  name: 'Vignette',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uStrength: { value: POST.vignette.strength as number },
    uInner: { value: POST.vignette.inner as number },
    uOuter: { value: POST.vignette.outer as number },
    uAspect: { value: 1 },
  },
  vertexShader: /* glsl */ `varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `uniform sampler2D tDiffuse; uniform float uStrength, uInner, uOuter, uAspect; varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 d = (vUv - 0.5) * vec2(uAspect, 1.0) / max(uAspect, 1.0) * 2.0;
      c.rgb *= 1.0 - uStrength * smoothstep(uInner, uOuter, length(d));
      gl_FragColor = c;
    }`,
}

/** GTAO at a fraction of the picture's resolution (normals, occlusion and denoise); the blend samples it bilinearly. */
class HalfGTAO extends GTAOPass {
  resScale = 0.5
  override setSize(width: number, height: number): void {
    super.setSize(Math.max(1, Math.round(width * this.resScale)), Math.max(1, Math.round(height * this.resScale)))
  }
}

/**
 * MSAA on the scene target: without SMAA (medium) always; with SMAA only below a pixel ratio of 1.5. Thin lit edges
 * seen at a grazing angle (the cap rail on the far wall) are thinner than a pixel at ratio 1 and break into dashes,
 * which SMAA cannot rebuild; from 1.5 on they are wide enough. MSAA ×4 on a half-float target at ratio 2 cost
 * high its 60 fps (measured: 30 fps with, 60 without, M1 Pro), so it is not spent where SMAA suffices.
 */
export function msaaSamples(passes: PassName[], pixelRatio: number): number {
  if (!passes.includes('smaa')) return POST.samples
  return pixelRatio < POST.smaaAloneFrom ? POST.samples : 0
}

/** A built chain. */
export interface Chain {
  render(): void
  setSize(width: number, height: number, pixelRatio: number): void
  /** Distance (m) from the camera to what should be sharp. */
  setFocus(distance: number): void
  dispose(): void
}

/** `samples`: MSAA samples for the scene target (see `msaaSamples`). */
export type ChainFactory = (passes: PassName[], q: QualitySettings, samples: number) => Chain

/** Builds the three.js composer for a pass list. Every pass and target is freed by `dispose`. */
export function threeChain(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): ChainFactory {
  return (passes, _q, samples) => {
    const size = renderer.getSize(new THREE.Vector2())
    const ratio = renderer.getPixelRatio()
    const target = new THREE.WebGLRenderTarget(size.x * ratio, size.y * ratio, {
      type: THREE.HalfFloatType,
      samples,
    })
    const composer = new EffectComposer(renderer, target)
    const all: Pass[] = []
    let bokeh: BokehPass | null = null
    let vignette: ShaderPass | null = null
    for (const name of passes) {
      let pass: Pass
      if (name === 'render') pass = new RenderPass(scene, camera)
      else if (name === 'gtao') {
        const g = new HalfGTAO(scene, camera, size.x, size.y)
        const p = POST.gtao
        g.updateGtaoMaterial({ radius: p.radius, distanceExponent: p.distanceExponent, thickness: p.thickness, scale: p.scale, samples: p.samples })
        g.blendIntensity = p.blend
        pass = g
      } else if (name === 'bloom') {
        const b = POST.bloom
        pass = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), b.strength, b.radius, b.threshold)
      } else if (name === 'bokeh') {
        bokeh = new BokehPass(scene, camera, { focus: 3, aperture: POST.bokeh.aperture, maxblur: POST.bokeh.maxblur })
        pass = bokeh
      } else if (name === 'smaa') pass = new SMAAPass()
      else if (name === 'vignette') pass = vignette = new ShaderPass(VignetteShader)
      else pass = new OutputPass()
      all.push(pass)
      composer.addPass(pass)
    }
    return {
      render: () => composer.render(),
      setSize: (w, h, r) => {
        composer.setPixelRatio(r)
        composer.setSize(w, h)
        if (vignette) vignette.uniforms.uAspect!.value = w / Math.max(1, h)
      },
      setFocus: (d) => {
        if (bokeh) (bokeh.uniforms as Record<string, THREE.IUniform>).focus!.value = d
      },
      dispose: () => {
        for (const p of all) p.dispose()
        composer.dispose()
      },
    }
  }
}

/**
 * The picture's last stage: on `low` the renderer draws directly, from `medium` on through a chain. `configure` builds
 * a new chain only when the pass list (or the level) changes, and frees the old one.
 */
export class Post {
  private chain: Chain | null = null
  private key = ''
  private size: [number, number, number] | null = null
  private focus = 3

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly factory: ChainFactory = threeChain(renderer, scene, camera),
  ) {}

  /** The current pass list (empty = direct draw). */
  passes: PassName[] = []

  private q: QualitySettings | null = null

  /**
   * Picks the chain for a level. Rebuilds only when the pass list, the level or the MSAA samples (which follow the
   * pixel ratio, see `setSize`) change; the old chain is freed first. `pixelRatio`: the ratio the level will draw at.
   */
  configure(q: QualitySettings, opts: PostOptions = { dof: false }, pixelRatio?: number): void {
    // the level's pixel ratio, when the caller already knows it: a later setSize with it rebuilds nothing
    if (pixelRatio !== undefined && this.size) this.size = [this.size[0], this.size[1], pixelRatio]
    this.q = q
    this.passes = passesFor(q, opts)
    this.rebuild()
  }

  private rebuild(): void {
    const { q, passes } = this
    if (!q) return
    const samples = msaaSamples(passes, this.size?.[2] ?? 1)
    const key = passes.length ? `${q.name}:${passes.join(',')}:${samples}` : 'direct'
    if (key === this.key) return
    this.key = key
    this.chain?.dispose()
    this.chain = null
    if (!passes.length) return
    this.chain = this.factory(passes, q, samples)
    if (this.size) this.chain.setSize(...this.size)
    this.chain.setFocus(this.focus)
  }

  setFocus(distance: number): void {
    this.focus = distance
    this.chain?.setFocus(distance)
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.size = [width, height, pixelRatio]
    this.chain?.setSize(width, height, pixelRatio)
    this.rebuild()
  }

  render(): void {
    if (this.chain) this.chain.render()
    else this.renderer.render(this.scene, this.camera)
  }

  dispose(): void {
    this.chain?.dispose()
    this.chain = null
    this.key = ''
    this.q = null
  }
}
