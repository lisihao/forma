import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { buildPhotoGeometry } from '../plugins/widget-photo-solid/geometry'

function verifyManifold(geometry: THREE.BufferGeometry) {
  const index = geometry.getIndex()!
  const edges = new Map<string, { count: number; orientation: number }>()
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i),
      b = index.getX(i + 1),
      c = index.getX(i + 2)
    assert.notEqual(a, b)
    assert.notEqual(b, c)
    assert.notEqual(c, a)
    for (const [from, to] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const key = from < to ? from + '/' + to : to + '/' + from
      const e = edges.get(key) ?? { count: 0, orientation: 0 }
      e.count++
      e.orientation += from < to ? 1 : -1
      edges.set(key, e)
    }
  }
  for (const [key, e] of edges) {
    assert.equal(e.count, 2, 'edge must be closed ' + key)
    assert.equal(e.orientation, 0, 'neighbouring faces must wind oppositely ' + key)
  }
}

function ray(x: number, y: number, z: number, direction: number) {
  return new THREE.Raycaster(new THREE.Vector3(x, y, z), new THREE.Vector3(0, 0, direction))
}

test('closed shell preserves a hole and fine diagonal structures with correct winding', () => {
  // A ring contains a hole; one-pixel details touch at corners only.
  const rows = [
    [0, 0, 0, 0, 0, 0, 0],
    [0, 1, 1, 1, 1, 0, 0],
    [0, 1, 0, 0, 1, 0, 0],
    [0, 1, 0, 0, 1, 0, 0],
    [0, 1, 1, 1, 1, 0, 0],
    [0, 0, 0, 0, 0, 1, 0],
    [0, 0, 0, 0, 0, 0, 1],
  ]
  const field = Uint8Array.from(rows.flat().map((v) => (v ? 145 : 0)))
  const geometry = buildPhotoGeometry(7, 7, field)
  verifyManifold(geometry)
  assert.equal(geometry.groups.length, 2)
  assert.deepEqual(
    geometry.groups.map((g) => g.materialIndex),
    [0, 1],
  )
  assert.equal(geometry.groups[0].start, 0)
  assert.equal(geometry.groups[1].start, geometry.groups[0].count)
  assert.equal(geometry.groups[0].count, field.filter(Boolean).length * 6)
  assert.equal(geometry.groups[1].start + geometry.groups[1].count, geometry.index!.count)

  const materials = [
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
  ]
  const mesh = new THREE.Mesh(geometry, materials)
  mesh.updateMatrixWorld()
  const hole = ray(0, 1 - 3 / 7, 2, -1)
  assert.equal(hole.intersectObject(mesh).length, 0)
  const ring = ray(-2 / 7, 1 - 2.5 / 7, 2, -1)
  const hits = ring.intersectObject(mesh)
  assert.ok(hits.length >= 2, 'a front and back surface must be visible')
  assert.equal(hits[0].face?.materialIndex, 0)
  assert.ok(hits.some((hit) => hit.face?.materialIndex === 1))
  geometry.dispose()
  materials.forEach((m) => m.dispose())
})

test('UV orientation, normalized bounds, front and back normals are correct', () => {
  const width = 10,
    height = 6
  const geometry = buildPhotoGeometry(width, height, new Uint8Array(width * height).fill(127))
  verifyManifold(geometry)
  const bounds = geometry.boundingBox!
  assert.ok(Math.abs(bounds.min.x + width / height / 2) < 1e-6)
  assert.ok(Math.abs(bounds.max.x - width / height / 2) < 1e-6)
  assert.equal(bounds.min.y, 0)
  assert.equal(bounds.max.y, 1)
  assert.ok(Math.abs(bounds.min.z + 0.5) < 1e-6)
  assert.ok(Math.abs(bounds.max.z - 0.5) < 1e-6)
  const uv = geometry.getAttribute('uv')
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  let frontCentre = 0,
    backCentre = 0,
    frontEdge = 0,
    backEdge = 0
  let topLeft = false,
    bottomRight = false,
    front = false,
    back = false
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = position.getY(i),
      z = position.getZ(i)
    if (Math.abs(x + width / height / 2) < 1e-5 && y === 1)
      topLeft ||= Math.abs(uv.getX(i)) < 1e-7 && Math.abs(uv.getY(i) - 1) < 1e-7
    if (Math.abs(x - width / height / 2) < 1e-5 && y === 0)
      bottomRight ||= Math.abs(uv.getX(i) - 1) < 1e-7 && Math.abs(uv.getY(i)) < 1e-7
    if (Math.abs(x) < 1e-5 && Math.abs(y - 0.5) < 1e-5) {
      if (z > 0) {
        front ||= normal.getZ(i) > 0.9
        frontCentre = z
      }
      if (z < 0) {
        back ||= normal.getZ(i) < -0.9
        backCentre = z
      }
    }
    if (Math.abs(x) < 1e-5 && y === 1) {
      if (z > 0) frontEdge = z
      if (z < 0) backEdge = z
    }
  }
  assert.ok(topLeft && bottomRight && front && back)
  assert.ok(frontCentre > frontEdge && backCentre < backEdge, 'front and back both round out')
  geometry.dispose()
})

test('relative depth changes the front and the background mask is never smoothed away', () => {
  const width = 24,
    height = 16
  const field = new Uint8Array(width * height)
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++)
      if (!(x === 12 && y > 3 && y < 12)) field[y * width + x] = x < 12 ? 55 : 205
  const geometry = buildPhotoGeometry(width, height, field)
  verifyManifold(geometry)
  const p = geometry.getAttribute('position')
  const samples = (targetX: number) => {
    const values: number[] = []
    for (let i = 0; i < p.count; i++)
      if (Math.abs(p.getX(i) - targetX) < 1e-6 && Math.abs(p.getY(i) - 0.5) < 1e-6 && p.getZ(i) > 0)
        values.push(p.getZ(i))
    return Math.max(...values)
  }
  assert.ok(samples(7 / height - width / (2 * height)) < samples(17 / height - width / (2 * height)))
  const materials = [
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
  ]
  const mesh = new THREE.Mesh(geometry, materials)
  const gapX = (12.5 - width / 2) / height
  assert.equal(ray(gapX, 1 - 7.5 / height, 2, -1).intersectObject(mesh).length, 0)
  geometry.dispose()
  materials.forEach((m) => m.dispose())
})

test('an isolated near-depth spike is softened without changing the mask', () => {
  const width = 40,
    height = 40
  const field = new Uint8Array(width * height).fill(100)
  field[20 * width + 13] = 255
  const geometry = buildPhotoGeometry(width, height, field)
  const positions = geometry.getAttribute('position')
  function frontAt(x: number, y: number) {
    for (let i = 0; i < positions.count; i++)
      if (
        Math.abs(positions.getX(i) - (x - width / 2) / height) < 1e-6 &&
        Math.abs(positions.getY(i) - (1 - y / height)) < 1e-6 &&
        positions.getZ(i) > 0
      )
        return positions.getZ(i)
    throw Error('Missing foreground point')
  }
  const difference = frontAt(14, 20) - frontAt(26, 20)
  assert.ok(difference > 0 && difference < 0.03)
  assert.equal(geometry.groups[0].count, width * height * 6)
  geometry.dispose()
})

test('single-pixel details retain forward and backward normals at full resolution', () => {
  const width = 448,
    height = 448
  const field = new Uint8Array(width * height)
  field[224 * width + 224] = 127
  const geometry = buildPhotoGeometry(width, height, field)
  verifyManifold(geometry)
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  for (let i = 0; i < position.count; i++) {
    if (position.getZ(i) > 0) assert.ok(normal.getZ(i) > 0.35)
    else assert.ok(normal.getZ(i) < -0.35)
  }
  geometry.dispose()
})

test('rejects malformed fields and supports Uint32 indices on a large foreground', () => {
  assert.throws(() => buildPhotoGeometry(2, 2, new Uint8Array(3)), TypeError)
  assert.throws(() => buildPhotoGeometry(2, 2, new Uint8Array(4)), RangeError)
  for (const [w, h] of [
    [0, 3],
    [3, -1],
    [1.5, 3],
    [2049, 1],
  ])
    assert.throws(() => buildPhotoGeometry(w, h, new Uint8Array()), RangeError)
  const geometry = buildPhotoGeometry(224, 224, new Uint8Array(224 * 224).fill(100))
  assert.ok(geometry.index!.array instanceof Uint32Array)
  assert.ok(geometry.getAttribute('position').count > 65535)
  geometry.dispose()
})
