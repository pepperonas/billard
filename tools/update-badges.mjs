#!/usr/bin/env node
// Rewrites the generated badge block in README.md from real counts — never type these numbers by hand.
//
//   node tools/update-badges.mjs           # rewrite the block between the markers in README.md
//   node tools/update-badges.mjs --check   # exit 1 if the block is stale (tests/tools/readme-badges.test.ts runs this)
//
// Counted statically, so the check is fast and needs no browser and no test run:
//   tests      call sites of it(…) / test(…) (also it.each, it.skipIf …) in tests/**/*.test.ts. A vitest run reports
//              more, because it.each and loops expand into several tests; a call site is the stable number.
//   code       non-blank lines of .ts/.js/.mjs/.css/.html under client/, shared/, server/
//   testCode   non-blank lines of .ts/.js/.mjs under tests/ and e2e/
//   e2e        call sites of `await check(` in e2e/run.mjs (loops run some of them for both tables or two window sizes)
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const START = '<!-- badges:start — erzeugt von tools/update-badges.mjs, nicht von Hand ändern -->'
export const END = '<!-- badges:end -->'

const SKIP = new Set(['node_modules', 'dist', 'dist-server', 'dist-sim', 'dist-ai'])

function files(dir, exts) {
  const out = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name) || e.name.startsWith('.')) continue
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...files(p, exts))
    else if (exts.includes(extname(e.name))) out.push(p)
  }
  return out.sort()
}

const nonBlank = (list) => list.reduce((n, f) => n + readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).length, 0)

const TEST_CALL = /(?<![\w.$])(?:it|test)(?:\.(?:each|skip|only|skipIf|runIf|concurrent|todo))?\(/g

export function counts(root = ROOT) {
  const tests = files(join(root, 'tests'), ['.ts']).filter((f) => f.endsWith('.test.ts'))
  const code = ['client', 'shared', 'server'].flatMap((d) => files(join(root, d), ['.ts', '.js', '.mjs', '.css', '.html']))
  const testCode = ['tests', 'e2e'].flatMap((d) => files(join(root, d), ['.ts', '.js', '.mjs']))
  return {
    tests: tests.reduce((n, f) => n + (readFileSync(f, 'utf8').match(TEST_CALL)?.length ?? 0), 0),
    code: nonBlank(code),
    testCode: nonBlank(testCode),
    e2e: readFileSync(join(root, 'e2e/run.mjs'), 'utf8').match(/await check\(/g)?.length ?? 0,
  }
}

/** 950 → "950", 12345 → "12,3k" (German decimal comma). */
export const k = (n) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(1).replace('.', ',')}k`)

/** shields.io static badge path segment: "-" → "--", "_" → "__", the rest URL-encoded. */
const seg = (s) => encodeURIComponent(s.replaceAll('-', '--').replaceAll('_', '__'))
const badge = (label, msg, color, logo, link) =>
  `[![${label}: ${msg}](https://img.shields.io/badge/${seg(label)}-${seg(msg)}-${color}?style=for-the-badge&logo=${logo}&logoColor=white)](${link})`

export function block(c) {
  return [
    START,
    badge('Unit-Tests', String(c.tests), '2E9E5B', 'vitest', 'tests'),
    badge('Codezeilen', k(c.code), '3178C6', 'typescript', 'client'),
    badge('Testcode', k(c.testCode), '7F52FF', 'vitest', 'tests'),
    badge('e2e-Prüfstellen', String(c.e2e), '2EAD33', 'playwright', 'e2e/run.mjs'),
    END,
  ].join('\n')
}

/** README text with the block between the markers replaced; throws when the markers are missing. */
export function rewrite(text, c) {
  const a = text.indexOf(START)
  const b = text.indexOf(END)
  if (a < 0 || b < a) throw new Error('README.md: badge markers not found')
  return text.slice(0, a) + block(c) + text.slice(b + END.length)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const path = join(ROOT, 'README.md')
  const text = readFileSync(path, 'utf8')
  const c = counts()
  const next = rewrite(text, c)
  if (process.argv.includes('--check')) {
    if (next !== text) {
      console.error('README.md: badge block is stale — run `node tools/update-badges.mjs`')
      process.exit(1)
    }
    console.log(`badges current: ${JSON.stringify(c)}`)
  } else {
    if (next !== text) writeFileSync(path, next)
    console.log(`badges: ${JSON.stringify(c)}`)
  }
}
