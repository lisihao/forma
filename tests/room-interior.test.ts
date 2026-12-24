import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { createInterior } from '../src/spatial/room-interior'
import type { Room } from '../src/spatial/floor'

const room = (): Room => ({
  w: 6,
  d: 5,
  clearance: 0,
  obstacles: [],
  route: [],
  enclosure: {
    height: 2.8,
    windowWall: 'back',
    doorwayWall: 'back',
    rug: { x: 3, z: 2.5, w: 2, d: 1.5 },
  },
})
function required(root: THREE.Object3D, name: string): THREE.Object3D {
  const result = root.getObjectByName(name)
  assert.ok(result, name)
  return result
}

test('real wall geometry has independently open door and window on the same wall', () => {
  const interior = createInterior(room())
  interior.group.updateMatrixWorld(true)
  const back = required(interior.group, 'wall-back')
  const wallRay = (x: number, y: number) => {
    const ray = new THREE.Raycaster(new THREE.Vector3(x, y, 0.3), new THREE.Vector3(0, 0, -1))
    return ray.intersectObject(back, true).filter((hit) => hit.object.name === 'wall-surface')
  }
  assert.equal(wallRay(1.32, 1).length, 0, 'door is a real aperture')
  assert.equal(wallRay(4.32, 1.6).length, 0, 'window is a real aperture')
  assert.ok(wallRay(2.6, 1).length, 'wall remains between apertures')
  assert.ok(wallRay(1.32, 2.6).length, 'wall continues above door')
  const baseboards = back.children.filter((child) => child.name === 'baseboard')
  assert.ok(baseboards.length > 0)
  assert.ok(
    baseboards.every(
      (part) => !new THREE.Box3().setFromObject(part).containsPoint(new THREE.Vector3(1.32, 0.03, 0)),
    ),
  )
  assert.ok(
    required(back, 'window-near-landscape').position.z >
      required(back, 'window-far-landscape').position.z,
  )
  interior.dispose()
})

test('floor bounds, rug placement, and all four camera cutaways follow the room coordinates', () => {
  const interior = createInterior(room())
  interior.group.updateMatrixWorld(true)
  const floor = new THREE.Box3().setFromObject(required(interior.group, 'floor'))
  assert.ok(Math.abs(floor.min.x) < 1e-8 && Math.abs(floor.max.x - 6) < 1e-8)
  assert.ok(Math.abs(floor.min.z) < 1e-8 && Math.abs(floor.max.z - 5) < 1e-8)
  assert.equal(required(interior.group, 'rug').position.x, 3)
  assert.equal(required(interior.group, 'rug').position.z, 2.5)
  const camera = new THREE.PerspectiveCamera()
  for (const [x, z, hidden] of [
    [-1, 2, 'left'],
    [7, 2, 'right'],
    [3, -1, 'back'],
    [3, 6, 'front'],
  ] as const) {
    camera.position.set(x, 2, z)
    interior.update(camera)
    for (const side of ['left', 'right', 'back', 'front'])
      assert.equal(
        required(interior.group, `wall-${side}`).visible,
        side !== hidden,
        `${hidden}: ${side}`,
      )
  }
  camera.position.set(-1, 2, -1)
  interior.update(camera)
  assert.equal(required(interior.group, 'wall-left').visible, false)
  assert.equal(required(interior.group, 'wall-back').visible, false)
  camera.position.set(3, 2, 2)
  interior.update(camera)
  for (const side of ['left', 'right', 'back', 'front'])
    assert.equal(required(interior.group, `wall-${side}`).visible, true)
  interior.dispose()
})

test('enclosure selections are respected, and resource disposal is complete and idempotent', () => {
  const input = room()
  input.enclosure = { height: 3, windowWall: 'right', doorwayWall: 'none' }
  const interior = createInterior(input)
  assert.ok(required(required(interior.group, 'wall-right'), 'window-sill'))
  assert.equal(interior.group.getObjectByName('door-frame-left'), undefined)
  assert.equal(interior.group.getObjectByName('rug'), undefined)
  const resources = new Set<THREE.BufferGeometry | THREE.Material | THREE.Texture>()
  interior.group.traverse((node) => {
    const m = node as THREE.Mesh
    if (!m.isMesh) return
    resources.add(m.geometry)
    const mats = Array.isArray(m.material) ? m.material : [m.material]
    for (const mat of mats) {
      resources.add(mat)
      const map = (mat as THREE.MeshStandardMaterial).map
      if (map) resources.add(map)
    }
  })
  const calls = new Map<object, number>()
  for (const resource of resources)
    resource.addEventListener('dispose', () => calls.set(resource, (calls.get(resource) ?? 0) + 1))
  const scene = new THREE.Scene()
  scene.add(interior.group)
  interior.dispose()
  interior.dispose()
  assert.equal(interior.group.parent, null)
  assert.equal(calls.size, resources.size)
  for (const count of calls.values()) assert.equal(count, 1)
})

test('window and door apertures follow each supported wall and varying room dimensions', () => {
  for (const side of ['left', 'right', 'back'] as const) {
    const input = room()
    input.w = 8
    input.d = 3.7
    input.enclosure = { height: 3.1, windowWall: side, doorwayWall: side }
    const interior = createInterior(input)
    interior.group.updateMatrixWorld(true)
    const wall = required(interior.group, `wall-${side}`)
    const length = side === 'back' ? input.w : input.d
    const fromLocal = (x: number, y: number) => {
      const origin = wall.localToWorld(new THREE.Vector3(x, y, 0.3))
      const direction = new THREE.Vector3(0, 0, -1).transformDirection(wall.matrixWorld)
      return new THREE.Raycaster(origin, direction)
        .intersectObject(wall, true)
        .filter((hit) => hit.object.name === 'wall-surface')
    }
    assert.equal(fromLocal(length * 0.22, 1).length, 0, `${side} door`)
    assert.equal(fromLocal(length * 0.72, 1.5).length, 0, `${side} window`)
    const sky = required(wall, 'window-sky') as THREE.Mesh<THREE.PlaneGeometry>
    assert.ok(sky.geometry.parameters.width <= length * 0.39 + 1e-8)
    interior.dispose()
  }
})

test('rejects invalid dimensions before creating an interior', () => {
  const input = room()
  input.w = NaN
  assert.throws(() => createInterior(input), /dimensions/)
  const badRug = room()
  badRug.enclosure!.rug!.w = -1
  assert.throws(() => createInterior(badRug), /Rug/)
})

test('optional finish uses caller images, tracks camera parallax, and owns only textures', () => {
  let closes = 0
  const image = { width: 2048, height: 1024, close: () => closes++ } as unknown as ImageBitmap
  const interior = createInterior(room(), { oak: image, view: image, art: image })
  const wall = required(interior.group, 'wall-back')
  const pano = required(wall, 'window-panorama') as THREE.Mesh<
    THREE.PlaneGeometry,
    THREE.MeshBasicMaterial
  >
  assert.equal(pano.material.map?.image, image)
  assert.equal(wall.getObjectByName('window-near-landscape'), undefined)
  assert.ok(interior.group.getObjectByName('wall-art'))
  assert.ok(interior.group.getObjectByName('window-curtain'))
  assert.equal(interior.group.children.filter((child) => child.name === 'rug-binding').length, 4)
  const camera = new THREE.PerspectiveCamera()
  camera.position.set(2, 1.5, 2)
  interior.update(camera)
  const first = pano.material.map!.offset.x
  camera.position.set(5, 1.5, 2)
  interior.update(camera)
  assert.notEqual(pano.material.map!.offset.x, first)
  assert.ok(
    pano.material.map!.offset.x >= 0 && pano.material.map!.offset.x + pano.material.map!.repeat.x <= 1,
  )
  camera.position.set(3, 1.5, -1)
  interior.update(camera)
  assert.equal(wall.visible, false)
  let disposed = 0
  pano.material.map!.addEventListener('dispose', () => disposed++)
  interior.dispose()
  interior.dispose()
  assert.equal(disposed, 1)
  assert.equal(closes, 0)
})
