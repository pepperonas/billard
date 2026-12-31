import { runBake, type BakeAnswer, type BakeAsk, type BakeJob } from './bake-worker.ts'
import type { BakeScene } from './bake-core.ts'

/** Milliseconds without work after which the workers go (they come back when a room is built). */
const IDLE = 15_000

let pool: { worker: Worker; busy: number }[] | null = null
let sleep: ReturnType<typeof setTimeout> | undefined
let ids = 0

/** Rooms can be worked out beside the page here. */
export const canBakeAside = (): boolean => typeof Worker !== 'undefined' && typeof document !== 'undefined'

/** Starts the workers (the page calls it before it builds the first room: they load while the table is built). */
export function wakeBake(): void {
  if (pool || !canBakeAside()) return
  const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 2))
  pool = Array.from({ length: n }, () => ({ worker: new Worker(new URL('./bake-worker.ts', import.meta.url), { type: 'module' }), busy: 0 }))
}

/**
 * Splits and lights the meshes in the workers, shared out by size; the answers come in the order of `jobs`. The arrays
 * are copied over, the page's own stay as they are. A worker that fails: the page works its share out itself.
 */
export async function bakeAside(scene: BakeScene, jobs: BakeJob[]): Promise<BakeAnswer['done']> {
  wakeBake()
  clearTimeout(sleep)
  const mine = pool!
  const shares = mine.map((w) => ({ w, size: w.busy, at: [] as number[] }))
  const size = (j: BakeJob) => j.arrays.position!.data.length
  for (const i of jobs.map((_, k) => k).sort((a, b) => size(jobs[b]!) - size(jobs[a]!))) {
    const s = shares.reduce((a, b) => (b.size < a.size ? b : a))
    s.size += size(jobs[i]!)
    s.at.push(i)
  }
  const out: BakeAnswer['done'] = new Array(jobs.length)
  await Promise.all(
    shares.filter((s) => s.at.length).map(async (s) => {
      const share = s.at.map((i) => jobs[i]!)
      const load = share.reduce((a, j) => a + size(j), 0)
      s.w.busy += load
      const done = await ask(s.w.worker, { id: ++ids, scene, jobs: share }).catch(() => runBake(scene, share))
      s.w.busy -= load
      s.at.forEach((i, k) => (out[i] = done[k]!))
    }),
  )
  clearTimeout(sleep)
  sleep = setTimeout(() => {
    if (!pool || pool.some((w) => w.busy)) return
    for (const w of pool) w.worker.terminate()
    pool = null
  }, IDLE)
  return out
}

function ask(worker: Worker, m: BakeAsk): Promise<BakeAnswer['done']> {
  return new Promise((ok, fail) => {
    const off = () => {
      worker.removeEventListener('message', got)
      worker.removeEventListener('error', broke)
    }
    const got = (e: MessageEvent<BakeAnswer>) => {
      if (e.data.id !== m.id) return
      off()
      ok(e.data.done)
    }
    const broke = () => {
      off()
      fail(new Error('bake worker'))
    }
    worker.addEventListener('message', got)
    worker.addEventListener('error', broke)
    worker.postMessage(m)
  })
}
