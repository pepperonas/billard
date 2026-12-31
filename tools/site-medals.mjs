// Writes the fifteen medals racked up on the landing page as SVG files (the same drawing as in the game) and their
// names in both languages. Usage: node tools/site-medals.mjs   (Node 22+, runs the TypeScript sources directly)
import { mkdirSync, writeFileSync } from 'node:fs'
import { ACHIEVEMENTS } from '../client/src/achievements/defs.ts'
import { medalSvg } from '../client/src/ui/ach-badge.ts'

const RACK = ['firstStroke', 'breakPot3', 'soft10', 'masse5', 'maximum', 'jump5', 'bank10', 'nightOwl', 'combo10', 'draw10', 'streak10', 'breakRun', 'century', 'aiWins10', 'ai3']
const dir = new URL('../site/img/medals/', import.meta.url)
mkdirSync(dir, { recursive: true })
const names = RACK.map((key) => {
  const a = ACHIEVEMENTS.find((x) => x.key === key)
  writeFileSync(new URL(`${key}.svg`, dir), medalSvg(a).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" ') + '\n')
  return { key, de: a.de, en: a.en }
})
writeFileSync(new URL('../site/src/medals.json', import.meta.url), JSON.stringify({ total: ACHIEVEMENTS.length, rack: names }, null, 1) + '\n')
console.log(`${names.length} of ${ACHIEVEMENTS.length} medals`)
