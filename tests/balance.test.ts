import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createBalance } from '../src/spatial/balance'

for (const modern of [false, true]) {
  test(`${modern ? 'modern' : 'classic'} balance has four batches and level, suspended pans`, () => {
    const scale = createBalance(modern)
    const meshes: THREE.Mesh[] = []
    scale.group.traverse((o) => {
      if (o instanceof THREE.Mesh) meshes.push(o)
    })
    assert.equal(meshes.length, 4)
    assert.ok(meshes.every((m) => m.castShadow && m.receiveShadow && m.geometry.getAttribute('color')))
    scale.group.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(scale.group)
    assert.ok(box.max.x - box.min.x > 1.29 && box.max.x - box.min.x < 1.33)
    assert.ok(box.max.y > 0.83 && box.max.y < 0.85)
    assert.ok(Math.abs(scale.left.position.y - 0.315) < 1e-10)
    assert.ok(Math.abs(scale.left.position.x + 0.435) < 1e-10)
    assert.equal(scale.left.rotation.z, 0)
    scale.set(0.28, 1)
    assert.ok(scale.left.position.y < scale.right.position.y)
    assert.equal(scale.left.rotation.z, 0)
    assert.equal(scale.right.rotation.z, 0)
    assert.ok(Math.abs(scale.left.position.y - (0.745 - 0.435 * Math.sin(0.28) - 0.43)) < 1e-10)
    const leftMaterial = (scale.left.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial
    const rightMaterial = (scale.right.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial
    assert.ok(leftMaterial.emissiveIntensity > 0)
    assert.equal(rightMaterial.emissiveIntensity, 1)
    scale.set(-3, 2)
    assert.ok(scale.left.position.y > scale.right.position.y)
    assert.ok(Math.abs(scale.left.position.y - (0.745 + 0.435 * Math.sin(0.28) - 0.43)) < 1e-10)
    scale.set(NaN, NaN)
    assert.ok(Number.isFinite(scale.left.position.y))
    assert.equal(leftMaterial.emissiveIntensity, 0)
    let disposed = 0
    for (const mesh of meshes) mesh.geometry.addEventListener('dispose', () => disposed++)
    scale.dispose()
    scale.dispose()
    assert.equal(disposed, 4)
  })
}
