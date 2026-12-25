import test from 'node:test'
import assert from 'node:assert/strict'
import { assertEnvironmentBindings, evaluateEnvironment } from '../src/spatial/environment'
import { draftEnvironmentRule } from '../src/composer/environment-law'

const facts = {
  spent: 0,
  budget: 0,
  income: 0,
  surplus: 4500,
  pending: 6,
  completed: 0,
  totalTasks: 6,
  over: 0,
}
test('bindings validate all branches, clamp and derive weather channels', () => {
  const b = [
    { id: 'sun', title: '晴', when: 'surplus > 3000', target: 'weather' as const, value: '1' },
    { id: 'fog', title: '雾', when: 'pending > 5', target: 'deskFog' as const, value: '3' },
  ]
  const frame = evaluateEnvironment(b, facts)
  assert.equal(frame.weather, 1)
  assert.equal(frame.rain, 0)
  assert.equal(frame.birds, 1)
  assert.equal(frame.deskFog, 1)
  assert.throws(() =>
    assertEnvironmentBindings([
      ...b,
      { id: 'bad', title: '坏', when: 'pending < 0', target: 'wind', value: 'missing + 1' },
    ]),
  )
  assert.throws(() => assertEnvironmentBindings([{ ...b[0], value: 'spent' }]))
  assert.throws(() => assertEnvironmentBindings([{ ...b[0], when: '(pending > 1) + 2' }]))
  assert.doesNotThrow(() => assertEnvironmentBindings([{ ...b[0], when: '(surplus > 3000)' }]))
  assert.throws(() => evaluateEnvironment(b, { ...facts, budget: NaN }))
  assert.equal(
    evaluateEnvironment(
      [...b, { id: 'rain', title: '雨', when: '1', target: 'rain', value: '0.4' }],
      facts,
    ).rain,
    0.4,
  )
  const tilt = [
    {
      id: 'tilt',
      title: '秤',
      when: 'budget > 0',
      target: 'scaleTilt' as const,
      value: 'max(-0.28,min(0.28,(spent / budget - 1) * 0.6))',
    },
  ]
  assert.equal(evaluateEnvironment(tilt, { ...facts, budget: 100, spent: 200 }).scaleTilt, 0.28)
  assert.equal(evaluateEnvironment(tilt, facts).scaleTilt, 0)
})
test('draft independently checks threshold and verifies model agreement', () => {
  const prompt = '月结余超过 3000 时，窗外雨停天晴，院里柿子树多结一颗果子'
  const raw = {
    metric: 'surplus',
    op: '>',
    threshold: 3000,
    weather: 'sunny',
    fruitDelta: 1,
    fog: false,
    blockNewTasks: false,
  }
  const d = draftEnvironmentRule(prompt, raw)
  assert.deepEqual(
    d.checks.map((x) => [x.expected, x.observed]),
    [
      [false, false],
      [false, false],
      [true, true],
    ],
  )
  assert.equal(d.bindings.length, 2)
  assert.deepEqual(d.tool, {
    title: '环境规则',
    when: 'surplus > 3000',
    effects: ['weather', 'fruitCount'],
  })
  const task = draftEnvironmentRule('未完成任务超过 5 本时桌面起雾禁止新增')
  assert.equal(task.slot.metric, 'pending')
  assert.equal(task.bindings.length, 2)
  assert.throws(() => draftEnvironmentRule(prompt, { ...raw, threshold: 3001 }))
  assert.throws(() => draftEnvironmentRule(prompt + '并删除账本'))
  assert.throws(() => draftEnvironmentRule('月结余不超过 3000 元时不要天晴'))
  assert.throws(() => draftEnvironmentRule('未完成任务超过5元时桌面起雾'))
})

test('model slot is used for natural wording only when each condition and effect is supported', () => {
  const prompt = '我希望当每月结余至少达到3000元的时候，让窗外变得晴朗起来'
  const raw = {
    metric: 'surplus',
    op: '>=',
    threshold: 3000,
    weather: 'sunny',
    fruitDelta: 0,
    fog: false,
    blockNewTasks: false,
  }
  assert.throws(() => draftEnvironmentRule(prompt))
  const draft = draftEnvironmentRule(prompt, raw)
  assert.deepEqual(draft.slot, raw)
  assert.deepEqual(
    draft.checks.map((x) => [x.expected, x.observed]),
    [
      [false, false],
      [true, true],
      [true, true],
    ],
  )
  assert.throws(() => draftEnvironmentRule(prompt, { ...raw, threshold: 3001 }))
  assert.throws(() => draftEnvironmentRule(prompt, { ...raw, op: '>' }))
  assert.throws(() => draftEnvironmentRule(prompt, { ...raw, blockNewTasks: true }))
  assert.throws(() => draftEnvironmentRule(prompt + '，并删除账本', raw))
  assert.throws(() => draftEnvironmentRule(prompt + '，当支出超过100时禁止新增', raw))
  const pair = '我希望当每月结余至少达到3000元的时候，让窗外变得晴朗起来，同时桌面出现雾气'
  assert.equal(draftEnvironmentRule(pair, { ...raw, fog: true }).bindings.length, 2)
  assert.throws(() => draftEnvironmentRule(prompt.replace('让窗外', '不要让窗外'), raw))
  assert.throws(() => draftEnvironmentRule(prompt.replace('结余', '支出'), raw))
  assert.throws(() => draftEnvironmentRule(prompt.replace('3000元', '3000万元'), raw))
  assert.throws(() => draftEnvironmentRule(prompt, { ...raw, extra: true }))
})
