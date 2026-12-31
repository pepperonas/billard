import { HalfFloatType, type Material, type PerspectiveCamera, type Scene, type Texture, type WebGLRenderer, WebGLRenderTarget } from 'three'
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
 *   3. one frame per camera pose (`poses`: top, tv, the aim camera over a stroke) drawn into a single pixel, with depth
 *      of field on — the next frame paints over it;
 *   4. upload two textures per frame.
 * Programs already compiled are cached by the renderer, so a second run costs little. A compile still pending when
 * `again()` comes is ignored when it resolves (its texture list may hold a freed stage's textures).
 */
export function createWarmer(o: {
  renderer: WebGLRenderer; scene: Scene; camera: PerspectiveCamera; post: Post; level: () => Quality; poses: () => Pose[]; aspect: () => number
  /** Materials that can turn transparent in play (the room fade): their transparent programs are compiled too. */
  fadeable?: () => Material[]
  /** False while the room still waits for its furniture (and its reflections are not taken yet). */
  furnished?: () => boolean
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
  return {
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
      if (state === 'done' || state === 'compiling') return
      if (state === 'views') {
        const pose = views.pop()
        if (pose) {
          // drawn from the pose, then the camera goes back to where the rig put it for this frame
          const keep = { pos: camera.position.clone(), q: camera.quaternion.clone(), up: camera.up.clone(), fov: camera.fov, aspect: camera.aspect }
          placeCamera(camera, pose, o.aspect())
          try {
            post.renderHidden()
          } finally {
            camera.position.copy(keep.pos)
            camera.quaternion.copy(keep.q)
            camera.up.copy(keep.up)
            camera.fov = keep.fov
            camera.aspect = keep.aspect
            camera.updateProjectionMatrix()
            camera.updateMatrixWorld(true)
          }
        }
        if (!views.length) state = 'upload'
        return
      }
      if (state === 'upload') {
        for (let i = 0; i < 2 && upload.length; i++) renderer.initTexture(upload.pop()!)
        if (!upload.length) state = 'done'
        return
      }
      bare = !!o.furnished && !o.furnished()
      if (bare && waited++ < ENV_WAIT) return
      const all = [...texturesOf(scene)]
      if (all.some((t) => t.image == null)) return
      if (!scene.environment && waited++ < ENV_WAIT) return
      state = 'compiling'
      const before = renderer.getRenderTarget()
      const into = passesFor(QUALITY[o.level()]).length ? new WebGLRenderTarget(1, 1, { type: HalfFloatType }) : null
      const mine = generation
      const go = () => {
        // a stale run (its stage may be freed by now): neither its textures nor its poses
        if (mine !== generation) return
        upload = all
        views = o.poses()
        state = 'views'
      }
      // The fadeable materials once more as transparent (another program), then back as they were.
      const fade = (o.fadeable?.() ?? []).filter((m) => !m.transparent)
      const transparentToo = async () => {
        await renderer.compileAsync(scene, camera)
        if (mine !== generation || !fade.length) return
        for (const m of fade) { m.transparent = true; m.needsUpdate = true }
        try {
          renderer.setRenderTarget(into)
          await renderer.compileAsync(scene, camera)
        } finally {
          renderer.setRenderTarget(before)
          for (const m of fade) { m.transparent = false; m.needsUpdate = true }
        }
      }
      try {
        renderer.setRenderTarget(into)
        transparentToo().then(go, go).finally(() => into?.dispose())
      } catch {
        go()
      } finally {
        renderer.setRenderTarget(before)
      }
    },
  }
}
