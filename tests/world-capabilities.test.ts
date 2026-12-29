import test from 'node:test'
import assert from 'node:assert/strict'
import world from '../examples/habitat/co-built-home.world.json'
import { homeConfig, homeSchema } from '../plugins/world-co-built-home/config'
import { readHabitat } from '../src/composer/habitat'
import {
  editHabitat,
  FutureBranchController,
  openHabitat,
  saveHabitat,
} from '../src/composer/habitat-session'
import type { StudioSession } from '../src/composer/studio'
import {
  bindLampRemote,
  changeHome,
  roomRegistry,
  runHomeAction,
  shareHome,
} from '../src/habitat/home-runtime'
import { plugins } from '../src/plugins/catalog'
import {
  capability,
  definition,
  installCapability,
  listenForBook,
  removeCapability,
  runCapability,
  type ComputeResult,
} from '../src/world-capabilities'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { liveWorldIR } from '../src/world-ir/source'
import { buildContext } from '../src/world-planner/context'
import { queryWorld } from '../src/world-query'
import { invokeSkill, saveSkill } from '../src/world-skills'
import { planIntent } from '../src/world-planner/planner'
import { publicHub } from '../tools/world-compiler'

const scheduler = 'scheduler-wasm',
  shelf = 'shelf-fit-wasm'
const sample = parseWorldIR(world)
const view = (s: StudioSession) => readHabitat(s.current)
const config = (s: StudioSession) => homeConfig(view(s).spec)!
const snapshot = (s: StudioSession) => roomRegistry(view(s)).snapshot()
const book = (s: StudioSession) => capability(view(s), scheduler)?.instanceState
const local = { dataset: 'local' as const, rows: [2, 4, 1, 0, 2, 1, 137, 0, 2, 1, 211] }
async function room(ir = sample) {
  return openHabitat((await assembleAssets(ir, publicHub)).spec).session
}
function act(s: StudioSession, target: string, action: string, params?: Record<string, boolean>) {
  const result = runHomeAction(s, { target, action, params })
  assert.equal(result.status, 'ok', target + '/' + action)
}
function nonDefault(s: StudioSession) {
  bindLampRemote(s, 'desk_book')
  act(s, 'desk_book', 'open_book')
  act(s, 'desk_book', 'lamp_remote', { on: false })
  assert.equal(config(s).entities!.open, true)
  assert.equal(config(s).entities!.lampOn, false)
}
function saveNight(s: StudioSession) {
  saveSkill(
    s,
    {
      steps: [{ op: 'act', target: 'desk_lamp', action: 'toggle_light', params: { on: true } }],
    },
    { trigger: { type: 'time_changed', to: 'night' } },
  )
}
function cost(result: ComputeResult) {
  assert.equal(result.status, 'ok')
  assert.deepEqual(result.effects, [{ type: 'show-summary' }])
  return result.data.values[0]
}
test('habitat/1 with and without a v1 skill book stays unchanged until a capability is installed', async () => {
  const s = await room()
  for (const old of [s, s.fork()]) {
    if (old !== s) saveNight(old)
    const archive = saveHabitat(old, 'co-built-home', { worldIR: sample })
    assert.equal(archive.format, 'forma.habitat/1')
    assert.equal(config(old).skills?.version, old === s ? undefined : 1)
    const reopened = openHabitat(JSON.parse(JSON.stringify(archive))).session
    assert.deepEqual(reopened.save(), old.save())
    assert.equal(Object.hasOwn(config(reopened), 'capabilities'), false)
    assert.equal(Object.hasOwn(view(reopened).spec, 'capabilityState'), false)
    installCapability(reopened, scheduler)
    removeCapability(reopened, scheduler)
    assert.deepEqual(reopened.save(), old.save())
  }
})

test('non-default book, lamp, cup and native actions survive installation, both futures, reopen and independent uninstall', async () => {
  const s = await room()
  nonDefault(s)
  const initial = snapshot(s)
  function withBindings(...ids: string[]) {
    const expected = structuredClone(initial)
    for (const id of ids) {
      const target = id === scheduler ? 'desk_book' : 'window_shelf'
      expected.entities.find((e) => e.id === target)!.capabilities.push(id)
    }
    return expected
  }
  installCapability(s, scheduler)
  assert.deepEqual(snapshot(s), withBindings(scheduler))
  assert.equal(cost(await runCapability(s, scheduler)), 5)
  const schedulerOnly = s.save()
  installCapability(s, shelf)
  assert.deepEqual(snapshot(s), withBindings(scheduler, shelf))
  assert.ok(s.undo())
  assert.deepEqual(s.save(), schedulerOnly)
  assert.ok(s.redo())
  assert.equal(cost(await runCapability(s, shelf)), 10)
  const both = s.save()
  const fork = new FutureBranchController(s)
  const [a, b] = fork.branches.map((branch) => branch.session)
  removeCapability(a, scheduler)
  assert.equal(cost(await runCapability(a, shelf)), 10)
  assert.equal(cost(await runCapability(b, scheduler, { dataset: '6' })), 7)
  assert.equal(capability(view(a), scheduler), undefined)
  assert.equal(config(b).capabilities!.items.length, 2)
  assert.deepEqual(s.save(), both)
  fork.commit(1)
  assert.equal(book(s)?.parameters.dataset, '6')
  assert.deepEqual(snapshot(s), withBindings(scheduler, shelf))
  assert.ok(s.undo())
  assert.deepEqual(s.save(), both)
  assert.ok(s.redo())
  const restored = openHabitat(saveHabitat(s, 'co-built-home')).session
  assert.equal(restored.canUndo, false)
  assert.equal(cost(await runCapability(restored, scheduler)), 7)
  assert.equal(cost(await runCapability(restored, shelf)), 10)
  assert.equal(restored.canUndo, false, 'identical recomputation is not an edit')
  removeCapability(restored, shelf)
  assert.deepEqual(snapshot(restored), withBindings(scheduler))
  assert.equal(cost(await runCapability(restored, scheduler)), 7)
  assert.ok(restored.undo())
  removeCapability(restored, scheduler)
  assert.deepEqual(snapshot(restored), withBindings(shelf))
  assert.equal(cost(await runCapability(restored, shelf)), 10)
  act(restored, 'desk_book', 'lamp_remote', { on: true })
  assert.equal(config(restored).entities!.lampOn, true)
  act(restored, 'desk_book', 'close_book')
  act(restored, 'desk_book', 'open_book')
  assert.equal(config(restored).entities!.open, true)
})

test('one atomic input revision replaces successful summaries on every refusal and restores private rows on undo', async () => {
  const s = await room()
  installCapability(s, scheduler)
  assert.equal(cost(await runCapability(s, scheduler, local)), 274)
  const confirmed = s.save()
  assert.equal(book(s)?.inputVersion, 1)
  const cases = [
    [{ dataset: '1' }, 'infeasible'],
    [{ dataset: 'local', rows: [1, 2, 1, 0, 1, 1, 0] }, 'invalid_input'],
    [{ dataset: 'local', rows: null }, 'missing_data'],
    [{ dataset: 'local', rows: [1, 2, 1] }, 'missing_data'],
  ] as const
  for (const [choice, status] of cases) {
    const result = await runCapability(s, scheduler, choice)
    assert.deepEqual(result, { status })
    assert.deepEqual(book(s)?.lastResult, { status })
    assert.equal(book(s)?.inputVersion, 2)
    assert.ok(s.undo())
    assert.deepEqual(s.save(), confirmed)
  }
  installCapability(s, shelf)
  assert.deepEqual(await runCapability(s, shelf, { dataset: 'full' }), { status: 'infeasible' })
  assert.deepEqual(book(s)?.lastResult, { status: 'ok', cost: 274 })
})

test('private input and raw output do not enter entities, planner context, World IR, stripped projects or public re-export', async () => {
  const s = await room()
  nonDefault(s)
  saveNight(s)
  installCapability(s, scheduler)
  installCapability(s, shelf)
  const result = await runCapability(s, scheduler, local)
  assert.equal(result.status, 'ok')
  const raw = JSON.stringify(result.data.values)
  const rows = JSON.stringify(local.rows)
  const live = view(s)
  const ir = liveWorldIR(sample, live.spec, 'co-built-home')
  const registry = roomRegistry(live)
  const context = await buildContext(registry, '翻开桌上的书', ir, publicHub)
  const saved = saveHabitat(s, 'co-built-home', { worldIR: ir })
  assert.ok(JSON.stringify(saved).includes(rows))
  assert.ok(!JSON.stringify(saved).includes(raw))
  const restored = openHabitat(saved).session
  assert.deepEqual(book(restored), book(s))
  assert.equal(cost(await runCapability(restored, scheduler)), 274)
  const shared = shareHome(s, 'co-built-home', sample)
  for (const surface of [
    registry.snapshot(),
    queryWorld(registry.snapshot(), { id: 'desk_book' }),
    context.slice,
    ir,
    shared,
    saveHabitat(s, 'co-built-home', { worldIR: ir, stripBusiness: true }),
  ]) {
    const text = JSON.stringify(surface)
    assert.ok(!text.includes(rows))
    assert.ok(!text.includes(raw))
    assert.doesNotMatch(
      text,
      /capabilityState|instanceState|lastResult|inputVersion|apiKey|credentials/,
    )
  }
  assert.ok(context.slice.entities.some((e) => e.id === 'desk_book'))
  const recipient = openHabitat(shared).session
  assert.deepEqual(book(recipient), { parameters: { dataset: '8' }, inputVersion: 0 })
  assert.equal(config(recipient).capabilities?.items.length, 2)
  assert.deepEqual(config(recipient).skills, config(s).skills)
  assert.equal(cost(await runCapability(recipient, scheduler, { dataset: '6' })), 7)
  assert.ok(recipient.undo())
  const second = openHabitat(shareHome(recipient, 'co-built-home', shared.worldIR)).session
  assert.equal(cost(await runCapability(second, scheduler)), 5)
  assert.equal(cost(await runCapability(second, shelf)), 10)
})

test('removing and recreating the exact same desk asset increments its generation and suspends the old binding', async () => {
  const ir = structuredClone(sample)
  ir.objects.push({
    kind: 'asset',
    id: 'display',
    asset: 'asset://forma/focus-dial@1',
    position: [0, 0],
  })
  const s = await room(ir)
  installCapability(s, shelf, 'display')
  installCapability(s, scheduler)
  const original = view(s).spec.widgets!.find((w) => w.id === 'display')!
  assert.equal(cost(await runCapability(s, shelf)), 10)
  const atomic = s.fork()
  editHabitat(atomic, (draft) => {
    draft.widgets = draft.widgets!.filter((w) => w.id !== 'display')
    draft.widgets.push(structuredClone(original))
  })
  assert.equal(config(atomic).capabilities!.targets.find((t) => t.id === 'display')!.generation, 2)
  await assert.rejects(runCapability(atomic, shelf), /同名物件已换代/)
  editHabitat(s, (draft) => {
    draft.widgets = draft.widgets!.filter((w) => w.id !== 'display')
  })
  assert.equal(
    snapshot(s).entities.some((e) => e.id === 'display'),
    false,
  )
  await assert.rejects(runCapability(s, shelf), /原物件已移除/)
  const reopened = openHabitat(saveHabitat(s, 'co-built-home')).session
  editHabitat(reopened, (draft) => {
    draft.widgets!.push(original)
  })
  const archive = config(reopened).capabilities!
  assert.equal(archive.targets.find((t) => t.id === 'display')!.generation, 2)
  assert.equal(archive.items[0].binding.targetGeneration, 1)
  await assert.rejects(runCapability(reopened, shelf), /同名物件已换代/)
  assert.equal(cost(await runCapability(reopened, scheduler)), 5)
  const again = openHabitat(shareHome(reopened, 'co-built-home', ir)).session
  await assert.rejects(runCapability(again, shelf), /同名物件已换代/)
})

test('disabled compute is dormant across reopen while native rules still fire', async () => {
  const s = await room()
  nonDefault(s)
  saveNight(s)
  installCapability(s, scheduler)
  installCapability(s, shelf)
  const saved = s.save()
  const pending = runCapability(s, scheduler)
  assert.ok(plugins.disable('compute-wasm-local'))
  try {
    await assert.rejects(pending, { name: 'AbortError' })
    assert.deepEqual(s.save(), saved)
    const disabled = openHabitat(saveHabitat(s, 'co-built-home')).session
    for (const id of [scheduler, shelf] as const)
      await assert.rejects(runCapability(disabled, id), /休眠/)
    assert.deepEqual(disabled.save(), saved)
    changeHome(disabled, { time: 'night' })
    assert.equal(config(disabled).entities!.lampOn, true)
    assert.equal(config(disabled).entities!.open, true)
    assert.deepEqual(config(disabled).skills, config(s).skills)
    assert.ok(disabled.undo())
    assert.deepEqual(disabled.save(), saved)
  } finally {
    assert.ok(plugins.enable('compute-wasm-local'))
  }
  assert.equal(cost(await runCapability(s, scheduler)), 5)
})

test('supersession, undo, uninstall and a concurrent room edit cannot receive a stale Worker result', async () => {
  const s = await room()
  installCapability(s, scheduler)
  const first = runCapability(s, scheduler, local)
  const second = runCapability(s, scheduler, { dataset: '6' })
  assert.equal(s.status, 'idle')
  await assert.rejects(first, { name: 'AbortError' })
  assert.equal(cost(await second), 7)
  const saved = s.save()
  const late = runCapability(s, scheduler, local)
  s.undo()
  s.redo()
  await assert.rejects(late, /过期/)
  assert.deepEqual(s.save(), saved)
  const interrupted = runCapability(s, scheduler)
  act(s, 'desk_lamp', 'toggle_light')
  await assert.rejects(interrupted, /过期/)
  assert.equal(config(s).entities?.lampOn, false)
  const removed = runCapability(s, scheduler, local)
  removeCapability(s, scheduler)
  await assert.rejects(removed, { name: 'AbortError' })
  assert.equal(book(s), undefined)
  assert.deepEqual(plugins.errors, [])
})

test('only an actual opening runs the latest local queue, not installation, replay, or a redundant open', async () => {
  const s = await room()
  nonDefault(s)
  installCapability(s, scheduler)
  await runCapability(s, scheduler, local)
  const reopened = openHabitat(saveHabitat(s, 'co-built-home')).session
  const events: (ComputeResult | Error)[] = []
  let finish!: () => void
  const done = new Promise<void>((resolve) => {
    finish = resolve
  })
  const stop = listenForBook(reopened, (result) => {
    events.push(result)
    finish()
  })
  assert.equal(
    runHomeAction(reopened, { target: 'desk_book', action: 'open_book' }).status,
    'precondition_failed',
  )
  act(reopened, 'desk_book', 'close_book')
  assert.equal(events.length, 0)
  act(reopened, 'desk_book', 'open_book')
  await done
  const result = events[0]
  assert.ok(!(result instanceof Error))
  assert.equal(cost(result), 274)
  reopened.undo()
  assert.equal(config(reopened).entities!.open, false)
  reopened.redo()
  assert.equal(config(reopened).entities!.open, true)
  assert.equal(config(reopened).entities!.lampOn, false)
  assert.equal(events.length, 1)
  stop()
})

test('public definitions, grants, samples and private evidence reject tampering at the codec boundary', async () => {
  const s = await room()
  installCapability(s, scheduler)
  for (const change of ['digest', 'budget', 'grants', 'rows', 'version', 'unknown']) {
    const bad = config(s)
    const item = bad.capabilities!.items[0]
    if (change === 'digest') item.definition.digest = '0'.repeat(64)
    if (change === 'budget') item.definition.budget.timeoutMs++
    if (change === 'grants') Object.assign(item.binding, { allowedEffects: ['toggle_light'] })
    if (change === 'rows') item.definition.samples[0].values = local.rows
    if (change === 'version') item.definition.version = '2.0.0'
    if (change === 'unknown') Object.assign(item, { apiKey: 'invalid' })
    assert.throws(() => homeSchema.parse(bad))
  }
  const bad = view(s).spec
  bad.capabilityState!.items[0].evidence = { ...definition(scheduler), digest: 'bad' }
  assert.throws(() => openHabitat(bad), /制品证据/)
})

test('an invalid local submission cancels a prior calculation and cannot resurrect old data on reopen', async () => {
  const s = await room()
  installCapability(s, scheduler)
  assert.equal(cost(await runCapability(s, scheduler, local)), 274)
  const prior = runCapability(s, scheduler, { dataset: '6' })
  const stopped = assert.rejects(prior, { name: 'AbortError' })
  assert.deepEqual(await runCapability(s, scheduler, { dataset: 'local', rows: [1.5] }), {
    status: 'invalid_input',
  })
  await stopped
  const reopened = openHabitat(saveHabitat(s, 'co-built-home')).session
  assert.deepEqual(book(reopened)?.lastResult, { status: 'invalid_input' })
  assert.deepEqual(book(reopened)?.parameters, { dataset: 'local', rows: null })
  assert.equal((await runCapability(reopened, scheduler)).status, 'missing_data')
  assert.ok(s.undo())
  assert.deepEqual(book(s)?.parameters, local)
})

test('planner adoption, saved skill and time rule all dispatch once after a real book edge; preview, undo and redo do not', async () => {
  for (const via of ['planner', 'manual', 'rule']) {
    const s = await room()
    installCapability(s, scheduler)
    await runCapability(s, scheduler, { dataset: '6' })
    const steps = [{ op: 'act', target: 'desk_book', action: 'open_book' }]
    let count = 0
    let notify!: (result: ComputeResult | Error) => void
    const edge = new Promise<ComputeResult | Error>((resolve) => {
      notify = resolve
    })
    const stop = listenForBook(s, (result) => {
      count++
      notify(result)
    })
    if (via === 'planner') {
      const plan = await planIntent(s, sample, '打开书本', { hub: publicHub })
      assert.equal(plan.status, 'ok')
      assert.equal(count, 0)
      plan.accept()
    } else if (via === 'manual') {
      const skill = saveSkill(s, { steps })
      assert.equal(invokeSkill(s, skill.id).status, 'ok')
    } else {
      saveSkill(s, { steps }, { trigger: { type: 'time_changed', to: 'night' } })
      changeHome(s, { time: 'night' })
    }
    assert.equal(config(s).entities!.open, true)
    const revision = s.revision
    const result = await edge
    assert.ok(!(result instanceof Error))
    assert.equal(cost(result), 7)
    assert.equal(s.revision, revision)
    assert.ok(s.undo())
    assert.ok(!config(s).entities?.open)
    assert.ok(s.redo())
    assert.equal(config(s).entities!.open, true)
    assert.equal(count, 1)
    stop()
  }
})

test('P1-A declarations with their original input/output shape and private v1 evidence still reopen', async () => {
  const s = await room()
  saveNight(s)
  installCapability(s, scheduler)
  installCapability(s, shelf)
  await runCapability(s, scheduler, local)
  const old = view(s).spec
  const widget = old.widgets!.find((w) => w.id === 'home_console')!
  const archive = config(s).capabilities!
  // Recreate the original on-disk layout independently of the migration helper.
  const items = archive.items.map(({ definition: def, binding }) => ({
    definition: {
      id: def.id,
      version: '1.0.0',
      digest: def.digest,
      runtime: 'wasm-local',
      input:
        def.id === scheduler
          ? 'i32[count,horizon,capacity,...(earliest,duration,slots,weight)]'
          : 'i32[count,width,blockedMask,...(preferred,weight)]',
      output: 'i32[cost,...(start,duration,units)]',
      requires: def.requires,
      budget: def.budget,
      samples: def.samples,
    },
    binding,
  }))
  widget.config = { ...config(s), capabilities: { ...archive, items } }
  const recipient = openHabitat(JSON.parse(JSON.stringify(old))).session
  assert.deepEqual(config(recipient).skills, config(s).skills)
  assert.deepEqual(book(recipient)?.parameters, local)
  assert.equal(cost(await runCapability(recipient, scheduler)), 274)
  assert.equal(cost(await runCapability(recipient, shelf)), 10)
  assert.ok(roomRegistry(view(recipient)).get(scheduler)?.verbs?.includes('排程'))
  items[0].definition.input = 'untrusted'
  assert.throws(() => openHabitat(old))
})
