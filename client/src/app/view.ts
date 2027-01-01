import { safeFrom, SAFE_MAX } from './safe-area.ts'
import { Vector3, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three'
import type { View } from '../params.ts'
import { CAM_MODES, CameraRig, isSpectator, type CamMode } from '../render/camera.ts'
import { Post } from '../render/post.ts'
import { QUALITY, type Quality } from '../render/quality.ts'
import type { TableScene } from './table-scene.ts'
import { placeView } from './views.ts'

/**
 * The picture's frame: post-processing, the in-game camera rig (none for a fixed screenshot view), the player's
 * chosen camera, `configure` (shadows + post chain for a level; depth of field only in the spectator views and never
 * with reduced motion) and `resize`.
 */
export function createView(o: { renderer: WebGLRenderer; scene: Scene; camera: PerspectiveCamera; params: URLSearchParams; view: View | null; ts: () => TableScene; camChanged: () => void; /** Phones: the ratio to draw at above the level's own (0: none). */ sharp?: (q: Quality) => number }) {
  const { renderer, camera, view } = o
  const post = new Post(renderer, o.scene, camera)
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  const rig = new CameraRig(camera, () => reducedMotion.matches)
  rig.mode = CAM_MODES.find((m) => m === o.params.get('cam')) ?? 'aim'
  let chosen: CamMode = rig.mode
  /** The camera while the opponent plays: the whole table from above until the person picks another. */
  let watching: CamMode = 'top'
  let lastSafe = ''
  const noSafe = o.params.get('debug') === '1' && o.params.get('nosafe') === '1'
  const spectator = () => (view === null ? isSpectator(rig.mode) : view === 'angle' || view === 'film' || view === 'wide')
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
    get watching(): CamMode {
      return watching
    },
    set watching(m: CamMode) {
      watching = m
    },
    /** The opponent's turn is shown as the person wants it (a camera or a zoom picked), not as the plain overview. */
    watchFree: false,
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
    /**
     * The HUD's share of the picture (top bar with the scoreboard, the prompt and the hint; on a phone held upright also the
     * spin panel / the buttons at the bottom), handed to the rig: top and tv keep the table out from under it. Reads
     * layout only (no change to the page); a hidden HUD covers nothing.
     */
    measureSafe(hudHidden: boolean): void {
      if (view !== null) return
      const h = window.innerHeight
      const w = window.innerWidth
      // debug &nosafe=1: the HUD is not considered (the e2e counter of the HUD-clear checks)
      if (hudHidden || h <= 0 || noSafe) {
        rig.safe(null)
        return
      }
      const shown = (id: string): DOMRect | null => {
        const el = document.getElementById(id)
        if (!el || el.hidden || el.classList.contains('off') || el.closest('.off,[hidden]')) return null
        const r = el.getBoundingClientRect()
        return r.width > 0 && r.height > 0 ? r : null
      }
      const rects: DOMRect[] = []
      for (const id of ['menu-btn', 'hud-right', 'scoreboard', 'shot-clock', 'prompt', 'hint', 'repick-hint', 'spin-ui', 'spin-reset', 'pad-power', 'actions', 'online-line', 'update-toast']) {
        const r = shown(id)
        if (r) rects.push(r)
      }
      // Compose draws its score, controls and status above the WebView.
      const native = document.documentElement.classList.contains('native-app')
      const s = safeFrom(rects, w, h)
      if (native) {
        const top = Number.parseFloat(document.documentElement.style.getPropertyValue('--native-hud-top'))
        s.top = Math.max(s.top, Number.isFinite(top) ? Math.min(SAFE_MAX.top, top) : w < h ? 0.23 : 0.22)
      }
      const key = `${s.top},${s.bottom},${s.left},${s.right}`
      if (key !== lastSafe) {
        lastSafe = key
        rig.safe(s)
      }
    },
    resize(): void {
      const ts = o.ts()
      const [w, h] = [window.innerWidth, window.innerHeight]
      const ratio = Math.min(window.devicePixelRatio, Math.max(QUALITY[ts.levels.level].pixelRatio, o.sharp?.(ts.levels.level) ?? 0))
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
