/**
 * The page's URL parameters, checked. Wrong values never throw: they are dropped with a console warning and the page
 * falls back to what it does without them.
 *
 *   table=pool|snooker, view=<fixed screenshot view> (no camera rig), demo=break|jump (jump: pool only),
 *   freeze=<seconds ≥ 0> (stops the playback clock there)
 */
export const VIEWS = ['top', 'angle', 'pocket', 'middle', 'rail', 'rack', 'wide', 'film'] as const
export type View = (typeof VIEWS)[number]
export type Demo = 'break' | 'jump'

export interface PageParams {
  kind: 'pool' | 'snooker'
  view: View | null
  demo: Demo | null
  freezeAt: number | null
}

export function readParams(params: URLSearchParams, warn: (msg: string) => void = console.warn): PageParams {
  const kind = params.get('table') === 'snooker' ? 'snooker' : 'pool'
  const rawView = params.get('view')
  const view = VIEWS.find((v) => v === rawView) ?? null
  if (rawView !== null && view === null) warn(`?view=${rawView}: unknown view (${VIEWS.join(', ')}), using the camera rig`)
  const rawDemo = params.get('demo')
  let demo: Demo | null = rawDemo === 'break' || rawDemo === 'jump' ? rawDemo : null
  if (rawDemo !== null && demo === null) warn(`?demo=${rawDemo}: unknown demo (break, jump), using the sandbox`)
  if (demo === 'jump' && kind !== 'pool') {
    warn('?demo=jump needs the pool table, using the sandbox')
    demo = null
  }
  let freezeAt: number | null = null
  if (params.has('freeze')) {
    const raw = params.get('freeze')!
    const f = raw.trim() === '' ? NaN : Number(raw)
    if (Number.isFinite(f) && f >= 0) freezeAt = f
    else warn(`?freeze=${raw}: not a time in seconds ≥ 0, ignored`)
  }
  return { kind, view, demo, freezeAt }
}
