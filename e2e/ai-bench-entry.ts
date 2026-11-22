import { aiMove, type AiLevel } from '../shared/ai/index.ts'
import { decide, newGame, play, type Game, type GameKind } from '../shared/game/index.ts'

/**
 * Mid-game position `i` of `kind`: a fresh game (seed 100 + i), then 3–10 level-0 moves
 * (decisions included). The position may be a decision; `null` if the game ended on the way.
 */
export function benchPosition(kind: GameKind, i: number): Game | null {
  const g = newGame(kind, 100 + i, (i & 1) as 0 | 1)
  const moves = 3 + (i % 8)
  for (let k = 0; k < moves; k++) {
    if (g.rules.phase === 'over') return null
    const m = aiMove(g, 0, 50 + i * 13 + k)
    const res = m.kind === 'decide' ? decide(g, m.option) : play(g, m.input)
    if (!res.ok) throw new Error('bench setup: move refused')
  }
  return g.rules.phase === 'over' ? null : g
}

type Row = { ms: number; sims: number; kind: string }

/**
 * Times `aiMove` per level over the first `count` positions of `kind` that are still running
 * (positions built once, each level plays on its own copy). Returns one row list per level.
 */
export function runBench(kind: GameKind, levels: AiLevel[], count: number): Row[][] {
  const pos: { g: Game; i: number }[] = []
  for (let i = 0; pos.length < count && i < 10 * count; i++) {
    const g = benchPosition(kind, i)
    if (g) pos.push({ g, i })
  }
  return levels.map((level) =>
    pos.map(({ g, i }) => {
      const c = structuredClone(g)
      const t = performance.now()
      const m = aiMove(c, level, 7 + i)
      return { ms: performance.now() - t, sims: m.sims, kind: m.kind }
    }),
  )
}

declare const self: { onmessage: ((e: { data: { kind: GameKind; levels: AiLevel[]; count: number } }) => void) | null; postMessage(v: unknown): void }
if (typeof self !== 'undefined' && typeof (self as { importScripts?: unknown }).importScripts === 'function') {
  self.onmessage = (e) => self.postMessage(runBench(e.data.kind, e.data.levels, e.data.count))
}
