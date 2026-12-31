import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import example from '../examples/habitat/seaside-atelier.world.json'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { liveWorldIR } from '../src/world-ir/source'
import { readHabitat } from '../src/composer/habitat'
import { openHabitat, editHabitat, saveHabitat } from '../src/composer/habitat-session'
import { plugins } from '../src/plugins/catalog'
import { planComponentIntent, componentWorld } from '../src/world-planner/components'
import {
  authorizeComponent,
  componentEvents,
  previewComponent,
} from '../src/world-capabilities/component-binding'
import { rankedChoice } from '../src/world-capabilities/ranked-choice'
import { createReadAccess } from '../src/world-query/read-access'

async function setup(input: unknown = example) {
  const ir = parseWorldIR(input)
  const { spec } = await assembleAssets(ir)
  const { session } = openHabitat(spec)
  const state = () => readHabitat(session.current).spec
  let clock = 960
  const events = componentEvents(session)
  const propose = async (text: string, owner = 'west') => {
    const plan = planComponentIntent(state(), clock, text, owner)
    const grant = await authorizeComponent(session, plan, () => clock, new AbortController().signal)
    try {
      return { grant, ...(await previewComponent(session, grant)) }
    } catch (e) {
      grant.revoke()
      throw e
    }
  }
  const change = (minutes: number) => {
    const from = clock
    clock = minutes
    return events.dispatch(from, minutes)
  }
  return { ir, session, state, propose, events, change }
}
const phrase = '以后太阳从西边照进来，就自动调整这扇窗的格栅角度。不要挡住我坐在长凳上看海的视线。'

test('one reviewed transaction saves the verified package, skill and device value; undo and reopen do not restore grants', async () => {
  const { ir, session, state, propose, events, change } = await setup()
  const original = state()
  const draft = await propose(phrase)
  assert.equal(session.status, 'preview')
  assert.deepEqual(state(), original)
  assert.ok(draft.result.retained >= 80 && draft.result.score >= 80)
  draft.cancel()
  assert.equal(session.canUndo, false)
  const review = await propose(phrase)
  review.accept()
  events.enable(review.grant)
  const saved = state()
  const item = saved.automation!.capabilities.items[0]
  assert.equal(item.binding.targetId, 'west')
  assert.equal(item.verification?.provenance.usage.calls, 0)
  assert.equal(saved.automation!.skills.items[0].steps[0].target, 'west--screen')
  assert.equal((saved.widgets![0].config as { tilt: number }).tilt, review.result.value)
  assert.deepEqual(saved.widgets![1], original.widgets![1])
  const portable = liveWorldIR(ir, saved, 'coastal-valley')
  const file = saveHabitat(session, 'coastal-valley', { worldIR: portable })
  const recipient = openHabitat(file).session
  assert.deepEqual(readHabitat(recipient.current).spec.automation, saved.automation)
  assert.deepEqual(await componentEvents(recipient).dispatch(960, 565), [])
  assert.deepEqual(await change(960), [])
  assert.equal((await change(565))[0].result.value, 0)
  assert.equal((await change(960))[0].result.value, review.result.value)
  session.undo()
  session.undo()
  session.undo()
  events.reconcile()
  assert.deepEqual(state(), original)
  session.redo()
  assert.deepEqual(await change(565), [])
})

test('one reusable optimizer, two independently bound objects, moving the live observation anchor changes the result', async () => {
  const { session, state, propose, events, change } = await setup()
  await assert.rejects(propose('西窗调节格栅，至少保留 90% 的视野'), /infeasible/)
  assert.equal(session.canUndo, false)
  const a = await propose('西窗遮阳，保留 80% 视野')
  a.accept()
  events.enable(a.grant)
  const b = await propose('调节东窗的格栅角度，至少保留 90% 视野')
  assert.ok(b.result.retained >= 90)
  assert.ok(b.grant.reused)
  b.accept()
  events.enable(b.grant)
  const [west, east] = state().automation!.capabilities.items
  assert.equal(west.definition.digest, east.definition.digest)
  assert.notEqual(west.binding.id, east.binding.id)
  assert.equal((await change(565)).length, 2)
  events.revoke('east--screen')
  editHabitat(session, (d) => {
    Object.assign(d.widgets![0].config as object, { benchX: -0.2 })
  })
  assert.deepEqual(events.reconcile(), ['西窗'])
  assert.equal(events.has('west--screen'), false)
  assert.deepEqual(await change(960), [])
  const moved = await propose('西窗遮阳，保留 80% 视野')
  assert.notDeepEqual([moved.result.retained, moved.result.value], [a.result.retained, a.result.value])
  moved.cancel()
  assert.equal((state().widgets![1].config as { tilt: number }).tilt, 0)
  const read = createReadAccess(() => componentWorld(state(), 960))
  read.grant('anchor', 'west--bench', ['position.x'])
  assert.equal(read.read('anchor', 'west--bench', ['position.y']).status, 'unauthorized')
  assert.equal(read.read('anchor', 'west--bench', ['position.x']).status, 'ok')
})

test('negative or ambiguous requests, missing actions and changed clock do not publish stale effects', async () => {
  const { session, propose, change } = await setup()
  for (const text of [
    '取消遮阳',
    '调节格栅，最多保留 55% 视野',
    '调整格栅，保留80% 或 90% 视野',
    '给西窗换颜色',
    '西窗和东窗都遮阳',
  ])
    await assert.rejects(propose(text))
  const p = await propose(phrase)
  await change(565)
  assert.throws(p.accept, /stale_preview/)
  p.cancel()
  assert.equal(session.canUndo, false)
})

test('a foreign S0 inspection lamp uses the same planner, package, event, grant and archive without facade semantics', async () => {
  const id = 'exhibit-lamp'
  assert.ok(
    plugins.install({
      id,
      apiVersion: 1,
      version: '1.0.0',
      title: '展台灯',
      description: 'Test-only device',
      register(host) {
        host.widgets.register({
          id,
          title: '展台灯',
          schema: z.strictObject({ power: z.int().min(0).max(100), budget: z.int() }),
          parameters: [
            { kind: 'range', key: 'power', min: 0, max: 100, step: 10, unit: 'W', label: '功率' },
          ],
          describe: ({ power, budget }) => ({
            position: [0, 0],
            state: {},
            parts: [{ key: 'bulb', title: '灯泡', state: { power, budget }, capabilities: ['dim'] }],
          }),
          programs: [
            {
              id: 'efficient-light',
              recipe: rankedChoice,
              title: '调光',
              verbs: ['调光'],
              example: '调光，保留60%电量',
              action: 'dim',
              part: 'bulb',
              parameter: 'power',
              stateKey: 'power',
              reads: [{ part: 'bulb', fields: ['budget'], label: '功耗上限' }],
              signal: { target: 'solar-clock', field: 'minutes' },
              objective: '亮度',
              constraint: { label: '电量', aliases: ['电量'], minimum: 60 },
              measure: ({ bulb, signal }) => ({
                active: Number(signal.minutes) >= 900,
                fallback: 0,
                candidates: Array.from({ length: 11 }, (_, i) => ({
                  value: i * 10,
                  score: i * 10,
                  retained: Number(bulb.budget) - 10 * i,
                })),
              }),
            },
          ],
          mount() {
            return { update() {}, dispose() {} }
          },
        })
      },
    }),
  )
  try {
    const input = {
      ...example,
      objects: [
        { kind: 'widget', id: 'lamp', type: id, title: '展台灯', config: { power: 10, budget: 100 } },
      ],
    }
    const { propose, events, state, change } = await setup(input)
    const review = await propose('展台灯调光，保留至少 70% 电量', 'lamp')
    review.accept()
    events.enable(review.grant)
    assert.equal(review.result.value, 30)
    assert.equal((state().widgets![0].config as { power: number }).power, 30)
    assert.equal((await change(500))[0].result.value, 0)
  } finally {
    plugins.uninstall(id)
  }
})

test('an imported parametric assembly publishes a real shade actuator through the usual grant and clock lifecycle', async () => {
  const { instantiateTemplate, verifyTemplatePackage } = await import('../src/world-ir/design-template')
  const { componentOffers } = await import('../src/world-planner/components')
  const { assemblySchema } = await import('../src/composer/assembly')
  const imported = (await import('../public/assets/hub/templates/forma/cove@1.json')).default
  const { pkg } = await verifyTemplatePackage(imported)
  const { config } = instantiateTemplate(pkg.template)
  const source = structuredClone(
    (await import('../examples/habitat/seaside-residence.world.json')).default,
  )
  const candidate = { ...source, objects: [{ ...source.objects[0], id: 'borrowed', config }] }
  const { state, session, events, change, propose } = await setup(candidate)
  const [offer] = componentOffers(state())
  assert.equal(offer.owner, 'borrowed')
  const old = state()
  const review = await propose(offer.entry.example, 'borrowed')
  assert.deepEqual(state(), old)
  assert.ok(review.result.active && review.result.retained >= 20)
  review.accept()
  events.enable(review.grant)
  assert.equal(state().automation!.capabilities.items[0].verification?.provenance.usage.calls, 0)
  const angle = () => assemblySchema.parse(state().widgets![0].config).values[offer.param.key]
  assert.equal(angle(), review.result.value)
  await change(1065)
  assert.notEqual(angle(), review.result.value)
  assert.equal(state().automation!.skills.items.length, 1)
  events.revoke()
  const last = angle()
  await change(620)
  assert.equal(angle(), last)
  session.undo()
})
