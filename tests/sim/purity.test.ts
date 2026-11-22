import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = join(import.meta.dirname, '../..')
const shared = join(root, 'shared')

const tsFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? tsFiles(p) : p.endsWith('.ts') ? [p] : []
  })

/** Removes block and line comments, so documentation may mention forbidden names. */
const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

const ALL = [/Math\.random/, /\bDate\b/, /\bdocument\b/, /\bwindow\b/, /\bthree\b/i]
const SIM = [/Math\.(sin|cos|tan|asin|acos|atan|atan2|exp|pow|log|hypot|cbrt)\b/, /\*\*/]
/** Allowlist: in shared/sim any Math.<name> other than these fails. */
const SIM_ALLOW = /Math\.(?!(?:sqrt|abs|min|max|ceil|floor|sign)\b)\w+/

/** shared/rules, shared/game and shared/ai: no trig / exp / pow (bit-identical decisions), but Math.round is allowed. */
const RULES = [/Math\.(sin|cos|tan|asin|acos|atan|atan2|exp|pow|log|hypot|cbrt)\b/, /\*\*/]

const violations = (src: string, file: string) => {
  const code = stripComments(src)
  const rules = file.includes(`${join('shared', 'sim')}`)
    ? [...ALL, ...SIM, SIM_ALLOW]
    : file.includes(`${join('shared', 'rules')}`) || file.includes(`${join('shared', 'game')}`) || file.includes(`${join('shared', 'ai')}`)
      ? [...ALL, ...RULES]
      : ALL
  return rules.filter((r) => r.test(code)).map((r) => `${file}: ${r}`)
}

describe('purity', () => {
  it('shared/ ist frei von Zufall, Zeit, DOM, Three.js; shared/rules + shared/game ohne Trigonometrie; shared/sim ohne Trigonometrie/exp/pow', () => {
    const files = tsFiles(shared)
    expect(files.length).toBeGreaterThan(5)
    const bad = files.flatMap((f) => violations(readFileSync(f, 'utf8'), relative(root, f)))
    expect(bad).toEqual([])
  })

  it('shared/net ist erfasst und rein', () => {
    const files = tsFiles(join(shared, 'net'))
    expect(files.length).toBeGreaterThan(0)
    expect(files.flatMap((f) => violations(readFileSync(f, 'utf8'), relative(root, f)))).toEqual([])
    expect(tsFiles(shared)).toEqual(expect.arrayContaining(files))
    expect(violations('const t = Date.now()', 'shared/net/x.ts')).toHaveLength(1)
    expect(violations('const t = Math.random()', 'shared/net/x.ts')).toHaveLength(1)
  })

  it('Gegenprobe: die Regeln schlagen an', () => {
    expect(violations('const x = Math.sin(1)', 'shared/sim/x.ts').length).toBeGreaterThan(0) // trig rule + allowlist
    expect(violations('const x = 2 ** 3', 'shared/sim/x.ts')).toHaveLength(1)
    expect(violations('const x = Math.random()', 'shared/x.ts')).toHaveLength(1)
    expect(violations('new Date()', 'shared/x.ts')).toHaveLength(1)
    expect(violations("import * as T from 'three'", 'shared/x.ts')).toHaveLength(1)
    expect(violations('// Math.sin in a comment\n/** Date */ const a = 1', 'shared/sim/x.ts')).toHaveLength(0)
    expect(violations('const x = Math.sin(1)', 'shared/x.ts')).toHaveLength(0)
    expect(violations('const x = Math.sin(1)', 'shared/rules/x.ts')).toHaveLength(1)
    expect(violations('const x = Math.atan2(1, 2)', 'shared/game/x.ts')).toHaveLength(1)
    expect(violations('const x = 2 ** 3', 'shared/rules/x.ts')).toHaveLength(1)
    expect(violations('const x = Math.random()', 'shared/game/x.ts')).toHaveLength(1)
    expect(violations('const x = Math.sin(1)', 'shared/ai/x.ts')).toHaveLength(1)
    expect(violations('const x = 2 ** 3', 'shared/ai/x.ts')).toHaveLength(1)
    expect(violations('const x = Math.round(1.5)', 'shared/ai/x.ts')).toHaveLength(0)
    expect(violations('new Date()', 'shared/rules/x.ts')).toHaveLength(1)
    expect(violations('const x = Math.round(1.5)', 'shared/rules/x.ts')).toHaveLength(0)
    expect(violations('const x = Math.round(1.5)', 'shared/sim/x.ts')).toHaveLength(1)
    expect(violations('const x = Math.trunc(1.5) + Math.PI', 'shared/sim/x.ts')).toHaveLength(1)
    expect(
      violations('Math.sqrt(1) + Math.abs(1) + Math.min(1) + Math.max(1) + Math.ceil(1) + Math.floor(1) + Math.sign(1)', 'shared/sim/x.ts'),
    ).toHaveLength(0)
  })
})
