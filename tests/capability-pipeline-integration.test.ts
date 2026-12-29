import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../plugins/index.ts'
import { readHabitat } from '../src/composer/habitat'
import { openHabitat } from '../src/composer/habitat-session'
import { buildWorldProjection } from '../src/world-capabilities/package-contract'
import {
  capability,
  installCapabilityPackage,
  removeCapability,
  runCapability,
} from '../src/world-capabilities/runtime'
import { assembleWorld } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { planIntent } from '../src/world-planner/planner'
import { publicHub } from '../tools/world-compiler'
import { demoReplay, demoTask } from '../tools/capability-dev/fixtures'
import { createCapabilityDevService } from '../tools/capability-dev/service'

test('L1+L2 pipeline: projection -> background repair -> independent Worker verify -> NL discovery -> remove', async () => {
  const ir = parseWorldIR(
    JSON.parse(readFileSync('examples/habitat/co-built-home.world.json', 'utf8')),
  )
  const assembled = await assembleWorld(
    ir,
    async () => {
      throw Error('unexpected Sculta build')
    },
    publicHub,
  )
  const { session } = openHabitat(assembled.spec)
  const task = demoTask()
  const projection = buildWorldProjection(readHabitat(session.current), {
    prompt: '给书本加一个限额合计能力',
    targetId: 'desk_book',
    samples: task.definition.samples,
  })
  const service = createCapabilityDevService({ task, generator: demoReplay(true) })
  const submitted = service.submit(projection)
  const done = await service.wait(submitted.jobId)
  assert.equal(done?.status, 'ready')
  assert.equal(done?.provenance.source, 'fixed_replay')
  assert.deepEqual(done?.provenance.attempts, { initial: 1, repairs: 1, maxRepairs: 2 })
  assert.equal(done?.provenance.usage.calls, 0)

  const candidate = service.candidate(submitted.jobId)
  assert.ok(candidate)
  await installCapabilityPackage(session, candidate.package, 'desk_book')
  const installed = capability(readHabitat(session.current), 'capped-total')
  assert.equal(installed?.item.binding.targetId, 'desk_book')
  assert.equal(installed?.reason, undefined)

  const sampleResult = await runCapability(session, 'capped-total', { dataset: 'within' })
  assert.deepEqual(sampleResult, {
    status: 'ok',
    data: { type: 'i32-vector', values: [5] },
    effects: [{ type: 'show-summary' }],
  })
  const customResult = await runCapability(session, 'capped-total', {
    dataset: 'local',
    rows: [20, 7, 8],
  })
  assert.deepEqual(customResult, {
    status: 'ok',
    data: { type: 'i32-vector', values: [15] },
    effects: [{ type: 'show-summary' }],
  })
  const infeasibleResult = await runCapability(session, 'capped-total', {
    dataset: 'local',
    rows: [10, 7, 8],
  })
  assert.deepEqual(infeasibleResult, { status: 'infeasible' })

  const preview = await planIntent(session, ir, '用这本书帮我合计')
  assert.equal(preview.status, 'ok')
  if (preview.status === 'ok') {
    assert.deepEqual(preview.steps, [
      { op: 'act', target: 'desk_book', action: 'capped-total', params: {} },
    ])
    preview.cancel()
  }

  removeCapability(session, 'capped-total')
  assert.equal(capability(readHabitat(session.current), 'capped-total'), undefined)
})
