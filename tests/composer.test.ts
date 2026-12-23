import assert from 'node:assert/strict'
import test from 'node:test'
import { draftScene, editScene } from '../src/composer/intent'
import { isAlert, compileBlueprint } from '../src/composer/scene'
import { StudioSession } from '../src/composer/studio'
import { SpatialApplication, authorProject } from '../src/composer/application'
import { openScript } from '../src/spatial/script'
import sample from '../examples/studio/energy.json'
import books from '../examples/studio/books.json'
import packing from '../examples/studio/packing.json'
import mistaken from '../examples/studio/numbers-draft.json'
const trio = '青 10、松 20、竹 30，'
const plain = () => draftScene(trio + '显示合计').plan
test('subset and exceptions are preserved or explicitly clarified instead of counting everybody', () => {
  const app = new SpatialApplication(authorProject(trio + '只计算青松的合计').project)
  assert.equal(app.reading, 30)
  app.apply({ op: 'set', id: 'i3', fields: { amount: 52 } })
  assert.equal(app.reading, 30)
  assert.throws(() => draftScene(trio + '只计算青和梅的合计'))
  assert.throws(() => draftScene(trio + '除了松以外合计，其余按八折计算'))
})
test('boundary directions survive natural negation; invalid negative instructions have no changes', () => {
  for (const [word, expected] of Object.entries({
    不少于: [false, true, true],
    不大于: [true, true, false],
    不超过: [true, true, false],
    高于: [false, false, true],
    不低于: [false, true, true],
  })) {
    const p = draftScene(trio + word + ' 15 的标红').plan
    assert.deepEqual(
      [14, 15, 16].map((i) => isAlert(i, p.alert)),
      expected,
      word,
    )
  }
  for (const request of [
    '不要记住最近2个方案',
    '不要用网格排列',
    '不要显示平均值',
    '不要把青改成2',
    '不是超过15的标红',
    '不得不超过 50',
  ])
    assert.throws(() => editScene(plain(), request))
})
test('selection budget uses the actual selected sum independently of the shown formula', () => {
  const app = new SpatialApplication({
    kind: 'scene',
    plan: {
      ...plain(),
      items: [
        { name: '甲', amount: 60 },
        { name: '乙', amount: 60 },
      ],
      mode: 'pick',
      formula: '(a+b)/2',
      guard: { basis: 'sum', op: '>', value: 100 },
    },
  })
  app.apply({ op: 'set', id: 'i1', fields: { chosen: 1 } })
  const saved = app.save()
  assert.throws(() => app.apply({ op: 'set', id: 'i2', fields: { chosen: 1 } }), /不允许/)
  assert.deepEqual(saved, app.save())
  assert.throws(() =>
    SpatialApplication.open({
      ...saved,
      actions: [...saved.actions, { op: 'set', id: 'i2', fields: { chosen: 1 } }],
    }),
  )
})
test('named edits bind longest exact match and do not silently drop repeated or missing targets', () => {
  const p = draftScene('红 10、大红 20，显示合计').plan
  assert.deepEqual(
    editScene(p, '大红增加3').plan.items.map((i) => i.amount),
    [10, 23],
  )
  assert.deepEqual(
    editScene(p, '把红改成11，大红减少2').plan.items.map((i) => i.amount),
    [11, 18],
  )
  assert.throws(() => editScene(p, '红增加3，然后红增加2'))
  assert.throws(() => editScene(p, '大红增加3，深蓝增加2'))
})
test('a fixed and wrong average returned by a device is replaced by a traceable live aggregate', () => {
  const input =
    '帮我做一个园区用电沙盘。滨江 35、南园 62、云港 48、华庭 27 万度，高楼沿弧形排开，超过50的标红，显示总用电量。'
  const draft = draftScene(input, mistaken)
  assert.equal(draft.plan.formula, 'a+b+c+d')
  assert.match(draft.corrections[0], /35.*a\+b/)
  const app = openScript(compileBlueprint(draft.plan))
  assert.equal(app.state.tools[0].reading, 172)
  app.apply({ op: 'set', id: 'i2', fields: { amount: 46 } })
  assert.equal(app.state.tools[0].reading, 156)
})
test('panels cannot grant unsupported actions or fabricate outside data', () => {
  for (const p of [
    '请下单订购',
    '查询最新股价',
    '接入设备测温',
    '青 8 千克、松 3 米，显示合计',
    '甲 1、乙 3，超过 2',
    '小楼 12，标红',
  ])
    assert.throws(() => draftScene(p))
  assert.throws(() => draftScene('做一个发电量沙盘', mistaken))
  assert.throws(
    () => draftScene('蜂蜜24元，面粉和红糖也要放进去但先不填写价格，显示选中总价'),
    /面粉和红糖.*价格/,
  )
  assert.throws(() => draftScene(trio + '显示合计', { ...mistaken, script: 'alert()' }))
  assert.throws(() => compileBlueprint({ ...plain(), formula: 'constructor()' }))
  assert.throws(() => compileBlueprint({ ...plain(), formula: '123' }))
})
test('application saves are strict bounded replays, no imported hidden readings or writes', () => {
  const app = new SpatialApplication(sample)
  app.apply({ op: 'set', id: 'i3', fields: { amount: 70 } })
  const input = app.save()
  assert.deepEqual(SpatialApplication.open(input).state, app.state)
  for (const bad of [
    { ...input, format: 'forma.app/2' },
    { ...input, reading: 8 },
    { ...input, actions: Array(257).fill(input.actions[0]) },
    { ...input, actions: [{ op: 'forget', tool: 't5' }] },
    { ...input, actions: [{ op: 'basket', id: 'i1', include: true }] },
  ])
    assert.throws(() => SpatialApplication.open(bad))
  assert.equal(app.reading, 194)
})
test('stale and duplicate generation results cannot take over another turn, including ABA and cancellation', () => {
  const s = new StudioSession(sample)
  const late = s.begin()
  const t = s.begin()
  assert.equal(late.signal.aborted, true)
  assert.throws(() => s.preview(late, books), /过期/)
  const a = s.preview(t, books)
  assert.equal(s.shown.project.kind, 'lanes')
  assert.equal(s.current.project.kind, 'scene')
  assert.throws(() => s.adopt({ ...a }))
  s.adopt(a)
  assert.throws(() => s.adopt(a))
  assert.ok(s.undo())
  assert.equal(s.current.reading, 172)
  assert.ok(s.redo())
  const stale = s.begin()
  s.apply({ op: 'lane', id: 'i2', lane: 2 })
  assert.ok(s.undo())
  assert.equal(s.current.reading, 0)
  assert.throws(() => s.preview(stale, sample))
  const next = s.begin()
  s.cancel(next)
  assert.throws(() => s.preview(next, books))
})
test('a rejected archive or broken revision keeps the last usable app', () => {
  const s = new StudioSession(sample)
  assert.throws(() => s.preview(s.begin(), { kind: 'scene', plan: {} }))
  assert.equal(s.status, 'idle')
  assert.equal(s.current.reading, 172)
  assert.equal(s.canUndo, false)
  assert.throws(() => s.load(s.begin(), { format: 'forma.app/42' }))
  assert.equal(s.status, 'idle')
})
test('atomic layout changes update memory once, preserving positions and edits across revisions', () => {
  const studio = new StudioSession(sample)
  const original = studio.current.state.layout.objects.map((o) => o.pose)
  const t = studio.begin(),
    review = studio.propose(t, { op: 'arrange', layout: 'grid' })
  assert.equal(studio.shown.state.tools[1].memory.length, 2)
  studio.adopt(review)
  const moved = studio.current.state.layout.objects.map((o) => o.pose)
  assert.notDeepEqual(moved, original)
  studio.apply({ op: 'set', id: 'i2', fields: { amount: 46 } })
  const { approval } = studio.revise(studio.begin(), '改用树林，显示平均值')
  studio.adopt(approval)
  assert.equal(studio.current.reading, 39)
  assert.deepEqual(
    studio.current.state.layout.objects.map((o) => o.pose),
    moved,
  )
  const reopened = SpatialApplication.open(studio.save())
  assert.deepEqual(reopened.state, studio.current.state)
  assert.ok(studio.undo())
  assert.equal(studio.current.reading, 156)
  assert.equal(studio.current.state.tools[1].memory.length, 3)
})
test('optimization changes are preview-only, bounded by grid and undone as one decision', () => {
  const s = new StudioSession(packing)
  assert.equal(s.current.assessment?.feasible, false)
  const a = s.propose(s.begin(), { op: 'best' })
  assert.equal(s.shown.reading, 18)
  assert.equal(s.shown.assessment?.feasible, true)
  assert.equal(s.current.reading, 0)
  s.adopt(a)
  assert.throws(() => s.apply({ op: 'set', id: 'i1', fields: { a: 2.5 } }))
  assert.equal(s.current.reading, 18)
  assert.ok(s.undo())
  assert.equal(s.current.reading, 0)
  const bad = structuredClone(packing)
  bad.examples[0].score = 16
  assert.throws(() => s.preview(s.begin(), bad), /算例/)
})
test('a rejected draft ends the turn without masquerading as external cancellation', () => {
  const s = new StudioSession(sample)
  const before = s.save()
  const a = s.begin()
  assert.throws(() => s.preview(a, { kind: 'fake' }))
  assert.equal(a.signal.aborted, false)
  assert.equal(s.status, 'idle')
  const b = s.begin()
  assert.throws(() => s.formula(b, '坏样本', 'a+b', []))
  assert.equal(b.signal.aborted, false)
  assert.equal(s.status, 'idle')
  const next = s.begin()
  assert.throws(() => s.preview(b, books))
  assert.equal(s.awaiting(next), true)
  assert.equal(s.cancel(next), true)
  assert.equal(next.signal.aborted, true)
  assert.deepEqual(s.save(), before)
})
