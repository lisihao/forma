import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import test from 'node:test'
import { z } from 'zod'
import world from '../examples/habitat/co-built-home.world.json'
import { homeConfig } from '../plugins/world-co-built-home/config'
import { simready } from '../src/assets-hub/simready'
import { AssetHub } from '../src/assets-hub/store'
import { readHabitat } from '../src/composer/habitat'
import { editHabitat, openHabitat } from '../src/composer/habitat-session'
import { changeHome, roomRegistry, runHomeAction, shareHome } from '../src/habitat/home-runtime'
import { plugins } from '../src/plugins/catalog'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { buildContext, jsonBytes } from '../src/world-planner/context'
import { planIntent, type PlannerOptions } from '../src/world-planner/planner'
import { parsePlan } from '../src/world-planner/schema'
import { analyze } from '../src/world-planner/language'
import { installCapability, runCapability } from '../src/world-capabilities/runtime'
import { projectCapabilities } from '../src/world-capabilities/registry'
import { bindingFor, definition } from '../src/world-capabilities/schema'
import { publicHub } from '../tools/world-compiler'
import { syntheticGlb } from './simready-fixture'

const source = parseWorldIR(world)

test('longer registered phrases suppress native verbs contained inside them', async () => {
  const { view } = await room()
  const registry = roomRegistry(view())
  registry.register({
    id: 'calculate_special',
    title: '特别计算',
    verbs: ['打开特别计算'],
    params: z.strictObject({}),
    reach: false,
    effect: () => ({ changes: [] }),
  })
  const [focus] = analyze('用书打开特别计算', registry)
  assert.ok(focus.verbs.includes('calculate_special'))
  assert.ok(!focus.verbs.includes('open_book'))
})

test('package discovery preserves long declared verbs outside the synchronous registry limit', async () => {
  const { view } = await room()
  const registry = roomRegistry(view())
  const phrase = '打开' + '任务'.repeat(25)
  const def = { ...definition('scheduler-wasm'), id: 'test-long-verb', verbs: [phrase] }
  const binding = bindingFor(def, 'desk_book', 1)
  projectCapabilities(registry, {
    version: 1,
    targets: [{ id: 'desk_book', generation: 1, present: true }],
    items: [{ definition: def, binding }],
  })
  assert.deepEqual(registry.get(def.id)?.verbs, [def.title.en])
  const [focus] = analyze('用书' + phrase, registry)
  assert.ok(focus.verbs.includes(def.id))
  assert.ok(!focus.verbs.includes('open_book'))
  assert.ok(analyze('use book with Job scheduler', registry)[0].verbs.includes(def.id))
})

test('installed compute is discovered in place and previewed locally without exposing its input', async () => {
  const { session, view, snapshot, plan, preview } = await room()
  const missing = await plan('用这本书帮我排程')
  assert.equal(missing.status, 'missing_capability')
  installCapability(session, 'scheduler-wasm')
  const secret = [2, 4, 1, 0, 2, 1, 137, 0, 2, 1, 211]
  assert.equal(
    (await runCapability(session, 'scheduler-wasm', { dataset: 'local', rows: secret })).status,
    'ok',
  )
  const before = session.save()
  const entities = snapshot().entities.length
  const context = await buildContext(roomRegistry(view()), '用这本书帮我排程', source, publicHub)
  assert.doesNotMatch(
    JSON.stringify(context.slice),
    /137|211|capabilityState|wasmBase64|sharedMemory|apiKey/,
  )
  for (const request of ['用这本书帮我排程', 'schedule with this book', '用这本书调度']) {
    const review = await preview(request)
    assert.deepEqual(
      review.steps.map((s) => s.op),
      ['act'],
    )
    assert.equal(review.steps[0].target, 'desk_book')
    assert.deepEqual(
      review.computations.map(({ status, cost }) => ({ status, cost })),
      [{ status: 'ok', cost: 274 }],
    )
    assert.doesNotMatch(JSON.stringify(review.plan), /137|211/)
    assert.deepEqual(session.save(), before)
    const accepted = review.accept()
    assert.equal(accepted.inverse, undefined)
    assert.equal(review.telemetry.calls, 0)
    assert.deepEqual(session.save(), before)
    assert.equal(snapshot().entities.length, entities)
    assert.equal(homeConfig(view().spec)?.capabilities?.items.length, 1)
  }
  const cancelled = await preview('用这本书帮我排程')
  assert.equal(cancelled.cancel(), true)
  assert.throws(() => cancelled.accept(), /过期/)
  assert.deepEqual(session.save(), before)
  const stale = await preview('用这本书帮我排程')
  assert.ok(plugins.disable('compute-wasm-local'))
  try {
    assert.throws(() => stale.accept(), /场景或能力已变化/)
    assert.deepEqual(session.save(), before)
  } finally {
    assert.ok(plugins.enable('compute-wasm-local'))
  }
})
async function room(hub = publicHub) {
  const { session } = openHabitat((await assembleAssets(source, hub)).spec)
  const view = () => readHabitat(session.current)
  const snapshot = () => roomRegistry(view()).snapshot()
  const plan = (request: string, options?: PlannerOptions) =>
    planIntent(session, source, request, { hub, ...options })
  async function preview(request: string, options?: PlannerOptions) {
    const result = await plan(request, options)
    assert.equal(result.status, 'ok', result.status === 'ok' ? '' : request + ' ' + result.reason)
    return result
  }
  return { session, view, snapshot, plan, preview }
}

test('compact planning context measures live UTF-8 facts and never contains a blueprint or unrelated entity', async () => {
  const { view, preview } = await room()
  const context = await buildContext(
    roomRegistry(view()),
    '请把我的陶杯搁到窗边柜上',
    source,
    publicHub,
  )
  const raw = JSON.stringify(context.slice)
  assert.equal(context.sliceBytes, Buffer.byteLength(raw))
  assert.equal(context.fullWorldIRBytes, Buffer.byteLength(JSON.stringify(source)))
  assert.ok(context.sliceBytes < context.fullWorldIRBytes)
  assert.deepEqual(
    context.slice.entities.map((e) => e.id),
    ['desk_cup', 'window_shelf'],
  )
  assert.match(raw, /surfaceId/)
  assert.doesNotMatch(
    raw,
    /character|userAvatar|desk_book|cartridges|objects|ledger|appearance|\.glb|tasks|domain/,
  )
  assert.deepEqual(
    context.slice.capabilities.map((c) => c.id),
    ['move_to_surface'],
  )
  const review = await preview('Move the mug to the window shelf')
  assert.equal(review.telemetry.sliceBytes, context.sliceBytes)
  review.cancel()
})

test('move, rebind in place, read, attach and switch with two clean undo / redo edges', async () => {
  const { session, snapshot, preview, view, plan } = await room()
  const before = snapshot()
  const original = before.entities.find((e) => e.id === 'desk_cup')!
  const move = await preview('麻烦将陶杯往窗边矮柜挪一挪')
  assert.deepEqual(snapshot(), before)
  assert.equal(session.canUndo, false)
  const placed = move.accept()
  assert.throws(() => move.accept(), /过期/)
  assert.deepEqual(placed.readback.find((e) => e.id === original.id)!.position, [5.93, 0.89, 0.55])
  assert.equal(placed.telemetry.calls, 0)
  const afterMove = snapshot()
  const query = (await preview('show the mug on the cabinet')).accept()
  assert.equal(query.readback[0].id, original.id)
  assert.equal(query.readback[0].instanceOf, original.instanceOf)
  assert.equal(query.inverse, undefined)
  assert.equal(session.revision, 1)
  assert.equal((await plan('看看书桌上的茶杯')).status, 'not_found')
  const binding = (await preview('把这只陶杯变成阅读灯遥控器')).accept()
  assert.deepEqual(
    binding.steps.map((s) => s.op),
    ['attach_capability'],
  )
  const connected = snapshot()
  const remote = (await preview('用这只杯子熄灭台灯')).accept()
  assert.equal(remote.readback.find((e) => e.id === 'desk_lamp')?.state.on, false)
  const dark = snapshot()
  assert.equal(dark.entities.length, before.entities.length)
  assert.deepEqual(
    view().spec.widgets!.map((w) => w.id),
    ['home_console'],
  )
  assert.throws(() => binding.inverse!.apply(), /过期/)
  const redoRemote = remote.inverse!.apply()
  assert.deepEqual(snapshot(), connected)
  const redoBind = binding.inverse!.apply()
  assert.deepEqual(snapshot(), afterMove)
  assert.throws(() => binding.inverse!.apply(), /过期/)
  redoBind.inverse.apply()
  assert.deepEqual(snapshot(), connected)
  redoRemote.inverse.apply()
  assert.deepEqual(snapshot(), dark)
  const noChange = (await preview('用杯子关灯')).accept()
  assert.equal(noChange.inverse, undefined)
  assert.deepEqual(snapshot(), dark)
  const restored = openHabitat(shareHome(session, 'co-built-home', source)).session
  assert.deepEqual(roomRegistry(readHabitat(restored.current)).snapshot(), dark)
})

test('composed steps share one atomic Workspace publication, including first-use attachment', async () => {
  const { session, snapshot, preview, plan } = await room()
  const original = session.save()
  const bad = await plan('先走近休闲椅，然后坐下，再翻开书本')
  assert.equal(bad.status, 'unreachable')
  assert.deepEqual(session.save(), original)
  assert.equal(session.canUndo, false)
  const review = await preview('用笔记本把阅读灯关掉，然后翻开书本')
  assert.deepEqual(
    review.steps.map((s) => s.op),
    ['attach_capability', 'act', 'act'],
  )
  assert.deepEqual(session.save(), original)
  const result = review.accept()
  assert.equal(session.revision, 1)
  const changed = snapshot()
  assert.equal(changed.entities.find((e) => e.id === 'desk_lamp')!.state.on, false)
  assert.equal(changed.entities.find((e) => e.id === 'desk_book')!.state.open, true)
  const redo = result.inverse!.apply().inverse
  assert.deepEqual(session.save(), original)
  redo.apply()
  assert.deepEqual(snapshot(), changed)
})

test('all four refusals are explicit and carry no speculative mutations', async () => {
  const { plan, session } = await room()
  const start = session.save()
  for (const [text, status] of [
    ['现在窗边有什么？', 'ambiguous'],
    ['sit on the reading chair', 'unreachable'],
    ['找一下月球车', 'not_found'],
    ['给茶杯浇水', 'missing_capability'],
  ]) {
    const r = await plan(text)
    assert.equal(r.status, status, text)
    assert.notEqual(r.status, 'ok')
    if (r.status === 'ok') throw Error('expected refusal')
    if (r.status === 'ambiguous') assert.ok(r.candidates!.length >= 2)
    if (r.status === 'unreachable') {
      assert.match(r.reason, /entry.*米/)
      assert.equal(r.approach, 'reading_chair')
    }
    if (r.status === 'not_found') assert.equal(r.steps.at(-1)?.op, 'propose_creation')
    assert.equal(r.telemetry.source, 'offline_rule')
    assert.equal(r.telemetry.failures, 1)
    assert.equal(r.telemetry.inputTokens, 0)
    assert.equal(r.telemetry.outputTokens, 0)
    assert.equal(session.status, 'idle')
    assert.equal(session.revision, 0)
    assert.deepEqual(session.save(), start)
  }
})

test('synthetic cached GLB becomes one searchable instance, undo removes every declaration and redo restores it', async () => {
  const bytes = syntheticGlb()
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const hub = new AssetHub([
    publicHub.stores[0],
    {
      ...simready,
      readSimready: async (slug) =>
        slug === 'appliance_kettle_electric_a01'
          ? { bytes: new Uint8Array(bytes), sha256, size: [0.14, 0.21, 0.15] }
          : undefined,
    },
  ])
  const { session, preview, snapshot, view, plan } = await room(hub)
  const original = session.save()
  const review = await preview('请在桌上摆一只电水壶')
  const [step] = review.steps
  assert.equal(step.op, 'assemble_asset')
  assert.equal(step.source, 'simready')
  assert.deepEqual(session.save(), original)
  const result = review.accept()
  assert.equal(result.readback[0].instanceOf, step.asset)
  assert.equal(view().spec.widgets?.find((row) => row.id === step.target)?.type, 'simready-glb')
  const placed = snapshot()
  const found = (await preview('找一下电水壶')).accept()
  assert.equal(found.readback[0].id, step.target)
  assert.equal(found.inverse, undefined)
  const again = await plan('再摆一个电水壶')
  assert.ok(!again.steps.some((s) => s.op === 'assemble_asset'))
  if (again.status === 'ok') again.cancel()
  assert.equal(snapshot().entities.filter((e) => e.instanceOf === step.asset).length, 1)
  const redo = result.inverse!.apply()
  assert.deepEqual(session.save(), original)
  assert.equal(redo.readback.length, 0)
  assert.doesNotMatch(
    JSON.stringify(shareHome(session, 'co-built-home', source)),
    /appliance_kettle|simready-glb/,
  )
  redo.inverse.apply()
  assert.deepEqual(snapshot(), placed)
})

test('strict and scoped plans reject extra fields, stale approvals and attempts to bypass binding', async () => {
  const { session, preview, plan } = await room()
  for (const step of [
    { op: 'act', action: 'open_book', target: 'desk_book', reach: false },
    { op: 'act', action: 'open_book', target: { text: 'book', limit: 1 } },
    { op: 'assemble_asset', asset: 'https://example.com/object' },
    { op: 'query', target: 'desk_book', effect: {} },
    { op: 'attach_capability', target: 'desk_book', capability: 'x', code: 'ignored' },
  ])
    assert.throws(() => parsePlan({ steps: [step] }))
  assert.throws(() => parsePlan({ steps: [] }))
  assert.throws(
    () =>
      parsePlan({
        get steps() {
          throw Error('should not run')
        },
      }),
    /访问器/,
  )
  const original = session.save()
  for (const [text, step] of [
    ['查看杯子', { op: 'query', target: 'reading_chair' }],
    ['查看茶杯', { op: 'act', target: 'desk_cup', action: 'lamp_remote' }],
    ['打开书本', { op: 'act', target: 'desk_book', action: 'open_book', params: { extra: 1 } }],
    [
      '挪一下杯子',
      {
        op: 'act',
        target: 'desk_cup',
        action: 'move_to_surface',
        params: { surfaceId: 'window_shelf' },
      },
    ],
    ['找一下电水壶', { op: 'assemble_asset', asset: 'asset://local/fake@1' }],
    ['查看书本', { op: 'attach_capability', target: 'desk_book', capability: 'toggle_light' }],
  ] as const) {
    const result = await plan(text, { mode: { source: 'replay', plan: { steps: [step] } } })
    assert.notEqual(result.status, 'ok', text)
    assert.equal(result.telemetry.source, 'replay')
    assert.equal(result.telemetry.failures, 1)
    assert.deepEqual(session.save(), original)
  }
  const cancelled = await preview('翻开书')
  assert.equal(cancelled.cancel(), true)
  const current = await preview('打开书本')
  assert.equal(cancelled.cancel(), false)
  assert.throws(() => cancelled.accept(), /过期/)
  current.accept()
  assert.equal(session.revision, 1)
})

test('4 appearances × 3 styles give identical local binding, refusals, effects and restored states', async () => {
  let baseline: unknown
  for (const actor of ['anime-code', 'vrm', 'turntable', 'splat-gnm']) {
    for (const style of ['anime', 'cinema', 'glamour'] as const) {
      const { session, preview, snapshot, plan } = await room()
      editHabitat(session, (spec) => {
        spec.character.actor = actor
      })
      changeHome(session, { style })
      const moved = (await preview('把杯子放在书架上')).accept()
      const denied = await plan('翻开书')
      assert.equal(denied.status, 'unreachable')
      const result = (await preview('用茶杯关掉台灯')).accept()
      const after = snapshot()
      const undo = result.inverse!.apply()
      const restored = snapshot()
      undo.inverse.apply()
      assert.deepEqual(snapshot(), after)
      const trace = {
        move: moved.steps,
        refusal: denied.reason,
        steps: result.steps,
        readback: result.readback,
        after,
        restored,
        inverse: undo.readback,
      }
      if (!baseline) baseline = trace
      else assert.deepEqual(trace, baseline, actor + '/' + style)
    }
  }
})

test('new registered plug-in vocabulary and binding work without a planner branch', async () => {
  const id = 'planner-reader'
  assert.ok(
    plugins.install({
      apiVersion: 1,
      version: '1.0.0',
      id,
      title: 'Reading',
      description: 'Reading plugin',
      register(host) {
        host.affordances.register({
          id,
          title: 'Reading',
          world: 'co-built-home',
          install(registry) {
            registry.register({
              id: 'leaf_through',
              title: '随手翻阅',
              verbs: ['浏览', 'leaf through'],
              attachTo: ['desk_book'],
              reach: true,
              params: z.strictObject({}),
              effect: ({ target }) => ({ changes: [{ id: target.id, state: { open: true } }] }),
            })
          },
        })
      },
    }),
  )
  try {
    const { preview, session, snapshot } = await room()
    const start = snapshot()
    const judged = await preview('leaf through the notebook')
    assert.deepEqual(
      judged.steps.map((s) => s.op),
      ['attach_capability', 'act'],
    )
    const result = judged.accept()
    assert.equal(result.readback[0].state.open, true)
    assert.ok(result.readback[0].capabilities.includes('leaf_through'))
    assert.equal(runHomeAction(session, { action: 'close_book', target: 'desk_book' }).status, 'ok')
    assert.equal(runHomeAction(session, { action: 'leaf_through', target: 'desk_book' }).status, 'ok')
    assert.ok(plugins.disable(id))
    assert.equal(
      runHomeAction(session, { action: 'leaf_through', target: 'desk_book' }).status,
      'missing_capability',
    )
    assert.ok(plugins.enable(id))
    assert.ok(session.undo() && session.undo())
    result.inverse!.apply()
    assert.deepEqual(snapshot(), start)
  } finally {
    plugins.uninstall(id)
  }
})

test('loopback transport receives only the measured slice and malformed responses cannot fall back', async () => {
  const { session, plan, preview } = await room()
  const requests: string[] = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    requests.push(raw)
    const content = JSON.stringify(
      req.url?.startsWith('/bad')
        ? { surprise: 1 }
        : { steps: [{ op: 'act', action: 'open_book', target: 'desk_book' }] },
    )
    res.end(
      JSON.stringify({
        choices: [{ message: { content } }],
        usage: { prompt_tokens: 24, completion_tokens: 11 },
      }),
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const mode = (path: string) =>
      ({
        source: 'replay',
        loopback: {
          baseUrl: 'http://127.0.0.1:' + address.port + path,
          model: 'loopback-fixture',
        },
      }) as const
    const failed = await plan('翻开书本', { mode: mode('/bad') })
    assert.equal(failed.status, 'precondition_failed')
    assert.match(failed.reason, /计划格式错误/)
    assert.equal(failed.telemetry.failures, 1)
    assert.equal(session.revision, 0)
    const review = await preview('翻开书本', { mode: mode('/ok') })
    const message = JSON.parse(JSON.parse(requests[1]).messages[1].content)
    assert.equal(jsonBytes(message.slice), review.telemetry.sliceBytes)
    assert.deepEqual(
      message.slice.entities.map((e: { id: string }) => e.id),
      ['desk_book'],
    )
    assert.doesNotMatch(
      requests[1],
      /ledger|tasks|cartridges|窗前的游戏机|desk_cup|userAvatar|world\.v1/,
    )
    assert.equal(review.telemetry.requests, 1)
    assert.equal(review.telemetry.calls, 0)
    assert.equal(review.telemetry.source, 'replay')
    assert.deepEqual(review.telemetry.simulatedUsage, { input: 24, output: 11 })
    assert.equal(review.accept().readback[0].state.open, true)
    assert.equal(requests.length, 2)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('ambiguity confirmation narrows the original action and never lets a provider choose for the user', async () => {
  const { session, preview, plan } = await room()
  const request = '把可移动的物件移到窗边矮柜'
  const result = await plan(request, {
    mode: {
      source: 'replay',
      plan: {
        steps: [
          {
            op: 'act',
            target: 'desk_book',
            action: 'move_to_surface',
            params: { surfaceId: 'window_shelf' },
          },
        ],
      },
    },
  })
  assert.equal(result.status, 'ambiguous')
  assert.deepEqual(result.candidates?.sort(), ['desk_book', 'desk_cup'])
  assert.equal(session.revision, 0)
  const review = await preview(request, { choice: 'desk_book' })
  assert.deepEqual(review.steps, [
    {
      op: 'act',
      target: 'desk_book',
      action: 'move_to_surface',
      params: { surfaceId: 'window_shelf' },
    },
  ])
  review.accept()
  const atWindow = (await preview('查一下窗边的书')).accept()
  assert.equal(atWindow.readback[0].id, 'desk_book')
  const stale = await plan('查一下窗边的书', { choice: 'desk_cup' })
  assert.equal(stale.status, 'precondition_failed')
})

test('negation, supersession and ambiguous action order cannot create partial edits', async () => {
  const { plan, preview, session } = await room()
  const original = session.save()
  const model = {
    source: 'replay',
    plan: { steps: [{ op: 'act', target: 'desk_book', action: 'open_book' }] },
  } as const
  for (const text of ['不要打开书本', '别再翻开书本', "don't open the book"]) {
    const refused = await plan(text, { mode: model })
    assert.equal(refused.status, 'precondition_failed')
    assert.match(refused.reason, /否定/)
    assert.equal(refused.telemetry.requests, 0)
    assert.deepEqual(session.save(), original)
  }
  const controller = new AbortController()
  const underway = plan('翻开书', { signal: controller.signal })
  controller.abort()
  const newer = await preview('走近书后翻开书')
  assert.equal((await underway).status, 'precondition_failed')
  assert.deepEqual(
    newer.steps.map((s) => s.op === 'act' && s.action),
    ['approach', 'open_book'],
  )
  assert.equal(newer.accept().readback[0].state.open, true)
  assert.equal(session.revision, 1)
})

test('natural spatial filters and registered commands preserve constraints across steps', async () => {
  const { session, preview, plan } = await room()
  const initial = session.save()
  const pair = await preview('将书本搬到矮柜，然后查找矮柜上放着的书')
  assert.deepEqual(
    pair.steps.map((s) => s.op),
    ['act', 'query'],
  )
  pair.accept().inverse!.apply()
  assert.deepEqual(session.save(), initial)
  const unrelated = await plan('请找一下唱片机附近的椅子')
  assert.equal(unrelated.status, 'not_found')
  const nearby = (await preview('查找书本旁边的杯子')).accept()
  assert.equal(nearby.readback[0].id, 'desk_cup')
  const playback = (await preview('Walk to the record player and start it')).accept()
  assert.equal(playback.readback.find((e) => e.id === 'turntable_player')!.state.playing, true)
  const stopped = (await preview('暂停唱片机')).accept()
  assert.equal(stopped.readback[0].state.playing, false)
})

test('recorded steps rebind to the current placement and retain the original spatial constraint', async () => {
  const { session, preview, plan, snapshot } = await room()
  const request = '看看书桌上的杯子'
  const recording = await preview(request)
  recording.accept()
  const move = await preview('先走近陶杯，随后将它搁到窗台')
  move.accept()
  const after = snapshot()
  const stale = await plan(request, {
    mode: { source: 'replay', plan: { steps: [{ op: 'query', target: 'desk_cup' }] } },
  })
  assert.equal(stale.status, 'not_found')
  assert.equal(stale.telemetry.calls, 0)
  assert.deepEqual(snapshot(), after)
  assert.equal(session.undo(), true)
  const replay = (await preview(request, { mode: { source: 'replay', plan: recording.plan } })).accept()
  assert.equal(replay.readback[0].id, 'desk_cup')
  assert.equal(replay.telemetry.source, 'replay')
  assert.equal(replay.telemetry.inputTokens, 0)
  assert.equal(replay.telemetry.requests, 0)
})

test('assembly from the reviewed public catalog remains a single reversible edit with a preceding action', async () => {
  const { preview, session, view } = await room()
  const start = session.save()
  const pending = await preview('翻开笔记本，然后在书桌上摆一个专注表盘')
  assert.deepEqual(
    pending.steps.map((s) => s.op),
    ['act', 'assemble_asset'],
  )
  assert.equal(pending.steps[1].source, 'public')
  const accepted = pending.accept()
  assert.equal(view().spec.widgets?.at(-1)?.asset, 'asset://forma/focus-dial@1')
  assert.equal(session.revision, 1)
  assert.equal(accepted.inverse!.apply().telemetry.source, 'replay')
  assert.deepEqual(session.save(), start)
})
