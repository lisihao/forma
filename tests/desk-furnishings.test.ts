import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createWritingDesk } from '../src/spatial/desk-furnishings'

for (const modern of [false, true])
  test(`${modern ? 'modern' : 'Ming'} desk fits its footprint and releases only owned resources`, () => {
    const wood = new THREE.Texture()
    wood.colorSpace = THREE.SRGBColorSpace
    let textureDisposals = 0
    wood.addEventListener('dispose', () => textureDisposals++)
    const desk = createWritingDesk(modern, wood)
    assert.equal(desk.group.children.length, 3)
    assert.ok(desk.group.children.every((child) => child instanceof THREE.Mesh))
    assert.ok(desk.group.children.includes(desk.phonograph))
    const bounds = new THREE.Box3().setFromObject(desk.group.children[0])
    const near = (actual: number, expected: number) =>
      assert.ok(Math.abs(actual - expected) < 1e-5, `${actual} != ${expected}`)
    near(bounds.min.x, -1.64)
    near(bounds.max.x, 1.64)
    near(bounds.min.z, -0.775)
    near(bounds.max.z, 0.775)
    near(bounds.min.y, 0)
    near(bounds.max.y, 0.82)
    const verifyCorner = (mesh: THREE.Mesh, x: number, z: number, limit: number, minY: number) => {
      const positions = mesh.geometry.getAttribute('position')
      let found = false
      for (let i = 0; i < positions.count; i++) {
        if (positions.getY(i) <= minY) continue
        found = true
        const radius = Math.hypot(positions.getX(i) - x, positions.getZ(i) - z)
        assert.ok(radius <= limit + 1e-5, `corner radius ${radius} > ${limit}`)
      }
      assert.ok(found)
    }
    verifyCorner(desk.group.children[1] as THREE.Mesh, -1.42, -0.55, 0.13, 0.82)
    verifyCorner(desk.phonograph, 1.27, -0.49, 0.26, 0.82)
    const meshes = desk.group.children as THREE.Mesh[]
    let geometriesDisposed = 0,
      materialsDisposed = 0
    for (const mesh of meshes) {
      mesh.geometry.addEventListener('dispose', () => geometriesDisposed++)
      ;(mesh.material as THREE.Material).addEventListener('dispose', () => materialsDisposed++)
    }
    desk.dispose()
    desk.dispose()
    assert.equal(geometriesDisposed, 3)
    assert.equal(materialsDisposed, 3)
    assert.equal(textureDisposals, 0)
  })
