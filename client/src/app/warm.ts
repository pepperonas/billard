import { HalfFloatType, type Material, type Object3D, type PerspectiveCamera, type Scene, type Texture, type WebGLRenderer, WebGLRenderTarget } from 'three'
import { placeCamera, type Pose } from '../render/camera.ts'
import { texturesOf } from '../render/dispose.ts'
import { passesFor, type Post } from '../render/post.ts'
import { QUALITY, type Quality } from '../render/quality.ts'

/** Frames to wait for the environment map before warming without it. */
const ENV_WAIT = 600

/**
 * Everything that can appear in play is made ready before it is first seen: the shader programs of every object in the
 * scene (also the ones outside the aim camera's view: the renderer would otherwise compile them on the frame they first
 * enter the picture — at the switch to the tv camera, during a stroke, in a replay), the programs of every post pass
 * for what each camera sees (the depth of field of the tv camera, the depth and normal passes of the ambient occlusion
 * and the shadows), and the upload of every texture. Started once the stage is in the scene and again after every
 * quality swap or table change (`again`); `tick` once per frame (after the rig placed the camera, before the frame is
 * drawn) does the work in steps:
 *   1. wait until every texture has its image and the environment map is in the scene (programs compiled without it
 *      are other programs, measured: the bar's backlight compiled again at the first tv frame); after ENV_WAIT frames
 *      without one it goes ahead;
 *   2. compile the whole scene (in the background where the browser can, KHR_parallel_shader_compile) into the kind of
 *      target it is drawn to (a linear half-float target behind a post chain);
 *   3. upload two textures per frame;
 *   4. one frame per camera pose (`poses`: top, tv, the aim camera over a stroke) drawn into a single pixel, with depth
 *      of field on — the next frame paints over it.
 * Programs already compiled are cached by the renderer, so a second run costs little. A compile still pending when
 * `again()` comes is ignored when it resolves (its texture list may hold a freed stage's textures).
 *
 * The first time runs behind the loading screen (`boot`), where nothing is drawn yet and only the clock counts: the
 * programs are built as soon as it is known what everything mirrors (`mirrored`), while furniture and pictures are
 * still on their way — they do not depend on them —, and pictures go to the graphics card as they arrive.
 */
export function createWarmer(o: {
  renderer: WebGLRenderer; scene: Scene; camera: PerspectiveCamera; post: Post; level: () => Quality; poses: () => Pose[]; aspect: () => number
  /** Materials that can turn transparent in play (the room fade): their transparent programs are compiled too. */
  fadeable?: () => Material[]
  /** False while the room still waits for its furniture (and its reflections are not taken yet). */
  furnished?: () => boolean
  /** The first run is behind the loading screen. */
  boot?: boolean
  /** The room's surfaces mirror what they will mirror (they need no furniture for that). */
  mirrored?: () => boolean
}) {
  const { renderer, scene, camera, post } = o
  let state: 'wait' | 'compiling' | 'views' | 'upload' | 'done' = 'wait'
  let upload: Texture[] = []
  let views: Pose[] = []
  let waited = 0
  /** Warmed without the room's furniture (a slow line): once it is there, everything is warmed again. */
  let bare = false
  /** Counts the runs: a compile that resolves after `again()` belongs to an older run and is ignored. */
  let generation = 0
  /** Nothing has been drawn yet. */
  let boot = o.boot ?? false
  /** Boot only: the programs of what stands in the room already are under way. */
  let early = false
  let passes: Promise<unknown> | null = null
  let looks = 0
  let seen: Texture[] = []
  const up = new WeakSet<Texture>()
  /** Pictures that are here go to the graphics card, for `ms` milliseconds; true when none is waiting. */
  const send = (list: Texture[], ms: number): boolean => {
    const until = performance.now() + ms
    for (const t of list) {
      if (up.has(t) || t.image == null) continue
      if (performance.now() > until) return false
      renderer.initTexture(t)
      up.add(t)
    }
    return true
  }
  /** Builds the programs of everything in the scene, each fading material's transparent twin as well. */
  const compile = (): Promise<unknown> => {
    const before = renderer.getRenderTarget()
    const into = passesFor(QUALITY[o.level()]).length ? new WebGLRenderTarget(1, 1, { type: HalfFloatType }) : null
    const fade = (o.fadeable?.() ?? []).filter((m) => !m.transparent)
    const turn = (on: boolean) => {
      for (const m of fade) {
        m.transparent = on
        m.needsUpdate = true
      }
    }
    try {
      renderer.setRenderTarget(into)
      // both are handed to the driver before anyone waits: it builds them side by side
      const plain = renderer.compileAsync(scene, camera)
      if (!fade.length) return plain
      turn(true)
      return Promise.all([plain, renderer.compileAsync(scene, camera)])
    } finally {
      turn(false)
      renderer.setRenderTarget(before)
      into?.dispose()
    }
  }
  const finish = () => {
    state = 'done'
    boot = false
  }
  return {
    /** The first run is over (or was given up): the page may draw. */
    get booting(): boolean {
      return boot
    },
    /** Everything is compiled and only the upload and the trial pictures are left. */
    get built(): boolean {
      return state === 'upload' || state === 'views' || state === 'done'
    },
    /** Shows the page before everything is there (a slow line): the rest is made ready while it runs. */
    showAnyway(): void {
      boot = false
    },
    /** Warm everything again (a new stage or table is in the scene). */
    again(): void {
      generation++
      state = 'wait'
      waited = 0
      upload = []
      views = []
    },
    get done(): boolean {
      return state === 'done'
    },
    tick(): void {
      if (state === 'done' && bare && o.furnished!()) {
        bare = false
        this.again()
      }
      if (boot && state !== 'done') {
        // (looking through the whole scene costs a few milliseconds: not every time)
        if (looks++ % 6 === 0) seen = [...texturesOf(scene)]
        send(seen, 12)
        if (!early && scene.environment && (o.mirrored?.() ?? true)) {
          early = true
          passes = post.prepare().catch(() => undefined)
          compile().catch(() => undefined)
        }
      }
      if (state === 'done' || state === 'compiling') return
      if (state === 'views') {
        const pose = views.pop()
        if (pose) {
          // drawn from the pose, then the camera goes back to where the rig put it for this frame
          const keep = { pos: camera.position.clone(), q: camera.quaternion.clone(), up: camera.up.clone(), fov: camera.fov, aspect: camera.aspect }
          placeCamera(camera, pose, o.aspect())
          // behind the loading screen everything is drawn once, also what no pose sees: its geometry is there then
          const culled: Object3D[] = []
          if (boot) scene.traverse((x) => { if (x.frustumCulled) { x.frustumCulled = false; culled.push(x) } })
          try {
            post.renderHidden()
          } finally {
            for (const x of culled) x.frustumCulled = true
            camera.position.copy(keep.pos)
            camera.quaternion.copy(keep.q)
            camera.up.copy(keep.up)
            camera.fov = keep.fov
            camera.aspect = keep.aspect
            camera.updateProjectionMatrix()
            camera.updateMatrixWorld(true)
          }
        }
        if (!views.length) finish()
        return
      }
      if (state === 'upload') {
        if (boot) {
          if (send(upload, 40)) state = 'views'
          return
        }
        for (let i = 0; i < 2 && upload.length; i++) renderer.initTexture(upload.pop()!)
        if (!upload.length) state = 'views'
        return
      }
      bare = !!o.furnished && !o.furnished()
      if (bare && (boot || waited++ < ENV_WAIT)) return
      const all = [...texturesOf(scene)]
      if (all.some((t) => t.image == null)) return
      if (!scene.environment && waited++ < ENV_WAIT) return
      state = 'compiling'
      const mine = generation
      const go = () => {
        // a stale run (its stage may be freed by now): neither its textures nor its poses
        if (mine !== generation) return
        upload = all
        views = o.poses()
        state = 'upload'
      }
      try {
        Promise.all([compile(), passes]).then(go, go)
      } catch {
        go()
      }
    },
  }
}
