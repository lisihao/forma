import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDesignBrief } from '../src/habitat/design-brief'
import { assembleAssets } from '../src/world-ir/compiler'
import { compileAssembly, assemblySchema } from '../src/composer/assembly'

const facade = {
  description: '红色墙面',
  roof: 'gable',
  storeys: 2,
  windows: 4,
  doors: 1,
  widthRatio: 1.5,
  wallColour: 'red',
  uncertainty: '后方不可见',
}
test('visual observations produce validated editable World IR and retain dimension provenance', async () => {
  const result = createDesignBrief(facade, { width: 12 })
  assert.deepEqual(result.brief.dimensions.user, { width: 12 })
  assert.deepEqual(result.brief.dimensions.measured, {})
  assert.equal(result.brief.dimensions.inferred.height, 6)
  assert.equal(Object.hasOwn(result.brief.dimensions.inferred, 'width'), false)
  assert.match(result.brief.dimensions.unconfirmed[0], /实际尺度/)
  const assembled = await assembleAssets(result.blueprint)
  const object = result.blueprint.objects[0]
  assert.equal(object.kind, 'widget')
  if (object.kind !== 'widget') throw Error()
  const config = assemblySchema.parse(object.config)
  const before = compileAssembly(config)
  const after = compileAssembly(assemblySchema.parse({ ...config, values: { width: 14 } }))
  assert.equal(before.steps[0].pieces[0].size[0], 12.3)
  assert.equal(after.steps[0].pieces[0].size[0], 14.3)
  assert.equal(assembled.spec.widgets?.[0].type, 'assembly')
})
test('different visual observations change the construction and invalid model output is rejected', () => {
  const first = createDesignBrief(facade)
  const second = createDesignBrief({ ...facade, roof: 'flat', windows: 2, wallColour: 'white' })
  assert.notDeepEqual(first.blueprint.objects[0], second.blueprint.objects[0])
  assert.throws(() => createDesignBrief({ ...facade, windows: 200 }))
  assert.throws(() => createDesignBrief({ ...facade, injected: 'source code' }))
})

test('local correction retains model observation and recompiles without another model call', async () => {
  const { reviseBrief } = await import('../tools/design/brief')
  const revised = reviseBrief({
    observation: facade,
    corrections: { storeys: 3 },
    dimensions: { width: 12 },
  })
  assert.equal(revised.evidence.origin, 'local-revision')
  assert.equal(revised.evidence.observation.storeys, 2)
  assert.equal(revised.evidence.corrections.storeys, 3)
  assert.equal(revised.brief.dimensions.user.width, 12)
  assert.equal(revised.brief.dimensions.inferred.height, 9)
  assert.throws(() => reviseBrief({ observation: facade, corrections: { storeys: 30 } }))
  const object = revised.blueprint.objects[0]
  if (object.kind !== 'widget') throw Error()
  const config = assemblySchema.parse(object.config)
  assert.ok(config.design.components?.some((c) => c.id === 'door'))
  assert.ok(config.design.components?.some((c) => c.id === 'windows'))
  assert.ok(config.design.components?.some((c) => c.id === 'interior_furniture'))
  const opened = compileAssembly(config)
    .steps.flatMap((s) => s.pieces)
    .find((p) => p.component === 'door')!
  const closed = compileAssembly(assemblySchema.parse({ ...config, values: { door_angle: 0 } }))
    .steps.flatMap((s) => s.pieces)
    .find((p) => p.component === 'door')!
  assert.notDeepEqual(opened.at, closed.at)
})

test('explicitly supplied measurements remain distinct from assumptions and user goals', () => {
  const result = createDesignBrief(facade, { width: 12 }, { depth: 8 })
  assert.deepEqual(result.brief.dimensions.measured, { depth: 8 })
  assert.equal(Object.hasOwn(result.brief.dimensions.inferred, 'depth'), false)
  assert.throws(() => createDesignBrief(facade, { width: 12 }, { width: 13 }))
})

test('roof and gables stay joined when the building dimensions change', () => {
  const result = createDesignBrief(facade, { width: 12, depth: 8 })
  const obj = result.blueprint.objects[0]
  if (obj.kind !== 'widget') throw Error()
  const base = assemblySchema.parse(obj.config)
  for (const depth of [8, 12]) {
    const config = assemblySchema.parse({ ...base, values: { depth } })
    const roof = compileAssembly(config).steps.find((s) => s.id === 'roof')!
    const planes = roof.pieces.filter((p) => p.shape === 'box' && Math.abs(p.rotate[0]) > 20)
    const gables = roof.pieces.filter((p) => p.shape === 'prism')
    assert.equal(planes.length, 2)
    assert.equal(gables.length, 2)
    const h = config.design.parameters.find((p) => p.key === 'height')!.initial
    for (const plane of planes) {
      const ridgeY = plane.at[1] + (depth / 4) * Math.tan((Math.abs(plane.rotate[0]) * Math.PI) / 180)
      assert.ok(Math.abs(ridgeY - (h + depth / 4)) < 0.00001)
    }
    for (const end of gables) assert.equal(end.at[1] + end.size[1] / 2, h + depth / 4)
    const a = (12 * Math.PI) / 180
    assert.ok(
      config.scale *
        Math.max(12.74 * Math.cos(a) + 8.5 * Math.sin(a), 8.5 * Math.cos(a) + 12.74 * Math.sin(a)) <=
        1.050001,
    )
  }
  const hip = createDesignBrief({ ...facade, roof: 'hip' })
  const hipObj = hip.blueprint.objects[0]
  if (hipObj.kind !== 'widget') throw Error()
  assert.ok(
    compileAssembly(assemblySchema.parse(hipObj.config))
      .steps.find((s) => s.id === 'roof')!
      .pieces.some((p) => p.shape === 'pyramid'),
  )
})
