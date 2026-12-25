import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createModelPlanner, validateModelInput, validateModelResult } from '../tools/model-planner.mjs'

const input = {
  mode: 'environment' as const,
  prompt: '月结余超过 3000 时，窗外雨停天晴，院里柿子树多结一颗果子',
}
const usage = { input: 200, output: 40, cached: 0 }
const environment = {
  metric: 'surplus',
  op: '>',
  threshold: 3000,
  weather: 'sunny',
  fruitDelta: 1,
  fog: false,
  blockNewTasks: false,
}
const answer = { available: true, environment, usage }

test('environment input and model receipt are strict and bounded', () => {
  assert.deepEqual(validateModelInput(input), input)
  for (const x of [
    { ...input, prompt: '' },
    { ...input, prompt: 'a'.repeat(501) },
    { ...input, action: 'execute' },
    { ...input, mode: 'unknown' },
  ])
    assert.throws(() => validateModelInput(x))
  assert.deepEqual(validateModelResult(answer, input), answer)
  assert.doesNotThrow(() =>
    validateModelResult(
      {
        available: true,
        usage,
        environment: {
          metric: 'pending',
          op: '>',
          threshold: 5,
          weather: 'keep',
          fruitDelta: 0,
          fog: true,
          blockNewTasks: true,
        },
      },
      input,
    ),
  )
  for (const e of [
    { ...environment, metric: 'other' },
    { ...environment, op: '==' },
    { ...environment, threshold: -1 },
    { ...environment, threshold: 1e10 },
    { ...environment, threshold: NaN },
    { ...environment, metric: 'pending', threshold: 1.5 },
    { ...environment, weather: 'snow' },
    { ...environment, fruitDelta: 4 },
    { ...environment, fruitDelta: 0.5 },
    { ...environment, fog: 1 },
    { ...environment, blockNewTasks: 'true' },
    { ...environment, extra: true },
    {
      metric: 'surplus',
      op: '>',
      threshold: 3,
      weather: 'keep',
      fruitDelta: 0,
      fog: false,
      blockNewTasks: false,
    },
  ])
    assert.throws(() => validateModelResult({ ...answer, environment: e }, input))
  assert.throws(() => validateModelResult({ ...answer, usage: { ...usage, cached: 201 } }, input))
  assert.throws(() => validateModelResult({ available: true, error: '请澄清' }, input))
  assert.deepEqual(validateModelResult({ available: true, error: '请澄清', usage }, input), {
    available: true,
    error: '请澄清',
    usage,
  })
  assert.doesNotThrow(() => validateModelResult({ available: false, error: '不可用' }, input))
})

test('endpoint forwards validated requests and preserves rejection usage', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'forma-habitat-adapter-'))
  const bin = join(dir, 'model')
  const sent = join(dir, 'request')
  await writeFile(
    bin,
    `#!/usr/bin/env node
const fs = require('fs'); let s = ''
process.stdin.on('data', x => s += x)
process.stdin.on('end', () => {
 fs.writeFileSync(${JSON.stringify(sent)}, s)
 const x = JSON.parse(s), usage = ${JSON.stringify(usage)}, environment = ${JSON.stringify(environment)}
 if (x.prompt === 'clarify') return console.log(JSON.stringify({available:true,error:'请澄清',usage}))
 if (x.prompt === 'bad') return console.log(JSON.stringify({available:true,usage,environment:{...environment,fruitDelta:9}}))
 if (x.prompt === 'exit') return process.stdout.write(JSON.stringify({available:false,error:'失败',usage}), () => process.exit(9))
 console.log(JSON.stringify({available:true,usage,environment}))
})`,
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
  const post = (body: unknown) =>
    fetch(origin + '/api/models/author', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  try {
    const ok = await post(input)
    assert.equal(ok.status, 200)
    assert.deepEqual(await ok.json(), answer)
    assert.deepEqual(JSON.parse(await readFile(sent, 'utf8')), input)
    for (const [prompt, status] of [
      ['clarify', 422],
      ['bad', 502],
      ['exit', 502],
    ] as const) {
      const r = await post({ ...input, prompt })
      assert.equal(r.status, status)
      assert.deepEqual((await r.json()).usage, usage)
    }
    assert.equal((await post({ ...input, extra: true })).status, 400)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await rm(dir, { recursive: true, force: true })
  }
})
