import { test } from 'node:test'
import assert from 'node:assert/strict'
import { worldFurnishingPlan } from '../src/habitat/stage-resources'

test('world furnishing declarations select only the necessary lightmaps and room assets', () => {
  const desk = worldFurnishingPlan({ furnishing: { kind: 'desk' } })
  assert.equal(desk.kind, 'desk')
  assert.deepEqual(desk.previewPaths, ['/habitat/desk-preview.webp'])
  assert.ok(desk.paths.includes(desk.previewPaths[0]))
  assert.ok(desk.paths.includes('/habitat/oak.webp'))
  assert.ok(!desk.paths.some((p) => /\.ktx2$|basis\.wasm|courtyard\.webp|vase\.fgp/.test(p)))
  const room = worldFurnishingPlan({ furnishing: { kind: 'room', lightmap: 'modern-studio' } })
  assert.deepEqual(room.previewPaths, [])
  assert.ok(room.paths.includes('/habitat/modern-studio.ktx2'))
  assert.ok(room.paths.includes('/habitat/basis.wasm.gzip'))
  assert.ok(!room.paths.includes('/habitat/jiangnan-study.ktx2'))
  const legacy = worldFurnishingPlan()
  assert.ok(legacy.paths.includes('/habitat/modern-studio.ktx2'))
  assert.ok(legacy.paths.includes('/habitat/jiangnan-study.ktx2'))
  assert.throws(
    () => worldFurnishingPlan({ furnishing: { kind: 'desk', lightmap: 'modern-studio' } }),
    /cannot bind/,
  )
})
