import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createCourtyard } from '../src/spatial/courtyard'

test('both courtyard skins are batched, behind the window and disposable', () => {
  for (const modern of [false, true]) {
    const scene = createCourtyard(modern)
    assert.equal(scene.group.children.length, 1)
    const mesh = scene.group.children[0] as THREE.Mesh
    assert.equal(mesh.castShadow, false)
    assert.equal(mesh.receiveShadow, true)
    mesh.geometry.computeBoundingBox()
    assert.ok(mesh.geometry.boundingBox!.max.z < -0.3)
    const material = mesh.material as THREE.MeshStandardMaterial
    scene.set(0)
    const rain = material.color.clone()
    scene.set(1)
    assert.ok(material.color.r > rain.r)
    scene.set(Number.NaN)
    assert.equal(material.color.r, rain.r)
    let disposed = 0
    mesh.geometry.addEventListener('dispose', () => disposed++)
    scene.dispose()
    scene.dispose()
    assert.equal(disposed, 1)
  }
})
