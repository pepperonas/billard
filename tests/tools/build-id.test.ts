import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildId, contentHash } from '../../tools/build-id.ts'

const FORMAT = /^[0-9a-z.-]{1,32}$/

describe('the build version (client and server are built with the same one)', () => {
  it('BILLARD_BUILD wins (the e2e update check labels its builds)', () => {
    expect(buildId({ BILLARD_BUILD: 'e2e-a' })).toBe('e2e-a')
  })
  it('a label the protocol would refuse is an error at build time, not a dead online mode', () => {
    expect(() => buildId({ BILLARD_BUILD: 'E2E A' })).toThrow()
    expect(() => buildId({ BILLARD_BUILD: 'x'.repeat(33) })).toThrow()
  })
  it('otherwise the content hash alone (no git hash: a docs-only commit keeps the version), the same for two builds', () => {
    const a = buildId({})
    expect(a).toMatch(FORMAT)
    expect(a).toMatch(/^[0-9a-f]{8}$/)
    expect(a).toBe(contentHash(process.cwd()))
    expect(buildId({})).toBe(a)
    // the same tree in another place (another commit, no git at all) is the same version
    const root = mkdtempSync(join(tmpdir(), 'build-id-'))
    mkdirSync(join(root, 'shared'))
    writeFileSync(join(root, 'shared/a.ts'), 'one')
    expect(buildId({}, root)).toBe(contentHash(root))
  })
  it('the content hash covers shared/, server/ and client/src/: any change there is another version', () => {
    const root = mkdtempSync(join(tmpdir(), 'build-id-'))
    for (const d of ['shared', 'server', 'client/src/net']) mkdirSync(join(root, d), { recursive: true })
    writeFileSync(join(root, 'shared/a.ts'), 'one')
    writeFileSync(join(root, 'client/src/net/b.ts'), 'two')
    const h = contentHash(root)
    expect(h).toMatch(/^[0-9a-f]{8}$/)
    expect(contentHash(root)).toBe(h)
    writeFileSync(join(root, 'client/src/net/b.ts'), 'three')
    expect(contentHash(root)).not.toBe(h)
    writeFileSync(join(root, 'client/src/net/b.ts'), 'two')
    expect(contentHash(root)).toBe(h)
    writeFileSync(join(root, 'server/c.ts'), '')
    expect(contentHash(root)).not.toBe(h)
    // a file outside the three trees does not count
    const h2 = contentHash(root)
    writeFileSync(join(root, 'README.md'), 'docs')
    expect(contentHash(root)).toBe(h2)
  })
})
