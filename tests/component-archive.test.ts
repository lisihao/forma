import test from 'node:test'
import assert from 'node:assert/strict'
import sample from '../examples/habitat/seaside-atelier.world.json'
import home from '../examples/habitat/co-built-home.world.json'
import { homeConfig } from '../plugins/world-co-built-home/config'
import { readHabitat } from '../src/composer/habitat'
import { editHabitat, openHabitat, saveHabitat } from '../src/composer/habitat-session'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { liveWorldIR } from '../src/world-ir/source'
import { bindingFor, capabilityArchive, definition, localEntry } from '../src/world-capabilities/schema'
import { readArchive, writeArchive } from '../src/world-capabilities/targets'
import { skillBookSchema } from '../src/world-skills/schema'

const target = 'west'
function automation() {
  const def = definition('shelf-fit-wasm')
  const binding = bindingFor(def, target, 1)
  return {
    capabilities: capabilityArchive.parse({
      version: 1,
      items: [{ binding, definition: def }],
      targets: [{ id: target, generation: 1, present: true }],
    }),
    skills: skillBookSchema.parse({
      version: 1,
      items: [
        {
          id: 'screen_adjust',
          enabled: true,
          trigger: { type: 'skill_invoke' },
          guards: [],
          steps: [{ op: 'act', target: 'west--screen', action: 'adjust', params: { width: 2400 } }],
        },
      ],
    }),
  }
}
async function setup() {
  const ir = parseWorldIR({ ...structuredClone(sample), automation: automation() })
  const result = await assembleAssets(ir)
  const session = openHabitat(result.spec).session
  return { ir, session }
}
const spec = (session: Awaited<ReturnType<typeof setup>>['session']) =>
  readHabitat(session.current).spec
const row = (session: Awaited<ReturnType<typeof setup>>['session']) =>
  readArchive(spec(session))!.targets.find((entry) => entry.id === target)!

test('portable automation survives World IR compile, live edit, save, reopen and recompile', async () => {
  const { ir, session } = await setup()
  assert.deepEqual(spec(session).automation, ir.automation)
  editHabitat(session, (draft) => {
    const west = draft.widgets!.find((w) => w.id === target)!
    ;(west.config as { width: number }).width = 2550
  })
  const live = liveWorldIR(ir, spec(session), 'coastal-valley')
  assert.deepEqual(live.automation, spec(session).automation)
  const rebuilt = await assembleAssets(parseWorldIR(JSON.parse(JSON.stringify(live))))
  assert.deepEqual(rebuilt.spec.automation, spec(session).automation)
  const envelope = saveHabitat(session, 'coastal-valley', { worldIR: live })
  const reopened = openHabitat(JSON.parse(JSON.stringify(envelope)))
  assert.deepEqual(spec(reopened.session).automation, spec(session).automation)
  assert.deepEqual(reopened.worldIR?.automation, spec(session).automation)
  assert.equal(
    (spec(reopened.session).widgets!.find((w) => w.id === target)!.config as { width: number }).width,
    2550,
  )
  assert.equal(row(reopened.session).generation, 1)
  assert.ok(session.undo())
  assert.equal(row(session).generation, 1)
  assert.ok(session.redo())
  assert.equal(row(session).generation, 1)
})

test('automation rejects grants, component IDs as binding targets and partial books', () => {
  const current = automation()
  assert.throws(() =>
    parseWorldIR({
      ...structuredClone(sample),
      automation: { ...current, authorization: { granted: true } },
    }),
  )
  assert.throws(() =>
    parseWorldIR({
      ...structuredClone(sample),
      automation: { capabilities: current.capabilities },
    }),
  )
  const invalid = structuredClone(current)
  invalid.capabilities.items[0].binding.targetId = 'west--screen'
  invalid.capabilities.targets[0].id = 'west--screen'
  assert.throws(() => parseWorldIR({ ...structuredClone(sample), automation: invalid }))
  // A skill may target the stable child ID. Capability archive generations
  // belong to its root widget.
  assert.equal(current.skills.items[0].steps[0].target, 'west--screen')
})

test('moving and changing parameters preserve generation; removal and later recreation invalidate it', async () => {
  const { session } = await setup()
  const original = structuredClone(spec(session).widgets!.find((w) => w.id === target)!)
  editHabitat(session, (draft) => {
    const west = draft.widgets!.find((w) => w.id === target)!
    ;(west.config as { position: [number, number]; width: number }).position = [-0.3, 0]
    ;(west.config as { position: [number, number]; width: number }).width = 2450
  })
  assert.deepEqual(row(session), { id: target, generation: 1, present: true })
  editHabitat(session, (draft) => {
    draft.widgets = draft.widgets!.filter((w) => w.id !== target)
  })
  assert.deepEqual(row(session), { id: target, generation: 1, present: false })
  const reopened = openHabitat(saveHabitat(session, 'coastal-valley')).session
  editHabitat(reopened, (draft) => {
    draft.widgets!.push(original)
  })
  assert.deepEqual(row(reopened), { id: target, generation: 2, present: true })
  assert.equal(readArchive(spec(reopened))!.items[0].binding.targetGeneration, 1)
  assert.ok(reopened.undo())
  assert.deepEqual(row(reopened), { id: target, generation: 1, present: false })
  assert.ok(reopened.redo())
  assert.equal(row(reopened).generation, 2)
})

test('same-turn recreation and same-ID type or source replacement invalidate once', async () => {
  const recreated = (await setup()).session
  editHabitat(recreated, (draft) => {
    const previous = draft.widgets!.find((w) => w.id === target)!
    draft.widgets = draft.widgets!.filter((w) => w.id !== target)
    draft.widgets.push(structuredClone(previous))
  })
  assert.equal(row(recreated).generation, 2)

  const typed = (await setup()).session
  editHabitat(typed, (draft) => {
    const index = draft.widgets!.findIndex((w) => w.id === target)
    draft.widgets![index] = {
      id: target,
      type: 'matsynth-swatch',
      config: { material: 'oak', position: [0, 0] },
    }
  })
  assert.equal(row(typed).generation, 2)

  const sourced = (await setup()).session
  editHabitat(sourced, (draft) => {
    draft.widgets!.find((w) => w.id === target)!.asset = 'asset://forma/window@1'
  })
  assert.equal(row(sourced).generation, 2)
  editHabitat(sourced, (draft) => {
    draft.widgets!.find((w) => w.id === target)!.asset = 'asset://forma/window@2'
  })
  assert.equal(row(sourced).generation, 3)
})

test('private inputs validate against generic archive and are excluded from stripped export', async () => {
  const { ir, session } = await setup()
  editHabitat(session, (draft) => {
    const item = draft.automation!.capabilities.items[0]
    const privateEntry = localEntry(item)
    privateEntry.instanceState.parameters = { dataset: 'local', rows: [2, 3, 99] }
    draft.capabilityState = { version: 1, items: [privateEntry] }
  })
  assert.deepEqual(spec(session).capabilityState?.items[0].instanceState.parameters, {
    dataset: 'local',
    rows: [2, 3, 99],
  })
  const live = liveWorldIR(ir, spec(session), 'coastal-valley')
  assert.equal(JSON.stringify(live).includes('[2,3,99]'), false)
  const stripped = saveHabitat(session, 'coastal-valley', { worldIR: live, stripBusiness: true })
  assert.equal(JSON.stringify(stripped).includes('[2,3,99]'), false)
  assert.ok(openHabitat(stripped).worldIR?.automation)
  const invalid = structuredClone(spec(session))
  invalid.capabilityState!.items[0].targetGeneration = 999
  assert.throws(() => openHabitat(invalid), /本地计算状态缺少有效/)
})

test('generic archive updates retain skills and do not alter legacy home archives', async () => {
  const { session } = await setup()
  const before = structuredClone(spec(session).automation!.skills)
  editHabitat(session, (draft) => writeArchive(draft, structuredClone(draft.automation!.capabilities)))
  assert.deepEqual(spec(session).automation!.skills, before)
  const empty = { version: 1 as const, items: [], targets: [] }
  assert.throws(() => editHabitat(session, (draft) => writeArchive(draft, empty)), /先移除已保存的技能/)
  assert.deepEqual(spec(session).automation!.skills, before)
  const homeIR = parseWorldIR(home)
  const legacy = openHabitat((await assembleAssets(homeIR)).spec).session
  assert.equal(spec(legacy).automation, undefined)
  assert.equal(homeConfig(spec(legacy))?.capabilities, undefined)
  assert.deepEqual(openHabitat(saveHabitat(legacy, 'co-built-home')).session.save(), legacy.save())
})
