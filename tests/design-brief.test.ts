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

test('facade rhythm uses both sides of the frontage on upper storeys', () => {
  const result = createDesignBrief(facade, { width: 12, depth: 8 })
  const obj = result.blueprint.objects[0]
  if (obj.kind !== 'widget') throw Error()
  const panes = compileAssembly(assemblySchema.parse(obj.config))
    .steps.flatMap((s) => s.pieces)
    .filter((p) => p.component === 'windows' && p.finish === 'glass' && p.at[1] > 3)
  assert.equal(panes.length, 2)
  assert.ok(panes.some((p) => p.at[0] < 0) && panes.some((p) => p.at[0] > 0))
})

test('observed wing, porch, terrace and finish produce editable structural geometry', () => {
  const result = createDesignBrief(
    {
      ...facade,
      massing: 'right',
      porch: 'present',
      terrace: 'present',
      wallMaterial: 'stone',
      roofTone: 'red',
    },
    { width: 12, depth: 8 },
  )
  const obj = result.blueprint.objects[0]
  if (obj.kind !== 'widget') throw Error()
  const initial = assemblySchema.parse(obj.config)
  const edited = assemblySchema.parse({
    ...initial,
    values: { wing_projection: 2, porch_projection: 1.5, terrace_projection: 1.2 },
  })
  const pieces = (c: typeof initial) => compileAssembly(c).steps.flatMap((s) => s.pieces)
  assert.deepEqual(initial.design.components?.find((c) => c.id === 'wing')?.parameters, [
    'wing_projection',
  ])
  for (const component of ['wing', 'porch', 'terrace'])
    assert.ok(pieces(initial).some((p) => p.component === component))
  const wing = (c: typeof initial) =>
    pieces(c).find((p) => p.component === 'wing' && p.shape === 'prism')!
  assert.ok(wing(edited).at[2] > wing(initial).at[2])
  const upperWindows = pieces(initial).filter(
    (p) => (p.component === 'windows' || p.component === 'wing') && p.finish === 'glass' && p.at[1] > 3,
  )
  assert.ok(upperWindows.some((p) => p.at[2] > 4.5) && upperWindows.some((p) => p.at[2] === 4))
  const roof = pieces(initial).find((p) => p.finish === 'stone' && p.tint === '#8c4c3a')
  assert.ok(roof)
})

test('wing component can be revised through Forma and terrace works without windows', async () => {
  const { reviseAssemblyComponent } = await import('../src/world-planner/assembly')
  const result = createDesignBrief(
    { ...facade, windows: 0, massing: 'right', terrace: 'present' },
    { width: 12, depth: 8 },
  )
  const { spec } = await assembleAssets(result.blueprint)
  reviseAssemblyComponent(spec, 'building', 'wing', { wing_projection: 2 })
  const config = assemblySchema.parse(spec.widgets![0].config)
  assert.equal(config.values.wing_projection, 2)
  assert.ok(
    compileAssembly(config)
      .steps.flatMap((s) => s.pieces)
      .some((p) => p.component === 'terrace'),
  )
  assert.throws(() => reviseAssemblyComponent(spec, 'building', 'wing', { door_angle: 0 }))
  const allDoor = createDesignBrief(
    { ...facade, windows: 0, doors: 4, massing: 'right' },
    { width: 12 },
  )
  const allDoorObj = allDoor.blueprint.objects[0]
  if (allDoorObj.kind !== 'widget') throw Error()
  assert.ok(assemblySchema.parse(allDoorObj.config).design.components?.some((c) => c.id === 'wing'))
})

test('a terrace has floor-level access, three rail runs and editable cantilever depth', () => {
  for (const massing of ['single', 'right', 'center', 'left']) {
    const result = createDesignBrief(
      { ...facade, massing, terrace: 'present', windows: massing === 'left' ? 0 : 8, doors: 2 },
      { width: 12, depth: 8, height: 6 },
    )
    const object = result.blueprint.objects[0]
    if (object.kind !== 'widget') throw Error()
    for (const depth of [0.5, 1.2, 1.5]) {
      const config = assemblySchema.parse({
        ...(object.config as object),
        values: { terrace_projection: depth },
      })
      const parts = compileAssembly(config)
        .steps.flatMap((s) => s.pieces)
        .filter((p) => p.component === 'terrace')
      const deck = parts.find((p) => p.finish === 'oak')!
      const opening = parts.find((p) => p.finish === 'glass')!
      assert.equal(deck.size[2], depth)
      assert.equal(deck.at[0], opening.at[0])
      assert.ok(Math.abs(opening.at[1] - opening.size[1] / 2 - (deck.at[1] - deck.size[1] / 2)) < 1e-6)
      const upper = parts.filter((p) => p.finish === 'metal' && p.at[1] > 4)
      assert.equal(upper.length, 3)
      assert.equal(upper.filter((p) => p.size[2] === depth).length, 2)
      assert.ok(Math.abs(upper[0].at[2] - (4 + depth - 0.04)) < 1e-6)
      assert.ok(parts.filter((p) => p.finish === 'metal' && p.size[1] > 0.8).length >= 10)
    }
  }
})

test('side lights cut through the wall, rescale with the footprint and remain opt-in conjecture', () => {
  for (const storeys of [1, 2, 4]) {
    const result = createDesignBrief(
      {
        ...facade,
        windows: 12,
        doors: 4,
        storeys,
        roof: 'hip',
        massing: 'right',
        terrace: 'present',
        porch: 'present',
      },
      { width: 24 },
    )
    const base = result.blueprint.objects[0]
    if (base.kind !== 'widget') throw Error()
    for (const depth of [2, 8.65, 30]) {
      const config = assemblySchema.parse({
        ...(base.config as object),
        values: { depth, side_glazing: 0.6, ridge_ratio: 0.65 },
      })
      const parts = compileAssembly(config).steps.flatMap((s) => s.pieces)
      const side = parts.filter((p) => p.component === 'side_windows' && p.finish === 'glass')
      assert.equal(side.length, 4 * storeys)
      for (const p of side) {
        assert.equal(Math.abs(p.at[2]), depth / 4)
        assert.ok(Math.abs(p.size[1] - 1.8) < 1e-6)
        // Look along the wall normal away from the centre mullion. Include room liners.
        const [, y, z] = p.at
        const opaque = parts.filter(
          (q) =>
            q.finish !== 'glass' &&
            q.rotate.every((v) => v === 0) &&
            Math.abs(q.at[0] - p.at[0]) < 0.18 &&
            Math.abs(q.at[1] - y) < q.size[1] / 2 &&
            Math.abs(q.at[2] - z - p.size[2] * 0.22) < q.size[2] / 2,
        )
        assert.deepEqual(opaque, [])
      }
      const hip = parts.find((p) => p.shape === 'pyramid')!
      assert.equal(hip.ridge, 24 * 0.65)
      assert.equal(hip.finish, 'slate')
    }
  }
  const blind = createDesignBrief({ ...facade, windows: 0 }).blueprint.objects[0]
  if (blind.kind !== 'widget') throw Error()
  assert.equal(
    compileAssembly(assemblySchema.parse(blind.config))
      .steps.flatMap((s) => s.pieces)
      .filter((p) => p.component === 'side_windows').length,
    0,
  )
})

test('ridged solids reject incompatible shapes and out-of-bounds ridge lengths', () => {
  const base = createDesignBrief({ ...facade, roof: 'hip' }).blueprint.objects[0]
  if (base.kind !== 'widget') throw Error()
  for (const patch of [{ ridge: -1 }, { ridge: 'width+1' }, { shape: 'box' }]) {
    const config = assemblySchema.parse(base.config)
    Object.assign(config.design.steps.find((s) => s.id === 'roof')!.pieces[0], patch)
    assert.throws(() => assemblySchema.parse(config), /棱长/)
  }
})
