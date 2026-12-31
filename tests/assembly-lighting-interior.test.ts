import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assemblySchema, compileAssembly } from '../src/composer/assembly'
import { generateInterior } from '../src/world-ir/interior-layout'

function build(width: number, depth: number, height: number, storeys: number, desk = 0.75) {
  const interior = generateInterior({ storeys, windows: 3, doors: 1 })
  const params = [
    ['width', width],
    ['depth', depth],
    ['height', height],
  ].map(([key, initial]) => ({ key, label: key, min: 0, max: 30, step: 0.01, unit: 'm', initial }))
  const config = assemblySchema.parse({
    scale: 0.1,
    values: { interior_desk_h: desk },
    design: {
      parameters: [...params, ...interior.parameters],
      components: interior.components,
      steps: [
        {
          id: 'shell',
          title: 'shell',
          pieces: [{ size: [width, 0.1, depth], at: [0, 0.05, 0], finish: 'stone' }],
        },
        ...interior.steps,
      ],
    },
  })
  return { config, interior, pieces: compileAssembly(config).steps[1].pieces }
}
test('interior generates bounded, editable 3D pieces for small and large rooms', () => {
  for (const [w, d, h, s] of [
    [2, 2, 2.3, 1],
    [8, 6, 3, 1],
    [30, 30, 18, 4],
  ]) {
    const { interior, pieces } = build(w, d, h, s)
    assert.equal(pieces.length, 43)
    assert.equal(pieces.filter((p) => p.light).length, 2)
    assert.equal(interior.components.length, 6)
    const floor = pieces.find((p) => p.component === 'interior_floor')!
    assert.ok(Math.abs(floor.at[1] - floor.size[1] / 2 - 0.101) < 1e-9)
    const floorFurniture = pieces.filter((p) => p.component === 'interior_furniture' && p.at[1] < 1.25)
    for (const p of floorFurniture) {
      assert.ok(p.at[0] + p.size[0] / 2 < 0, 'workspace remains left of entrance axis')
      assert.ok(p.at[2] + p.size[2] / 2 < d / 2 - 0.1, 'workspace remains away from doorway')
    }
  }
})
test('desk-height edit changes furniture and attached lamp without changing unrelated parts', () => {
  const before = build(8, 6, 3, 1, 0.75).pieces
  const after = build(8, 6, 3, 1, 0.95).pieces
  const a = before.find((p) => p.component === 'interior_furniture' && p.light)!
  const b = after.find((p) => p.component === 'interior_furniture' && p.light)!
  assert.ok(Math.abs(b.at[1] - a.at[1] - 0.2) < 1e-8)
  assert.deepEqual(
    before.filter((p) => p.component === 'interior_board'),
    after.filter((p) => p.component === 'interior_board'),
  )
})
