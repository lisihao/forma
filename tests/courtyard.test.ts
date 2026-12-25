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

test('jiangnan architecture is deterministic and stays in a single bounded mesh', () => {
  const first = createCourtyard(false)
  const second = createCourtyard(false)
  const a = (first.group.children[0] as THREE.Mesh).geometry
  const b = (second.group.children[0] as THREE.Mesh).geometry
  assert.equal(a.groups.length, 0)
  assert.equal(a.index, null)
  assert.ok(a.getAttribute('position').count / 3 <= 12_000)
  assert.ok(first.atlas.rects.length > 1000)
  assert.equal(first.atlas.size, 2048)
  assert.ok(first.atlas.height <= first.atlas.size)
  for (const name of ['position', 'normal', 'color', 'finish', 'uv1']) {
    const attribute = a.getAttribute(name)
    assert.ok(attribute.array.every(Number.isFinite), name)
    assert.deepEqual(attribute.array, b.getAttribute(name).array, name)
  }
  first.dispose()
  second.dispose()
})
