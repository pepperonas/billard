import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { occluderGroupKey, ROOM_FADE_MIN, updateRoomOccluders } from '../../client/src/render/room-fade.ts'

describe('updateRoomOccluders', () => {
  it('fades a blocking pendant group (cap + emissive bulb + glass) smoothly down and back up when clear', () => {
    const room = new THREE.Group()
    const capMat = new THREE.MeshStandardMaterial({ color: 0xc99c58 })
    const bulbMat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffaa44, emissiveIntensity: 6 })
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x111111 })

    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), capMat)
    cap.name = 'bar-pendant-caps'
    cap.position.set(0, 0.1, 1.0) // directly between camera at z=2 and cue ball at z=0

    const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.1), bulbMat)
    bulb.name = 'bar-pendant-bulbs'
    bulb.position.set(0, 0.1, 1.0)

    const floor = new THREE.Mesh(new THREE.BoxGeometry(6, 0.1, 6), floorMat)
    floor.name = 'floor'
    floor.position.set(0, -0.8, 0)

    room.add(cap, bulb, floor)
    room.updateMatrixWorld(true)

    const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 50)
    cam.position.set(0, 0.2, 2.2)
    cam.lookAt(0, 0.03, 0)
    cam.updateMatrixWorld(true)

    const cue = { x: 0, y: 0.03, z: 0 }
    const aimDir = { x: 0, y: 0, z: -1 }

    const casts = vi.spyOn(cap, 'raycast')
    updateRoomOccluders(room, cam, 0.05, cue, aimDir)
    const first = casts.mock.calls.length
    expect(first).toBeGreaterThan(0)
    // The fade progresses over stationary frames without querying geometry again.
    for (let i = 0; i < 39; i++) updateRoomOccluders(room, cam, 0.05, cue, aimDir)
    expect(casts).toHaveBeenCalledTimes(first)
    expect(capMat.opacity).toBeCloseTo(ROOM_FADE_MIN, 2)
    expect(capMat.transparent).toBe(true)
    expect(capMat.depthWrite).toBe(false)
    expect(bulbMat.emissiveIntensity).toBeLessThan(0.2) // emissive glow faded down too
    expect(floorMat.opacity).toBe(1) // structural shell never fades

    // Move camera to the side so pendant no longer blocks the sightline -> fades smoothly back to 1
    cam.position.set(2.5, 0.4, 0)
    cam.lookAt(0, 0.03, 0)
    cam.updateMatrixWorld(true)
    for (let i = 0; i < 50; i++) updateRoomOccluders(room, cam, 0.05, cue, aimDir)
    expect(capMat.opacity).toBeCloseTo(1, 2)
    casts.mockRestore()
    expect(capMat.transparent).toBe(false)
    expect(capMat.depthWrite).toBe(true)
    expect(bulbMat.emissiveIntensity).toBeCloseTo(6, 1)
  })

  it('clears a close occluder and leaves another surface with the same finish intact', () => {
    const room = new THREE.Group()
    const finish = new THREE.MeshStandardMaterial({ emissive: 0x00ccff, emissiveIntensity: 3 })
    const near = new THREE.Mesh(new THREE.BoxGeometry(.4, .4, .4), finish)
    near.name = 'bar-stool-seat'
    near.position.set(0, .1, 1.85)
    const wall = new THREE.Mesh(new THREE.BoxGeometry(.4, .4, .4), finish)
    wall.name = 'walls'
    room.add(near, wall)
    const camera = new THREE.PerspectiveCamera()
    camera.position.set(0, .2, 2.2)
    camera.lookAt(0, .03, 0)
    updateRoomOccluders(room, camera, 1, { x: 0, y: .03, z: 0 })
    expect(near.visible).toBe(false)
    expect(near.material.emissiveIntensity).toBeLessThan(.01)
    expect(wall.material).toBe(finish)
    expect(finish.opacity).toBe(1)
    expect(finish.emissiveIntensity).toBe(3)
  })

  it('groups multi-part room props logically and excludes structural shells', () => {
    expect(occluderGroupKey('floor')).toBeNull()
    expect(occluderGroupKey('walls')).toBeNull()
    expect(occluderGroupKey('wash-pink')).toBeNull()
    expect(occluderGroupKey('bar-pendant-caps')).toBe('bar-overhead')
    expect(occluderGroupKey('bar-pendant-bulbs')).toBe('bar-overhead')
    expect(occluderGroupKey('bar-stemware-rack')).toBe('bar-overhead')
    expect(occluderGroupKey('palm-fronds')).toBe('palms')
    expect(occluderGroupKey('disco-ball')).toBe('disco')
  })

  it('fades ceiling beams completely out in high / top / TV cameras (cam.y > 1.35)', () => {
    const room = new THREE.Group()
    const beamMat = new THREE.MeshStandardMaterial({ color: 0x222222 })
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.4, 0.5), beamMat)
    beam.name = 'ceiling-beams'
    beam.position.set(0.55, 2.2, 0.8)
    room.add(beam)
    room.updateMatrixWorld(true)

    const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 50)
    cam.position.set(0.55, 2.4, 1.6)
    cam.lookAt(0.55, 0.03, 0)
    cam.updateMatrixWorld(true)

    for (let i = 0; i < 60; i++) updateRoomOccluders(room, cam, 0.05, { x: -0.6, y: 0.03, z: 0 })
    expect(beamMat.opacity).toBeCloseTo(0, 2)
    expect(beam.visible).toBe(false)
  })

  it('fades peripheral room props cleanly when flying above the roof (cam.y > 3.15) while keeping floor and walls solid', () => {
    const room = new THREE.Group()
    const signMat = new THREE.MeshStandardMaterial({ emissive: 0xff2266, emissiveIntensity: 2 })
    const sign = new THREE.Mesh(new THREE.BoxGeometry(1, 0.8, 0.1), signMat)
    sign.name = 'dj-eq-wall'
    sign.position.set(-3.8, 1.2, 0)
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x111111 })
    const floor = new THREE.Mesh(new THREE.BoxGeometry(8, 0.1, 8), floorMat)
    floor.name = 'floor'
    room.add(sign, floor)
    room.updateMatrixWorld(true)

    const cam = new THREE.PerspectiveCamera(40, 9 / 19.5, 0.1, 50)
    cam.position.set(0, 6.5, 0.01)
    cam.lookAt(0, 0, 0)
    cam.updateMatrixWorld(true)

    for (let i = 0; i < 60; i++) updateRoomOccluders(room, cam, 0.05)
    expect(sign.visible).toBe(false)
    expect(signMat.emissiveIntensity).toBeLessThan(0.01)
    expect(floorMat.opacity).toBe(1)
  })
})
