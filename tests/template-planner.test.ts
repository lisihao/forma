import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assemblySchema, compileAssembly } from '../src/composer/assembly'
import { generateTemplateDesign, lowerTemplateProposal } from '../tools/design/template-planner'

// Synthetic transport fixture, not a model response or a library template.
const draft = {
  title: 'Object study',
  category: 'Furniture',
  tags: ['wood'],
  dimensions: [1.2, 0.9, 0.5],
  editableAxes: ['width', 'height'],
  parts: [
    {
      name: 'Lower',
      shape: 'box',
      finish: 'oak',
      size: [0.8, 0.2, 0.6],
      attach: 'root',
      offset: [0, 0],
    },
    {
      name: 'Middle',
      shape: 'cylinder',
      finish: 'metal',
      size: [0.2, 0.5, 0.2],
      attach: 'top',
      offset: [0, 0],
    },
    {
      name: 'Upper',
      shape: 'box',
      finish: 'oak',
      size: [0.7, 0.2, 0.5],
      attach: 'top',
      offset: [0, 0],
    },
  ],
}
test('model proportions lower to real Assembly, preserve relationships, and scale only chosen axes', () => {
  const result = lowerTemplateProposal(draft)
  assert.deepEqual(
    result.config.design.parameters.map((p) => p.key),
    ['width', 'height'],
  )
  assert.equal(result.config.design.components?.length, 3)
  const before = compileAssembly(result.config).steps.flatMap((s) => s.pieces)
  assert.equal(before.length, 3)
  assert.ok(Math.abs(Math.min(...before.map((p) => p.at[1] - p.size[1] / 2))) < 0.00001)
  assert.ok(
    Math.abs(before[0].at[1] + before[0].size[1] / 2 - (before[1].at[1] - before[1].size[1] / 2)) <
      0.00001,
  )
  const changed = compileAssembly(
    assemblySchema.parse({ ...result.config, values: { width: 1.5 } }),
  ).steps.flatMap((s) => s.pieces)
  assert.ok(changed[0].size[0] > before[0].size[0])
  assert.equal(changed[0].size[1], before[0].size[1])
  assert.equal(changed[0].size[2], before[0].size[2])
})
test('reject disconnected, invalid, private-looking, excessive or executable model output', () => {
  const far = structuredClone(draft)
  far.parts[2].attach = 'root'
  assert.throws(() => lowerTemplateProposal(far), /顺序/)
  const duplicate = structuredClone(draft)
  duplicate.editableAxes = ['width', 'width']
  assert.throws(() => lowerTemplateProposal(duplicate), /重复/)
  assert.throws(() => lowerTemplateProposal({ ...draft, title: 'foo@example.com' }))
  assert.throws(() => lowerTemplateProposal({ ...draft, title: 'x'.repeat(49) }))
  assert.throws(() => lowerTemplateProposal({ ...draft, category: 'x'.repeat(41) }))
  assert.throws(() => lowerTemplateProposal({ ...draft, tags: ['x'.repeat(41)] }))
  const injection = structuredClone(draft)
  ;(injection.parts[0].size as unknown[])[0] = 'process.exit()'
  assert.throws(() => lowerTemplateProposal(injection))
  assert.throws(() => lowerTemplateProposal({ ...draft, script: 'alert(1)' }))
})
test('input consent and image format are checked before any native call', async () => {
  await assert.rejects(generateTemplateDesign({ brief: 'x' }, new AbortController().signal), /确认/)
  await assert.rejects(
    generateTemplateDesign(
      { brief: 'x', approved: true, image: Buffer.from('not an image at all').toString('base64') },
      new AbortController().signal,
    ),
    /图片/,
  )
})

test('all face relations resolve adjacent bounding faces without invented pieces', () => {
  const relations = [
    ['left', 0, -1],
    ['right', 0, 1],
    ['bottom', 1, -1],
    ['top', 1, 1],
    ['back', 2, -1],
    ['front', 2, 1],
  ] as const
  for (const [attach, axis, sign] of relations) {
    const model = structuredClone(draft)
    model.parts[1].attach = attach
    model.parts[1].offset = [0.2, -0.2]
    const config = lowerTemplateProposal(model).config
    const before = compileAssembly(config).steps.flatMap((s) => s.pieces)
    const distance = (before[1].at[axis] - before[0].at[axis]) * sign
    assert.ok(Math.abs(distance - (before[0].size[axis] + before[1].size[axis]) / 2) < 0.00001, attach)
    const edited = compileAssembly(
      assemblySchema.parse({ ...config, values: { width: 1.5, height: 1.1 } }),
    ).steps.flatMap((s) => s.pieces)
    const distanceEdited = (edited[1].at[axis] - edited[0].at[axis]) * sign
    assert.ok(
      Math.abs(distanceEdited - (edited[0].size[axis] + edited[1].size[axis]) / 2) < 0.00001,
      attach,
    )
  }
})
