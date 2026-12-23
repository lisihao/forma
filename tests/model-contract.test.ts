import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  admit,
  authorModel,
  describe,
  galleryCard,
  galleryProblem,
  makeCard,
  ModelFault,
  fitsDecimal,
  type Problem,
  type ModelIssue,
  type ModelCard,
  type Values,
  indicator,
} from '../src/modeling'
import { clockIntent, lightingIntent, tariff, trailIntent } from '../src/lab/intent'

const fail = (code: ModelIssue) => (e: unknown) => e instanceof ModelFault && e.code === code
const problem: Problem = {
  spec: {
    key: 'fabric.area@1',
    goal: '计算折叠前的长方形面积',
    assumptions: { shape: '没有缺角' },
    inputs: {
      w: { label: '宽', unit: 'm', min: 0, max: 10 },
      h: { label: '长', unit: 'm', min: 0, max: 10 },
    },
    outputs: { area: { label: '面积', unit: 'm²', min: 0, max: 100 } },
  },
  witnesses: [
    { w: 1, h: 2 },
    { w: 3, h: 4 },
  ],
  verify: ({ w, h }, out) => ({ ok: out?.area === w * h, reason: '检查面积' }),
}
const area = makeCard(
  problem.spec,
  { valid: '1', outputs: { area: 'h*w' } },
  '长方形',
  '边长为零时面积也为零',
)
test('a host and a data-only author exchange a new task without sharing witness answers', async () => {
  let called = 0
  const { model, usage } = await authorModel(problem, async (request) => {
    called++
    assert.deepEqual(request, describe(problem.spec))
    assert.ok(!('verify' in request) && !('witnesses' in request))
    return { card: area, usage: { input: 120, output: 7, cached: 10 } }
  })
  assert.equal(model.audit.witnesses, 2)
  assert.equal(usage!.output, 7)
  const card = model.card
  card.program.outputs.area = '0'
  for (let n = 0; n <= 10; n++) assert.equal(model.run({ w: 4, h: n }).output!.area, n * 4)
  assert.equal(model.uses, 11)
  assert.equal(called, 1)
  await assert.rejects(
    authorModel(problem, async () => ({ card: area, usage: { input: 1, output: 2, cached: 3 } })),
    fail('contract'),
  )
})
test('successful admission never removes per-use verification, including false infeasibility', () => {
  const overfit = structuredClone(area)
  overfit.program.outputs.area = 'w*h+(w==5)'
  const m = admit(problem, overfit)
  assert.throws(
    () => m.run({ w: 5, h: 2 }),
    (e) => e instanceof ModelFault && e.code === 'counterexample' && e.witness?.w === 5,
  )
  assert.equal(m.uses, 0)
  overfit.program.valid = '0'
  assert.throws(() => admit(problem, overfit), fail('counterexample'))
  for (const input of [
    { w: 1, h: 20 },
    { w: NaN, h: 2 },
    { w: -1, h: 2 },
    { w: 1, h: 1, extra: 0 },
    { h: 1 },
    {},
  ]) {
    assert.throws(() => m.run(input as Values), fail('domain'))
  }
})
test('data does not supply a checker, change units, expand assumptions or access arbitrary code', () => {
  for (const x of [
    { version: 2 },
    { task: 'new@2' },
    { assumes: [] },
    { assumes: ['shape', 'shape'] },
    { units: { w: 'cm', h: 'm', area: 'm²' } },
    { verify: true },
    { executable: 'hello' },
    { program: { valid: '1', outputs: { bad: '7' } } },
  ])
    assert.throws(() => admit(problem, { ...area, ...x }), fail('contract'))
  for (const s of [
    'w*global',
    'globalThis.alert(1)',
    'constructor',
    '(() => 1)()',
    'w/0',
    '1+'.repeat(256) + '1',
    '('.repeat(40) + '1' + ')'.repeat(40),
  ]) {
    const bad = structuredClone(area)
    bad.program.outputs.area = s
    assert.throws(() => admit(problem, bad), fail('program'))
  }
  assert.throws(() => admit({ ...problem, witnesses: [] }, area), fail('contract'))
  assert.throws(
    () =>
      admit({ ...problem, verify: () => ({ ok: true, reason: 'x', evidence: { value: NaN } }) }, area),
    fail('checker'),
  )
  const bad: ModelCard = structuredClone(area)
  bad.program.valid = '2'
  assert.throws(() => admit(problem, bad), fail('program'))
})
test('host verifies validity against a trusted independent checker and actual actuator precision', () => {
  const m = admit(galleryProblem, galleryCard)
  assert.equal(m.audit.characters, 139)
  const r = m.run({ p: 280, q: 240 })
  assert.equal(r.output!.x, 6 / 11)
  assert.equal(r.output!.y, 34 / 55)
  assert.equal(r.check.evidence!.power, 632 / 55)
  assert.equal(m.run({ p: 501, q: 240 }).kind, 'infeasible')
  assert.throws(() => m.run({ p: 851, q: 0 }), fail('domain'))
})
test('an invented indicator is safe to evaluate; witnesses catch the actual extra 3600 error', () => {
  const raw = { label: '电费', unit: '元', expression: 'power*8*3600/1000*0.8' }
  assert.throws(() => tariff(8, 0.8, raw), fail('counterexample'))
  const ok = tariff(8, 0.8, { ...raw, expression: 'power*8/1000*.8' })
  assert.ok(ok.verified)
  assert.equal(ok.read({ power: 10 }), 0.064)
  const m = indicator(['left', 'right'], { label: '不均衡', unit: 'lx', expression: 'abs(left-right)' })
  assert.equal(m.verified, false)
  assert.equal(m.read({ left: 240, right: 500 }), 260)
  assert.throws(() => indicator(['left'], raw), fail('program'))
})
test('decimal guards and bounded direct commands preserve uncertainty', () => {
  assert.equal(fitsDecimal([217, 100, 3], [65.1, 1000]), true)
  assert.equal(fitsDecimal([217, 100, 3], [65.09999999999998, 1000]), false)
  assert.equal(fitsDecimal([1e-9], [1e-8], [9e-9]), true)
  assert.throws(() => fitsDecimal([Infinity], [1]))
  assert.deepEqual(lightingIntent('两幅都再加 20 lx', [300, 260]), [320, 280])
  assert.deepEqual(lightingIntent('左画 380，右画 220', [300, 260]), [380, 220])
  for (const s of [
    '右画调亮一点',
    '左 380 元',
    '左 500，左 600',
    '左画 801',
    '左画 300，不要自动开灯',
    '右 260 W',
  ])
    assert.throws(() => lightingIntent(s, [300, 260]))
  assert.deepEqual(clockIntent('每分钟 90 拍，摆角 30 度', 110, 5), { bpm: 90, angle: 30 })
  assert.deepEqual(trailIntent('携水 200 毫升，日照 300 分钟', {}), { carried: 200, daylight: 300 })
  assert.throws(() => trailIntent('日照 10 毫升', {}))
})
