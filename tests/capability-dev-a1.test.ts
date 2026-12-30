import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import {
  capabilityPackageSchema,
  developmentTaskSchema,
  verificationReceiptSchema,
  type DevelopmentTask,
} from '../tools/capability-dev/contract'
import { capabilityPackageSchema as browserPackageSchema } from '../src/world-capabilities/package-schema'
import { verifyCapabilityPackage } from '../src/world-capabilities/verification'
import { plugins } from '../src/plugins/catalog'
import { demoProjection, demoTask } from '../tools/capability-dev/fixtures'
import { createCapabilityDevService, extractInputPositionLabels } from '../tools/capability-dev/service'
import { buildStrongModelPrompt, invokeCodexCli, invokeStrongModel } from '../tools/capability-dev/strong-model'

async function scratch(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'forma-a1-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

const generalProgram = `
if (n == 0) { missing; }
if (n < 2 || in[0] < 0) { invalid; }
let total = 0;
for (let i = 1; i < n; i++) {
  if (in[i] < 0) { invalid; }
  total += in[i];
}
if (total > in[0]) { infeasible; }
emit(total);
`

const overfitProgram = `
if (n == 0) { missing; }
if (n == 3 && in[0] == 100 && in[1] == 20 && in[2] == 30) { emit(50); }
if (n == 3 && in[0] == 10 && in[1] == 20 && in[2] == 30) { infeasible; }
invalid;
`

function cappedSumTask(withHidden = true): DevelopmentTask {
  return {
    definition: {
      id: 'capped-budget-wasm',
      version: '1.0.0',
      title: { zh: '上限合计', en: 'Capped sum' },
      summary: '在上限 in[0] 内累加其余非负项，超限返回 infeasible。',
      verbs: ['上限合计'],
      runtime: 'wasm-local',
      applicability: { entityKinds: ['book'] },
      io: {
        inputFormat: '上限值, 后接各项非负费用',
        outputFormat: 'i32[total]',
        metricLabel: { zh: '合计', en: 'Total' },
        outputRule: { kind: 'cost-scalars', minLength: 1, maxLength: 4 },
      },
      triggers: ['manual', 'book-open'],
      allowedEffects: ['show-summary'],
      budget: { maxMemoryBytes: 65536, timeoutMs: 2000, maxOutputBytes: 1024 },
      samples: [
        { key: 'ok1', label: '公开正向', values: [100, 20, 30] },
        { key: 'over1', label: '公开超限', values: [10, 20, 30] },
      ],
      requires: 'i32 bounded vector',
    },
    cases: [
      {
        name: '公开正向',
        input: [100, 20, 30],
        expectedStatus: 'ok',
        expectedCost: 50,
        origin: 'model_drafted_edited',
      },
      {
        name: '公开超限',
        input: [10, 20, 30],
        expectedStatus: 'infeasible',
        origin: 'author_supplied',
      },
      {
        name: '空输入',
        input: [],
        expectedStatus: 'missing_data',
        origin: 'model_drafted',
      },
    ],
    ...(withHidden
      ? {
          hiddenCases: [
            {
              name: 'sentinel_hidden_holdout',
              input: [999, 77123, 88456],
              expectedStatus: 'infeasible',
              origin: 'author_supplied',
            },
            {
              name: '隐藏正向泛化',
              input: [500, 120, 80, 50],
              expectedStatus: 'ok',
              expectedCost: 250,
              origin: 'author_supplied',
            },
          ],
        }
      : {}),
    counterexample: '公开超限: infeasible',
  }
}

test('extractInputPositionLabels avoids false variable-length detection on 只接受', () => {
  assert.deepEqual(extractInputPositionLabels('只接受这三个整数：长, 宽, 单价'), ['长', '宽', '单价'])
  assert.deepEqual(extractInputPositionLabels('接受 3 个数: a, b, c'), ['a', 'b', 'c'])
  assert.deepEqual(extractInputPositionLabels('包数, 每包张数, 余量'), ['包数', '每包张数', '余量'])
  assert.deepEqual(extractInputPositionLabels('上限值, 后接各项非负费用'), [])
  assert.deepEqual(extractInputPositionLabels('每周上限分钟, 接各项正整数训练时长分钟'), [])
  assert.deepEqual(extractInputPositionLabels('任意整数: a, b, ...'), [])
  assert.deepEqual(extractInputPositionLabels('若干正整数'), [])
  assert.deepEqual(extractInputPositionLabels('不定长整数序列'), [])
})

test('strong-model prompt excludes hiddenCases completely and rejects overlap with public samples', () => {
  const task = cappedSumTask(true)
  const projection = {
    ...demoProjection(),
    request: { prompt: '请帮我算上限合计', targetId: 'desk_book' },
    budget: { maxRepairs: 2, timeoutMs: 30_000, allowRealModel: true },
  }
  for (let round = 0; round <= 2; round++) {
    const prompt = buildStrongModelPrompt(
      projection,
      task,
      round,
      round ? 'Passed all public cases, but failed 2/2 independent hidden verification case(s).' : '',
      round ? overfitProgram : undefined,
    )
    assert.ok(prompt.includes('[100, 20, 30]') || prompt.includes('100,\n      20,\n      30'))
    assert.ok(!prompt.includes('sentinel_hidden_holdout'))
    assert.ok(!prompt.includes('77123'))
    assert.ok(!prompt.includes('88456'))
    assert.ok(!prompt.includes('250'))
  }
  const overlapping = cappedSumTask(true)
  overlapping.hiddenCases![0].input = [100, 20, 30]
  assert.equal(developmentTaskSchema.safeParse(overlapping).success, false)
})

test('hidden holdout catches overfit draft, triggers blind repair, and preserves accounting without leaking', async (t) => {
  const workspaceRoot = await scratch(t)
  const task = cappedSumTask(true)
  const service = createCapabilityDevService({
    workspaceRoot,
    task,
    generator: { source: 'fixed_replay', drafts: [overfitProgram, generalProgram] },
  })
  const projection = {
    ...demoProjection(),
    request: { prompt: '请帮我算上限合计', targetId: 'desk_book' },
  }
  const { jobId } = service.submit({
    projection,
    task,
    draftAccounting: {
      source: 'real_model',
      provider: 'apple',
      model: 'Apple FoundationModels',
      calls: 1,
      inputTokens: 420,
      outputTokens: 110,
      elapsedMs: 1800,
      estimatedCostUsd: 0,
      reverted: false,
    },
  })
  const job = await service.wait(jobId)
  assert.equal(job.status, 'ready')
  assert.deepEqual(job.provenance.attempts, { initial: 1, repairs: 1, maxRepairs: 2 })
  const candidate = service.candidate(jobId)!
  const receipt = candidate.package.verification
  assert.equal(receipt.independentHoldout?.total, 2)
  assert.equal(receipt.independentHoldout?.passed, 2)
  assert.equal(receipt.independentHoldout?.okCount, 1)
  assert.equal(receipt.independentHoldout?.refusalCount, 1)
  assert.equal(receipt.independentHoldout?.revealedToCoder, false)
  assert.deepEqual(receipt.provenance.accounting, {
    draft: {
      source: 'real_model',
      provider: 'apple',
      model: 'Apple FoundationModels',
      calls: 1,
      inputTokens: 420,
      outputTokens: 110,
      elapsedMs: 1800,
      estimatedCostUsd: 0,
      reverted: false,
    },
    cases: {
      publicTotal: 3,
      authorSupplied: 1,
      modelDrafted: 1,
      modelDraftedEdited: 1,
      hiddenIndependent: 2,
    },
  })
  const serialized = JSON.stringify(candidate.package)
  assert.ok(!serialized.includes('sentinel_hidden_holdout'))
  assert.ok(!serialized.includes('77123'))
  assert.ok(!serialized.includes('88456'))
  const attempt0 = await readFile(join(service.workspace(jobId)!, 'attempt-0.tests.json'), 'utf8')
  assert.ok(!attempt0.includes('sentinel_hidden_holdout'))
  assert.ok(!attempt0.includes('77123'))
  assert.equal((await capabilityPackageSchema.safeParseAsync(candidate.package)).success, true)
  assert.equal(browserPackageSchema.safeParse(candidate.package).success, true)

  // Browser verifier independently rejects an overfit package when local hidden cases are provided.
  const overfitSvc = createCapabilityDevService({
    workspaceRoot,
    task: cappedSumTask(false),
    generator: { source: 'fixed_replay', drafts: [overfitProgram] },
  })
  const overfitProj = { ...demoProjection(), request: { prompt: '请帮我算上限合计', targetId: 'desk_book' } }
  const overfitJob = await overfitSvc.wait(overfitSvc.submit(overfitProj).jobId)
  assert.equal(overfitJob.status, 'ready')
  const overfitPkg = overfitSvc.candidate(overfitJob.jobId)!.package
  assert.ok(plugins.compute.get('wasm-local'))
  await assert.rejects(
    verifyCapabilityPackage(overfitPkg, undefined, task.hiddenCases),
    /隐藏复验未通过/,
  )
  await verifyCapabilityPackage(candidate.package, undefined, task.hiddenCases)
})

test('persistent hardcode fails cleanly after maxRepairs with no candidate', async (t) => {
  const workspaceRoot = await scratch(t)
  const task = cappedSumTask(true)
  const service = createCapabilityDevService({
    workspaceRoot,
    task,
    generator: { source: 'fixed_replay', drafts: [overfitProgram, overfitProgram, overfitProgram] },
  })
  const projection = {
    ...demoProjection(),
    request: { prompt: '请帮我算上限合计', targetId: 'desk_book' },
    budget: { maxRepairs: 2, timeoutMs: 30_000, allowRealModel: false },
  }
  const job = await service.wait(service.submit(projection).jobId)
  assert.equal(job.status, 'failed')
  assert.equal(service.candidate(job.jobId), undefined)
  assert.match(job.gap ?? '', /independent hidden verification case/)
  assert.ok(!(job.gap ?? '').includes('77123'))
  assert.ok(!(job.gap ?? '').includes('sentinel_hidden_holdout'))
})

test('strong HTTP loopback supports fenced forma-calc/1 JSON and records usage & servedModel without leaking hidden cases', async (t) => {
  const home = await scratch(t)
  const savedHome = process.env.HOME
  process.env.HOME = home
  const seenPrompts: string[] = []
  let reqCount = 0
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const parsed = JSON.parse(body) as { messages: { content: string }[] }
    seenPrompts.push(parsed.messages.map((m) => m.content).join('\n'))
    reqCount++
    const code = reqCount === 1 ? overfitProgram : generalProgram
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        model: 'mock-strong-v1',
        choices: [
          {
            message: {
              content: '```json\n' + JSON.stringify({ format: 'forma-calc/1', code }) + '\n```',
            },
          },
        ],
        usage: { prompt_tokens: 150, completion_tokens: 60 },
      }),
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    if (savedHome === undefined) delete process.env.HOME
    else process.env.HOME = savedHome
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  await mkdir(join(home, '.forma'), { recursive: true })
  await writeFile(
    join(home, '.forma/models.json'),
    JSON.stringify({
      providers: {
        local: { baseUrl: `http://127.0.0.1:${addr.port}/v1`, model: 'mock-local' },
      },
    }),
  )
  const task = cappedSumTask(true)
  const projection = {
    ...demoProjection(),
    request: { prompt: '请帮我算上限合计', targetId: 'desk_book' },
    budget: { maxRepairs: 2, timeoutMs: 30_000, allowRealModel: true },
  }
  const service = createCapabilityDevService({ workspaceRoot: home })
  const submitted = service.submit({ projection, task, provider: 'local' })
  const job = await service.wait(submitted.jobId)
  assert.equal(job.status, 'ready')
  assert.equal(job.provenance.source, 'real_model')
  assert.equal(job.provenance.provider, 'local')
  assert.equal(job.provenance.model, 'mock-strong-v1')
  assert.equal(job.provenance.estimatedCostUsd, 0)
  assert.deepEqual(job.provenance.usage, {
    calls: 2,
    inputTokens: 300,
    outputTokens: 120,
    unknownUsageCalls: 0,
  })
  assert.equal(seenPrompts.length, 2)
  for (const prompt of seenPrompts) {
    assert.ok(!prompt.includes('77123'))
    assert.ok(!prompt.includes('88456'))
    assert.ok(!prompt.includes('sentinel_hidden_holdout'))
  }
  assert.match(seenPrompts[1], /independent hidden verification/)
})

test('invokeCodexCli parses JSONL events, enforces isolation flags and never silently retries on -m failure', async (t) => {
  const dir = await scratch(t)
  const fakeCodex = join(dir, 'codex')
  await writeFile(
    fakeCodex,
    `#!/usr/bin/env node
const args = process.argv.slice(2);
let input = '';
process.stdin.on('data', (c) => (input += c));
process.stdin.on('end', () => {
  if (args.includes('bad-model')) {
    process.stderr.write('model bad-model is not supported');
    process.exit(1);
  }
  process.stdout.write(JSON.stringify({ type: 'thread.started', thread_id: 't1', model: 'mock-codex-served' }) + '\\n');
  process.stdout.write(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify({ format: 'forma-calc/1', code: 'if (n == 0) missing; emit(in[0]); // ' + args.includes('--ephemeral') + ' ' + args.includes('--ignore-user-config') + ' ' + args.includes('read-only') + ' ' + args.includes('--output-schema') }) } }) + '\\n');
  process.stdout.write(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 210, output_tokens: 45 } }) + '\\n');
});
`,
    { mode: 0o755 },
  )
  const ok = await invokeCodexCli({
    command: fakeCodex,
    model: 'default',
    secrets: [],
    prompt: 'public only',
    instruction: 'JSON',
    signal: new AbortController().signal,
    timeoutMs: 5000,
  })
  assert.equal(ok.model, 'mock-codex-served')
  assert.deepEqual(ok.usage, { input: 210, output: 45 })
  assert.match(ok.source, /true true true true/)

  await assert.rejects(
    invokeCodexCli({
      command: fakeCodex,
      model: 'bad-model',
      secrets: [],
      prompt: 'public only',
      instruction: 'JSON',
      signal: new AbortController().signal,
      timeoutMs: 5000,
    }),
    /Codex CLI 退出 \(1\)/,
  )
})

test('service rejects unknown provider and credential-like text in hiddenCases or draftAccounting', async (t) => {
  const workspaceRoot = await scratch(t)
  const service = createCapabilityDevService({ workspaceRoot })
  const task = cappedSumTask(true)
  const projection = {
    ...demoProjection(),
    request: { prompt: '请帮我算上限合计', targetId: 'desk_book' },
    budget: { maxRepairs: 2, timeoutMs: 30_000, allowRealModel: true },
  }
  assert.throws(
    () => service.submit({ projection, task, provider: 'unknown-provider' }),
    /Unsupported provider/,
  )
  const badHidden = cappedSumTask(true)
  badHidden.hiddenCases![0].name = 'apiKey=secret-value'
  assert.throws(
    () => service.submit({ projection, task: badHidden, provider: 'apple' }),
    /private or credential-like/,
  )
  assert.throws(
    () =>
      service.submit({
        projection,
        task,
        provider: 'apple',
        draftAccounting: {
          source: 'real_model',
          provider: 'apple',
          model: 'Bearer secret-token',
          calls: 1,
          inputTokens: 1,
          outputTokens: 1,
          elapsedMs: 1,
          estimatedCostUsd: 0,
        },
      }),
    /private or credential-like/,
  )
})

test('invokeStrongModel rejects unsupported CLI provider cleanly', async () => {
  await assert.rejects(
    invokeStrongModel({
      providerId: 'apple',
      projection: demoProjection(),
      task: cappedSumTask(false),
      round: 0,
      diagnostic: '',
      signal: new AbortController().signal,
      timeoutMs: 5000,
    }),
    /不支持强模型编程/,
  )
})

test('A1 hardening rejects hiddenCases overlapping any public case not listed in samples', async (t) => {
  const workspaceRoot = await scratch(t)
  const task = demoTask()
  // demoTask().cases[1] is [7,3,3,1]->7, intentionally absent from definition.samples.
  const overlapping: DevelopmentTask = {
    ...task,
    hiddenCases: [
      {
        name: 'renamed_copy_of_public_case_1',
        input: [7, 3, 3, 1],
        expectedStatus: 'ok',
        expectedCost: 7,
        origin: 'author_supplied',
      },
    ],
  }
  assert.equal(developmentTaskSchema.safeParse(overlapping).success, false)
  const service = createCapabilityDevService({
    workspaceRoot,
    generator: { source: 'fixed_replay', drafts: [generalProgram] },
  })
  assert.throws(
    () =>
      service.submit({
        projection: { ...demoProjection(), request: { prompt: '请帮我算限额合计', targetId: 'desk_book' } },
        task: overlapping,
      }),
    /Invalid development task/,
  )
})

test('A1 hardening rejects hidden ok cases missing integer expectedCost or empty input', async (t) => {
  const workspaceRoot = await scratch(t)
  const missingCost = cappedSumTask(true)
  delete missingCost.hiddenCases![1].expectedCost
  assert.equal(developmentTaskSchema.safeParse(missingCost).success, false)

  const floatCost = cappedSumTask(true)
  floatCost.hiddenCases![1].expectedCost = 250.5
  assert.equal(developmentTaskSchema.safeParse(floatCost).success, false)

  const emptyOk = cappedSumTask(true)
  emptyOk.hiddenCases![1].input = []
  assert.equal(developmentTaskSchema.safeParse(emptyOk).success, false)

  // Browser verifier independently rejects hidden ok case without expectedCost.
  const svc = createCapabilityDevService({
    workspaceRoot,
    task: cappedSumTask(false),
    generator: { source: 'fixed_replay', drafts: [generalProgram] },
  })
  const job = await svc.wait(
    svc.submit({ ...demoProjection(), request: { prompt: '请帮我算上限合计', targetId: 'desk_book' } })
      .jobId,
  )
  assert.equal(job.status, 'ready')
  const pkg = svc.candidate(job.jobId)!.package
  await assert.rejects(
    verifyCapabilityPackage(pkg, undefined, [
      { name: 'no_cost_ok', input: [500, 120, 80, 50], expectedStatus: 'ok' },
    ]),
    /缺少预期整数结果/,
  )
})

test('A1 hardening rejects duplicate hidden input vectors in schema and browser verifier', async (t) => {
  const workspaceRoot = await scratch(t)
  const dup = cappedSumTask(true)
  dup.hiddenCases = [
    { name: 'h1', input: [500, 120, 80, 50], expectedStatus: 'ok', expectedCost: 250 },
    { name: 'h2', input: [500, 120, 80, 50], expectedStatus: 'ok', expectedCost: 250 },
    { name: 'h3', input: [500, 120, 80, 50], expectedStatus: 'ok', expectedCost: 250 },
  ]
  assert.equal(developmentTaskSchema.safeParse(dup).success, false)

  const svc = createCapabilityDevService({
    workspaceRoot,
    task: cappedSumTask(false),
    generator: { source: 'fixed_replay', drafts: [generalProgram] },
  })
  const job = await svc.wait(
    svc.submit({ ...demoProjection(), request: { prompt: '请帮我算上限合计', targetId: 'desk_book' } })
      .jobId,
  )
  assert.equal(job.status, 'ready')
  const pkg = svc.candidate(job.jobId)!.package
  await assert.rejects(
    verifyCapabilityPackage(pkg, undefined, dup.hiddenCases),
    /输入重复/,
  )
})

test('A1 hardening records uniqueInputs and effectiveVerified and enforces receipt consistency', async (t) => {
  const workspaceRoot = await scratch(t)
  const task = cappedSumTask(true)
  const service = createCapabilityDevService({
    workspaceRoot,
    task,
    generator: { source: 'fixed_replay', drafts: [generalProgram] },
  })
  const job = await service.wait(
    service.submit({
      projection: { ...demoProjection(), request: { prompt: '请帮我算上限合计', targetId: 'desk_book' } },
      task,
    }).jobId,
  )
  assert.equal(job.status, 'ready')
  const pkg = service.candidate(job.jobId)!.package
  const holdout = pkg.verification.independentHoldout!
  assert.equal(holdout.total, 2)
  assert.equal(holdout.passed, 2)
  assert.equal(holdout.uniqueInputs, 2)
  assert.equal(holdout.effectiveVerified, 2)
  assert.equal((await capabilityPackageSchema.safeParseAsync(pkg)).success, true)
  assert.equal(browserPackageSchema.safeParse(pkg).success, true)

  const inflatedReceipt = structuredClone(pkg.verification)
  inflatedReceipt.independentHoldout!.effectiveVerified = 1
  assert.equal(verificationReceiptSchema.safeParse(inflatedReceipt).success, false)

  const dupReceipt = structuredClone(pkg.verification)
  dupReceipt.independentHoldout!.uniqueInputs = 1
  assert.equal(verificationReceiptSchema.safeParse(dupReceipt).success, false)
})
