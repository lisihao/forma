import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import world from '../examples/habitat/co-built-home.world.json'
import { readHabitat } from '../src/composer/habitat'
import { openHabitat } from '../src/composer/habitat-session'
import { roomRegistry } from '../src/habitat/home-runtime'
import { installCapabilityPackage } from '../src/world-capabilities/runtime'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { isTaskIntent } from '../src/world-planner/language'
import { planIntent } from '../src/world-planner/planner'
import { demoProjection, demoTask, totalSource } from '../tools/capability-dev/fixtures'
import { createCapabilityDevService } from '../tools/capability-dev/service'
import { publicHub } from '../tools/world-compiler'

const source = parseWorldIR(world)

async function openRoom() {
  const { spec } = await assembleAssets(source, publicHub)
  const session = openHabitat(spec).session
  const plan = (text: string) => planIntent(session, source, text, { hub: publicHub })
  return { session, plan }
}

test('uninstalled everyday tool and calculation requests return missing_capability instead of query', async () => {
  const { plan } = await openRoom()
  const cases = [
    { text: '用这本书查一下每天最高值', target: 'desk_book' },
    { text: '用这本书查一下哪几笔订单亏了钱', target: 'desk_book' },
    { text: '用这本书看一下哪几笔订单亏了钱', target: 'desk_book' },
    { text: '用这本书看看哪几笔订单亏了钱', target: 'desk_book' },
    { text: 'use this book to check which entries are negative', target: 'desk_book' },
    { text: '让桌上的书帮我算一下总开销', target: 'desk_book' },
    { text: '用这只杯子统计一下今日喝水次数', target: 'desk_cup' },
  ]
  for (const item of cases) {
    assert.equal(isTaskIntent(item.text), true, `expected taskIntent for: ${item.text}`)
    const result = await plan(item.text)
    assert.equal(result.status, 'missing_capability', `unexpected result for: ${item.text}`)
    assert.equal(result.targetId, item.target)
  }
})

test('pure physical inspections continue routing to query without entering dev', async () => {
  const { plan } = await openRoom()
  const inspections = [
    '看看桌上的杯子',
    '看一下桌上的杯子',
    '看看这本书开着吗',
    '查看书本',
    '查一下杯子的状态',
    '书在哪',
  ]
  for (const text of inspections) {
    assert.equal(isTaskIntent(text), false, `expected pure inspection for: ${text}`)
    const result = await plan(text)
    assert.equal(result.status, 'ok', `unexpected refusal for: ${text}`)
    assert.deepEqual(
      result.steps.map((s) => s.op),
      ['query'],
      `expected query op for: ${text}`,
    )
    result.cancel()
  }
  assert.equal(isTaskIntent('书桌上有什么'), false)
  const deskItems = await plan('书桌上有什么')
  assert.equal(deskItems.status, 'ambiguous')
  assert.ok((deskItems.candidates?.length ?? 0) > 1)
})

test('moved object is queried in place and installed capability is reused directly via everyday phrasing', async (t) => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'forma-unified-planner-'))
  t.after(() => rm(workspaceRoot, { recursive: true, force: true }))
  const { session, plan } = await openRoom()

  // Move existing cup in place, then inspect at its new location without creating a duplicate.
  const move = await plan('把茶杯挪到窗边矮柜')
  assert.equal(move.status, 'ok')
  move.accept()
  const inspected = await plan('看看窗边矮柜上的杯子')
  assert.equal(inspected.status, 'ok')
  assert.equal(inspected.steps[0].op, 'query')
  assert.equal(inspected.steps[0].target, 'desk_cup')
  inspected.cancel()

  // Before installation, asking the book to compute/check upper limit reports missing_capability.
  const before = await plan('用这本书查上限')
  assert.equal(before.status, 'missing_capability')
  assert.equal(before.targetId, 'desk_book')

  // Build and install a real Wasm package via fixed_replay (0 external calls).
  const baseTask = demoTask()
  const task = {
    ...baseTask,
    definition: {
      ...baseTask.definition,
      verbs: ['查上限', '看上限', '算开销', 'total'],
    },
  }
  const service = createCapabilityDevService({
    workspaceRoot,
    task,
    generator: { source: 'fixed_replay', drafts: [totalSource(true)] },
  })
  const job = await service.wait(service.submit({ projection: demoProjection(), task }).jobId)
  assert.equal(job.status, 'ready')
  const pkg = service.candidate(job.jobId)!.package
  await installCapabilityPackage(session, pkg, 'desk_book')

  // Same phrasing now discovers and previews the installed capability in place.
  const beforeCount = roomRegistry(readHabitat(session.current)).snapshot().entities.length
  for (const text of ['用这本书查上限', '用这本书看上限', '让桌上的书算开销']) {
    const reuse = await plan(text)
    assert.equal(reuse.status, 'ok', `expected reuse for: ${text}`)
    assert.deepEqual(
      reuse.steps.map((s) => s.op),
      ['act'],
    )
    const step = reuse.steps[0]
    assert.equal(step.op, 'act')
    if (step.op !== 'act') assert.fail('expected act step')
    assert.equal(step.target, 'desk_book')
    assert.equal(step.action, pkg.definition.id)
    assert.equal(reuse.computations?.[0].status, 'ok')
    assert.equal(reuse.computations?.[0].cost, 5)
    reuse.cancel()
  }
  assert.equal(roomRegistry(readHabitat(session.current)).snapshot().entities.length, beforeCount)
})
