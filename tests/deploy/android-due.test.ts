import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain ESM tool without types
import { androidDue } from '../../tools/android-due.mjs'

describe('android-due: which web versions ship the app', () => {
  it('a new minor or major version is due', () => {
    expect(androidDue('1.28.0', '1.27.3').due).toBe(true)
    expect(androidDue('2.0.0', '1.27.0').due).toBe(true)
    expect(androidDue('1.27.0', '1.24.1').due).toBe(true)
  })
  it('a patch alone, the same version or an older web version is not', () => {
    expect(androidDue('1.27.1', '1.27.0').due).toBe(false)
    expect(androidDue('1.27.0', '1.27.0').due).toBe(false)
    expect(androidDue('1.26.5', '1.27.0').due).toBe(false)
    expect(androidDue('1.28.0', '2.0.0').due).toBe(false)
  })
  it('ANDROID_RELEASE overrides the rule both ways', () => {
    expect(androidDue('1.27.1', '1.27.0', '1').due).toBe(true)
    expect(androidDue('1.28.0', '1.27.0', '0').due).toBe(false)
  })
  it('an unreadable app version ships, an invalid web version throws', () => {
    expect(androidDue('1.27.0', undefined).due).toBe(true)
    expect(() => androidDue('1.27', '1.27.0')).toThrow()
  })
})

describe('android-due: deploy.sh runs it after the web is live', () => {
  const script = readFileSync(new URL('../../deploy/deploy.sh', import.meta.url), 'utf8')
  it('asks the rule and releases the app with the web version when due', () => {
    expect(script).toMatch(/node tools\/android-due\.mjs/)
    expect(script).toMatch(/tools\/release-android\.sh "\$WEB_V"/)
    expect(script).toMatch(/git add android\/app\/version\.properties site\/release\/latest\.json/)
  })
  it('only after the web checks (a failed app build never holds back the web)', () => {
    expect(script.indexOf('android-due.mjs')).toBeGreaterThan(script.indexOf('"${URL}play/'))
  })
})

describe('landing page: rebuilt whenever the APK changes', () => {
  const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8')
  it('deploy.sh and release-android.sh both upload it through deploy/push-site.sh', () => {
    expect(read('deploy/deploy.sh')).toMatch(/^deploy\/push-site\.sh "\$HOST"$/m)
    const release = read('tools/release-android.sh')
    expect(release).toMatch(/^deploy\/push-site\.sh "\$HOST"$/m)
    // after latest.json is written and uploaded, so the page shows the new version
    expect(release.indexOf('deploy/push-site.sh "$HOST"')).toBeGreaterThan(release.indexOf('mv -f .latest.json.part latest.json'))
  })
  it('push-site.sh builds the page before it uploads it', () => {
    const s = read('deploy/push-site.sh')
    expect(s.indexOf('node site/build.mjs site/dist')).toBeGreaterThan(-1)
    expect(s.indexOf('node site/build.mjs site/dist')).toBeLessThan(s.indexOf('rsync'))
  })
})
