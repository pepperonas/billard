import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

// deploy/prune-assets.sh runs on the VPS after the bundles were copied (without --delete): it keeps the files of this
// release and of the previous one, so a tab or a browser without a service worker that is one deploy behind still loads
// its chunks, and removes everything older. Run here against temporary directories.
const SCRIPT = new URL('../../deploy/prune-assets.sh', import.meta.url).pathname
const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function site(files: string[], lists: { current?: string[]; previous?: string[]; next?: string[] }): string {
  const d = mkdtempSync(join(tmpdir(), 'pool-prune-'))
  dirs.push(d)
  for (const f of files) {
    mkdirSync(dirname(join(d, 'dist/assets', f)), { recursive: true })
    writeFileSync(join(d, 'dist/assets', f), f)
  }
  const put = (name: string, l?: string[]) => l && writeFileSync(join(d, name), l.map((x) => x + '\n').join(''))
  put('assets.current', lists.current)
  put('assets.previous', lists.previous)
  put('assets.new', lists.next)
  return d
}
const run = (d: string) => spawnSync('bash', [SCRIPT, d], { encoding: 'utf8' })
const has = (d: string, f: string) => existsSync(join(d, 'dist/assets', f))
const list = (d: string, name: string) => (existsSync(join(d, name)) ? readFileSync(join(d, name), 'utf8').split('\n').filter(Boolean) : null)

describe('deploy: prune-assets.sh', () => {
  it('first deploy: keeps this release, removes what no list names, rotates new into current', () => {
    const d = site(['index-AAAAAAAA.js', 'stray-ZZZZZZZZ.js'], { next: ['index-AAAAAAAA.js'] })
    expect(run(d).status).toBe(0)
    expect(has(d, 'index-AAAAAAAA.js')).toBe(true)
    expect(has(d, 'stray-ZZZZZZZZ.js')).toBe(false)
    expect(list(d, 'assets.current')).toEqual(['index-AAAAAAAA.js'])
    expect(list(d, 'assets.new')).toBeNull()
  })

  it('next deploy: the previous release stays, the one before goes; lists rotate', () => {
    const d = site(['old-00000000.js', 'index-AAAAAAAA.js', 'index-BBBBBBBB.js', 'env/warm-512.hdr'], {
      previous: ['old-00000000.js'],
      current: ['index-AAAAAAAA.js', 'env/warm-512.hdr'],
      next: ['index-BBBBBBBB.js', 'env/warm-512.hdr'],
    })
    const r = run(d)
    expect(r.status, r.stderr).toBe(0)
    expect(has(d, 'index-BBBBBBBB.js')).toBe(true)
    expect(has(d, 'index-AAAAAAAA.js')).toBe(true)
    expect(has(d, 'env/warm-512.hdr')).toBe(true)
    expect(has(d, 'old-00000000.js')).toBe(false)
    expect(list(d, 'assets.previous')).toEqual(['env/warm-512.hdr', 'index-AAAAAAAA.js'])
    expect(list(d, 'assets.current')).toEqual(['env/warm-512.hdr', 'index-BBBBBBBB.js'])
  })

  it('the same release deployed twice does not lose the previous one', () => {
    const d = site(['index-AAAAAAAA.js', 'index-BBBBBBBB.js'], { previous: ['index-AAAAAAAA.js'], current: ['index-BBBBBBBB.js'], next: ['index-BBBBBBBB.js'] })
    expect(run(d).status).toBe(0)
    expect(has(d, 'index-AAAAAAAA.js')).toBe(true)
    expect(list(d, 'assets.previous')).toEqual(['index-AAAAAAAA.js'])
  })

  it('removes empty directories and handles names with spaces', () => {
    const d = site(['gone/a b-11111111.png', 'keep me-22222222.js'], { next: ['keep me-22222222.js'] })
    expect(run(d).status).toBe(0)
    expect(has(d, 'keep me-22222222.js')).toBe(true)
    expect(existsSync(join(d, 'dist/assets/gone'))).toBe(false)
  })

  it('refuses without a new list or with an empty one and deletes nothing', () => {
    for (const next of [undefined, []]) {
      const d = site(['index-AAAAAAAA.js'], { current: ['other-CCCCCCCC.js'], next })
      const r = run(d)
      expect(r.status).not.toBe(0)
      expect(has(d, 'index-AAAAAAAA.js')).toBe(true)
      expect(list(d, 'assets.current')).toEqual(['other-CCCCCCCC.js'])
    }
  })

  it('refuses when a listed file of this release is missing (the copy did not finish)', () => {
    const d = site(['old-00000000.js'], { current: ['old-00000000.js'], next: ['index-BBBBBBBB.js'] })
    const r = run(d)
    expect(r.status).not.toBe(0)
    expect(has(d, 'old-00000000.js')).toBe(true)
  })
})
