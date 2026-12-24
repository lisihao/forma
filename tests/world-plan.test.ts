import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { authorProject, SpatialApplication } from '../src/composer/application'
import { StudioSession } from '../src/composer/studio'
import { importGlb } from '../src/spatial/glb'

const prompt =
  '我想布置一个宽6.2米、深4米的听音室。放双人凳450元、唱机620元，900元封顶，超出拒绝。请顾问闻溪在场，点选切换，每3秒查通道。'
const plan = {
  kind: 'world',
  title: '试听间',
  widthM: 6.2,
  depthM: 4,
  budgetYuan: 900,
  policy: 'deny',
  click: 'toggle',
  intervalSec: 3,
  guideName: '闻溪',
  guideRole: '顾问',
  items: [
    { name: '双人凳', asset: 'bench', priceYuan: 450, zone: 'back' },
    { name: '唱机', asset: 'console', priceYuan: 620, zone: 'front' },
  ],
}

test('a typed model plan builds an interactive room independently of wording and subject', async () => {
  const info = authorProject(prompt, plan)
  const app = new SpatialApplication(info.project)
  assert.equal(info.project.kind, 'script')
  assert.equal(app.definition.room.w, 6.2)
  assert.equal(app.definition.characters?.[0].name, '闻溪')
  assert.equal(app.view().clear, true)
  const row = app.view().rows[1]
  const path = row.item.appearance!.assetUrl!
  const glb = await importGlb(
    new Uint8Array(await readFile(new URL('../public' + path, import.meta.url))),
  )
  assert.deepEqual(
    glb.parts.map((p) => p.proxy),
    app.script.definition.catalogue[1].parts,
  )
  app.apply({ op: 'click', id: 'i1' })
  assert.equal(app.state.layout.objects[0].fields.chosen, 1)
  app.apply({ op: 'basket', id: 'i1', include: true })
  assert.throws(() => app.apply({ op: 'basket', id: 'i2', include: true }), /900/)
  assert.equal(app.reading, 450)
  app.apply({ op: 'move', id: 'i2', pose: { x: 5.64, z: 2, yaw: 0 } })
  assert.equal(app.view().clear, false)
  const action = app.definition.actions![0]
  app.apply({ op: 'action', name: action.name })
  assert.equal(app.view().clear, true)
  assert.equal(app.state.states?.clearChecks, 0)
  app.apply({ op: 'tick', elapsedSec: 6 })
  assert.equal(app.state.states?.clearChecks, 2)
  assert.deepEqual(SpatialApplication.open(app.save()).state, app.state)
})

test('unpriced noncommercial, character-free and timer-free worlds stay that way', () => {
  const info = authorProject('请给书架加个展示空间', {
    ...plan,
    widthM: 0,
    depthM: 0,
    guideName: '',
    guideRole: '',
    budgetYuan: 0,
    policy: 'none',
    intervalSec: 0,
    click: 'none',
    items: [{ name: '书架', asset: 'shelf', priceYuan: 0, zone: 'auto' }],
  })
  const app = new SpatialApplication(info.project)
  assert.equal(app.definition.characters, undefined)
  assert.equal(app.definition.catalogue[0].priceFen, undefined)
  assert.equal(app.state.tools.length, 0)
  assert.throws(() => app.apply({ op: 'basket', id: 'i1', include: true }), /价格/)
  assert.ok(info.assumptions.some((s) => s.includes('默认')))
  assert.throws(() => authorProject(prompt, { ...plan, policy: 'execute' }))
  assert.throws(() =>
    authorProject(prompt, { ...plan, items: [{ ...plan.items[0], asset: '../live' }] }),
  )
  assert.throws(() =>
    authorProject(prompt, { ...plan, items: [{ ...plan.items[0], priceYuan: 2.003 }] }),
  )
})

test('swapped amounts and absent figures are visible and cannot be adopted by accident', () => {
  const info = authorProject(prompt, {
    ...plan,
    guideName: '小雨',
    items: [
      { ...plan.items[0], priceYuan: 620 },
      { ...plan.items[1], priceYuan: 450 },
    ],
  })
  const pending = info.pendingConfirm!
  assert.ok(pending.some((p) => p.value === 620))
  assert.ok(pending.some((p) => p.value === '小雨'))
  const session = new StudioSession(info.project)
  const approval = session.preview(session.begin(), info.project, pending)
  assert.throws(() => session.adopt(approval), /核对/)
  session.adopt(approval, true)
  assert.throws(() => session.adopt(approval, true), /失效/)
})

test('native non-linear empty weights are valid, inconsistent formula fields are rejected', () => {
  const model = {
    kind: 'scene',
    title: '花房',
    style: 'tower',
    layout: 'row',
    metric: '数量',
    unit: '盆',
    items: [
      { name: '青藤', amount: 7 },
      { name: '海棠', amount: 9 },
    ],
    readout: '平均',
    aggregation: 'avg',
    weights: [],
    constant: 0,
  }
  const text = '青藤7盆、海棠9盆，取平均'
  const info = authorProject(text, model)
  assert.equal(new SpatialApplication(info.project).reading, 8)
  assert.throws(() => authorProject(text, { ...model, aggregation: 'linear' }))
  assert.throws(() => authorProject(text, { ...model, formula: 'a+b' }))
  assert.throws(() => authorProject(text, { ...model, weights: [4, 1] }))
})

test('editing a draft is local, atomic and invalidates stale approval and acknowledgement', () => {
  const initial = authorProject(prompt, plan)
  const s = new StudioSession(initial.project)
  const amending = s.preview(s.begin(), initial.project, [{ field: 'x', value: 0, reason: '核对' }])
  assert.throws(() => s.amend(amending, { kind: 'broken' }))
  assert.equal(s.approval, amending)
  const changed = authorProject(prompt, { ...plan, guideName: '故园' })
  const latest = s.amend(amending, changed.project, changed.pendingConfirm)
  assert.throws(() => s.adopt(amending, true), /失效/)
  assert.throws(() => s.adopt(latest), /核对/)
  assert.equal(s.current.characters[0].name, '闻溪')
  assert.equal(s.shown.characters[0].name, '故园')
  s.adopt(latest, true)
  assert.equal(s.current.characters[0].name, '故园')
  assert.ok(s.undo())
  assert.equal(s.current.characters[0].name, '闻溪')
})

test('an infeasible starting total may only be turned into optional contributions after review', () => {
  const draft = {
    kind: 'scene',
    title: '配重',
    metric: '重量',
    unit: '千克',
    style: 'stack',
    layout: 'row',
    readout: '合计',
    aggregation: 'sum',
    weights: [],
    mode: 'measure',
    items: [
      { name: '甲', amount: 41 },
      { name: '乙', amount: 27 },
    ],
    guard: { basis: 'sum', op: '>', value: 60 },
  }
  const info = authorProject('甲41千克，乙27千克，合计不能超过60千克', draft)
  assert.equal(info.project.kind, 'scene')
  assert.equal(info.project.plan.mode, 'pick')
  assert.equal(draft.mode, 'measure')
  assert.ok(info.pendingConfirm?.find((p) => p.field === 'mode'))
  assert.deepEqual(info.project.plan.guard, draft.guard)
  const s = new StudioSession(info.project)
  const offer = s.preview(s.begin(), info.project, info.pendingConfirm)
  assert.throws(() => s.adopt(offer), /核对/)
  s.adopt(offer, true)
  s.apply({ op: 'set', id: 'i1', fields: { chosen: 1 } })
  assert.throws(() => s.apply({ op: 'set', id: 'i2', fields: { chosen: 1 } }), /不允许/)
  assert.equal(s.current.reading, 41)
  assert.throws(
    () =>
      authorProject('甲41千克，乙27千克', {
        ...draft,
        guard: { ...draft.guard, basis: 'item', value: 3 },
      }),
    /初始数据违反限制/,
  )
})
