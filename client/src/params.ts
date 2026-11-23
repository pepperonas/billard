import { CODE_ALPHABET, CODE_LENGTH } from '../../shared/net/index.ts'
/**
 * The page's URL parameters, checked. Wrong values never throw: they are dropped with a console warning and the page
 * falls back to what it does without them.
 *
 *   table=pool|snooker, view=<fixed screenshot view> (no camera rig), demo=break|jump (jump: pool only),
 *   freeze=<seconds ≥ 0> (stops the playback clock there),
 *   guides=off|line|ghost (aim guides, default from the settings — ghost; key G cycles),
 *   ai=0|1|2|3 (player 1 is the computer at that level; the shortcut for direct starts and scripts — the start menu offers „Gegen Computer“)
 *   online=create (a room for `table`) | online=join&room=<CODE> (the duel over the server without the menu — scripts
 *   and checks; a room kept in this tab's sessionStorage is resumed instead)
 *   room=<CODE> (the link a player sends to the other): the start menu opens on „Online → Beitreten“ with the code
 *   Without `table` (and without a fixed view or a demo) the page opens with the start menu; with it the game of that
 *   table starts at once (two players, default names) — the old links and every script keep working (`direct`).
 */
export const VIEWS = ['top', 'angle', 'pocket', 'middle', 'rail', 'rack', 'wide', 'film', 'og'] as const
export type View = (typeof VIEWS)[number]
export type Demo = 'break' | 'jump'
/** The aim guide level: off, the cue ball's line, or the line with the ghost ball and the after-hit directions. */
export const GUIDE_LEVELS = ['off', 'line', 'ghost'] as const
export type GuideLevel = (typeof GUIDE_LEVELS)[number]

export interface PageParams {
  kind: 'pool' | 'snooker'
  view: View | null
  demo: Demo | null
  freezeAt: number | null
  guides: GuideLevel
  /** `?guides=` was given (it overrides the saved setting for this visit). */
  guidesGiven: boolean
  /** `?table=` (or a fixed view / a demo) was given: no start menu, the game starts at once. */
  direct: boolean
  /** `&ai=0…3`: player 1 is the computer at that level (match only). */
  ai: 0 | 1 | 2 | 3 | null
  /** `&online=create` / `&online=join&room=<CODE>`: the online duel (no start menu). */
  online: { intent: 'create' } | { intent: 'join'; code: string } | null
  /** `?room=<CODE>` alone (the link a player sends): the start menu opens on „Online → Beitreten“ with that code. */
  room: string | null
}

const isCode = (code: string) => code.length === CODE_LENGTH && Array.from(code).every((c) => CODE_ALPHABET.includes(c))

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
  const rawGuides = params.get('guides')
  const guides = GUIDE_LEVELS.find((g) => g === rawGuides) ?? 'ghost'
  if (rawGuides !== null && guides === 'ghost' && rawGuides !== 'ghost') warn(`?guides=${rawGuides}: unknown level (${GUIDE_LEVELS.join(', ')}), using ghost`)
  const rawOnline = params.get('online')
  let online: PageParams['online'] = null
  if (rawOnline === 'create') online = { intent: 'create' }
  else if (rawOnline === 'join') {
    const code = (params.get('room') ?? '').trim().toUpperCase()
    if (isCode(code)) online = { intent: 'join', code }
    else warn(`?room=${params.get('room') ?? ''}: not a room code, no online game`)
  } else if (rawOnline !== null) warn(`?online=${rawOnline}: unknown (create, join), no online game`)
  let room: string | null = null
  if (rawOnline === null && params.has('room')) {
    const code = params.get('room')!.trim().toUpperCase()
    if (isCode(code)) room = code
    else warn(`?room=${params.get('room')}: not a room code, the start menu opens as usual`)
  }
  const direct = params.has('table') || view !== null || demo !== null || online !== null
  const rawAi = params.get('ai')
  const ai = rawAi === '0' || rawAi === '1' || rawAi === '2' || rawAi === '3' ? (Number(rawAi) as 0 | 1 | 2 | 3) : null
  if (rawAi !== null && ai === null) warn(`?ai=${rawAi}: unknown level (0, 1, 2, 3), two players`)
  return { kind, view, demo, freezeAt, guides, guidesGiven: rawGuides !== null && guides === rawGuides, direct, ai, online, room }
}
