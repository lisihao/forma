import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, writeFile, chmod, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createModelPlanner, validateModelInput, validateModelResult } from '../tools/model-planner.mjs'

const usage = { input: 10, output: 5, cached: 0 }
const targets = { mode: 'targets' as const, prompt: '两幅都加 20 lx', left: 380, right: 220 }
const relation = {
  mode: 'relation' as const,
  prompt: '每日电费',
  variables: [{ name: 'power', unit: 'W', label: '功率' }],
}
test('independent validators reject unknown fields, bounds, names and unsafe formula text', () => {
  assert.deepEqual(validateModelInput(targets), targets)
  assert.throws(() => validateModelInput({ ...targets, left: 801 }))
  assert.throws(() => validateModelInput({ ...targets, extra: 1 }))
  assert.throws(() =>
    validateModelInput({ ...relation, variables: [{ name: 'constructor', unit: '', label: 'x' }] }),
  )
  assert.throws(() =>
    validateModelInput({ ...relation, variables: [...relation.variables, ...relation.variables] }),
  )
  assert.doesNotThrow(() =>
    validateModelResult(
      {
        available: true,
        usage,
        relation: { label: '电费', unit: '元', expression: 'power * 8 / 1000 * 0.8' },
      },
      relation,
    ),
  )
  for (const expression of ['process.exit()', 'other + 1', 'power;alert(1)'])
    assert.throws(() =>
      validateModelResult(
        { available: true, usage, relation: { label: '电费', unit: '元', expression } },
        relation,
      ),
    )
  assert.throws(() =>
    validateModelResult({ available: true, usage, targets: { left: 200, right: 900 } }, targets),
  )
})
test('middleware confines access, validates requests and preserves usage on rejected model results', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'forma-author-'))
  const bin = join(dir, 'model')
  await writeFile(
    bin,
    `#!/usr/bin/env node\nlet s='';process.stdin.on('data',x=>s+=x);process.stdin.on('end',()=>{let x=JSON.parse(s);let u={input:10,output:5,cached:0};if(x.prompt==='slow')return setTimeout(()=>console.log('{}'),9000);console.log(JSON.stringify(x.mode==='status'?{available:true}:x.prompt==='bad'?{available:true,usage:u,targets:{left:999,right:0}}:x.prompt==='unclear'?{available:true,error:'请提供数值',usage:u}:{available:true,usage:u,targets:{left:400,right:240}}))});`,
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
  const post = (body: unknown, from = origin) =>
    fetch(`${origin}/api/models/author`, {
      method: 'POST',
      headers: { origin: from, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  try {
    assert.deepEqual(await (await fetch(`${origin}/api/models/status`)).json(), { available: true })
    assert.equal((await post(targets, 'http://evil.example')).status, 403)
    assert.equal((await post({ ...targets, left: -1 })).status, 400)
    assert.deepEqual(await (await post(targets)).json(), {
      available: true,
      usage,
      targets: { left: 400, right: 240 },
    })
    const bad = await post({ ...targets, prompt: 'bad' })
    assert.equal(bad.status, 502)
    assert.deepEqual((await bad.json()).usage, usage)
    const unclear = await post({ ...targets, prompt: 'unclear' })
    assert.equal(unclear.status, 422)
    assert.deepEqual((await unclear.json()).usage, usage)
    const pending = post({ ...targets, prompt: 'slow' })
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal((await post(targets)).status, 429)
    assert.equal((await pending).status, 504)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await rm(dir, { recursive: true, force: true })
  }
})
