import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateModelInput, validateModelResult } from '../tools/model-planner.mjs'

const usage = { input: 11, output: 5, cached: 1 }
const input = { mode: 'app' as const, prompt: '创建应用' }
const world = {
  kind: 'world',
  title: '空间',
  widthM: 0,
  depthM: 0,
  budgetYuan: 0,
  policy: 'none',
  click: 'none',
  intervalSec: 0,
  guideName: '',
  guideRole: '',
  items: [{ name: '沙发', asset: 'sofa', priceYuan: 0, zone: 'auto' }],
}
const scene = {
  kind: 'scene',
  title: '用电',
  style: 'tower',
  layout: 'row',
  metric: '电量',
  unit: '度',
  items: [{ name: '北区', amount: 3 }],
  readout: '合计',
  aggregation: 'sum',
  weights: [],
  constant: 0,
  mode: 'measure',
  thresholdBasis: 'none',
  effect: 'none',
  op: 'none',
  value: 0,
  memory: 0,
}
const lanes = {
  kind: 'lanes',
  title: '任务',
  lanes: ['待办', '完成'],
  items: [{ name: '调研', lane: 0 }],
}
const experiment = {
  kind: 'experiment',
  plan: {
    title: '箱子',
    labels: { x: '箱子' },
    plan: {
      variables: { x: { min: 0, max: 4, step: 1, unit: 'count' } },
      inputs: {},
      objective: { direction: 'min', formula: 'x', unit: 'count' },
      constraints: [],
    },
  },
}

test('app receipts accept each supported draft and reject malformed fields', () => {
  assert.deepEqual(validateModelInput(input), input)
  for (const app of [world, scene, lanes, experiment])
    assert.doesNotThrow(() => validateModelResult({ available: true, usage, app }, input))
  for (const app of [
    { ...world, items: [{ ...world.items[0], asset: 'rocket' }] },
    { ...world, budgetYuan: -1 },
    { ...world, extra: true },
    { ...scene, thresholdBasis: 'sum', effect: 'warn', op: '>=' },
    { ...scene, thresholdBasis: 'none', effect: 'deny', op: '>' },
    { ...scene, aggregation: 'linear', weights: [] },
    { ...scene, constant: undefined },
    { ...lanes, items: [{ name: '调研', lane: 2 }] },
    { kind: 'script' },
  ])
    assert.throws(() => validateModelResult({ available: true, usage, app }, input))
  assert.throws(() => validateModelInput({ ...input, extra: 1 }))
})

test('legacy scene formula and new slots both remain valid', () => {
  const { kind, mode, thresholdBasis, effect, op, value, memory, ...base } = scene
  const { aggregation, weights, constant, ...old } = base
  const legacy = { mode: 'scene' as const, prompt: '创建应用' }
  assert.doesNotThrow(() =>
    validateModelResult({ available: true, usage, scene: { ...old, formula: 'a' } }, legacy),
  )
  assert.doesNotThrow(() => validateModelResult({ available: true, usage, scene: base }, legacy))
  assert.doesNotThrow(() =>
    validateModelResult(
      { available: true, usage, scene: { ...old, formulaSlot: { aggregation: 'sum' } } },
      legacy,
    ),
  )
})

test('HTTP forwards app draft and usage, retaining usage on invalid draft and clarify', async () => {
  const { createServer } = await import('node:http')
  const { mkdtemp, writeFile, chmod, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { createModelPlanner } = await import('../tools/model-planner.mjs')
  const dir = await mkdtemp(join(tmpdir(), 'forma-app-adapter-'))
  const bin = join(dir, 'planner')
  await writeFile(
    bin,
    `#!/usr/bin/env node\nlet s='';process.stdin.on('data',x=>s+=x);process.stdin.on('end',()=>{const i=JSON.parse(s), usage=${JSON.stringify(usage)}, app=${JSON.stringify(world)};if(i.prompt==='bad')app.items[0].asset='unknown';console.log(JSON.stringify(i.prompt==='clarify'?{available:true,error:'请补充',usage}:{available:true,usage,app}));});`,
  )
  await chmod(bin, 0o755)
  const handler = createModelPlanner({ plannerPath: bin })
  const server = createServer((req, res) => handler(req, res, () => res.end()))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  assert(addr && typeof addr !== 'string')
  const origin = `http://127.0.0.1:${addr.port}`
  const post = (prompt: string) =>
    fetch(origin + '/api/models/author', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'app', prompt }),
    })
  try {
    const ok = await post('生成空间')
    assert.equal(ok.status, 200)
    assert.deepEqual(await ok.json(), { available: true, usage, app: world })
    const bad = await post('bad')
    assert.equal(bad.status, 502)
    assert.deepEqual((await bad.json()).usage, usage)
    const clarify = await post('clarify')
    assert.equal(clarify.status, 422)
    assert.deepEqual((await clarify.json()).usage, usage)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await rm(dir, { recursive: true, force: true })
  }
})

test('HTTP maps interaction slots without losing original model output', async () => {
  const { createServer } = await import('node:http')
  const { mkdtemp, writeFile, chmod, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { createModelPlanner } = await import('../tools/model-planner.mjs')
  const { thresholdBasis: _basis, effect: _effect, ...common } = scene
  const { op: _op, ...withoutOperator } = common
  const variants = {
    choice: { ...withoutOperator, mode: '点选', layout: '直排', condition: '合计不能超过', value: 100 },
    visual: { ...withoutOperator, mode: '数值', layout: '弧形', condition: '单项超过标红', value: 40 },
    marked: { ...common, rule: '单项标记', op: '>', value: 40 },
    limited: { ...common, rule: '拒绝合计', op: '>', value: 100 },
    deny: {
      ...scene,
      mode: 'pick',
      thresholdBasis: 'sum',
      effect: 'deny',
      op: '>',
      value: 100,
      memory: 2,
    },
    warn: { ...scene, mode: 'pick', thresholdBasis: 'sum', effect: 'warn', op: '>', value: 100 },
    alert: { ...scene, mode: 'measure', thresholdBasis: 'item', effect: 'warn', op: '>=', value: 40 },
    none: { ...scene, mode: 'tally' },
  }
  const dir = await mkdtemp(join(tmpdir(), 'forma-scene-slots-')),
    bin = join(dir, 'planner')
  await writeFile(
    bin,
    `#!/usr/bin/env node\nlet s='';process.stdin.on('data',x=>s+=x);process.stdin.on('end',()=>{const x=JSON.parse(s), drafts=${JSON.stringify(variants)};console.log(JSON.stringify({available:true,usage:${JSON.stringify(usage)},app:drafts[x.prompt]}));});`,
  )
  await chmod(bin, 0o755)
  const handler = createModelPlanner({ plannerPath: bin })
  const server = createServer((req, res) => handler(req, res, () => res.end()))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  assert(addr && typeof addr !== 'string')
  const origin = `http://127.0.0.1:${addr.port}`
  try {
    for (const [name, draft] of Object.entries(variants)) {
      const response = await fetch(origin + '/api/models/author', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'app', prompt: name }),
      })
      assert.equal(response.status, 200)
      const data = await response.json()
      assert.deepEqual(data.rawApp, draft)
      assert.equal(
        data.app.mode,
        name === 'choice' ? 'pick' : name === 'visual' ? 'measure' : draft.mode,
      )
      if (name === 'choice') assert.deepEqual(data.app.guard, { basis: 'sum', op: '>', value: 100 })
      if (name === 'visual') {
        assert.deepEqual(data.app.alert, { op: '>', value: 40 })
        assert.equal(data.app.layout, 'arc')
      }
      assert.ok(!('rule' in data.app))
      if (name === 'marked') assert.deepEqual(data.app.alert, { op: '>', value: 40 })
      if (name === 'limited') assert.deepEqual(data.app.guard, { basis: 'sum', op: '>', value: 100 })
      for (const k of ['thresholdBasis', 'effect', 'op', 'value']) assert.ok(!(k in data.app))
      if (name === 'deny') {
        assert.deepEqual(data.app.guard, { basis: 'sum', op: '>', value: 100 })
        assert.equal(data.app.memory, 2)
      }
      if (name === 'warn') assert.equal(data.app.summaryLimit, 100)
      if (name === 'alert') assert.deepEqual(data.app.alert, { op: '>=', value: 40 })
      if (name === 'none')
        assert.ok(!('guard' in data.app) && !('alert' in data.app) && !('summaryLimit' in data.app))
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await rm(dir, { recursive: true, force: true })
  }
})
