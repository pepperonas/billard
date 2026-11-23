import { describe, expect, it } from 'vitest'
import { CODE_ALPHABET, CODE_LENGTH, MAX_MESSAGE, cleanName, makeCode, parseClient, type ClientMsg } from '../../shared/net/index.ts'

const shot = { dir: { x: 1, y: 0 }, power: 4, a: 0.1, b: -0.2, elev: 0.087 }
const roundTrip = (m: ClientMsg) => expect(parseClient(JSON.stringify(m))).toEqual(m)

describe('parseClient: round trips', () => {
  it('every client message kind', () => {
    roundTrip({ t: 'create', kind: '8ball', name: 'Anna' })
    roundTrip({ t: 'create', kind: 'snooker', name: '' })
    roundTrip({ t: 'create', kind: '8ball', name: 'Anna', eightRules: 'pub' })
    roundTrip({ t: 'create', kind: '8ball', name: 'Anna', eightRules: 'wpa' })
    roundTrip({ t: 'join', code: 'ABC234', name: 'Bo' })
    roundTrip({ t: 'resume', code: 'ABC234', token: 'abcDEF123_-xyz' })
    roundTrip({ t: 'shot', shotNo: 0, input: { shot } })
    roundTrip({ t: 'shot', shotNo: 7, input: { shot, place: { x: -0.5, y: 0.2 }, call: 3 } })
    roundTrip({ t: 'shot', shotNo: 7, input: { shot, nominate: 17 } })
    roundTrip({ t: 'decide', shotNo: 3, option: 'reBreakSelf' })
    roundTrip({ t: 'decide', shotNo: 3, option: 'freeBall' })
    roundTrip({ t: 'sync' })
    roundTrip({ t: 'rematch' })
    roundTrip({ t: 'leave' })
  })
  it('cleans the name inside create/join', () => {
    expect(parseClient('{"t":"join","code":"ABC234","name":"  Bo\\u0000\\u0007b  "}')).toEqual({ t: 'join', code: 'ABC234', name: 'Bob' })
  })
  it('a name of only control characters gives the empty name', () => {
    expect(parseClient('{"t":"create","kind":"8ball","name":"\\u0000\\u001f\\u0007"}')).toEqual({ t: 'create', kind: '8ball', name: '' })
  })
})

describe('parseClient: rejects', () => {
  const bad = (s: string) => expect(parseClient(s)).toBeNull()
  const shotMsg = (input: string) => `{"t":"shot","shotNo":1,"input":${input}}`
  const goodShot = '{"dir":{"x":1,"y":0},"power":4,"a":0,"b":0,"elev":0.1}'
  it('oversized and unparsable', () => {
    bad('x'.repeat(5000))
    bad(JSON.stringify({ t: 'create', kind: '8ball', name: 'x'.repeat(MAX_MESSAGE) }))
    bad('{not json')
    bad('')
    bad('null')
    bad('[]')
    bad('"leave"')
    bad('5')
  })
  it('unknown t, extra top-level keys', () => {
    bad('{"t":"fly"}')
    bad('{"t":5}')
    bad('{}')
    bad('{"t":"leave","x":1}')
    bad('{"t":"create","kind":"8ball","name":"a","x":1}')
    bad('{"t":"join","code":"ABC234","name":"a","x":1}')
    bad('{"t":"resume","code":"ABC234","token":"a","x":1}')
    bad('{"t":"decide","shotNo":1,"option":"playOn","x":1}')
    bad('{"t":"sync","__proto__":{"a":1}}')
  })
  it('non-finite numbers (1e999 is Infinity)', () => {
    bad(shotMsg('{"shot":{"dir":{"x":1,"y":0},"power":1e999,"a":0,"b":0,"elev":0}}'))
    bad(shotMsg('{"shot":{"dir":{"x":-1e999,"y":0},"power":1,"a":0,"b":0,"elev":0}}'))
    bad(shotMsg(`{"shot":${goodShot},"place":{"x":1e999,"y":0}}`))
    bad(shotMsg(`{"shot":${goodShot},"call":1e999}`))
    bad('{"t":"shot","shotNo":1e999,"input":{"shot":' + goodShot + '}}')
    bad(shotMsg(`{"shot":${goodShot},"nominate":null}`))
  })
  it('wrong types', () => {
    bad(shotMsg('{"shot":{"dir":{"x":1,"y":0},"power":"8","a":0,"b":0,"elev":0}}'))
    bad(shotMsg('{"shot":{"dir":[1,0],"power":8,"a":0,"b":0,"elev":0}}'))
    bad(shotMsg('{"shot":null}'))
    bad(shotMsg('null'))
    bad(shotMsg('{}'))
    bad(shotMsg(`{"shot":${goodShot},"call":"3"}`))
    bad(shotMsg(`{"shot":${goodShot},"place":[0,0]}`))
    bad('{"t":"shot","shotNo":"1","input":{"shot":' + goodShot + '}}')
    bad('{"t":"shot","shotNo":-1,"input":{"shot":' + goodShot + '}}')
    bad('{"t":"shot","shotNo":1.5,"input":{"shot":' + goodShot + '}}')
    bad('{"t":"create","kind":"darts","name":"a"}')
    bad('{"t":"create","kind":"8ball","name":5}')
    bad('{"t":"create","kind":"8ball"}')
    // the 8-ball rules: only 'wpa' or 'pub', strictly
    bad('{"t":"create","kind":"8ball","name":"a","eightRules":"PUB"}')
    bad('{"t":"create","kind":"8ball","name":"a","eightRules":"kneipe"}')
    bad('{"t":"create","kind":"8ball","name":"a","eightRules":null}')
    bad('{"t":"create","kind":"8ball","name":"a","eightRules":1}')
    bad('{"t":"create","kind":"8ball","name":"a","eightRules":["pub"]}')
  })
  it('missing shot fields', () => {
    bad(shotMsg('{"shot":{"dir":{"x":1,"y":0},"power":8,"a":0,"b":0}}'))
    bad(shotMsg('{"shot":{"dir":{"x":1},"power":8,"a":0,"b":0,"elev":0}}'))
  })
  it('extra keys in input, shot, dir, place (also __proto__)', () => {
    bad(shotMsg(`{"shot":${goodShot},"extra":1}`))
    bad(shotMsg(`{"shot":${goodShot},"__proto__":{"x":1}}`))
    bad(shotMsg('{"shot":{"dir":{"x":1,"y":0},"power":8,"a":0,"b":0,"elev":0,"spin":1}}'))
    bad(shotMsg('{"shot":{"dir":{"x":1,"y":0},"power":8,"a":0,"b":0,"elev":0,"__proto__":{"y":1}}}'))
    bad(shotMsg('{"shot":{"dir":{"x":1,"y":0,"z":0},"power":8,"a":0,"b":0,"elev":0}}'))
    bad(shotMsg(`{"shot":${goodShot},"place":{"x":0,"y":0,"z":0}}`))
  })
  it('codes outside the alphabet or of the wrong length', () => {
    bad('{"t":"join","code":"ABC0E5","name":"a"}')
    bad('{"t":"join","code":"ABCOE5","name":"a"}')
    bad('{"t":"join","code":"ABC1E5","name":"a"}')
    bad('{"t":"join","code":"ABC23","name":"a"}')
    bad('{"t":"join","code":"ABC2345","name":"a"}')
    bad('{"t":"join","code":"abc234","name":"a"}')
    bad('{"t":"join","code":5,"name":"a"}')
    bad('{"t":"resume","code":"ABC0E5","token":"abc"}')
  })
  it('bad tokens and unknown options', () => {
    bad('{"t":"resume","code":"ABC234","token":""}')
    bad('{"t":"resume","code":"ABC234","token":"a b"}')
    bad('{"t":"resume","code":"ABC234","token":"' + 'a'.repeat(65) + '"}')
    bad('{"t":"resume","code":"ABC234","token":5}')
    bad('{"t":"decide","shotNo":1,"option":"cheat"}')
    bad('{"t":"decide","shotNo":1,"option":"constructor"}')
    bad('{"t":"decide","shotNo":1,"option":"__proto__"}')
    bad('{"t":"decide","shotNo":1,"option":5}')
    bad('{"t":"decide","shotNo":1}')
  })
  it('does not leak prototype tricks into the result', () => {
    const m = parseClient(`{"t":"shot","shotNo":1,"input":{"shot":{"dir":{"x":1,"y":0},"power":4,"a":0,"b":0,"elev":0}}}`)
    expect(m).not.toBeNull()
    expect(Object.getPrototypeOf(m)).toBe(Object.prototype)
    expect(Object.keys(m as object).sort()).toEqual(['input', 'shotNo', 't'])
  })
})

describe('makeCode', () => {
  it('uses only the alphabet, length 6', () => {
    expect(CODE_LENGTH).toBe(6)
    let s = 1
    const rnd = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646
    for (let i = 0; i < 200; i++) {
      const c = makeCode(rnd)
      expect(c).toHaveLength(6)
      for (const ch of c) expect(CODE_ALPHABET).toContain(ch)
    }
    expect(makeCode(() => 1)).toHaveLength(6)
    expect(CODE_ALPHABET).toContain(makeCode(() => 1)[0])
    expect(makeCode(() => 0)).toBe(CODE_ALPHABET.charAt(0).repeat(6))
    expect(makeCode(() => 0.999999999)).toBe(CODE_ALPHABET.charAt(CODE_ALPHABET.length - 1).repeat(6))
  })
  it('the alphabet has no 0 O 1 I L', () => {
    for (const ch of '0O1IL') expect(CODE_ALPHABET).not.toContain(ch)
  })
  it('makeCode output parses as a code', () => {
    const c = makeCode(() => 0.5)
    expect(parseClient(JSON.stringify({ t: 'join', code: c, name: 'a' }))).not.toBeNull()
  })
})

describe('cleanName', () => {
  it('trims, collapses whitespace, caps at 20', () => {
    expect(cleanName('  Anna  ')).toBe('Anna')
    expect(cleanName('Anna   Lena')).toBe('Anna Lena')
    expect(cleanName('x'.repeat(30))).toBe('x'.repeat(20))
    expect(cleanName('  ' + 'y'.repeat(25) + '  ')).toBe('y'.repeat(20))
  })
  it('caps by characters, never splitting a surrogate pair', () => {
    const s = cleanName('😀'.repeat(25))
    expect(Array.from(s)).toHaveLength(20)
  })
  it('drops control and bidi characters; empty gives ""', () => {
    expect(cleanName('\u0000\u0007\n\t')).toBe('')
    expect(cleanName('a‮b')).toBe('ab')
    expect(cleanName('')).toBe('')
    expect(cleanName('   ')).toBe('')
  })
  it('non-strings give ""', () => {
    expect(cleanName(5)).toBe('')
    expect(cleanName(null)).toBe('')
    expect(cleanName({})).toBe('')
  })
})
