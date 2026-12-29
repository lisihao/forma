import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createModelPlanner, validateModelInput, validateModelResult } from '../tools/model-planner.mjs'
import type { Receipt } from '../src/studio/controls'
import { parseDocument } from 'htmlparser2'
import { selectAll } from 'css-select'
import { getOuterHTML } from 'domutils'
import { domFixture } from './dom-fixture'

const usage = { input: 254, output: 51, cached: 0 }
const valid = {
  mode: 'optimize' as const,
  prompt: '优化两个可调值，让其综合效果满足下限。',
  variables: [
    { name: 'a', label: '甲', unit: 'W' },
    { name: 'b', label: '乙', unit: 'W' },
  ],
  inputs: [
    { name: 'ca', label: '甲系数', unit: 'lx/W' },
    { name: 'cb', label: '乙系数', unit: 'lx/W' },
    { name: 'target', label: '下限', unit: 'lx' },
  ],
  objectiveUnit: 'W',
}
const answer = {
  available: true,
  usage,
  optimize: { direction: 'min', objective: 'a + b', constraints: ['ca*a + cb*b >= target'] },
}
const choose = {
  mode: 'choose' as const,
  prompt: '最小化两个变量的和。',
  options: [
    { id: 'c0', label: '第一个变量与第二个变量之和' },
    { id: 'c1', label: '第一个变量与第二个变量之差' },
  ],
}
test('choice request admits only bounded, unique candidate identifiers and labels', () => {
  assert.deepEqual(validateModelInput(choose), choose)
  assert.doesNotThrow(() =>
    validateModelInput({
      ...choose,
      options: Array.from({ length: 12 }, (_, i) => ({ id: `c${i}`, label: `候选${i}` })),
    }),
  )
  for (const bad of [
    { ...choose, prompt: '' },
    { ...choose, prompt: 'a'.repeat(501) },
    { ...choose, options: [] },
    { ...choose, options: [choose.options[0]] },
    { ...choose, options: Array.from({ length: 13 }, (_, i) => ({ id: `c${i}`, label: '项' })) },
    { ...choose, options: [choose.options[0], choose.options[0]] },
    { ...choose, options: [choose.options[0], { id: 'c100', label: '项目' }] },
    { ...choose, options: [choose.options[0], { id: 'unknown', label: '项目' }] },
    { ...choose, options: [choose.options[0], { id: 'c2', label: '' }] },
    { ...choose, options: [choose.options[0], { id: 'c2', label: 'x'.repeat(113) }] },
    { ...choose, options: [choose.options[0], { id: 'c2', label: '一\n二' }] },
    { ...choose, options: [choose.options[0], { id: 'c2', label: '一\u2028二' }] },
    { ...choose, options: [choose.options[0], { id: 'c2', label: '项目', value: 7 }] },
    { ...choose, values: [1, 2] },
  ])
    assert.throws(() => validateModelInput(bad))
})
test('choice result must name a requested candidate and retain valid usage', () => {
  const input = validateModelInput(choose)
  assert.deepEqual(validateModelResult({ available: true, usage, choose: { id: 'c1' } }, input), {
    available: true,
    usage,
    choose: { id: 'c1' },
  })
  assert.deepEqual(validateModelResult({ available: true, error: '请澄清', usage }, input), {
    available: true,
    error: '请澄清',
    usage,
  })
  for (const bad of [
    { available: true, usage, choose: { id: 'c99' } },
    { available: true, usage, choose: { id: 'unknown' } },
    { available: true, usage, choose: { id: 'c0', label: '不允许' } },
    { available: true, usage, choose: {} },
    { available: true, usage: { ...usage, cached: 999 }, choose: { id: 'c0' } },
    { available: true, choose: { id: 'c0' } },
    { available: true, error: '请澄清' },
  ])
    assert.throws(() => validateModelResult(bad, input))
})
test('optimizer request carries only a prompt and declared symbol metadata', () => {
  assert.deepEqual(validateModelInput(valid), valid)
  assert.deepEqual(validateModelInput({ ...valid, inputs: [], objectiveUnit: '1' }), {
    ...valid,
    inputs: [],
    objectiveUnit: '1',
  })
  for (const bad of [
    { ...valid, prompt: 'x'.repeat(501) },
    { ...valid, prompt: 'x\u0000y' },
    { ...valid, variables: [] },
    {
      ...valid,
      variables: Array.from({ length: 4 }, (_, i) => ({ name: `x${i}`, label: 'X', unit: '1' })),
    },
    {
      ...valid,
      inputs: Array.from({ length: 13 }, (_, i) => ({ name: `x${i}`, label: 'X', unit: '1' })),
    },
    { ...valid, variables: [{ ...valid.variables[0], value: 9 }] },
    { ...valid, inputs: [{ ...valid.inputs[0], examples: [] }] },
    { ...valid, samples: [] },
    { ...valid, geometry: {} },
    { ...valid, objectiveUnit: '中' },
    { ...valid, objectiveUnit: 'm^0' },
    { ...valid, objectiveUnit: '' },
    { ...valid, objectiveUnit: 'm'.repeat(49) },
    {
      ...valid,
      variables: [
        { name: 'x', label: 'x', unit: '1' },
        { name: 'x', label: 'y', unit: '1' },
      ],
    },
    { ...valid, inputs: [{ name: 'a', label: 'a', unit: '1' }] },
    { ...valid, variables: [{ name: 'max', label: 'x', unit: '1' }] },
    { ...valid, variables: [{ name: '__proto__', label: 'x', unit: '1' }] },
    { ...valid, variables: [{ name: 'a', label: 'x'.repeat(49), unit: '1' }] },
  ])
    assert.throws(() => validateModelInput(bad))
  assert.doesNotThrow(() => validateModelInput({ ...valid, objectiveUnit: 'lx*m^2/W', inputs: [] }))
})
test('optimizer response preserves usage and restricts output to bounded symbolic relations', () => {
  const input = validateModelInput(valid)
  assert.deepEqual(validateModelResult(answer, input), answer)
  assert.doesNotThrow(() =>
    validateModelResult(
      { ...answer, optimize: { ...answer.optimize, objective: 'max(a,b)', constraints: [] } },
      input,
    ),
  )
  assert.doesNotThrow(() =>
    validateModelResult(
      { ...answer, optimize: { ...answer.optimize, constraints: Array(6).fill('a >= b') } },
      input,
    ),
  )
  for (const bad of [
    { ...answer, usage: { ...usage, cached: usage.input + 1 } },
    { ...answer, usage: { ...usage, input: -1 } },
    { ...answer, optimize: { ...answer.optimize, bounds: [] } },
    { ...answer, optimize: { ...answer.optimize, direction: 'minimum' } },
    { ...answer, optimize: { ...answer.optimize, objective: 'a + 1' } },
    { ...answer, optimize: { ...answer.optimize, objective: 'a + .1' } },
    { ...answer, optimize: { ...answer.optimize, objective: 'a >= b' } },
    { ...answer, optimize: { ...answer.optimize, objective: 'a;alert(b)' } },
    { ...answer, optimize: { ...answer.optimize, objective: '' } },
    { ...answer, optimize: { ...answer.optimize, objective: 'a'.repeat(257) } },
    { ...answer, optimize: { ...answer.optimize, constraints: ['a >= 0'] } },
    { ...answer, optimize: { ...answer.optimize, constraints: ['a + b'] } },
    { ...answer, optimize: { ...answer.optimize, constraints: Array(7).fill('a >= b') } },
    { ...answer, optimize: { ...answer.optimize, constraints: [null] } },
  ])
    assert.throws(() => validateModelResult(bad, input))
  assert.deepEqual(validateModelResult({ available: true, error: '请补充目标', usage }, input), {
    available: true,
    error: '请补充目标',
    usage,
  })
  assert.throws(() => validateModelResult({ available: true, error: '请补充目标' }, input))
  assert.doesNotThrow(() => validateModelResult({ available: false, error: '本机模型不可用' }, input))
})
test('loopback middleware forwards only validated metadata and surfaces model or rejection receipt', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'forma-optimize-'))
  const bin = join(dir, 'model')
  const sent = join(dir, 'sent.json')
  await writeFile(
    bin,
    `#!/usr/bin/env node
const fs=require('fs')
let s=''
process.stdin.on('data',x=>s+=x)
process.stdin.on('end',()=>{
  const x=JSON.parse(s)
  fs.writeFileSync(${JSON.stringify(sent)},s)
  const usage={input:254,output:51,cached:0}
  if(x.prompt==='clarify') return console.log(JSON.stringify({available:true,error:'请补充目标',usage}))
  if(x.prompt==='external') return console.log(JSON.stringify({available:true,error:'不支持外部操作',usage}))
  if(x.prompt==='bad') return console.log(JSON.stringify({available:true,usage,optimize:{direction:'min',objective:'a+7',constraints:[]}}))
  if(x.prompt==='too-many') return console.log(JSON.stringify({available:true,usage,optimize:{direction:'min',objective:'a+b',constraints:Array(7).fill('a>=b')}}))
  if(x.prompt==='bad-usage') return console.log(JSON.stringify({available:true,usage:{...usage,cached:999},optimize:{direction:'min',objective:'a+b',constraints:[]}}))
  if(x.prompt==='exit-after-usage') return process.stdout.write(JSON.stringify({available:false,error:'失败',usage}),()=>process.exit(9))
  if(x.prompt==='exit-after-bad-usage') return process.stdout.write(JSON.stringify({available:false,error:'失败',usage:{...usage,cached:999}}),()=>process.exit(9))
  if(x.prompt==='timeout-after-usage') return process.stdout.write(JSON.stringify({available:true,usage,optimize:{direction:'min',objective:'a+b',constraints:[]}}),()=>setTimeout(()=>{},9000))
  if(x.prompt==='invalid-json') return console.log('{"available":true,"usage":{"input":254')
  if(x.prompt==='relation-bad') return console.log(JSON.stringify({available:true,usage,relation:{label:'错误',unit:'W',expression:'missing'}}))
  if(x.prompt==='relation-clarify') return console.log(JSON.stringify({available:true,usage,error:'需要更多信息'}))
  if(x.mode==='choose') {
    if(x.prompt==='clarify-choice') return console.log(JSON.stringify({available:true,error:'请说明目标',usage}))
    if(x.prompt==='unknown-choice') return console.log(JSON.stringify({available:true,usage,choose:{id:'c99'}}))
    if(x.prompt==='bad-choice-usage') return console.log(JSON.stringify({available:true,usage:{...usage,cached:999},choose:{id:'c0'}}))
    return console.log(JSON.stringify({available:true,usage,choose:{id:'c1'}}))
  }
  console.log(JSON.stringify({available:true,usage,optimize:{direction:'min',objective:'a+b',constraints:['ca*a+cb*b>=target']}}))
})
`,
  )
  await chmod(bin, 0o755)
  const handler = createModelPlanner({ plannerPath: bin, timeoutMs: 4000 })
  const server = createServer((req, res) =>
    handler(req, res, () => {
      res.statusCode = 404
      res.end()
    }),
  )
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert(address && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  const post = (payload: unknown) =>
    fetch(origin + '/api/models/author', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
  try {
    const chosen = await post(choose)
    assert.equal(chosen.status, 200)
    assert.deepEqual(await chosen.json(), { available: true, usage, choose: { id: 'c1' } })
    assert.deepEqual(JSON.parse(await readFile(sent, 'utf8')), choose)
    const clarifyChoice = await post({ ...choose, prompt: 'clarify-choice' })
    assert.equal(clarifyChoice.status, 422)
    assert.deepEqual((await clarifyChoice.json()).usage, usage)
    const outsideChoice = await post({ ...choose, prompt: 'unknown-choice' })
    assert.equal(outsideChoice.status, 502)
    assert.deepEqual((await outsideChoice.json()).usage, usage)
    const invalidChoiceUsage = await post({ ...choose, prompt: 'bad-choice-usage' })
    assert.equal(invalidChoiceUsage.status, 502)
    assert.equal(Object.hasOwn(await invalidChoiceUsage.json(), 'usage'), false)
    assert.equal((await post({ ...choose, options: [choose.options[0]] })).status, 400)
    assert.equal((await post({ ...valid, inputs: [{ ...valid.inputs[0], value: 12 }] })).status, 400)
    const response = await post(valid)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      ...answer,
      optimize: { ...answer.optimize, objective: 'a+b', constraints: ['ca*a+cb*b>=target'] },
    })
    assert.deepEqual(JSON.parse(await readFile(sent, 'utf8')), valid)
    for (const prompt of ['clarify', 'external']) {
      const r = await post({ ...valid, prompt })
      assert.equal(r.status, 422)
      assert.deepEqual((await r.json()).usage, usage)
    }
    const bad = await post({ ...valid, prompt: 'bad' })
    assert.equal(bad.status, 502)
    assert.deepEqual((await bad.json()).usage, usage)
    for (const prompt of ['too-many', 'exit-after-usage']) {
      const failed = await post({ ...valid, prompt })
      assert.equal(failed.status, 502)
      assert.deepEqual((await failed.json()).usage, usage)
    }
    for (const prompt of ['bad-usage', 'invalid-json', 'exit-after-bad-usage']) {
      const failed = await post({ ...valid, prompt })
      assert.equal(failed.status, 502)
      assert.equal(Object.hasOwn(await failed.json(), 'usage'), false)
    }
    const relation = {
      mode: 'relation',
      prompt: 'relation-bad',
      variables: [{ name: 'a', unit: 'W', label: '甲' }],
    }
    for (const prompt of ['relation-bad', 'relation-clarify']) {
      const failed = await post({ ...relation, prompt })
      assert.equal(failed.status, prompt === 'relation-bad' ? 502 : 422)
      assert.deepEqual((await failed.json()).usage, usage)
    }
    // Exercise the actual Studio receipt path for the existing relation mode.
    // Browsers set Origin automatically; this wrapper supplies it in Node.
    const actualFetch = globalThis.fetch
    // Mount just the real Studio controls needed by the module, without page scripts.
    const studio = parseDocument(await readFile(new URL('../studio.html', import.meta.url), 'utf8'))
    domFixture(t, getOuterHTML(selectAll('dialog#sheet, #feedback', studio)), ['document'])
    globalThis.fetch = ((resource: string | URL | Request, init?: RequestInit) =>
      actualFetch(new URL(String(resource), origin), {
        ...init,
        headers: { ...init?.headers, origin },
      })) as typeof fetch
    try {
      const { model } = await import('../src/studio/controls')
      for (const request of ['relation-bad', 'relation-clarify', 'bad-usage']) {
        const receipt: Receipt = { source: '本机模型', request, elapsed: 0, outcome: '' }
        await assert.rejects(
          model(request, 'relation', new AbortController().signal, receipt, relation.variables),
        )
        assert.deepEqual(receipt.usage, request === 'bad-usage' ? undefined : usage)
        assert.ok(
          typeof receipt.modelMs === 'number' &&
            Number.isFinite(receipt.modelMs) &&
            receipt.modelMs >= 0,
        )
      }
    } finally {
      globalThis.fetch = actualFetch
    }
    const timed = await post({ ...valid, prompt: 'timeout-after-usage' })
    assert.equal(timed.status, 504)
    assert.deepEqual((await timed.json()).usage, usage)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await rm(dir, { recursive: true, force: true })
  }
})
