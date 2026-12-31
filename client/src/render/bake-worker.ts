import { bakeArrays, splitArrays, type Arrays, type BakeScene } from './bake-core.ts'

/** One mesh: split its long edges (`max` null = leave them), then its light. */
export interface BakeJob {
  arrays: Arrays
  max: number | null
}
export type BakeAsk = { id: number; scene: BakeScene; jobs: BakeJob[] }
export type BakeAnswer = { id: number; done: { arrays: Arrays; light: Float32Array }[] }

/** What a worker does with its share; also the page's own way where there are no workers. */
export function runBake(scene: BakeScene, jobs: BakeJob[]): BakeAnswer['done'] {
  return jobs.map((j) => {
    const arrays = j.max === null ? j.arrays : splitArrays(j.arrays, j.max)
    return { arrays, light: bakeArrays(arrays.position!.data, arrays.normal!.data, scene) }
  })
}

const port = globalThis as unknown as { document?: unknown; onmessage: ((e: MessageEvent<BakeAsk>) => void) | null; postMessage(m: BakeAnswer, transfer: Transferable[]): void }
// only inside a worker (the page and the tests import `runBake` from here)
if (typeof port.document === 'undefined' && 'WorkerGlobalScope' in globalThis)
  port.onmessage = (e) => {
    const done = runBake(e.data.scene, e.data.jobs)
    const buffers = new Set<ArrayBuffer>()
    for (const d of done) {
      buffers.add(d.light.buffer as ArrayBuffer)
      for (const a of Object.values(d.arrays)) buffers.add(a.data.buffer as ArrayBuffer)
    }
    port.postMessage({ id: e.data.id, done }, [...buffers])
  }
