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

const violations = (src: string, file: string) => {
  const code = stripComments(src)
  const rules = file.includes(`${join('shared', 'sim')}`) ? [...ALL, ...SIM] : ALL
  return rules.filter((r) => r.test(code)).map((r) => `${file}: ${r}`)
}

describe('purity', () => {
  it('shared/ ist frei von Zufall, Zeit, DOM, Three.js; shared/sim ohne Trigonometrie/exp/pow', () => {
    const files = tsFiles(shared)
    expect(files.length).toBeGreaterThan(5)
    const bad = files.flatMap((f) => violations(readFileSync(f, 'utf8'), relative(root, f)))
    expect(bad).toEqual([])
  })

  it('Gegenprobe: die Regeln schlagen an', () => {
    expect(violations('const x = Math.sin(1)', 'shared/sim/x.ts')).toHaveLength(1)
    expect(violations('const x = 2 ** 3', 'shared/sim/x.ts')).toHaveLength(1)
    expect(violations('const x = Math.random()', 'shared/x.ts')).toHaveLength(1)
    expect(violations('new Date()', 'shared/x.ts')).toHaveLength(1)
    expect(violations("import * as T from 'three'", 'shared/x.ts')).toHaveLength(1)
    expect(violations('// Math.sin in a comment\n/** Date */ const a = 1', 'shared/sim/x.ts')).toHaveLength(0)
    expect(violations('const x = Math.sin(1)', 'shared/x.ts')).toHaveLength(0)
  })
})
