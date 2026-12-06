import { ACHIEVEMENTS, type Achievement, type Group } from '../achievements/defs.ts'

/**
 * The achievement medals: one self-contained SVG per achievement, built from a rich emblem (bespoke per achievement or
 * per group), a bevelled metallic tier ring (bronze → silver → gold → platinum along a counter chain; rare feats are
 * „legend“), an enamelled inner disc, optional radiant rays & glints, and a number ribbon for counted goals.
 * Locked medals use brushed pewter with a faint emblem silhouette and a small lock badge.
 * All markup is fixed strings of this module (never user text).
 */
export type Tier = 'bronze' | 'silver' | 'gold' | 'platinum' | 'legend'
export const TIERS: readonly Tier[] = ['bronze', 'silver', 'gold', 'platinum', 'legend']

/** Thematic unlock animation family for each achievement (drives CSS keyframes in toast & post-game showcase). */
export type AnimKind =
  | 'pot'
  | 'break'
  | 'flame'
  | 'curve'
  | 'bank'
  | 'jump'
  | 'feather'
  | 'trophy'
  | 'century'
  | 'target'
  | 'night'
  | 'online'

export const ANIM_KINDS: readonly AnimKind[] = [
  'pot', 'break', 'flame', 'curve', 'bank', 'jump', 'feather', 'trophy', 'century', 'target', 'night', 'online',
]

/** The rarest feats: their own iridescent „legend“ ring whatever their chain says. */
const LEGEND = new Set([
  'maximum', 'breakRun', 'streak10', 'ai3', 'aiClean3', 'aiSnooker3',
  'pots2500', 'strokes2000', 'clean50', 'onlineWins25', 'poolWins100', 'centuries3',
])

/** Tier by the place in its chain (all achievements on the same counter, by goal): first bronze, last the highest. */
export function tierOf(a: Achievement): Tier {
  if (LEGEND.has(a.key)) return 'legend'
  const chain = ACHIEVEMENTS.filter((b) => b.stat === a.stat && !LEGEND.has(b.key)).sort((x, y) => x.goal - y.goal)
  const rank = chain.findIndex((b) => b.key === a.key)
  const n = chain.length
  if (n <= 1 || rank < 0) return 'bronze'
  return (['bronze', 'silver', 'gold', 'platinum'] as const)[Math.min(3, Math.floor((rank * 4) / n))]!
}

/** Metallic palette per tier: rim highlights, midtone, deep edge, enamelled disc tones, glyph tint & ambient glow. */
export const TIER_COLORS: Record<
  Tier,
  { hi: string; mid: string; lo: string; discHi: string; discLo: string; glyph: string; glow: string }
> = {
  bronze: {
    hi: '#f7c598',
    mid: '#c87c44',
    lo: '#6b3714',
    discHi: '#3d281b',
    discLo: '#160e09',
    glyph: '#ffe0c2',
    glow: 'rgba(232, 148, 86, .68)',
  },
  silver: {
    hi: '#ffffff',
    mid: '#b8c3cf',
    lo: '#5d6774',
    discHi: '#28313b',
    discLo: '#101419',
    glyph: '#f2f7fc',
    glow: 'rgba(205, 222, 240, .65)',
  },
  gold: {
    hi: '#fff1b8',
    mid: '#e6b24c',
    lo: '#8c5a10',
    discHi: '#3d2f14',
    discLo: '#171106',
    glyph: '#fff4cf',
    glow: 'rgba(255, 206, 96, .78)',
  },
  platinum: {
    hi: '#ecfeff',
    mid: '#7ed8ec',
    lo: '#2a6b84',
    discHi: '#173642',
    discLo: '#08171d',
    glyph: '#e8fdff',
    glow: 'rgba(126, 226, 255, .82)',
  },
  legend: {
    hi: '#ffb6f2',
    mid: '#b86bff',
    lo: '#4b1fb8',
    discHi: '#321647',
    discLo: '#12071c',
    glyph: '#fff0fd',
    glow: 'rgba(216, 126, 255, .9)',
  },
}

// --- SVG primitive helpers (24 × 24 emblem coordinate space) -----------------------------------------------------------
const P = (d: string, extra = '') => `<path d="${d}" ${extra}/>`
const C = (cx: number, cy: number, r: number, extra = '') => `<circle cx="${cx}" cy="${cy}" r="${r}" ${extra}/>`
const T = (s: string, size = 9, extra = '') =>
  `<text x="12" y="${(12 + size * 0.35).toFixed(2)}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-weight="700" font-size="${size}" stroke="none" ${extra}>${s}</text>`

const EIGHT_BALL =
  C(12, 12, 8.8, 'stroke-width="1.3"') +
  C(12, 12, 4.5, 'fill="#fff" stroke="none"') +
  '<text x="12" y="14.3" text-anchor="middle" font-family="system-ui, sans-serif" font-weight="800" font-size="6.8" fill="#14110e" stroke="none">8</text>' +
  P('M7.5 6.8a6.2 6.2 0 0 1 6-2', 'fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="1.2" stroke-linecap="round"')

const TROPHY_GLYPH =
  P('M7.5 4h9v4.2a4.5 4.5 0 0 1-9 0z', 'stroke="none"') +
  P('M7.5 5.5H5a2.5 2.5 0 0 0 2.5 3.8M16.5 5.5H19a2.5 2.5 0 0 1-2.5 3.8', 'fill="none" stroke-width="1.7" stroke-linecap="round"') +
  P('M10.6 12.6h2.8v3.4h2.8v2.6H7.8V16h2.8z', 'stroke="none"')

const SHIELD_CHECK =
  P('M12 3.2L19 6v5.2c0 4.6-3 7.8-7 9.6-4-1.8-7-5-7-9.6V6z', 'fill-opacity=".22" stroke-width="1.8" stroke-linejoin="round"') +
  P('M8.8 12.2l2.3 2.4 4.4-4.8', 'fill="none" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"')

const CROWN =
  P('M4 17L5.5 8l4.2 3.8L12 6l2.3 5.8L18.5 8 20 17z', 'stroke="none"') +
  P('M4.5 18.8h15', 'fill="none" stroke-width="2" stroke-linecap="round"')

const BREAK_BURST =
  P('M3 12l5.2-1.2M3 12l5.2 1.2', 'fill="none" stroke-width="1.6" stroke-linecap="round"') +
  C(10.8, 12, 2.5, 'stroke="none"') +
  C(15.6, 8.2, 2.3, 'stroke="none"') +
  C(15.6, 15.8, 2.3, 'stroke="none"') +
  C(19.2, 12, 2.1, 'stroke="none" opacity=".85"') +
  P('M13.2 10.2l1.2-1M13.2 13.8l1.2 1', 'fill="none" stroke-width="1.2" stroke-linecap="round" opacity=".6"')

const FLAME =
  P('M12.3 2.8c1.1 4.1 6.2 6.2 6.2 11.2a6.5 6.5 0 0 1-13 0c0-2.7 1.4-4.6 3.2-6 .1 2 1.1 3 2.1 3.4-.2-3.4-.5-6.1 1.5-8.6z', 'stroke="none"') +
  P('M12 19a2.8 2.8 0 0 1-2.8-2.8c0-1.4 1.1-2.4 2.4-3.7.8 1.5 3.2 2.1 3.2 3.7A2.8 2.8 0 0 1 12 19z', 'fill="#000" fill-opacity=".28" stroke="none"')

const BANK_GLYPH =
  P('M2.5 5.2h19', 'fill="none" stroke-width="2.2" stroke-linecap="round"') +
  P('M4.5 18.5L12 7.5l7.5 11', 'fill="none" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"') +
  C(19.5, 18.5, 2.1, 'stroke="none"')

const JUMP_GLYPH =
  P('M3 18.5c3.8-12 14.2-12 18 0', 'fill="none" stroke-width="2" stroke-linecap="round" stroke-dasharray="2.4 2.4"') +
  C(12, 17.5, 2.6, 'fill-opacity=".35" stroke-width="1.4"') +
  C(12, 8.2, 2.8, 'stroke="none"')

const MASSE_GLYPH =
  P('M5 19.5c-.5-7.8 14-3.8 13.8-13.2', 'fill="none" stroke-width="2.3" stroke-linecap="round"') +
  C(18.6, 5.8, 2.6, 'stroke="none"') +
  P('M14.5 5.2l4.2.5-.8 4', 'fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"')

const COMBO_GLYPH =
  C(6.2, 17.2, 2.7, 'fill-opacity=".45" stroke-width="1.4"') +
  C(12.2, 12, 2.9, 'stroke="none"') +
  C(18.2, 6.8, 2.7, 'stroke="none"') +
  P('M8.3 15.3l2-1.8M14.3 10.1l2-1.8', 'fill="none" stroke-width="1.6" stroke-linecap="round"')

const KICK_GLYPH =
  P('M2.5 19h19', 'fill="none" stroke-width="2.1" stroke-linecap="round"') +
  P('M4.5 6.5L12 17l7.5-9.5', 'fill="none" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"') +
  C(19.5, 7.5, 2.3, 'stroke="none"')

const CHIP_GLYPH =
  P('M7.2 7.2h9.6v9.6H7.2z', 'rx="1.5" stroke="none"') +
  P('M10 4v3M14 4v3M10 17v3M14 17v3M4 10h3M4 14h3M17 10h3M17 14h3', 'fill="none" stroke-width="1.6" stroke-linecap="round"') +
  P('M10 10h4v4h-4z', 'fill="#000" fill-opacity=".35" stroke="none"')

const GLOBE_GLYPH =
  C(12, 12, 8.4, 'fill="none" stroke-width="1.9"') +
  P('M3.8 12h16.4M5 8h14M5 16h14M12 3.6c3 2.8 3 14 0 16.8M12 3.6c-3 2.8-3 14 0 16.8', 'fill="none" stroke-width="1.35"')

const TARGET_GLYPH =
  C(12, 12, 8.6, 'fill="none" stroke-width="1.8"') +
  C(12, 12, 5.2, 'fill="none" stroke-width="1.8"') +
  C(12, 12, 2, 'stroke="none"')

const GROUP_GLYPH: Record<Group, string> = {
  // pennant flag on pole
  start: P('M6 21V3.5', 'fill="none" stroke-width="2.1" stroke-linecap="round"') + P('M6 4.2h11.5l-2.6 3.6 2.6 3.6H6z', 'stroke="none"'),
  // billiard ball with shine & number disc
  balls:
    C(12, 12, 8.5, 'stroke-width="1.4"') +
    C(12, 12, 3.6, 'fill="#000" fill-opacity=".42" stroke="none"') +
    P('M7.6 7.4a6 6 0 0 1 5.6-2', 'fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="1.3" stroke-linecap="round"'),
  // triangle rack with balls
  frames:
    P('M12 3.8l9.2 15.6H2.8z', 'fill="none" stroke-width="2" stroke-linejoin="round"') +
    C(12, 11.2, 1.7, 'stroke="none"') +
    C(9.8, 15.4, 1.7, 'stroke="none"') +
    C(14.2, 15.4, 1.7, 'stroke="none"'),
  series: FLAME,
  pool: EIGHT_BALL,
  // snooker pyramid: two reds + dark black
  snooker:
    C(7.8, 15.2, 4.1, 'stroke-width="1.2"') +
    C(16.2, 15.2, 4.1, 'stroke-width="1.2"') +
    C(12, 8.2, 4.1, 'fill="#000" fill-opacity=".5" stroke-width="1.4"'),
  // curving shot arrow
  technique:
    P('M4 18.2C6.8 6.4 15.6 5.2 19 9.2', 'fill="none" stroke-width="2.3" stroke-linecap="round"') +
    P('M15.4 5.4l4.1 3.8-5.2 1.1z', 'stroke="none"'),
  // feather
  touch:
    P('M19.2 4c-7.2 0-12.2 5-12.2 12.2V20l3.2-3.2c6 0 9-5.8 9-12.8z', 'stroke="none"') +
    P('M7 20L15.4 8.8', 'fill="none" stroke="#000" stroke-opacity=".35" stroke-width="1.3" stroke-linecap="round"'),
  computer: CHIP_GLYPH,
  online: GLOBE_GLYPH,
  training: TARGET_GLYPH,
  // hourglass
  endurance:
    P('M6 3.5h12M6 20.5h12M7.2 3.5c0 4.8 4.8 5.8 4.8 8.5s-4.8 3.7-4.8 8.5M16.8 3.5c0 4.8-4.8 5.8-4.8 8.5s4.8 3.7 4.8 8.5', 'fill="none" stroke-width="1.8" stroke-linecap="round"') +
    P('M9.2 18.8c1-2 1.8-2.8 2.8-2.8s1.8.8 2.8 2.8z', 'stroke="none"'),
}

/** Bespoke emblems so distinct achievements look immediately recognizable. */
const KEY_GLYPH: Record<string, string> = {
  // first steps
  firstStroke:
    P('M3.5 19.5L13.2 9.8', 'fill="none" stroke-width="2.4" stroke-linecap="round"') +
    C(16.8, 7.2, 3.6, 'stroke="none"') +
    P('M11.6 7.4l2.2-1.2M18.6 11.4l1.4 1.6', 'fill="none" stroke-width="1.3" stroke-linecap="round" opacity=".7"'),
  firstPot:
    P('M5 17.5a7.5 7.5 0 0 1 14 0', 'fill="none" stroke-width="2" stroke-linecap="round" opacity=".55"') +
    C(12, 13.5, 4.6, 'stroke="none"') +
    P('M12 4.5v3.5M9.8 6.5L12 8.8l2.2-2.3', 'fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"'),
  firstWin: TROPHY_GLYPH,
  wins5: TROPHY_GLYPH,
  wins10: TROPHY_GLYPH,
  wins25: TROPHY_GLYPH,
  wins50: CROWN,
  firstPoolWin: EIGHT_BALL,
  firstSnookerWin: GROUP_GLYPH.snooker,
  firstTraining: TARGET_GLYPH,
  firstReplay:
    P('M5.2 12a6.8 6.8 0 1 0 2-4.8', 'fill="none" stroke-width="2.3" stroke-linecap="round"') +
    P('M3.5 4.5l4.2 1-1.1 4.1z', 'stroke="none"'),
  allCameras:
    P('M4 8.2h4l1.5-2.2h5L16 8.2h4v10.6H4z', 'stroke="none"') +
    C(12, 13.5, 3.3, 'fill="#000" fill-opacity=".45" stroke="none"') +
    C(12, 13.5, 1.3, 'stroke="none"'),
  firstOnline: GLOBE_GLYPH,

  // multi pots
  multi2:
    C(8.6, 13.5, 4.6, 'stroke-width="1.3"') +
    C(15.4, 10.5, 4.6, 'stroke-width="1.3"') +
    C(8.6, 13.5, 1.6, 'fill="#000" fill-opacity=".35" stroke="none"') +
    C(15.4, 10.5, 1.6, 'fill="#000" fill-opacity=".35" stroke="none"'),
  multi3:
    C(12, 7.6, 3.8, 'stroke-width="1.2"') +
    C(7.4, 15.4, 3.8, 'stroke-width="1.2"') +
    C(16.6, 15.4, 3.8, 'stroke-width="1.2"'),

  // series
  clean10: SHIELD_CHECK,
  clean25: SHIELD_CHECK,
  clean50: SHIELD_CHECK,
  days3:
    P('M5 6.5h14v13H5z', 'fill="none" stroke-width="1.9" stroke-linejoin="round"') +
    P('M5 10.5h14M8.5 4.2v3.6M15.5 4.2v3.6', 'fill="none" stroke-width="1.8" stroke-linecap="round"') +
    C(12, 15, 1.8, 'stroke="none"'),
  days7:
    P('M5 6.5h14v13H5z', 'fill="none" stroke-width="1.9" stroke-linejoin="round"') +
    P('M5 10.5h14M8.5 4.2v3.6M15.5 4.2v3.6', 'fill="none" stroke-width="1.8" stroke-linecap="round"') +
    P('M9.2 15l2 2 3.8-4', 'fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"'),

  // 8-ball
  breakPot: BREAK_BURST,
  breakPot2: BREAK_BURST,
  breakPot3: BREAK_BURST,
  breakRun: CROWN,
  clearance: CROWN,
  clearance5: CROWN,
  visit3: COMBO_GLYPH,
  visit5: COMBO_GLYPH,
  pubWin:
    P('M6 6h9v11a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2z', 'stroke="none"') +
    P('M15 8.5h2.4a1.8 1.8 0 0 1 0 3.6H15', 'fill="none" stroke-width="1.8"') +
    P('M6 5.5c1-1.6 3-1.6 4-.5 1.2-1.4 3.8-1.2 4.8.5', 'fill="none" stroke-width="1.8" stroke-linecap="round"'),

  // snooker
  maximum: T('147', 8.4),
  century: T('100', 8.4),
  centuries3: T('100', 8.4),
  break10: T('10', 9.2),
  break20: T('20', 9.2),
  break30: T('30', 9.2),
  break50: T('50', 9.2),
  break75: T('75', 9.2),
  bigWin: CROWN,
  blacks50:
    C(12, 12, 8.4, 'fill="#000" fill-opacity=".6" stroke-width="1.8"') +
    P('M8 7.5a5.5 5.5 0 0 1 5.5-2', 'fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="1.4" stroke-linecap="round"'),

  // technique
  bank: BANK_GLYPH,
  bank10: BANK_GLYPH,
  bank50: BANK_GLYPH,
  combo: COMBO_GLYPH,
  combo10: COMBO_GLYPH,
  kick: KICK_GLYPH,
  kick10: KICK_GLYPH,
  jump: JUMP_GLYPH,
  jump5: JUMP_GLYPH,
  masse: MASSE_GLYPH,
  masse5: MASSE_GLYPH,
  draw10:
    C(12, 10.5, 5.2, 'stroke-width="1.5"') +
    P('M18 16.5H6.5M9.5 13.8L6.2 16.5l3.3 2.7', 'fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'),
  follow10:
    C(12, 10.5, 5.2, 'stroke-width="1.5"') +
    P('M6 16.5h11.5M14.5 13.8l3.3 2.7-3.3 2.7', 'fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'),
  long10:
    C(12, 12, 6.2, 'fill="none" stroke-width="1.8"') +
    P('M12 2.8v4M12 17.2v4M2.8 12h4M17.2 12h4', 'fill="none" stroke-width="1.8" stroke-linecap="round"') +
    C(12, 12, 1.8, 'stroke="none"'),

  // touch
  power10: P('M13.2 2.4L5.2 13.6h5.6l-1 8 8.4-11.6h-5.6z', 'stroke="none"'),
  noFoulWin: SHIELD_CHECK,
  noFoulWin10: SHIELD_CHECK,

  // computer
  ai3: CROWN,
  aiClean3: SHIELD_CHECK,
  aiSnooker3: CROWN,

  // online
  rematch:
    P('M4.8 9.2A7.5 7.5 0 0 1 18.4 7.6M19.2 14.8A7.5 7.5 0 0 1 5.6 16.4', 'fill="none" stroke-width="2" stroke-linecap="round"') +
    P('M18.8 4.4v3.8h-3.8M5.2 19.6v-3.8h3.8', 'fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'),

  // endurance
  nightOwl:
    P('M15 3.2a8.8 8.8 0 1 0 5.8 12.8A6.8 6.8 0 0 1 15 3.2z', 'stroke="none"') +
    P('M17.8 5.2l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z', 'stroke="none"'),
}

export const glyphOf = (a: Achievement): string => KEY_GLYPH[a.key] ?? GROUP_GLYPH[a.group]

/** Maps every achievement to its thematic unlock animation. */
const KEY_ANIM: Record<string, AnimKind> = {
  firstStroke: 'online',
  firstPot: 'pot',
  firstFrame: 'trophy',
  firstWin: 'trophy',
  firstPoolWin: 'trophy',
  firstSnookerWin: 'trophy',
  firstTraining: 'target',
  firstReplay: 'online',
  allCameras: 'online',
  firstOnline: 'online',
  multi2: 'break',
  multi3: 'break',
  clean10: 'feather',
  clean25: 'feather',
  clean50: 'feather',
  days3: 'night',
  days7: 'night',
  breakPot: 'break',
  breakPot2: 'break',
  breakPot3: 'break',
  breakRun: 'break',
  clearance: 'trophy',
  clearance5: 'trophy',
  visit3: 'flame',
  visit5: 'flame',
  eightWins10: 'trophy',
  pubWin: 'trophy',
  break10: 'century',
  break20: 'century',
  break30: 'century',
  break50: 'century',
  break75: 'century',
  century: 'century',
  centuries3: 'century',
  maximum: 'century',
  reds100: 'pot',
  colours100: 'pot',
  blacks50: 'pot',
  bigWin: 'trophy',
  bank: 'bank',
  bank10: 'bank',
  bank50: 'bank',
  kick: 'bank',
  kick10: 'bank',
  jump: 'jump',
  jump5: 'jump',
  masse: 'curve',
  masse5: 'curve',
  combo: 'curve',
  combo10: 'curve',
  draw10: 'curve',
  follow10: 'curve',
  long10: 'target',
  soft10: 'feather',
  power10: 'break',
  noFoulWin: 'feather',
  noFoulWin10: 'feather',
  aiClean3: 'feather',
  nightOwl: 'night',
}

const GROUP_ANIM: Record<Group, AnimKind> = {
  start: 'trophy',
  balls: 'pot',
  frames: 'trophy',
  series: 'flame',
  pool: 'trophy',
  snooker: 'century',
  technique: 'curve',
  touch: 'feather',
  computer: 'trophy',
  online: 'online',
  training: 'target',
  endurance: 'night',
}

export const animOf = (a: Achievement): AnimKind => KEY_ANIM[a.key] ?? GROUP_ANIM[a.group]

/** The goal on the ribbon: 10, 250, 1K, 2,5K; none for one-off achievements and those whose emblem is the number. */
export function ribbonOf(a: Achievement): string | null {
  if (
    a.goal <= 1 ||
    a.key === 'maximum' ||
    a.key === 'century' ||
    a.key === 'centuries3' ||
    a.key === 'allCameras' ||
    a.key.startsWith('break') && a.group === 'snooker'
  )
    return null
  if (a.goal >= 1000) return `${String(a.goal / 1000).replace('.', ',')}K`
  return String(a.goal)
}

let svgSeq = 0

function defs(tier: Tier, id: string): string {
  const c = TIER_COLORS[tier]
  return (
    `<linearGradient id="ar-${id}" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="${c.hi}"/><stop offset=".38" stop-color="${c.mid}"/><stop offset=".72" stop-color="${c.lo}"/><stop offset="1" stop-color="${c.hi}"/>` +
    '</linearGradient>' +
    `<radialGradient id="ad-${id}" cx=".34" cy=".28" r=".86">` +
    `<stop offset="0" stop-color="${c.discHi}"/><stop offset=".68" stop-color="${c.discLo}"/><stop offset="1" stop-color="#090706"/>` +
    '</radialGradient>'
  )
}

function lockedDefs(id: string): string {
  return (
    `<linearGradient id="ar-${id}" x1="0" y1="0" x2="1" y2="1">` +
    '<stop offset="0" stop-color="#6e6962"/><stop offset=".5" stop-color="#2c2824"/><stop offset="1" stop-color="#58534d"/>' +
    '</linearGradient>'
  )
}

const LOCK =
  '<g transform="translate(41 41)">' +
  '<circle cx="8" cy="8" r="8.6" fill="#181512" stroke="#6d675f" stroke-width="1.4"/>' +
  '<path d="M5.2 8V6.6a2.8 2.8 0 0 1 5.6 0V8" fill="none" stroke="#c0b8ac" stroke-width="1.5" stroke-linecap="round"/>' +
  '<rect x="4.2" y="8" width="7.6" height="5.6" rx="1.3" fill="#c0b8ac"/>' +
  '</g>'

const GLINTS = (color: string) =>
  `<g class="ach-glints" fill="${color}">` +
  '<path d="M12 12l1.1 2.5L15.6 15.6l-2.5 1.1L12 19.2l-1.1-2.5-2.5-1.1 2.5-1.1z" opacity=".9"/>' +
  '<path d="M52 13l.8 1.8 1.8.8-1.8.8-.8 1.8-.8-1.8-1.8-.8 1.8-.8z" opacity=".78"/>' +
  '</g>'

/**
 * The medal's SVG (64 × 64 viewBox). Each instance gets unique gradient IDs so removing a toast or dialog never breaks
 * other medals on the page. `locked`: brushed pewter with a faint emblem silhouette and a small lock badge.
 */
export function medalSvg(a: Achievement, o: { locked?: boolean } = {}): string {
  const tier = tierOf(a)
  const locked = !!o.locked
  const c = TIER_COLORS[tier]
  const id = `${locked ? 'l' : tier[0]}${++svgSeq}`
  const glyphColor = locked ? '#666058' : c.glyph

  const rays =
    !locked && (tier === 'gold' || tier === 'platinum' || tier === 'legend')
      ? `<g class="ach-rays" opacity="${tier === 'legend' ? '.65' : '.52'}">${Array.from({ length: 12 }, (_, i) => {
          const a0 = (i * Math.PI) / 6 - 0.12
          const a1 = (i * Math.PI) / 6 + 0.12
          return `<path d="M32 32L${(32 + 31 * Math.cos(a0)).toFixed(1)} ${(32 + 31 * Math.sin(a0)).toFixed(1)}L${(32 + 31 * Math.cos(a1)).toFixed(1)} ${(32 + 31 * Math.sin(a1)).toFixed(1)}z" fill="${c.hi}" fill-opacity=".34"/>`
        }).join('')}</g>`
      : ''

  const glints = !locked && (tier === 'platinum' || tier === 'legend') ? GLINTS(c.hi) : ''

  const rib = ribbonOf(a)
  const ribbon = rib
    ? `<g class="ach-ribbon"><path d="M17 47.5h30l-2.8 4.8 2.8 4.7H17l2.8-4.7z" fill="${locked ? '#322e29' : c.lo}" stroke="${locked ? '#5c564f' : c.hi}" stroke-width="1"/>` +
      `<text x="32" y="54.7" text-anchor="middle" font-family="system-ui, sans-serif" font-weight="800" font-size="7.6" fill="${locked ? '#9a9389' : '#fff'}">${rib}</text></g>`
    : ''

  return (
    `<svg class="ach-medal tier-${locked ? 'locked' : tier}" viewBox="0 0 64 64" aria-hidden="true">` +
    `<defs>${locked ? lockedDefs(id) : defs(tier, id)}</defs>` +
    rays +
    `<circle cx="32" cy="32" r="25.2" fill="url(#ar-${id})"/>` +
    `<circle cx="32" cy="32" r="24.6" fill="none" stroke="${locked ? '#8a837a' : c.hi}" stroke-opacity="${locked ? '.22' : '.55'}" stroke-width=".9"/>` +
    `<circle cx="32" cy="32" r="21.4" fill="${locked ? '#191714' : `url(#ad-${id})`}" stroke="#000" stroke-opacity=".55" stroke-width="1.2"/>` +
    `<circle cx="32" cy="32" r="18.8" fill="none" stroke="${locked ? '#3b3630' : c.hi}" stroke-opacity="${locked ? '.5' : '.38'}" stroke-width=".85" stroke-dasharray="${tier === 'legend' || tier === 'platinum' ? '2 1.8' : '1.4 2.1'}"/>` +
    `<g class="ach-glyph" transform="translate(20 20)" fill="${glyphColor}" stroke="${glyphColor}" stroke-width="1.9" ${locked ? 'opacity=".48"' : ''}>${glyphOf(a)}</g>` +
    `<path class="ach-gloss" d="M14.5 25.5a18.5 18.5 0 0 1 29.5-11.5" fill="none" stroke="#fff" stroke-opacity="${locked ? '.06' : '.3'}" stroke-width="2.8" stroke-linecap="round"/>` +
    glints +
    ribbon +
    (locked ? LOCK : '') +
    '</svg>'
  )
}
