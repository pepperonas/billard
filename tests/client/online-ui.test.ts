import { describe, expect, it } from 'vitest'
import { awayText, clockView, roomLine, roomLink, versionNotice } from '../../client/src/ui/online.ts'
import { setLang } from '../../client/src/i18n.ts'

describe('online UI texts', () => {
  it('the shot clock: whole seconds rounded up, the bar as a fraction, the warning from 10 s left', () => {
    setLang('de')
    expect(clockView(60_000, 60_000)).toEqual({ secs: 60, frac: 1, warn: false, text: '60 s' })
    expect(clockView(10_001, 60_000)).toMatchObject({ secs: 11, warn: false, text: '11 s' })
    expect(clockView(10_000, 60_000)).toMatchObject({ secs: 10, warn: true, text: 'Noch 10 s' })
    expect(clockView(0, 3000)).toMatchObject({ secs: 0, frac: 0, warn: true })
    expect(clockView(4000, 3000)!.frac).toBe(1)
    expect(clockView(null, 60_000)).toBeNull()
    setLang('en')
    expect(clockView(9500, 60_000)!.text).toBe('10 s left')
    setLang('de')
  })

  it('the away banner names the player and the whole seconds left', () => {
    setLang('de')
    expect(awayText('Bo', 44_100)).toBe('Bo ist weg – wartet noch 45 s')
    setLang('en')
    expect(awayText('Bo', 44_100)).toBe('Bo left – waiting 45 s more')
    setLang('de')
  })

  it('the link to the room: the page address with ?room=CODE (no other parameters)', () => {
    expect(roomLink('https://billard.celox.io/', 'ABC234')).toBe('https://billard.celox.io/?room=ABC234')
    expect(roomLink('http://127.0.0.1:4279/index.html', 'ABC234')).toBe('http://127.0.0.1:4279/index.html?room=ABC234')
  })

  it('the room line: „left“ only while the frame runs (after it the end dialog says it once); lost first', () => {
    const r = { status: 'open', opponentLeft: true, opponentAway: null, over: null, started: true, code: 'ABC234', seat: 1 }
    expect(roomLine(r)).toBe('left')
    expect(roomLine({ ...r, over: { winner: 1, forfeit: true } })).toBe('')
    expect(roomLine({ ...r, status: 'lost', over: { winner: 1, forfeit: true } })).toBe('lost')
    expect(roomLine({ ...r, opponentLeft: false, opponentAway: { until: 1 } })).toBe('away')
    expect(roomLine({ ...r, opponentLeft: false, opponentAway: { until: 1 }, over: { winner: 0, forfeit: false } })).toBe('')
    expect(roomLine({ ...r, opponentLeft: false, started: false })).toBe('connecting')
    expect(roomLine({ ...r, opponentLeft: false, started: false, seat: 0 })).toBe('')
  })
})

describe('the version notice', () => {
  it('reload: „Neue Version – bitte neu laden“ with a reload button; updating: the server is updating, back to the menu', () => {
    setLang('de')
    expect(versionNotice(null)).toBeNull()
    expect(versionNotice('reload')).toEqual({ text: 'Neue Version – bitte neu laden', button: 'Neu laden', action: 'reload' })
    expect(versionNotice('updating')).toEqual({ text: 'Server wird gerade aktualisiert – gleich nochmal versuchen', button: 'Zum Menü', action: 'menu' })
    setLang('en')
    expect(versionNotice('reload')).toEqual({ text: 'New version – please reload', button: 'Reload', action: 'reload' })
    expect(versionNotice('updating')!.text).toBe('Server is updating – try again in a moment')
    setLang('de')
  })
})
