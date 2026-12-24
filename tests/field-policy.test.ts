import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateModelInput, validateModelResult } from '../tools/model-planner.mjs'
import {
  bindStackPolicy,
  prepareStackPrompt,
  readStackPolicy,
  stackReceiptSchema,
} from '../src/composer/stack-plan'
import { parseStackSpec } from '../src/spatial/stacks'
import replay from '../examples/field/replay.json'
import brief from '../examples/field/brief.json'

const { prompt, ...manifest } = brief
const receipt = replay.receipt
const input = validateModelInput({ mode: 'stack', prompt: prepareStackPrompt(prompt) })

test('stack planner transport carries only text and a usage-accounted policy', () => {
  assert.deepEqual(input, { mode: 'stack', prompt: replay.sent })
  assert.throws(() => validateModelInput({ ...input, inventory: brief.items }))
  assert.throws(() => validateModelInput({ ...input, slots: [] }))
  assert.throws(() => prepareStackPrompt('   '))
  assert.throws(() => prepareStackPrompt('x'.repeat(501)))
  assert.throws(() => prepareStackPrompt('x\u0000x'))
  assert.deepEqual(validateModelResult(receipt, input), stackReceiptSchema.parse(receipt))
  for (const v of [
    { ...receipt, output: [] },
    { ...receipt, stack: { ...receipt.stack, move: true } },
    { ...receipt, stack: { ...receipt.stack, scope: 'do' } },
    { ...receipt, stack: { ...receipt.stack, columns: 1.5 } },
    { ...receipt, stack: { ...receipt.stack, order: 'yes' } },
    { ...receipt, stack: { ...receipt.stack, tiers: Number.MAX_SAFE_INTEGER + 1 } },
    { ...receipt, usage: { input: 2, output: 1, cached: 3 } },
  ]) {
    assert.throws(() => validateModelResult(v, input))
    assert.equal(stackReceiptSchema.safeParse(v).success, false)
  }
})

test('an incomplete or external request never supplies editable defaults', () => {
  for (const change of [
    { columns: 0 },
    { balanceT: -1 },
    { site: '未知' },
    { heavyBelow: '未知' },
    { order: '未知' },
  ]) {
    const r = readStackPolicy(prompt, { ...receipt.stack, ...change })
    assert.equal(r.decision, 'clarify')
    assert.ok(!('fields' in r) && !('plan' in r))
  }
  const refused = readStackPolicy(prompt, { ...receipt.stack, scope: '外部操作', columns: 99 })
  assert.equal(refused.decision, 'reject')
  assert.ok(!('fields' in refused) && !('plan' in refused))
})

test('out-of-range drafts retain typed values without binding until corrected', () => {
  const data = parseStackSpec(manifest)
  const r = readStackPolicy(prompt, { ...receipt.stack, tiers: 7, cellLimitT: 61 })
  assert.ok(r.decision === 'clarify' && r.fields)
  assert.deepEqual(r.fields, { ...data.plan, tiers: 7, cellLimitT: 61 })
  assert.throws(() => bindStackPolicy(data, r.fields!))
  const { app, returned } = bindStackPolicy(data, { ...r.fields, tiers: 1, cellLimitT: 16, columns: 2 })
  assert.deepEqual(returned, ['FX24', 'YU46', 'BL71', 'TR85'])
  assert.deepEqual(app.spec.slots, [['CX17'], ['MA33'], ['KG52'], ['PW68']])
  assert.deepEqual(app.spec.items, data.items)
  assert.deepEqual(data, manifest)
  assert.equal(r.fields.tiers, 7)
})

test('policy decisions follow typed output and flag missing evidence without substituting numbers', () => {
  const raw = { ...receipt.stack, site: '列车', columns: 5, order: '不限', balanceT: 0 }
  const r = readStackPolicy('在同一批货物上试另一种方案', raw)
  assert.ok(r.decision === 'apply')
  assert.deepEqual(r.plan, { ...brief.plan, site: 'rail', columns: 5, order: false, balanceT: 0 })
  assert.equal(r.warnings.length, 4)
  assert.equal(prepareStackPrompt('每排五格、限重三十六吨'), '每排5格、限重36吨')
})
