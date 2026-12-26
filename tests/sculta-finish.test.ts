import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import type { GlbAsset, GlbPrimitive } from '../src/spatial/glb'
import { buildObject, finishFor } from '../plugins/forge-sculta/finish'
import type { PartFinish } from '../plugins/forge-sculta/finish'
import { finishes as library } from '../plugins/material-matsynth/library'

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

test('explicit bindings override names, share identical materials and release their leases', () => {
  const original = library.bind
  const bound: string[] = []
  let released = 0
  library.bind = (matter) => {
    bound.push(matter)
    return () => {
      released++
    }
  }
  try {
    const ctx = { signal: new AbortController().signal, request() {} }
    const object = buildObject(ctx, asset(), [
      { part: 'brass_shell', matter: 'oak', tint: 'ebony' },
      { part: 'brass_trim', matter: 'oak', tint: 'ebony' },
    ])
    const [one, two] = object.group.children as THREE.Mesh[]
    assert.deepEqual(bound, ['oak'])
    assert.equal(one.material, two.material)
    assert.equal((one.material as THREE.MeshPhysicalMaterial).color.getHex(), 0x34312e)
    object.dispose()
    object.dispose()
    assert.equal(released, 1)
  } finally {
    library.bind = original
  }
})

test('rejects incomplete, duplicate, unknown and ambiguous explicit bindings', () => {
  const ctx = { signal: new AbortController().signal, request() {} }
  const valid: PartFinish[] = [
    { part: 'brass_shell', matter: 'oak', tint: 'natural' },
    { part: 'brass_trim', matter: 'granite', tint: 'ivory' },
  ]
  assert.throws(() => buildObject(ctx, asset(), []), /Missing/)
  assert.throws(() => buildObject(ctx, asset(), [valid[0], valid[0]]), /Duplicate/)
  assert.throws(
    () => buildObject(ctx, asset(), [valid[0], { ...valid[1], part: 'missing' }]),
    /Unknown.*part/,
  )
  assert.throws(
    () =>
      buildObject(ctx, asset(), [valid[0], { ...valid[1], matter: 'unknown' as PartFinish['matter'] }]),
    /Unknown Matsynth/,
  )
  assert.throws(
    () => buildObject(ctx, asset(), [valid[0], { ...valid[1], tint: 'unknown' as PartFinish['tint'] }]),
    /Unknown.*tint/,
  )
  const ambiguous = asset()
  ambiguous.parts[1].name = ambiguous.parts[0].name
  assert.throws(() => buildObject(ctx, ambiguous, valid), /Duplicate.*name/)
})

test('glow changes materials on demand and restores their original emissive values', () => {
  const input = asset()
  input.parts[0].name = 'porcelain_lamp'
  let requests = 0
  const object = buildObject(
    {
      signal: new AbortController().signal,
      request() {
        requests++
      },
    },
    input,
  )
  const [one, two] = object.group.children as THREE.Mesh[]
  const lamp = one.material as THREE.MeshPhysicalMaterial
  const metal = two.material as THREE.MeshPhysicalMaterial
  const before = [lamp, metal].map((material) => [
    material.emissive.getHex(),
    material.emissiveIntensity,
  ])
  object.setGlow('mint')
  assert.equal(lamp.emissive.getHex(), 0x8bffcf)
  assert.equal(metal.emissive.getHex(), 0x8bffcf)
  assert.equal(requests, 1)
  object.setGlow('mint')
  assert.equal(requests, 1)
  object.setGlow(null)
  assert.deepEqual(
    [lamp, metal].map((material) => [material.emissive.getHex(), material.emissiveIntensity]),
    before,
  )
  assert.equal(requests, 2)
  object.dispose()
  object.setGlow('blue')
  assert.equal(requests, 2)
})

test('explicit emitters isolate the light even when casing and lens share a PBR recipe', () => {
  const object = buildObject({ signal: new AbortController().signal, request() {} }, asset(), [
    { part: 'brass_shell', matter: 'porcelain', tint: 'natural' },
    { part: 'brass_trim', matter: 'porcelain', tint: 'natural', emitter: true },
  ])
  const [shell, light] = object.group.children as THREE.Mesh<
    THREE.BufferGeometry,
    THREE.MeshPhysicalMaterial
  >[]
  object.setGlow('amber')
  assert.equal(shell.material.emissive.getHex(), 0)
  assert.equal(light.material.emissive.getHex(), 0xffa126)
  object.setGlow(null)
  assert.equal(light.material.emissive.getHex(), 0)
  object.dispose()
})
