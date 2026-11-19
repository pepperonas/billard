import type { SimEvent } from '../sim/simulate.ts'
import type { World } from '../sim/world.ts'
import type { ShotFacts } from './types.ts'

const CUE = 0

/**
 * Condenses a shot's simulation events into `ShotFacts`. Pure; the result does not depend on
 * the order of `events`, only on their `t` (ties = equal `t`, i.e. the same substep).
 * `before` is the world before the shot; the facts are fully determined by the events, it is
 * accepted so rule code can pass its pre-shot snapshot without changing this signature later.
 */
export function factsFrom(events: SimEvent[], _before: World): ShotFacts {
  // first cue contact: earliest `ball` event involving the cue ball
  let tFirst = Infinity
  for (const e of events)
    if (e.type === 'ball' && (e.a === CUE || e.b === CUE) && e.t < tFirst) tFirst = e.t
  const hasContact = tFirst !== Infinity

  const tie: number[] = []
  if (hasContact)
    for (const e of events)
      if (e.type === 'ball' && e.t === tFirst && (e.a === CUE || e.b === CUE)) {
        const other = e.a === CUE ? e.b : e.a
        if (other !== undefined && !tie.includes(other)) tie.push(other)
      }
  tie.sort((x, y) => x - y)

  const pockets = events.filter((e) => e.type === 'pocket')
  const railBalls = new Set<number>()
  let railAfter = false
  for (const e of events)
    if (e.type === 'cushion') {
      if (e.a !== CUE) railBalls.add(e.a)
      if (hasContact && e.t >= tFirst) railAfter = true
    }

  const potted = pockets
    .filter((e) => e.a !== CUE)
    .map((e) => ({ t: e.t, id: e.a, pocket: e.pocket ?? -1 }))
    .sort((x, y) => x.t - y.t || x.id - y.id)
    .map(({ id, pocket }) => ({ id, pocket }))
  const offTable = [...new Set(events.filter((e) => e.type === 'offTable' && e.a !== CUE).map((e) => e.a))].sort(
    (x, y) => x - y,
  )
  const cueGone = events.some((e) => (e.type === 'pocket' || e.type === 'offTable') && e.a === CUE)
  const cueOffTable = events.some((e) => e.type === 'offTable' && e.a === CUE)
  const cueLandedBeforeContact = events.some((e) => e.type === 'land' && e.a === CUE && e.t < tFirst)

  return {
    firstHit: hasContact ? (tie[0] ?? null) : null,
    firstHitTie: tie,
    railAfterContact: hasContact && (railAfter || pockets.length > 0),
    railBallsOnBreak: railBalls.size,
    potted,
    offTable,
    cueGone,
    cueOffTable,
    cueLandedBeforeContact,
  }
}
