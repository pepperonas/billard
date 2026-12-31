import { PreviewEngine, positionKey, pump, type FromPreview, type PreviewPos, type ToPreview } from '../aim/preview-engine.ts'
import type { ShotBase, SnapTarget } from '../aim/snap.ts'
import type { TrajectoryData } from '../aim/trajectory.ts'
import type { Shot } from '../../../shared/sim/index.ts'

/** The part of a `Worker` the preview uses (a stub in tests). */
export interface PreviewWorkerLike {
  postMessage(msg: ToPreview): void
  terminate(): void
  onmessage: ((e: { data: FromPreview }) => void) | null
  onerror: ((e: unknown) => void) | null
}

/** A finished preview: the stroke it was made for and what it showed. */
export type Preview = { pos: string; key: string; shot: Shot; data: TrajectoryData }

const shotKey = (s: Shot): string => `${s.dir.x.toFixed(6)}:${s.dir.y.toFixed(6)}:${s.power.toFixed(4)}:${s.a.toFixed(4)}:${s.b.toFixed(4)}:${s.elev.toFixed(4)}`
/** Targets are searched again when the power changed by 3 % of the full stroke or the spin by 0.03. */
const baseKey = (b: ShotBase): string => `${Math.round(b.power / 0.24)}:${Math.round(b.a / 0.03)}:${Math.round(b.b / 0.03)}:${Math.round(b.elev / 0.03)}`

/**
 * The aim preview in a worker of its own. `want` and `wantTargets` may be called every frame: they send only what is new
 * and return what is there. Without a worker, or once it failed, the same engine runs on the page, one simulation at a time.
 */
export class PreviewRunner {
  private worker: PreviewWorkerLike | null = null
  private started = false
  private local: { push(m: ToPreview): void } | null = null
  private nextId = 1
  private readonly asked = new Map<number, { pos: string; key: string; shot: Shot }>()
  private lastAsked: ToPreview | null = null
  private wanted = ''
  private shown: Preview | null = null
  private targetsWanted = ''
  private targetsId = 0
  private targetsPos = ''
  private found: { pos: string; targets: SnapTarget[] } | null = null

  constructor(private readonly create: () => PreviewWorkerLike | null) {}

  /** The newest preview of this position (perhaps of a stroke a moment ago), or null while the first is on its way. */
  want(p: PreviewPos, shot: Shot, powerPct: number, safety: boolean): Preview | null {
    const pos = positionKey(p)
    const key = shotKey(shot)
    const wanted = `${pos}|${key}|${safety ? 1 : 0}`
    if (wanted !== this.wanted) {
      this.wanted = wanted
      const id = this.nextId++
      this.asked.set(id, { pos, key, shot })
      this.send({ id, kind: 'traj', pos: slim(p), shot, powerPct, safety })
    }
    return this.shown?.pos === pos ? this.shown : null
  }

  /** The preview of exactly this stroke, if it is there. */
  exact(p: PreviewPos, shot: Shot): Preview | null {
    return this.shown && this.shown.key === shotKey(shot) && this.shown.pos === positionKey(p) ? this.shown : null
  }

  /** The verified targets of this position; while a search for another power or spin runs, the ones found before. */
  wantTargets(p: PreviewPos, base: ShotBase): readonly SnapTarget[] {
    const pos = positionKey(p)
    const wanted = `${pos}|${baseKey(base)}`
    if (wanted !== this.targetsWanted) {
      this.targetsWanted = wanted
      this.targetsPos = pos
      this.targetsId = this.nextId++
      this.send({ id: this.targetsId, kind: 'targets', pos: slim(p), base })
    }
    return this.found?.pos === pos ? this.found.targets : []
  }

  private send(m: ToPreview): void {
    this.lastAsked = m
    if (!this.started) {
      this.started = true
      try {
        this.worker = this.create()
      } catch {
        this.worker = null
      }
      if (this.worker) {
        this.worker.onmessage = (e) => this.take(e.data)
        this.worker.onerror = () => this.fail()
      }
    }
    if (this.worker) {
      try {
        this.worker.postMessage(m)
        return
      } catch {
        this.fail()
        return
      }
    }
    this.here().push(m)
  }

  private here(): { push(m: ToPreview): void } {
    if (!this.local) {
      const engine = new PreviewEngine((m) => this.take(m))
      const wake = pump(engine, (f) => setTimeout(f, 0))
      this.local = {
        push: (m) => {
          engine.push(m)
          wake()
        },
      }
    }
    return this.local
  }

  /** The worker is gone: from now on the page does it, starting with the last request; the others are asked again. */
  private fail(): void {
    const w = this.worker
    this.worker = null
    if (w) {
      w.onmessage = null
      w.onerror = null
      w.terminate()
    }
    if (this.lastAsked?.kind === 'traj') this.targetsWanted = ''
    else this.wanted = ''
    if (this.lastAsked) this.here().push(this.lastAsked)
  }

  private take(m: FromPreview): void {
    if (m.kind === 'targets') {
      if (m.id === this.targetsId) this.found = { pos: this.targetsPos, targets: m.targets }
      return
    }
    const a = this.asked.get(m.id)
    if (!a) return
    // answers come in order: whatever was asked before this one is no longer wanted
    for (const id of this.asked.keys()) if (id < m.id) this.asked.delete(id)
    this.shown = { ...a, data: m.data }
  }
}

/** The game without its history (`before`): less to copy for every request. */
const slim = (p: PreviewPos): PreviewPos => ({ ...p, game: { ...p.game, before: null } })

/** A real module worker for the preview; null where there is no `Worker`. */
export function browserPreviewWorker(): PreviewWorkerLike | null {
  if (typeof Worker === 'undefined') return null
  return new Worker(new URL('./preview-worker.ts', import.meta.url), { type: 'module' }) as unknown as PreviewWorkerLike
}
