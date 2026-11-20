import { DefaultLoadingManager, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three'
import type { Table } from '../../../shared/sim/index.ts'
import type { Snapshot } from '../playback.ts'
import { tableCorners, type CamMode } from '../render/camera.ts'
import type { LevelSwap } from '../render/levels.ts'
import type { Post } from '../render/post.ts'
import type { Quality } from '../render/quality.ts'
import { tableStats } from '../render/table.ts'
import type { Stage } from './stage.ts'

/**
 * The debug hooks for the screenshot, perf and e2e scripts, only with `?debug=1` (every script passes it):
 * `__scene` (+ `&hide=name,name` hides objects by name, `&msaa=` overrides the sample count), `__table` (textures
 * loaded, table statistics), `__balls` (playback time, frozen, ball build/paint), `__quality` (level, passes,
 * swaps, memory) and `__billard` (game state, table corners on screen, camera mode).
 */
export interface DebugDeps {
  params: URLSearchParams
  scene: Scene
  renderer: WebGLRenderer
  camera: PerspectiveCamera
  canvas: HTMLCanvasElement
  table: Table
  kind: string
  post: Post
  levels: LevelSwap<Stage>
  stage: () => Stage
  shots: () => number
  playing: () => boolean
  frames: () => number
  lost: () => boolean
  settled: () => boolean
  cue: () => { x: number; y: number; r: number } | null
  snap: () => Snapshot
  mode: () => CamMode | null
}

type QualityHook = {
  level: () => Quality
  passes: () => string[]
  pending: () => boolean
  swaps: number
  /** Ask for a level as automatic quality would (debug: level-change tests). */
  request: (q: Quality) => void
  memory: () => { geometries: number; textures: number; programs: number }
}
type Hooks = {
  __scene?: Scene
  __table?: { ready: boolean; stats: ReturnType<typeof tableStats> }
  __balls?: { t: number; frozen: boolean; buildMs: number; paintMs: () => number; unpainted: () => number }
  __quality?: QualityHook
  __billard?: unknown
}

export interface Debug {
  readonly on: boolean
  /** Hides the `&hide=` objects again (after a new stage went into the scene). */
  applyHide(): void
  /** The playback time and whether the `&freeze=` time is reached. */
  balls(t: number, frozen: boolean): void
  /** A quality level was swapped in. */
  swapped(): void
}

export function installDebug(d: DebugDeps): Debug {
  const on = d.params.get('debug') === '1'
  const w = window as unknown as Hooks
  const applyHide = () => {
    if (!on) return
    for (const name of (d.params.get('hide') ?? '').split(',').filter(Boolean)) d.scene.traverse((o) => {
      if (o.name === name) o.visible = false
    })
  }
  if (on) {
    w.__scene = d.scene
    applyHide()
    if (d.params.has('msaa')) d.post.samplesOverride = Number(d.params.get('msaa'))
    w.__table = { ready: false, stats: tableStats(d.stage().table) }
    DefaultLoadingManager.onLoad = () => {
      if (w.__table) w.__table.ready = true
    }
  }
  const info = { buildMs: d.stage().buildMs, paintMs: () => d.stage().balls.paintMs, unpainted: () => d.stage().balls.unpainted }
  if (on) {
    w.__balls = { t: 0, frozen: false, ...info }
    w.__quality = {
      level: () => d.levels.level,
      passes: () => d.post.passes,
      pending: () => d.levels.pending,
      swaps: 0,
      request: (q) => d.levels.request(q),
      memory: () => ({ ...d.renderer.info.memory, programs: d.renderer.info.programs?.length ?? 0 }),
    }
    w.__billard = {
      state: () => ({
        kind: d.kind,
        shots: d.shots(),
        playing: d.playing(),
        frames: d.frames(),
        contextLost: d.lost(),
        settled: d.settled(),
        ready: w.__table?.ready === true && d.stage().balls.unpainted === 0,
        cue: d.cue(),
        balls: d.snap().balls.map((b) => ({ id: b.id, x: b.x, y: b.y, potted: b.potted })),
      }),
      cornersOnScreen: () => {
        const r = d.canvas.getBoundingClientRect()
        const corners = tableCorners(d.table).map((p) => {
          const q = p.project(d.camera)
          return { x: r.left + ((q.x + 1) / 2) * r.width, y: r.top + ((1 - q.y) / 2) * r.height }
        })
        return { corners, width: window.innerWidth, height: window.innerHeight, cameraAspect: d.camera.aspect, canvasAspect: r.width / r.height }
      },
      mode: d.mode,
    }
  }
  return {
    on,
    applyHide,
    balls(t, frozen) {
      if (on) w.__balls = { t, frozen, ...info }
    },
    swapped() {
      if (!on) return
      if (w.__table) w.__table.stats = tableStats(d.stage().table)
      applyHide()
      w.__quality!.swaps++
    },
  }
}
