import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import type { GlbAsset, GlbPrimitive } from '../src/spatial/glb'
import { buildObject, finishFor } from '../plugins/forge-sculta/finish'

function asset(): GlbAsset {
  // Two perpendicular triangles share vertices, as in an indexed GLB without UVs.
  const primitive: GlbPrimitive = {
    positions: new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 2]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    color: 0xffffff,
    geometryKey: '0:0',
  }
  const part = {
    key: 'a',
    name: 'brass_shell',
    nodeIndex: 0,
    source: { localMatrix: [], worldMatrix: [] },
    proxy: { x: 0, y: 0, z: 0, w: 2, h: 2, d: 2, role: 'frame' as const, color: 0xffffff },
    primitives: [primitive],
  }
  return {
    digest: 'test',
    parts: [part, { ...part, key: 'b', name: 'brass_trim' }],
    source: { version: '2.0', bounds: { min: [0, 0, 0], max: [2, 2, 2] }, translation: [0, 0, 0] },
    diagnostics: [],
  }
}

test('named finishes and intelligent fallback', () => {
  assert.equal(finishFor('BRASS_cap').matter, 'brushed_steel')
  assert.equal(finishFor('walnut_body').matter, 'oak')
  assert.equal(finishFor('porcelain_cup').matter, 'porcelain')
  assert.equal(finishFor('granite_base').matter, 'granite')
  assert.equal(finishFor('steel_top').matter, 'brushed_steel')
  assert.equal(finishFor('dark_feet').matter, 'mill_steel')
  assert.equal(finishFor('wood handle').matter, 'oak')
  assert.equal(finishFor('unknown').matter, 'brushed_steel')
})

test('makes independently pickable parts with uniform physical scale and per-face UVs; disposes owned resources once', () => {
  const input = asset()
  const original = input.parts[0].primitives[0].positions.slice()
  const object = buildObject({ signal: new AbortController().signal, request() {} }, input)
  assert.equal(object.group.scale.x, 0.25)
  assert.deepEqual(object.group.rotation.toArray().slice(0, 3), [0, 0, 0])
  const [one, two] = object.group.children as THREE.Mesh[]
  assert.equal(one.name, 'brass_shell / 1')
  assert.equal(one.userData.partKey, 'a')
  assert.equal(one.material, two.material)
  assert.ok(one.castShadow && one.receiveShadow)
  const uv = one.geometry.getAttribute('uv')
  assert.equal(uv.count, 6)
  // Both perpendicular faces span the same 0.5 world units => 5 texture units.
  assert.equal(Math.abs(uv.getX(1) - uv.getX(0)), 5)
  assert.equal(Math.abs(uv.getX(5) - uv.getX(3)), 5)
  assert.deepEqual(input.parts[0].primitives[0].positions, original)
  object.group.updateMatrixWorld(true)
  const ray = new THREE.Raycaster(new THREE.Vector3(0.1, 0.1, 1), new THREE.Vector3(0, 0, -1))
  assert.ok(ray.intersectObject(one).length > 0)
  let geometries = 0,
    materials = 0
  one.geometry.addEventListener('dispose', () => geometries++)
  two.geometry.addEventListener('dispose', () => geometries++)
  ;(one.material as THREE.Material).addEventListener('dispose', () => materials++)
  object.dispose()
  object.dispose()
  assert.equal(geometries, 2)
  assert.equal(materials, 1)
  assert.equal(object.group.children.length, 0)
})

test('retains supplied UVs in owned buffers', () => {
  const input = asset()
  const primitive = input.parts[0].primitives[0]
  primitive.uvs = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1])
  const object = buildObject({ signal: new AbortController().signal, request() {} }, input)
  const mesh = object.group.children[0] as THREE.Mesh
  assert.deepEqual(Array.from(mesh.geometry.getAttribute('uv').array), Array.from(primitive.uvs))
  assert.notEqual(mesh.geometry.getAttribute('uv').array, primitive.uvs)
  assert.ok(mesh.geometry.index)
  object.dispose()
})
