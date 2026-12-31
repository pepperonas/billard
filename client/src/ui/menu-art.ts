import type { GameKind } from '../../../shared/game/index.ts'
import type { MenuMode } from './settings.ts'

/** The start menu's drawings: the two games as balls, the opponents and the side doors as line icons. Decoration only. */
const ball = (x: number, y: number, r: number, c: string, o: { n?: number; stripe?: boolean } = {}): string =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${o.stripe ? '#f4efe4' : c}"/>` +
  (o.stripe ? `<path d="M${x - r * 0.94} ${y - r * 0.34}A${r} ${r} 0 0 1 ${x + r * 0.94} ${y - r * 0.34}V${y + r * 0.34}A${r} ${r} 0 0 1 ${x - r * 0.94} ${y + r * 0.34}Z" fill="${c}"/>` : '') +
  (o.n ? `<circle cx="${x}" cy="${y}" r="${r * 0.46}" fill="#f7f3ea"/><text x="${x}" y="${y + r * 0.24}" font-size="${r * 0.68}" font-weight="800" font-family="system-ui,sans-serif" text-anchor="middle" fill="#18130d">${o.n}</text>` : '') +
  `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#ball-shade)"/><ellipse cx="${x - r * 0.36}" cy="${y - r * 0.46}" rx="${r * 0.27}" ry="${r * 0.17}" fill="#fff" opacity=".5" transform="rotate(-32 ${x - r * 0.36} ${y - r * 0.46})"/>`
const SHADE = '<defs><radialGradient id="ball-shade" cx=".38" cy=".32" r=".75"><stop offset=".45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".62"/></radialGradient></defs>'
const picture = (body: string) => `<svg viewBox="0 0 120 64" aria-hidden="true" focusable="false">${SHADE}${body}</svg>`

export const GAME_ART: Record<GameKind, string> = {
  '8ball': picture(ball(33, 36, 18, '#e8b21c', { n: 1 }) + ball(88, 36, 18, '#b3261e', { n: 11, stripe: true }) + ball(60.5, 38, 24, '#161616', { n: 8 })),
  snooker: picture(ball(38, 25, 14, '#b3121b') + ball(24, 48, 14, '#b3121b') + ball(52, 48, 14, '#b3121b') + ball(82, 46, 15, '#e9839c') + ball(105, 49, 13, '#1a1a1a')),
}

const line = (d: string) => `<svg class="mi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`
export const MODE_ICON: Record<MenuMode, string> = {
  // a chess-computer's chip, two crossed cues, a globe, the triangle on its spot
  ai: line('<rect x="6.5" y="6.5" width="11" height="11" rx="2.5"/><path d="M10 11.2v1.6M14 11.2v1.6M9.5 3.5v3M14.5 3.5v3M9.5 17.5v3M14.5 17.5v3M3.5 9.5h3M3.5 14.5h3M17.5 9.5h3M17.5 14.5h3"/>'),
  match: line('<path d="M4 20 19.5 4.5M20 20 4.5 4.5M4 20l2.4-2.4M20 20l-2.4-2.4"/><circle cx="12" cy="4.6" r="1.6"/>'),
  online: line('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.4 3.9 5.2 3.9 8.5s-1.3 6.1-3.9 8.5c-2.6-2.4-3.9-5.2-3.9-8.5s1.3-6.1 3.9-8.5Z"/>'),
  training: line('<path d="M12 3.8 21 19.5H3Z"/><circle cx="12" cy="10.5" r="1.5"/><circle cx="9.7" cy="15" r="1.5"/><circle cx="14.3" cy="15" r="1.5"/>'),
}
export const RAIL_ICON = {
  stats: line('<path d="M4 20h16M6.5 16.5v-4M12 16.5V5M17.5 16.5V9"/>'),
  achievements: line('<path d="M7.5 4h9v5.5a4.5 4.5 0 0 1-9 0ZM7.5 6H4.5c0 3 1.2 4.5 3.3 4.8M16.5 6h3c0 3-1.2 4.5-3.3 4.8M12 14v3.5M8.5 20h7M10 17.5h4"/>'),
  guide: line('<path d="M12 6.5C10 5 7.5 4.5 4 4.5v13c3.5 0 6 .5 8 2 2-1.5 4.5-2 8-2v-13c-3.5 0-6 .5-8 2ZM12 6.5v13"/>'),
  settings: line('<path d="M4 7h9M18 7h2M4 17h2M11 17h9"/><circle cx="15.5" cy="7" r="2.5"/><circle cx="8.5" cy="17" r="2.5"/>'),
  about: line('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 7.8v.1"/>'),
} as const
