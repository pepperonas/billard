import * as THREE from 'three'

type Instance = {
  x: number
  y: number
  z: number
  scale?: readonly [number, number, number]
  turn?: number
  color?: number
}

/** One draw per geometry/material, with optional per-instance tint. */
export function detailBatch(
  parent: THREE.Group, name: string, geometry: THREE.BufferGeometry, material: THREE.Material, instances: readonly Instance[],
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, instances.length)
  mesh.name = name
  const pose = new THREE.Object3D()
  const color = new THREE.Color()
  instances.forEach((instance, i) => {
    pose.position.set(instance.x, instance.y, instance.z)
    pose.rotation.y = instance.turn ?? 0
    pose.scale.set(...(instance.scale ?? [1, 1, 1]))
    pose.updateMatrix()
    mesh.setMatrixAt(i, pose.matrix)
    if (instance.color !== undefined) mesh.setColorAt(i, color.setHex(instance.color))
  })
  mesh.computeBoundingSphere()
  parent.add(mesh)
  return mesh
}
