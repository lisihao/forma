import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createPersimmonTree } from '../src/spatial/orchard'

test('tree is deterministic, bounded and changes fruit count without extra meshes', () => {
  const tree = createPersimmonTree(23)
  const same = createPersimmonTree(23)
  assert.equal(tree.group.children.length, 3)
  const meshes = tree.group.children as THREE.Mesh[]
  assert.deepEqual(
    Array.from(meshes[1].geometry.getAttribute('position').array),
    Array.from((same.group.children[1] as THREE.Mesh).geometry.getAttribute('position').array),
  )
  const triangles = meshes.reduce(
    (n, mesh) =>
      n +
      ((mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position').count) / 3) *
        (mesh instanceof THREE.InstancedMesh ? mesh.count : 1),
    0,
  )
  assert.ok(triangles < 45000, `${triangles} triangles`)
  assert.ok(meshes.every((mesh) => !mesh.castShadow && mesh.receiveShadow))
  const fruit = meshes[2] as THREE.InstancedMesh
  const matrix = new THREE.Matrix4()
  const readScale = (i: number) => {
    fruit.getMatrixAt(i, matrix)
    return Math.hypot(matrix.elements[0], matrix.elements[1], matrix.elements[2])
  }
  tree.set(3.5, 1)
  assert.ok(Math.abs(readScale(2) - 1) < 1e-6)
  assert.ok(Math.abs(readScale(3) - 0.5) < 1e-6)
  assert.equal(readScale(4), 0)
  tree.set(12, 0)
  assert.ok(Math.abs(readScale(7) - 1) < 1e-6)
  tree.set(-1, 0)
  assert.equal(readScale(0), 0)
  tree.dispose()
  tree.dispose()
  same.dispose()
})
