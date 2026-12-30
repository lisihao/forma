import assert from 'node:assert/strict'
import test from 'node:test'
import { buildActionPackage, type ActionRecipe } from '../src/world-capabilities/parametric-package'
import { bindingFor, capabilityArchive, type CapabilityItem } from '../src/world-capabilities/schema'
import { executeProgram, verifyCapabilityPackage } from '../src/world-capabilities/verification'

const recipe = (): ActionRecipe => ({
  id: 'bounded-difference',
  title: 'Bounded difference',
  verbs: ['calculate difference'],
  entityKind: 'component',
  source:
    'if (n != 2 || in[0] < 0 || in[1] < 0) invalid; if (in[0] > in[1]) infeasible; emit(in[1] - in[0]);',
  cases: [
    { input: [4, 12], expected: 8 },
    { input: [7, 7], expected: 0 },
    { input: [5, 2], expected: 'infeasible' },
    { input: [-1, 2], expected: 'invalid_input' },
  ],
})

test('author recipe is compiled, all declared cases really execute and the archive accepts its receipt', async () => {
  const pkg = await buildActionPackage(recipe())
  assert.equal(pkg.verification.provenance.source, 'human_supplied')
  assert.deepEqual(pkg.verification.provenance.usage, {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    unknownUsageCalls: 0,
  })
  assert.equal(pkg.verification.cases.length, 4)
  assert.deepEqual(
    pkg.verification.cases.map(({ actualStatus, actualCost, passed }) => [
      actualStatus,
      actualCost,
      passed,
    ]),
    [
      ['ok', 8, true],
      ['ok', 0, true],
      ['infeasible', undefined, true],
      ['invalid_input', undefined, true],
    ],
  )
  assert.ok(pkg.verification.measuredLimits.wasmBytes > 8)
  assert.equal(pkg.verification.measuredLimits.memoryBytes, 65536)
  assert.equal(pkg.verification.measuredLimits.sampleOutputBytes, 8)
  assert.ok(pkg.verification.provenance.timingsMs.total >= pkg.verification.provenance.timingsMs.verify)
  assert.equal(pkg.source, undefined, 'DSL source must not be mislabeled as another language')
  const item: CapabilityItem = {
    definition: pkg.definition,
    artifact: pkg.artifact,
    verification: pkg.verification,
    binding: bindingFor(pkg.definition, 'alpha', 1),
  }
  const archive = capabilityArchive.parse({
    version: 1,
    items: [item],
    targets: [{ id: 'alpha', generation: 1, present: true }],
  })
  const output = await executeProgram(archive.items[0], [10, 23], new AbortController().signal)
  assert.deepEqual(output.summary, { status: 'ok', cost: 13 })
  assert.equal(output.result.status, 'ok')
  pkg.verification.cases[0].actualCost = 99
  const cached = await buildActionPackage(recipe())
  assert.equal(cached.verification.cases[0].actualCost, 8)
  assert.notEqual(cached, pkg)
})

test('false answers, malformed recipes and multi-value output do not create a passing receipt', async () => {
  const wrong = recipe()
  wrong.cases[0].expected = 999
  await assert.rejects(buildActionPackage(wrong), /case_failed:1/)
  const extra = recipe()
  extra.id = 'multiple-values'
  extra.source = 'if (in[0] > in[1]) infeasible; emit(1, 2);'
  await assert.rejects(buildActionPackage(extra), /invalid_output/)
  for (const invalid of [
    { ...recipe(), cases: recipe().cases.filter((item) => typeof item.expected === 'number') },
    { ...recipe(), cases: [recipe().cases[0], recipe().cases[0], recipe().cases[2]] },
    { ...recipe(), cases: [{ input: [], expected: 1 }, recipe().cases[2]] },
    { ...recipe(), source: '{"body":[]}' },
    { ...recipe(), source: 'emit(unknown);' },
    { ...recipe(), entityKind: '../target' },
    { ...recipe(), injected: 'private' },
  ])
    await assert.rejects(buildActionPackage(invalid as ActionRecipe))
})

test('host replay rejects altered code and false historical receipts', async () => {
  const pkg = await buildActionPackage(recipe())
  const forged = structuredClone(pkg)
  forged.verification.cases[0].actualCost = 123
  await assert.rejects(verifyCapabilityPackage(forged), /算例不符/)
  const corrupt = structuredClone(pkg)
  const original = atob(corrupt.artifact.wasmBase64)
  corrupt.artifact.wasmBase64 = btoa(
    original.slice(0, -1) + String.fromCharCode(original.charCodeAt(original.length - 1) ^ 1),
  )
  await assert.rejects(verifyCapabilityPackage(corrupt), /digest mismatch/)
})
