import * as THREE from 'three'
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { CopyShader } from 'three/addons/shaders/CopyShader.js'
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
  /** MSAA samples for the scene draw where there is no SMAA (see `msaaSamples`). */
  samples: 4,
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

/**
 * `userData` key: an object with it set is left out of the passes that redraw the scene with an override material
 * (GTAO's normal/depth pass, the bokeh depth pass). Those ignore the material's opacity and would draw a faded
 * transparent object (the lamp) as a solid surface: occlusion round it and a sharp edge in the depth of field.
 */
export const SKIP_OVERRIDE = 'skipOverride'

/** Runs `draw` with every visible object flagged SKIP_OVERRIDE hidden, then shows them again (also on a throw). */
export function hidingSkipped(scene: THREE.Object3D, draw: () => void): void {
  const hidden: THREE.Object3D[] = []
  scene.traverseVisible((o) => {
    if (o.userData[SKIP_OVERRIDE] === true) hidden.push(o)
  })
  for (const o of hidden) o.visible = false
  try {
    draw()
  } finally {
    for (const o of hidden) o.visible = true
  }
}

/** Bokeh whose depth pass leaves out the objects flagged SKIP_OVERRIDE. */
class FadeAwareBokeh extends BokehPass {
  constructor(
    private readonly skipScene: THREE.Scene,
    camera: THREE.Camera,
    params: ConstructorParameters<typeof BokehPass>[2],
  ) {
    super(skipScene, camera, params)
  }
  override render(...a: Parameters<BokehPass['render']>): void {
    hidingSkipped(this.skipScene, () => super.render(...a))
  }
}

/** GTAO at a fraction of the picture's resolution (normals, occlusion and denoise); the blend samples it bilinearly. */
class HalfGTAO extends GTAOPass {
  constructor(
    private readonly skipScene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number,
  ) {
    super(skipScene, camera, width, height)
  }
  /** The normal/depth pass leaves out the objects flagged SKIP_OVERRIDE (the blend reads the full picture). */
  override render(...a: Parameters<GTAOPass['render']>): void {
    hidingSkipped(this.skipScene, () => super.render(...a))
  }
  resScale = 0.5
  override setSize(width: number, height: number): void {
    super.setSize(Math.max(1, Math.round(width * this.resScale)), Math.max(1, Math.round(height * this.resScale)))
  }
}

/**
 * MSAA samples for the scene draw: only where the chain has no SMAA (medium). Where SMAA runs (high, ultra) MSAA ×4
 * was not visibly better once the far wall's cap rail was rounded (its flat lacquered top had broken into dashes at a
 * grazing angle with or without MSAA, see room.ts) and it cost a lot: high at ratio 1 went from 6.4 to 14.5 ms per frame
 * (M1 Pro, uncapped, e2e/perf.mjs).
 */
export function msaaSamples(passes: PassName[]): number {
  return passes.includes('smaa') ? 0 : POST.samples
}

/**
 * Draws the scene into its own multisampled target and copies the resolved picture into the chain's (single-sample)
 * read buffer. Only the scene draw pays for MSAA: a multisampled composer target would be cloned into both ping-pong
 * buffers, and every full-screen pass after it would draw into and resolve 4× half-float.
 */
class MsaaRenderPass extends Pass {
  private readonly target: THREE.WebGLRenderTarget
  private readonly quad: FullScreenQuad
  private readonly copy = new THREE.ShaderMaterial({ ...CopyShader, uniforms: THREE.UniformsUtils.clone(CopyShader.uniforms), depthTest: false, depthWrite: false })
  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    samples: number,
  ) {
    super()
    this.needsSwap = false
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples })
    this.quad = new FullScreenQuad(this.copy)
  }
  override setSize(width: number, height: number): void {
    this.target.setSize(width, height)
  }
  override render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget): void {
    renderer.setRenderTarget(this.target)
    renderer.clear()
    renderer.render(this.scene, this.camera)
    this.copy.uniforms.tDiffuse!.value = this.target.texture
    renderer.setRenderTarget(this.renderToScreen ? null : read)
    this.quad.render(renderer)
  }
  override dispose(): void {
    this.target.dispose()
    this.copy.dispose()
    this.quad.dispose()
  }
}

/** A built chain. */
export interface Chain {
  render(): void
  /** Hands the passes' own programs to the driver without waiting for them (three.js would build each when it first draws). */
  prepare?(): Promise<unknown>
  setSize(width: number, height: number, pixelRatio: number): void
  /** Distance (m) from the camera to what should be sharp. */
  setFocus(distance: number): void
  /** Turns the bokeh pass on or off (no-op without one): a camera switch must not rebuild the chain. */
  setDof(on: boolean): void
  dispose(): void
}

/** `samples`: MSAA samples for the scene target (see `msaaSamples`). */
export type ChainFactory = (passes: PassName[], q: QualitySettings, samples: number) => Chain

/** The materials a pass draws with, wherever it keeps them. */
function ownMaterials(pass: Pass): THREE.Material[] {
  const out: THREE.Material[] = []
  const look = (v: unknown) => {
    if ((v as THREE.Material | null)?.isMaterial) out.push(v as THREE.Material)
    else if (Array.isArray(v)) v.forEach(look)
  }
  for (const v of Object.values(pass)) look(v)
  return out
}

/** Builds the three.js composer for a pass list. Every pass and target is freed by `dispose`. */
export function threeChain(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): ChainFactory {
  return (passes, _q, samples) => {
    const size = renderer.getSize(new THREE.Vector2())
    const ratio = renderer.getPixelRatio()
    const target = new THREE.WebGLRenderTarget(size.x * ratio, size.y * ratio, {
      type: THREE.HalfFloatType,
    })
    const composer = new EffectComposer(renderer, target)
    const all: Pass[] = []
    let bokeh: BokehPass | null = null
    let vignette: ShaderPass | null = null
    for (const name of passes) {
      let pass: Pass
      if (name === 'render') pass = samples > 0 ? new MsaaRenderPass(scene, camera, samples) : new RenderPass(scene, camera)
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
        bokeh = new FadeAwareBokeh(scene, camera, { focus: 3, aperture: POST.bokeh.aperture, maxblur: POST.bokeh.maxblur })
        // starts off; `setDof` turns it on (the composer skips disabled passes, no swap, no draw)
        bokeh.enabled = false
        pass = bokeh
      } else if (name === 'smaa') pass = new SMAAPass()
      else if (name === 'vignette') pass = vignette = new ShaderPass(VignetteShader)
      else pass = new OutputPass()
      all.push(pass)
      composer.addPass(pass)
    }
    return {
      render: () => composer.render(),
      prepare: () => {
        const into = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType })
        const before = renderer.getRenderTarget()
        // what the passes draw: a flat picture without normals, seen straight on (both are part of a program's identity)
        const quad = new THREE.PlaneGeometry(2, 2).deleteAttribute('normal')
        const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
        const shoot = (list: Set<THREE.Material>, target: THREE.WebGLRenderTarget | null) => {
          if (!list.size) return
          const s = new THREE.Scene()
          for (const m of list) s.add(new THREE.Mesh(quad, m))
          renderer.setRenderTarget(target)
          return renderer.compileAsync(s, flat)
        }
        try {
          return Promise.all([
            shoot(new Set(all.slice(0, -1).flatMap(ownMaterials)), into),
            // the last pass draws to the screen, whose programs differ
            shoot(new Set(ownMaterials(all[all.length - 1]!)), null),
          ])
        } finally {
          renderer.setRenderTarget(before)
          into.dispose()
          quad.dispose()
        }
      },
      setSize: (w, h, r) => {
        composer.setPixelRatio(r)
        composer.setSize(w, h)
        if (vignette) vignette.uniforms.uAspect!.value = w / Math.max(1, h)
      },
      setFocus: (d) => {
        if (bokeh) (bokeh.uniforms as Record<string, THREE.IUniform>).focus!.value = d
      },
      setDof: (on) => {
        if (bokeh) bokeh.enabled = on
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
 * a new chain only when the level (its built pass list) changes, and frees the old one. Depth of field is not part of
 * that: a level with it (ultra) always builds the bokeh pass and `configure` only switches it on or off — the switch
 * to and from the tv camera happens at every stroke, and rebuilding the chain there cost 33–50 ms per switch on an M1
 * Pro (longest frame around the key press: before 33–50 ms, after 16.8 ms = no dropped frame; step-4 final fix report).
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

  /** The passes that currently draw (empty = direct draw); a disabled bokeh pass is not listed. */
  passes: PassName[] = []
  private dof = false

  private q: QualitySettings | null = null
  /** Debug (`?debug=1&msaa=n`): MSAA samples for every chain, to measure what they cost and buy. */
  samplesOverride: number | null = null

  /**
   * Picks the chain for a level and switches depth of field on or off. Rebuilds only when the level's built pass list
   * changes (never for depth of field alone); the old chain is freed first.
   */
  configure(q: QualitySettings, opts: PostOptions = { dof: false }): void {
    this.q = q
    this.passes = passesFor(q, opts)
    this.dof = opts.dof
    this.rebuild()
    this.chain?.setDof(this.dof)
  }

  private rebuild(): void {
    const { q } = this
    if (!q) return
    // the chain as built: with the bokeh pass whenever the level has depth of field (switched by setDof)
    const passes = passesFor(q, { dof: true })
    const samples = this.samplesOverride ?? msaaSamples(passes)
    const key = passes.length ? `${q.name}:${passes.join(',')}:${samples}` : 'direct'
    if (key === this.key) return
    this.key = key
    this.chain?.dispose()
    this.chain = null
    if (!passes.length) return
    this.chain = this.factory(passes, q, samples)
    if (this.size) this.chain.setSize(...this.size)
    this.chain.setFocus(this.focus)
    this.chain.setDof(this.dof)
  }

  setFocus(distance: number): void {
    this.focus = distance
    this.chain?.setFocus(distance)
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.size = [width, height, pixelRatio]
    this.chain?.setSize(width, height, pixelRatio)
  }

  /**
   * Draws a frame into a single pixel of the screen (the next frame paints over it), with depth of field on if the
   * level has it: every program of every pass the frame uses gets compiled here, not on the frame a camera first
   * shows it (app/warm.ts).
   */
  renderHidden(): void {
    const r = this.renderer
    const vp = r.getViewport(new THREE.Vector4())
    const sc = r.getScissor(new THREE.Vector4())
    const scTest = r.getScissorTest()
    r.setViewport(0, 0, 1, 1)
    r.setScissor(0, 0, 1, 1)
    r.setScissorTest(true)
    this.chain?.setDof(true)
    try {
      this.render()
    } finally {
      this.chain?.setDof(this.dof)
      r.setViewport(vp)
      r.setScissor(sc)
      r.setScissorTest(scTest)
    }
  }

  /** See `Chain.prepare`. */
  prepare(): Promise<unknown> {
    return this.chain?.prepare?.() ?? Promise.resolve()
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
