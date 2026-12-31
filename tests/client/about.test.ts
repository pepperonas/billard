import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseChangelog, plain } from '../../client/src/ui/changelog.ts'
import { ABOUT, ABOUT_CHIPS, RELEASES } from '../../client/src/ui/about.ts'
import { menuExtras } from '../../client/src/ui/menu.ts'
import { fillGlyphs, GUIDE } from '../../client/src/ui/guide.ts'
import { padLabels } from '../../client/src/ui/hint.ts'
import { SHOT_MS } from '../../server/rooms.ts'
import { setLang, t, type Key } from '../../client/src/i18n.ts'

const ROOT = join(__dirname, '../..')
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8')
const SEMVER = /^\d+\.\d+\.\d+$/

describe('changelog parser', () => {
  const md = [
    '# Changelog',
    'Intro text with - a dash.',
    '## [Unreleased]',
    '- not a release',
    '## [2.1.0] - 2026-12-01',
    '### Added',
    '- **Bold** and `code` and [a link](https://x.y)',
    '  continued on the next line',
    '- second',
    '### Fixed',
    '* star item',
    '## 2.0.0 - 2026-11-30',
    '- item without a section',
    '## [1.0.0]',
    '### Changed',
    '- old',
  ].join('\n')
  const r = parseChangelog(md)
  it('releases in file order, Unreleased and the preamble skipped', () => {
    expect(r.map((x) => [x.version, x.date])).toEqual([['2.1.0', '2026-12-01'], ['2.0.0', '2026-11-30'], ['1.0.0', '']])
  })
  it('sections with their items; inline markdown as plain text; an indented line continues its item', () => {
    expect(r[0]!.sections).toEqual([
      { title: 'Added', items: ['Bold and code and a link continued on the next line', 'second'] },
      { title: 'Fixed', items: ['star item'] },
    ])
    expect(r[1]!.sections).toEqual([{ title: '', items: ['item without a section'] }])
    expect(r[2]!.sections).toEqual([{ title: 'Changed', items: ['old'] }])
  })
  it('plain() strips bold, code and links only', () => {
    expect(plain(' a **b** `c` [d](e) ')).toBe('a b c d')
  })
  it('CRLF line ends parse the same', () => {
    expect(parseChangelog(md.replace(/\n/g, '\r\n'))).toEqual(r)
  })
})

describe('version and CHANGELOG.md', () => {
  const pkg = JSON.parse(read('package.json')) as { version: string }
  const rel = parseChangelog(read('CHANGELOG.md'))
  it('package.json is semver and equals the newest CHANGELOG release', () => {
    expect(pkg.version).toMatch(SEMVER)
    expect(rel[0]?.version).toBe(pkg.version)
  })
  it('every release has a date, versions strictly descending, dates never rising', () => {
    const n = (v: string) => v.split('.').map(Number).reduce((a, b) => a * 1000 + b, 0)
    for (let i = 0; i < rel.length; i++) {
      expect(rel[i]!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(rel[i]!.sections.length).toBeGreaterThan(0)
      if (i) {
        expect(n(rel[i - 1]!.version)).toBeGreaterThan(n(rel[i]!.version))
        expect(rel[i - 1]!.date >= rel[i]!.date).toBe(true)
      }
    }
  })
  it('the bundled changelog (about.ts, ?raw) is the file', () => {
    expect(RELEASES).toEqual(rel)
  })
  it('the README version badge names the package version and links the changelog', () => {
    const readme = read('README.md')
    const m = /img\.shields\.io\/badge\/Version-(\d+\.\d+\.\d+)-/.exec(readme)
    expect(m?.[1]).toBe(pkg.version)
    expect(readme).toMatch(/href="CHANGELOG\.md"><img alt="Version /)
  })
})

describe('start menu: guide and about', () => {
  const f = () => {}
  it('the doors under the choices, about last; none without their actions (debug &noguide=1)', () => {
    expect(menuExtras({ about: f, settings: f, guide: f, achievements: f, stats: f }).map((x) => x.id)).toEqual(['menu-stats', 'menu-achievements', 'menu-guide', 'menu-settings', 'menu-about'])
    expect(menuExtras({ guide: f, about: f }).map((x) => [x.id, x.key])).toEqual([['menu-guide', 'menu.guide'], ['menu-about', 'menu.about']])
    expect(menuExtras({})).toEqual([])
  })
})

describe('about links', () => {
  it('source, changelog (in-app), privacy, imprint (both pages of this site); external ones open in a new tab', () => {
    expect(ABOUT_CHIPS.map((c) => [c.id, c.href, c.external])).toEqual([
      ['about-source', 'https://github.com/pepperonas/billard', true],
      ['about-changelog', null, false],
      ['about-privacy', './datenschutz.html', false],
      ['about-imprint', './impressum.html', false],
    ])
    expect(ABOUT.website).toBe('https://celox.io')
    expect(ABOUT.donate).toBe('https://www.paypal.com/donate/?business=martin.pfeffer@celox.io&currency_code=EUR&item_name=Billard')
  })
})

describe('guide content', () => {
  const ids = (l: 'de' | 'en') => GUIDE[l].map((s) => s.id)
  it('the seven sections in the agreed order, the same in both languages', () => {
    expect(ids('de')).toEqual(['about', 'stroke', 'camera', 'eight', 'snooker', 'modes', 'tips'])
    expect(ids('en')).toEqual(ids('de'))
    for (let i = 0; i < GUIDE.de.length; i++) expect(GUIDE.en[i]!.blocks.map((b) => ('p' in b ? 'p' : `ul${b.ul.length}`))).toEqual(GUIDE.de[i]!.blocks.map((b) => ('p' in b ? 'p' : `ul${b.ul.length}`)))
  })
  it('every placeholder is a pad glyph, filled for both vendors', () => {
    const text = [...GUIDE.de, ...GUIDE.en].flatMap((s) => s.blocks.flatMap((b) => ('p' in b ? [b.p] : b.ul)))
    for (const v of ['xbox', 'playstation'] as const) for (const s of text) expect(fillGlyphs(s, v)).not.toMatch(/\{\w+\}/)
    expect(fillGlyphs('{a} {ls}', 'playstation')).toBe(`${padLabels('playstation').a} ${padLabels('playstation').ls}`)
  })
  it('facts that must match the game: snooker values, foul minimum, the shot clock, the four strengths', () => {
    const all = (l: 'de' | 'en') => JSON.stringify(GUIDE[l])
    expect(all('de')).toContain('Rot 1, Gelb 2, Grün 3, Braun 4, Blau 5, Rosa 6, Schwarz 7')
    expect(all('en')).toContain('red 1, yellow 2, green 3, brown 4, blue 5, pink 6, black 7')
    expect(all('de')).toContain('mindestens 4')
    expect(all('de')).toContain(`${SHOT_MS / 1000} Sekunden`)
    expect(all('en')).toContain(`${SHOT_MS / 1000} seconds`)
    expect(all('de')).toContain('mindestens vier Kugeln eine Bande')
    // the strength names as the start menu shows them
    for (const l of ['de', 'en'] as const) {
      setLang(l)
      for (const k of ['ai.level0', 'ai.level1', 'ai.level2', 'ai.level3'] as Key[]) expect(all(l)).toContain(t(k))
    }
    setLang('de')
  })
})
