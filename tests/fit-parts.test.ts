import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Matrix3, Matrix4, Vector3 } from 'three'
import { createWorldAssetLoader } from '../src/studio/world-assets'
import { solids } from '../src/spatial/space-contract'
import { pieceMatrix } from '../src/spatial/asset-view'
import { importGlb } from '../src/spatial/glb'
import type { Piece } from '../src/spatial/upholstery'

const path = '/objects/forma-sofa-pbr.glb'
const bytes = new Uint8Array(await readFile(new URL('../public' + path, import.meta.url)))
const source = await importGlb(bytes)
const sourceSeat = source.parts.find((p) => p.key === 'sofa-seat-center')!
const base = sourceSeat.proxy
const input = () =>
  solids([
    {
      ...base,
      x: 0.3,
      y: 0.8,
      z: -0.4,
      w: 0.8,
      h: 0.3,
      d: 0.9,
      yaw: 0.37,
      tilt: 0.21,
      roll: -0.16,
      color: 0x9eaaad,
    },
    { ...base, x: -0.5, y: 0.8, z: 0.2, w: 0.8, h: 0.3, d: 0.9, color: 0x9eaaad },
    { role: 'leg', x: 0.4, y: 0.15, z: 0.3, w: 0.07, h: 0.3, d: 0.07, color: 0x92653f },
    { role: 'headrest', x: 0, y: 1.1, z: 0, w: 0.3, h: 0.2, d: 0.15, color: 0x777777 },
  ])

test('registered PBR source is fitted per target while preserving geometry, normal, texture and identity', async () => {
  let reads = 0
  const loader = createWorldAssetLoader(async () => {
    reads++
    return bytes
  })
  const cached = await loader.object(path)
  const before = cached.parts.map((p) =>
    p.primitives.map((q) => ({
      positions: q.positions.slice(),
      normals: q.normals.slice(),
      factor: q.material?.baseColorFactor.slice(),
    })),
  )
  const model = input(),
    result = await loader.fit(path, model)
  assert.equal(reads, 1)
  assert.deepEqual(
    result.parts.map((p) => p.key),
    ['0', '1', '2', '3'],
  )
  const fitted = result.parts[0].primitives[0]
  assert.ok(fitted.material?.baseColorTexture && fitted.material.normalTexture)
  assert.ok(fitted.uvs && fitted.uvs.length > 0)
  assert.notEqual(fitted.positions, sourceSeat.primitives[0].positions)
  assert.notDeepEqual(
    fitted.material.baseColorFactor,
    sourceSeat.primitives[0].material!.baseColorFactor,
  )
  const original = sourceSeat.primitives[0]
  const sourceMatrix = pieceMatrix({ ...base, yaw: 0, tilt: 0, roll: 0 }).invert()
  const matrix = pieceMatrix(model.pieces[0])
    .multiply(
      new Matrix4().makeScale(
        model.pieces[0].w / base.w,
        model.pieces[0].h / base.h,
        model.pieces[0].d / base.d,
      ),
    )
    .multiply(sourceMatrix)
  const expected = new Vector3().fromArray(original.positions).applyMatrix4(matrix)
  const normal = new Vector3()
    .fromArray(original.normals)
    .applyMatrix3(new Matrix3().getNormalMatrix(matrix))
    .normalize()
  assert.ok(expected.distanceTo(new Vector3().fromArray(fitted.positions)) < 1e-5)
  assert.ok(normal.distanceTo(new Vector3().fromArray(fitted.normals)) < 1e-5)
  const local = pieceMatrix(model.pieces[0]).invert(),
    bounds = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity]
  for (let i = 0; i < fitted.positions.length; i += 3) {
    const v = new Vector3().fromArray(fitted.positions, i).applyMatrix4(local)
    for (const [axis, value] of [v.x, v.y, v.z].entries()) {
      bounds[axis * 2] = Math.min(bounds[axis * 2], value)
      bounds[axis * 2 + 1] = Math.max(bounds[axis * 2 + 1], value)
    }
  }
  for (const [axis, size] of [model.pieces[0].w, model.pieces[0].h, model.pieces[0].d].entries()) {
    assert.ok(Math.abs(bounds[axis * 2] + size / 2) < 1e-4)
    assert.ok(Math.abs(bounds[axis * 2 + 1] - size / 2) < 1e-4)
  }
  const leg = result.parts[2].primitives[0]
  assert.match(leg.geometryKey, /fallback/)
  assert.ok(leg.material?.baseColorTexture, 'fallback keeps related finish')
  assert.match(result.parts[3].primitives[0].geometryKey, /fallback/)
  for (const [i, p] of cached.parts.entries())
    for (const [j, q] of p.primitives.entries()) {
      assert.deepEqual(q.positions, before[i][j].positions)
      assert.deepEqual(q.normals, before[i][j].normals)
      assert.deepEqual(q.material?.baseColorFactor, before[i][j].factor)
    }
})

test('rejects unknown or mismatched sources, invalid inputs and excessive geometry', async () => {
  let reads = 0
  const loader = createWorldAssetLoader(async () => {
    reads++
    return bytes
  })
  await assert.rejects(loader.fit('/objects/unknown.glb', input()), /不支持/)
  await assert.rejects(loader.fit('/objects/forma-studio-lamp-v99.glb', input()), /不支持/)
  const invalid = input()
  invalid.pieces[0].x = Infinity
  await assert.rejects(loader.fit(path, invalid), /参数无效/)
  const invalidRole = input()
  invalidRole.pieces[0].role = 'bogus' as Piece['role']
  await assert.rejects(loader.fit(path, invalidRole), /参数无效/)
  assert.equal(reads, 0)
  // The registered lamp exists. A loader that returns sofa bytes for it must
  // fail the identity check rather than falling back to procedural geometry.
  await assert.rejects(loader.fit('/objects/forma-studio-lamp.glb', input()), /已登记原型不匹配/)
  assert.equal(reads, 1)
  const consoleBytes = new Uint8Array(
    await readFile(new URL('../public/objects/forma-console-v2.glb', import.meta.url)),
  )
  const wrong = createWorldAssetLoader(async () => consoleBytes)
  await assert.rejects(wrong.fit(path, input()), /不匹配/)
  const huge = input()
  huge.pieces = Array.from({ length: 161 }, () => ({ ...huge.pieces[0] }) as Piece)
  await assert.rejects(loader.fit(path, huge), /几何扩展过大/)
})

test('snapshots target parts before awaiting the resource', async () => {
  let release!: (data: Uint8Array) => void
  const loader = createWorldAssetLoader(
    () =>
      new Promise((resolve) => {
        release = resolve
      }),
  )
  const model = input()
  const result = loader.fit(path, model)
  model.pieces[0].x = Infinity
  release(bytes)
  const fitted = await result
  assert.ok(fitted.parts[0].primitives[0].positions.every(Number.isFinite))
})
