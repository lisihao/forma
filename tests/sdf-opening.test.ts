import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { openingDistance, openingGeometry, type OpeningSpec } from '../src/spatial/sdf-opening'

const wall: OpeningSpec = {
  width: 4,
  height: 3,
  depth: 0.24,
  openingWidth: 2,
  openingHeight: 1.5,
  sill: 0.7,
  radius: 0.2,
}

test('CSG field distinguishes wall, opening, rounded corner and outside', () => {
  assert.ok(openingDistance(wall, 1.5, 1.4, 0) < 0)
  assert.ok(openingDistance(wall, 0, 1.4, 0) > 0)
  assert.ok(openingDistance(wall, 0.99, 0.71, 0) < 0) // rounded corner is wall, not aperture
  assert.ok(openingDistance(wall, 0, 0.7, 0) === 0)
  assert.ok(openingDistance(wall, 2.2, 1, 0) > 0)
  assert.ok(openingDistance(wall, 0, 1.4, 1) > 0)
  for (const bad of [
    { ...wall, openingWidth: 4 },
    { ...wall, sill: 0 },
    { ...wall, depth: NaN },
    { ...wall, radius: 0.8 },
  ]) {
    assert.throws(() => openingGeometry(bad), RangeError)
    assert.throws(() => openingDistance(bad, 0, 0, 0), RangeError)
  }
  assert.throws(() => openingDistance(wall, Infinity, 0, 0), RangeError)
})

test('indexed geometry has real through-opening, metres UVs and changes when resized', () => {
  const geometry = openingGeometry(wall)
  assert.ok(geometry.index)
  assert.equal(geometry.getAttribute('position').count, geometry.getAttribute('normal').count)
  assert.equal(geometry.getAttribute('position').count, geometry.getAttribute('uv').count)
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
  mesh.updateMatrixWorld(true)
  const shoot = (x: number, y: number) =>
    new THREE.Raycaster(new THREE.Vector3(x, y, 1), new THREE.Vector3(0, 0, -1), 0, 2).intersectObject(
      mesh,
    ).length
  assert.equal(shoot(0, 1.4), 0)
  assert.ok(shoot(1.5, 1.4) > 0)
  assert.ok(shoot(0.99, 0.71) > 0)
  assert.ok(shoot(1.2, 1.4) > 0)
  const wider = openingGeometry({ ...wall, openingWidth: 2.8 })
  const widerMesh = new THREE.Mesh(wider, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
  widerMesh.updateMatrixWorld(true)
  assert.equal(
    new THREE.Raycaster(
      new THREE.Vector3(1.2, 1.4, 1),
      new THREE.Vector3(0, 0, -1),
      0,
      2,
    ).intersectObject(widerMesh).length,
    0,
  )
  const pos = geometry.getAttribute('position'),
    uv = geometry.getAttribute('uv')
  assert.equal(pos.getX(0), -2)
  assert.equal(pos.getY(1), 0)
  assert.equal(uv.getX(1) - uv.getX(0), 4)
  geometry.dispose()
  wider.dispose()
  ;(mesh.material as THREE.Material).dispose()
  ;(widerMesh.material as THREE.Material).dispose()
})

test('each geometric edge has two incident faces, including rounded and square apertures', () => {
  for (const radius of [0, 0.2, 0.75]) {
    const geometry = openingGeometry({ ...wall, radius })
    const p = geometry.getAttribute('position'),
      index = geometry.getIndex()!
    const key = (i: number) => [p.getX(i), p.getY(i), p.getZ(i)].map((v) => v.toFixed(6)).join(',')
    const edges = new Map<string, number>()
    for (let i = 0; i < index.count; i += 3) {
      const vertices = [key(index.getX(i)), key(index.getX(i + 1)), key(index.getX(i + 2))]
      assert.equal(new Set(vertices).size, 3, 'no degenerate triangle')
      for (const [a, b] of [
        [0, 1],
        [1, 2],
        [2, 0],
      ]) {
        const edge = [vertices[a], vertices[b]].sort().join('|')
        edges.set(edge, (edges.get(edge) ?? 0) + 1)
      }
    }
    assert.ok(
      [...edges.values()].every((count) => count === 2),
      `closed aperture radius ${radius}`,
    )
    geometry.dispose()
  }
})

test('mesh reveal vertices lie on the same CSG field across parameters', () => {
  for (const spec of [
    wall,
    { ...wall, openingWidth: 3.1, sill: 0.4, radius: 0.07 },
    { ...wall, openingHeight: 0.9, radius: 0 },
    { ...wall, radius: 0.75 },
  ]) {
    const geometry = openingGeometry(spec)
    const p = geometry.getAttribute('position')
    // Outer face vertices are first, followed by one vertex per aperture contour sample.
    // Check every non-outer position on either face or on the reveal.
    let checked = 0
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i)
      if (Math.abs(x) >= spec.width / 2 - 1e-5 || y <= 1e-5 || y >= spec.height - 1e-5) continue
      assert.ok(Math.abs(openingDistance(spec, x, y, z)) < 2e-6)
      checked++
    }
    assert.ok(checked >= 8)
    geometry.dispose()
  }
})
