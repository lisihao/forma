import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createInterior } from '../src/spatial/room-interior'
import type { Room } from '../src/spatial/floor'

const image = { width: 10, height: 10 } as ImageBitmap
const finish = { oak: image, view: image, art: image }
const room = (w = 6, d = 5): Room => ({
  w,
  d,
  clearance: 0,
  obstacles: [],
  route: [],
  enclosure: {
    height: 2.8,
    finish: 'daylight',
    windowWall: 'left',
    doorwayWall: 'right',
    rug: { x: w / 2, z: d / 2, w: 2, d: 1.5 },
  },
})
function floorAt(interior: ReturnType<typeof createInterior>, x: number, z: number) {
  const floor = interior.group.getObjectByName('floor') as THREE.Mesh
  const p = floor.geometry.getAttribute('position'),
    c = floor.geometry.getAttribute('color')
  let nearest = Infinity,
    shade = NaN
  for (let i = 0; i < p.count; i++) {
    const distance = Math.hypot(p.getX(i) + floor.position.x - x, floor.position.z - p.getY(i) - z)
    if (distance < nearest) {
      nearest = distance
      shade = c.getX(i)
    }
  }
  return shade
}

test('daylight shading follows room dimensions and window side without dirty shadows', () => {
  for (const [w, d] of [
    [3.2, 2.7],
    [6, 5],
    [18, 14],
  ]) {
    const input = room(w, d)
    const interior = createInterior(input, finish)
    const floor = interior.group.getObjectByName('floor') as THREE.Mesh
    const colors = floor.geometry.getAttribute('color')
    assert.ok(colors.count > 4 && colors.count <= 49 * 49)
    for (let i = 0; i < colors.count; i++) assert.ok(colors.getX(i) >= 0.82 && colors.getX(i) <= 1)
    assert.ok(floorAt(interior, w / 2, d / 2) > floorAt(interior, w, d) + 0.06)
    assert.ok(floorAt(interior, 0, d / 2) > floorAt(interior, w, d / 2) + 0.04)
    interior.dispose()
    input.enclosure!.windowWall = 'right'
    const right = createInterior(input, finish)
    assert.ok(floorAt(right, w, d / 2) > floorAt(right, 0, d / 2) + 0.04)
    right.dispose()
    input.enclosure!.windowWall = 'none'
    const none = createInterior(input, finish)
    assert.ok(Math.abs(floorAt(none, 0, d / 2) - floorAt(none, w, d / 2)) < 0.001)
    none.dispose()
  }
})

test('daylight wall gradients preserve apertures and the rug has a bounded physical profile', () => {
  const input = room()
  input.enclosure!.windowWall = 'back'
  input.enclosure!.doorwayWall = 'back'
  const interior = createInterior(input, finish)
  interior.group.updateMatrixWorld(true)
  const back = interior.group.getObjectByName('wall-back')!
  const wallRay = (x: number, y: number) =>
    new THREE.Raycaster(new THREE.Vector3(x, y, 0.3), new THREE.Vector3(0, 0, -1))
      .intersectObject(back, true)
      .filter((hit) => hit.object.name === 'wall-surface')
  assert.equal(wallRay(1.32, 1).length, 0)
  assert.equal(wallRay(4.32, 1.6).length, 0)
  assert.ok(wallRay(2.6, 1).length)
  let bottom = 1,
    middle = 0
  for (const node of back.children) {
    if (node.name !== 'wall-surface') continue
    const mesh = node as THREE.Mesh
    const p = mesh.geometry.getAttribute('position'),
      colors = mesh.geometry.getAttribute('color')
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) + mesh.position.y
      const x = p.getX(i) + mesh.position.x
      if (x < 2.5 || x > 2.8) continue
      if (y < 0.05) bottom = Math.min(bottom, colors.getX(i))
      if (y > 1 && y < 1.9) middle = Math.max(middle, colors.getX(i))
    }
  }
  assert.ok(middle > bottom + 0.04, `${middle} > ${bottom}`)
  assert.ok(bottom > 0.82)
  const body = interior.group.getObjectByName('rug-body') as THREE.Mesh
  assert.ok(body)
  const mat = body.material as THREE.MeshStandardMaterial
  assert.equal(mat.bumpMap, mat.map)
  assert.equal(mat.bumpScale, 0.008)
  assert.equal(interior.group.getObjectByName('floor-ambient-occlusion'), undefined)
  interior.dispose()
})

test('new geometry, materials and textures are released once and legacy finish is unchanged', () => {
  const interior = createInterior(room(), finish)
  const resources = new Set<THREE.BufferGeometry | THREE.Material | THREE.Texture>()
  interior.group.traverse((node) => {
    const mesh = node as THREE.Mesh
    if (!mesh.isMesh) return
    resources.add(mesh.geometry)
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      resources.add(material)
      const standard = material as THREE.MeshStandardMaterial
      if (standard.map) resources.add(standard.map)
      if (standard.bumpMap) resources.add(standard.bumpMap)
    }
  })
  const calls = new Map<object, number>()
  for (const resource of resources)
    resource.addEventListener('dispose', () => calls.set(resource, (calls.get(resource) ?? 0) + 1))
  interior.dispose()
  interior.dispose()
  assert.equal(calls.size, resources.size)
  for (const count of calls.values()) assert.equal(count, 1)
  const input = room()
  delete input.enclosure!.finish
  const legacy = createInterior(input, finish)
  const floor = legacy.group.getObjectByName('floor') as THREE.Mesh
  assert.equal(floor.geometry.getAttribute('position').count, 4)
  assert.equal(floor.geometry.getAttribute('color'), undefined)
  assert.equal(legacy.group.getObjectByName('rug-body'), undefined)
  assert.ok(legacy.group.getObjectByName('floor-ambient-occlusion'))
  legacy.dispose()
})
