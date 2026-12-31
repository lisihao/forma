import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { generateCapabilityCode } from '../tools/capability-dev/apple-model'
import { compileCapability } from '../tools/capability-dev/compiler'
import { runWasm } from '../plugins/compute-wasm-local/worker'
import { createCapabilityDevService } from '../tools/capability-dev/service'
import { demoProjection, demoTask } from '../tools/capability-dev/fixtures'

test('explicit fixed arity is forwarded and guards actual Worker input; automatic stays unchanged', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'forma-arity-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const planner = join(dir, 'planner')
  await writeFile(
    planner,
    `#!/usr/bin/env node
let data=''; process.stdin.on('data', c=>data+=c); process.stdin.on('end',()=>{const x=JSON.parse(data); const count=x.fixedInputCount; process.stdout.write(JSON.stringify({available:true,capability:{mode:'direct',minLen:count??0,start:'0',valid:'v0 >= 0',itemValid:'1',initAcc:'v0 + v1',take:'1',nextAcc:'acc',feasible:'1',output:'acc'}}));});`,
    { mode: 0o700 },
  )
  const fixed = await generateCapabilityCode('public', undefined, planner, 2)
  const automatic = await generateCapabilityCode('public', undefined, planner)
  assert.equal(JSON.parse(fixed.code).minLen, 2)
  assert.equal(JSON.parse(automatic.code).valid, 'v0 >= 0')
  const binary = compileCapability(fixed.code)
  const run = (input: number[]) =>
    runWasm({
      binary,
      digest: createHash('sha256').update(binary).digest('hex'),
      input,
      budget: { maxMemoryBytes: 65536, timeoutMs: 1500, maxOutputBytes: 1024 },
      allowedEffects: ['show-summary'],
    })
  assert.equal((await run([2, 4])).status, 'ok')
  assert.equal((await run([2])).status, 'invalid_input')
  assert.equal((await run([2, 4, 6])).status, 'invalid_input')
  await assert.rejects(generateCapabilityCode('public', undefined, planner, 7), /1–6/)
})

test('service rejects inconsistent positive cases and non-Apple fixed-arity use before any job', () => {
  const service = createCapabilityDevService()
  const projection = {
    ...demoProjection(),
    budget: { ...demoProjection().budget, allowRealModel: true },
  }
  assert.throws(
    () => service.submit({ projection, task: demoTask(), provider: 'apple', fixedInputCount: 6 }),
    /正向样例/,
  )
  assert.throws(() => service.submit({ projection, task: demoTask(), fixedInputCount: 2 }), /Apple/)
})
