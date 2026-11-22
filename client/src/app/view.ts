import { Vector3, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three'
import type { View } from '../params.ts'
import { CAM_MODES, CameraRig, type CamMode } from '../render/camera.ts'
import { Post } from '../render/post.ts'
import { QUALITY, type Quality } from '../render/quality.ts'
import type { TableScene } from './table-scene.ts'
import { placeView } from './views.ts'

/**
 * The picture's frame: post-processing, the in-game camera rig (none for a fixed screenshot view), the player's
 * chosen camera, `configure` (shadows + post chain for a level; depth of field only in the spectator views and never
 * with reduced motion) and `resize`.
 */
export function createView(o: { renderer: WebGLRenderer; scene: Scene; camera: PerspectiveCamera; params: URLSearchParams; view: View | null; ts: () => TableScene; camChanged: () => void }) {
  const { renderer, camera, view } = o
  const post = new Post(renderer, o.scene, camera)
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  const rig = new CameraRig(camera, () => reducedMotion.matches)
  rig.mode = CAM_MODES.find((m) => m === o.params.get('cam')) ?? 'aim'
  let chosen: CamMode = rig.mode
  const spectator = () => (view === null ? rig.mode === 'tv' : view === 'angle' || view === 'film' || view === 'wide')
  const v = {
    post,
    rig,
    reducedMotion,
    get chosen(): CamMode {
      return chosen
    },
    set chosen(m: CamMode) {
      chosen = m
    },
    configure(q: Quality): void {
      renderer.shadowMap.enabled = QUALITY[q].shadowMap > 0
      post.configure(QUALITY[q], { dof: spectator() && !reducedMotion.matches })
    },
    setCam(m: CamMode): void {
      if (rig.mode === m) return
      rig.mode = m
      v.configure(o.ts().levels.level)
      o.camChanged()
    },
    resize(): void {
      const ts = o.ts()
      const [w, h] = [window.innerWidth, window.innerHeight]
      const ratio = Math.min(window.devicePixelRatio, QUALITY[ts.levels.level].pixelRatio)
      renderer.setPixelRatio(ratio)
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      if (view === null) {
        rig.fit(ts.table, w / h)
        rig.update(0)
      } else placeView(camera, ts.table, ts.kind === '8ball' ? 'pool' : 'snooker', view, w / h)
      post.setSize(w, h, ratio)
      ts.guides.setResolution(w * ratio, h * ratio, ratio)
      post.setFocus(-camera.position.dot(camera.getWorldDirection(new Vector3())))
    },
  }
  reducedMotion.addEventListener('change', () => v.configure(o.ts().levels.level))
  window.addEventListener('resize', () => v.resize())
  return v
}
