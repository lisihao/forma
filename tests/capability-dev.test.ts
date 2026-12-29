import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { capabilityPackageSchema, worldProjectionSchema } from '../tools/capability-dev/contract'
import { demoProjection, demoReplay, demoTask, totalSource } from '../tools/capability-dev/fixtures'
import { createCapabilityDevService } from '../tools/capability-dev/service'
import { reverifyPackage } from '../tools/capability-dev/verifier'

async function scratch(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'forma-service-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('rejects private projections and model self-approval before creating any workspace', async (t) => {
  const workspaceRoot = await scratch(t)
  const service = createCapabilityDevService({ workspaceRoot })
  for (const key of [
    'apiKey',
    'sharedMemory',
    'earned',
    'wardrobe',
    'capabilityState',
    'credentials',
    'privateInput',
    'rows',
    'inputRows',
    'api_key',
  ]) {
    const p = demoProjection()
    for (const where of [
      p,
      p.target!,
      p.target!.state,
      p.entities[0],
      p.entities[0].state,
      p.request,
    ]) {
      const corrupt = Object.assign(where, { [key]: 'private-sentinel' })
      assert.equal(worldProjectionSchema.safeParse(p).success, false, key)
      assert.throws(() => service.submit(p), /^Error: Invalid public projection$/)
      Reflect.deleteProperty(corrupt, key)
    }
  }
  const p = demoProjection()
  for (const text of [
    'apiKey=private-sentinel',
    '{"sharedMemory":"private-sentinel"}',
    'Bearer private-sentinel',
  ]) {
    assert.throws(
      () => service.submit({ ...p, request: { prompt: text } }),
      /Invalid public projection/,
    )
  }
  assert.throws(() => service.submit({ ...p, budget: { ...p.budget, maxRepairs: 3 } }))
  assert.throws(() => service.submit({ ...p, verification: { passed: true } }))
  assert.throws(() => service.submit({ ...p, cases: [] }))
  p.request.samples = [{ ...demoTask().definition.samples[0], expectedCost: 99 }]
  assert.throws(() => service.submit(p), /Unregistered/)
  p.request.samples = [{ ...demoTask().definition.samples[0], values: [234567, 987654] }]
  assert.throws(() => service.submit(p), /Unregistered/)
  let accessed = false
  Object.defineProperty(p, 'credentials', {
    get() {
      accessed = true
    },
  })
  assert.throws(() => service.submit(p))
  assert.equal(accessed, false)
  assert.deepEqual(await readdir(workspaceRoot), [])
})

test('host snapshots the task and rejects a draft that tries to replace retained cases', async (t) => {
  const workspaceRoot = await scratch(t)
  const task = demoTask()
  const generator = demoReplay()
  generator.drafts[0] = JSON.stringify({ ...JSON.parse(totalSource()), cases: [], passed: true })
  const service = createCapabilityDevService({ task, generator, workspaceRoot })
  const p = demoProjection()
  const { jobId, status } = service.submit(p)
  assert.equal(status, 'queued')
  task.cases[0].expectedCost = 9999
  generator.drafts[1] = 'bad'
  p.target!.generation++
  p.budget.maxRepairs = 0
  const job = await service.wait(jobId)
  assert.equal(job.status, 'ready')
  assert.equal(job.provenance.source, 'fixed_replay')
  assert.deepEqual(job.provenance.attempts, { initial: 1, repairs: 1, maxRepairs: 2 })
  const saved = service.candidate(jobId)!
  assert.equal(saved.target.generation, 1)
  const pkg = saved.package
  assert.deepEqual(
    pkg.verification.cases.map((c) => c.actualStatus),
    ['ok', 'ok', 'infeasible', 'invalid_input', 'invalid_input', 'missing_data'],
  )
  assert.equal(pkg.verification.cases[0].expectedCost, 5)
  const dir = service.workspace(jobId)!
  assert.equal(JSON.parse(await readFile(join(dir, 'attempt-0.tests.json'), 'utf8')).passed, false)
  const bad = structuredClone(pkg)
  bad.verification.cases[0].actualCost = bad.verification.cases[0].expectedCost = 42
  await assert.rejects(reverifyPackage(bad, demoTask().cases), /verification failed/)
  for (const corrupt of [
    { ...pkg, artifact: { ...pkg.artifact, wasmBase64: 'AAAA' } },
    { ...pkg, verification: { ...pkg.verification, capabilityId: 'changed' } },
    { ...pkg, verification: { ...pkg.verification, version: '1.2.3' } },
    { ...pkg, verification: { ...pkg.verification, cases: pkg.verification.cases.slice(0, 2) } },
    { ...pkg, definition: { ...pkg.definition, runtime: 'js' } },
  ])
    assert.equal((await capabilityPackageSchema.safeParseAsync(corrupt)).success, false)
  pkg.artifact.wasmBase64 = 'AAAA'
  assert.notDeepEqual(service.candidate(jobId), saved)
  assert.equal(service.cancel(jobId)?.status, 'cancelled')
  assert.equal(service.candidate(jobId), undefined)
})

test('the replay stops exactly at the repair allowance and keeps separate failure evidence', async (t) => {
  const workspaceRoot = await scratch(t)
  const service = createCapabilityDevService({ generator: demoReplay(false), workspaceRoot })
  for (const maxRepairs of [0, 2]) {
    const p = demoProjection()
    p.budget.maxRepairs = maxRepairs
    const { jobId } = service.submit(p)
    const result = await service.wait(jobId)
    assert.equal(result.status, 'failed')
    assert.equal(result.provenance.attempts.repairs, maxRepairs)
    assert.match(result.gap!, /expected infeasible/)
    assert.equal(service.candidate(jobId), undefined)
    const files = await readdir(service.workspace(jobId)!)
    assert.equal(files.filter((f) => f.endsWith('.tests.json')).length, maxRepairs + 1)
    assert.equal(service.cancel(jobId)?.status, 'failed')
  }
  assert.equal((await readdir(workspaceRoot)).length, 2)
})

test('cancel and expiry are absorbing even when the Worker is still computing', async (t) => {
  const workspaceRoot = await scratch(t)
  const endless = JSON.stringify({
    locals: [],
    body: [
      { kind: 'while', condition: { kind: 'const', value: 1 }, body: [] },
      { kind: 'return', value: { kind: 'const', value: 0 } },
    ],
  })
  const service = createCapabilityDevService({
    workspaceRoot,
    generator: { source: 'human_supplied', sourceText: endless },
  })
  const early = service.submit(demoProjection())
  assert.equal(service.cancel(early.jobId)?.status, 'cancelled')
  assert.equal((await service.wait(early.jobId)).status, 'cancelled')
  const { jobId } = service.submit(demoProjection())
  while (!service.get(jobId)?.provenance.attempts.initial) {
    assert.ok(['queued', 'running'].includes(service.get(jobId)!.status))
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.equal(service.get(jobId)?.status, 'running')
  assert.equal(service.cancel(jobId)?.status, 'cancelled')
  assert.equal((await service.wait(jobId)).status, 'cancelled')
  assert.equal(service.candidate(jobId), undefined)
  const p = demoProjection()
  p.budget.timeoutMs = 50
  const expired = service.submit(p)
  assert.equal((await service.wait(expired.jobId)).status, 'expired')
  assert.equal(service.cancel(expired.jobId)?.status, 'expired')
  assert.equal(service.candidate(expired.jobId), undefined)
  assert.deepEqual(await readdir(workspaceRoot), [])
})

test('offline sources have no inference bill and the provider needs both authorizations', async (t) => {
  const workspaceRoot = await scratch(t)
  for (const generator of [
    { source: 'local_rule' },
    { source: 'human_supplied', sourceText: totalSource() },
  ] as const) {
    const service = createCapabilityDevService({ generator, workspaceRoot })
    const p = demoProjection()
    p.budget.allowRealModel = true
    const job = await service.wait(service.submit(p).jobId)
    assert.equal(job.status, 'ready')
    assert.equal(job.provenance.source, generator.source)
    assert.deepEqual(job.provenance.usage, {
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      unknownUsageCalls: 0,
    })
    assert.equal(job.provenance.estimatedCostUsd, 0)
    if (generator.source === 'local_rule') {
      p.request.prompt = '换一种算法'
      assert.equal((await service.wait(service.submit(p).jobId)).status, 'failed')
    }
  }
  const model = { source: 'real_model', provider: 'local', model: 'unused', authorized: true } as const
  const service = createCapabilityDevService({ generator: model, workspaceRoot })
  assert.throws(() => service.submit(demoProjection()), /not authorized/)
  assert.throws(() =>
    createCapabilityDevService({ generator: { ...model, authorized: false } as never }),
  )
})

test('a host can supply a different algorithm, output contract and independent examples', async (t) => {
  const workspaceRoot = await scratch(t)
  const { c, g, iff, load, op, ret, store } =
    await import('../plugins/compute-wasm-local/solvers/encoder')
  const input = load(g('inPtr'))
  const sourceText = JSON.stringify({
    locals: [],
    body: [
      iff(op('ne', g('inLen'), c(1)), [ret(c(-1))]),
      iff(op('lt_s', input, c(0)), [ret(c(0))]),
      store(g('outPtr'), c(1)),
      store(op('add', g('outPtr'), c(4)), op('mul', input, input)),
      ret(c(2)),
    ],
  })
  const task = demoTask()
  task.definition = {
    ...task.definition,
    id: 'square-area',
    title: { zh: '正方形面积', en: 'Square area' },
    summary: '返回正方形面积',
    verbs: ['面积', 'area'],
    io: {
      ...task.definition.io,
      inputFormat: 'i32[side]',
      outputFormat: 'i32[area]',
      metricLabel: { zh: '面积', en: 'Area' },
    },
    samples: [{ key: 'three', label: '边长 3', values: [3] }],
    requires: '0 <= side <= 46340',
  }
  task.cases = [
    { name: 'three', input: [3], expectedStatus: 'ok', expectedCost: 9 },
    { name: 'ten', input: [10], expectedStatus: 'ok', expectedCost: 100 },
    { name: 'negative', input: [-3], expectedStatus: 'infeasible' },
  ]
  task.counterexample = '边长不能为负'
  const service = createCapabilityDevService({
    task,
    workspaceRoot,
    generator: { source: 'human_supplied', sourceText },
  })
  const p = demoProjection()
  p.request = { prompt: '给这本书添加面积计算', samples: task.definition.samples }
  const job = await service.wait(service.submit(p).jobId)
  assert.equal(job.status, 'ready')
  const pkg = service.candidate(job.jobId)!.package
  assert.equal(pkg.definition.id, 'square-area')
  assert.deepEqual(
    pkg.verification.cases.map((row) => row.actualCost),
    [9, 100, undefined],
  )
})
