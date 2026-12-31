import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { makeTable } from '../../shared/sim/index.ts'
import { HEAVY_PROPS, PROP_PICTURES, propFiles, ROOM_PROPS, type PropName } from '../../client/src/render/prop-files.ts'
import { ROOM_SURFACES, stageFiles } from '../../client/src/render/media.ts'
import type { PropLoader } from '../../client/src/render/props.ts'
import type { Quality } from '../../client/src/render/quality.ts'
import { buildRoom, LOCATIONS } from '../../client/src/render/room.ts'

const PROPS = 'client/public/assets/prop'

/** What a room really asks for. */
function asked(location: (typeof LOCATIONS)[number], q: Quality) {
  const props = new Set<string>()
  const surfaces: Record<string, string> = {}
  const prop: PropLoader = (name) => {
    props.add(name)
    return new Promise(() => undefined)
  }
  const surface = (name: string) => {
    const take = (k: string) => {
      surfaces[name] = [...new Set((surfaces[name] ?? '') + k)].sort().join('')
      return null
    }
    return { get map() { return take('m') }, get normalMap() { return take('n') }, get roughnessMap() { return take('r') } }
  }
  buildRoom(makeTable('pool', location === 'dive'), q, { surface: surface as never, backlight: () => null, wash: () => null, prop }, location)
  return { props: [...props].sort(), surfaces }
}

describe('files fetched before the room is built', () => {
  it('the list of pictures matches the models on disk', () => {
    expect(Object.keys(PROP_PICTURES).sort()).toEqual(readdirSync(PROPS).sort())
    for (const name of Object.keys(PROP_PICTURES) as PropName[]) {
      const doc = JSON.parse(readFileSync(`${PROPS}/${name}/${name}.gltf`, 'utf8')) as { images?: { uri: string }[]; buffers: { uri: string }[] }
      const named = [`${name}.gltf`, ...doc.buffers.map((b) => b.uri), ...(doc.images ?? []).map((i) => i.uri)].map((f) => `assets/prop/${name}/${f}`)
      expect(propFiles(name, false)).toEqual(named)
      for (const f of propFiles(name, true)) expect(existsSync(`client/public/${f}`), f).toBe(true)
    }
  })

  for (const l of LOCATIONS)
    it(`${l}: exactly the models and surfaces the room asks for`, () => {
      const high = asked(l, 'high')
      expect([...ROOM_PROPS[l]].sort()).toEqual(high.props)
      expect(ROOM_SURFACES[l]).toEqual(high.surfaces)
      const medium = asked(l, 'medium')
      expect(ROOM_PROPS[l].filter((n) => !HEAVY_PROPS.includes(n)).sort()).toEqual(medium.props)
      for (const q of ['low', 'medium', 'high'] as const) for (const f of stageFiles(l, 'pool', q)) expect(existsSync(`client/public/${f}`), f).toBe(true)
      expect(stageFiles(l, 'pool', 'low').some((f) => f.includes('/prop/'))).toBe(false)
    })
})
