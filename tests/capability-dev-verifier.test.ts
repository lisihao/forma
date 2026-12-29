import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  c,
  encodeModule,
  g,
  iff,
  loop,
  op,
  ret,
  store,
} from '../plugins/compute-wasm-local/solvers/encoder'
import { reverifyPackage, verifyCases } from '../tools/capability-dev/verifier'
import type { CapabilityDefinition, TestCase } from '../tools/capability-dev/contract'

const binary = encodeModule([
  {
    name: 'run',
    params: ['inPtr', 'inLen', 'outPtr'],
    locals: [],
    result: true,
    body: [
      iff(op('lt_s', g('inLen'), c(2)), [ret(c(0))]),
      store(g('outPtr'), c(1)),
      store(op('add', g('outPtr'), c(4)), c(7)),
      ret(c(2)),
      ret(c(0)),
    ],
  },
])
const digest = createHash('sha256').update(binary).digest('hex')
const definition: CapabilityDefinition = {
  id: 'test-capability',
  version: '1.0.0',
  title: { zh: '测试', en: 'Test' },
  summary: 'A small public test.',
  verbs: ['test'],
  digest,
  runtime: 'wasm-local',
  applicability: { entityKinds: ['book'] },
  io: {
    inputFormat: 'i32 array',
    outputFormat: 'cost',
    metricLabel: { zh: '成本', en: 'cost' },
    outputRule: { kind: 'cost-scalars', minLength: 1, maxLength: 1 },
  },
  triggers: ['manual'],
  allowedEffects: ['show-summary'],
  budget: { maxMemoryBytes: 65536, timeoutMs: 1500, maxOutputBytes: 32 },
  samples: [{ key: 'public', label: 'public', values: [1, 2] }],
  requires: 'book',
}
const cases: TestCase[] = [
  { name: 'works', input: [1, 2], expectedStatus: 'ok', expectedCost: 7 },
  { name: 'counterexample', input: [1], expectedStatus: 'infeasible' },
  { name: 'missing', input: null, expectedStatus: 'missing_data' },
]

test('verifier runs the Worker, measures output and rejects incorrect claims', async () => {
  const result = await verifyCases(definition, binary, cases)
  assert.equal(result.passed, true)
  assert.equal(result.measuredLimits.wasmBytes, binary.length)
  assert.equal(result.measuredLimits.memoryBytes, 65536)
  assert.equal(result.measuredLimits.sampleOutputBytes, 8)
  assert.deepEqual(
    result.cases.map((row) => row.actualStatus),
    ['ok', 'infeasible', 'missing_data'],
  )
  assert.equal(
    (await verifyCases(definition, binary, [{ ...cases[0], expectedCost: 8 }, cases[1]])).passed,
    false,
  )
  assert.equal((await verifyCases(definition, binary, [cases[0], cases[2]])).passed, false)
  const badRule = {
    ...definition,
    io: { ...definition.io, outputRule: { kind: 'cost-scalars' as const, minLength: 2, maxLength: 3 } },
  }
  assert.equal((await verifyCases(badRule, binary, cases)).cases[0].actualStatus, 'invalid_output')
})

test('signature and digest are checked before execution', async () => {
  const altered = Uint8Array.from(binary)
  const pattern = [0x60, 3, 0x7f, 0x7f, 0x7f, 1, 0x7f]
  const offset = altered.findIndex((_, index) =>
    pattern.every((value, i) => altered[index + i] === value),
  )
  assert.ok(offset >= 0)
  altered[offset + 2] = 0x7d // first unused parameter becomes f32, keeping a valid module
  assert.equal(WebAssembly.validate(altered), true)
  await assert.rejects(
    verifyCases(
      { ...definition, digest: createHash('sha256').update(altered).digest('hex') },
      altered,
      cases,
    ),
    /ABI/,
  )
  await assert.rejects(verifyCases({ ...definition, digest: '0'.repeat(64) }, binary, cases), /digest/)
  const abort = new AbortController()
  abort.abort()
  await assert.rejects(verifyCases(definition, binary, cases, abort.signal), { name: 'AbortError' })
})

test('timeout and triple output rules are verified against the Worker', async () => {
  const infinite = encodeModule([
    {
      name: 'run',
      params: ['inPtr', 'inLen', 'outPtr'],
      locals: [],
      result: true,
      body: [loop(c(1), []), ret(c(0))],
    },
  ])
  const timeoutDefinition: CapabilityDefinition = {
    ...definition,
    digest: createHash('sha256').update(infinite).digest('hex'),
    budget: { ...definition.budget, timeoutMs: 50 },
  }
  const timeout = await verifyCases(timeoutDefinition, infinite, [
    { name: 'timeout', input: [1], expectedStatus: 'timeout' },
  ])
  assert.equal(timeout.cases[0].actualStatus, 'timeout')
  assert.equal(timeout.cases[0].passed, true)
  assert.equal(timeout.passed, false)
  const triples: CapabilityDefinition = {
    ...definition,
    io: { ...definition.io, outputRule: { kind: 'cost-triples', countIndex: 0 } },
  }
  const invalidLength = await verifyCases(triples, binary, cases)
  assert.equal(invalidLength.cases[0].actualStatus, 'invalid_output')
  assert.equal(invalidLength.passed, false)
})

test('adoption independently reruns claims and trusted cases', async () => {
  const result = await verifyCases(definition, binary, cases)
  const candidate = {
    format: 'forma.capability-package/1',
    definition,
    artifact: { encoding: 'wasm-base64', wasmBase64: Buffer.from(binary).toString('base64') },
    verification: {
      format: 'forma.capability-verification/1',
      capabilityId: definition.id,
      version: definition.version,
      digest,
      hostVersion: 'forma.habitat/1 + compute/1',
      testVersion: 'world-capabilities/2',
      ...result,
      counterexample: 'A single value is insufficient',
      provenance: {
        source: 'human_supplied',
        attempts: { initial: 1, repairs: 0, maxRepairs: 0 },
        usage: { calls: 0, inputTokens: null, outputTokens: null, unknownUsageCalls: 0 },
        timingsMs: { total: 1, model: 0, build: 0, verify: 1 },
        estimatedCostUsd: 0,
      },
      verifiedAt: new Date().toISOString(),
    },
  }
  const trusted: TestCase[] = [
    { name: 'independent', input: [2, 3], expectedStatus: 'ok', expectedCost: 7 },
  ]
  assert.equal((await reverifyPackage(candidate, trusted)).definition.digest, digest)
  await assert.rejects(reverifyPackage(candidate, []), /Independent verification cases/)
  await assert.rejects(
    reverifyPackage(candidate, [{ ...trusted[0], expectedCost: 100 }]),
    /verification failed/,
  )
  const noSample = structuredClone(candidate)
  noSample.definition.samples[0].values = [12, 13]
  await assert.rejects(reverifyPackage(noSample, trusted), /sample/)
})
