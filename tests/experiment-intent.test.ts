import test from 'node:test'
import assert from 'node:assert/strict'
import { evidenceExperiment, readExperimentIntent } from '../src/modeling/experiment-intent'
import { solveExperiment, verifyExperiment } from '../src/modeling/experiment-plan'
const prompt =
  '纸箱和木箱各可选0到10个，纸箱每个装4件，成本3元，木箱每个装7件，成本6元。至少装23件，求最低成本。'
const draft = () => ({
  title: '装箱成本优化',
  labels: {
    paper: '纸箱',
    wood: '木箱',
    costP: '纸箱成本',
    costW: '木箱成本',
    loadP: '纸箱装件',
    loadW: '木箱装件',
    threshold: '最低件数',
  },
  plan: {
    variables: {
      paper: { unit: 'count', min: 0, max: 10, step: 1 },
      wood: { unit: 'count', min: 0, max: 10, step: 1 },
    },
    inputs: {
      costP: { unit: 'CNY/count', value: 3 },
      costW: { unit: 'CNY/count', value: 6 },
      loadP: { unit: 'item/count', value: 4 },
      loadW: { unit: 'item/count', value: 7 },
      threshold: { unit: 'item', value: 23 },
    },
    objective: { direction: 'min', formula: 'paper * costP + wood * costW', unit: 'CNY' },
    constraints: ['paper * loadP + wood * loadW >= threshold'],
  },
})
test('checks and solves the original discrete task without mutating the draft', () => {
  const input = draft(),
    result = readExperimentIntent(prompt, input),
    answer = solveExperiment(result.plan)
  assert.equal(answer.status, 'optimal')
  assert.equal(answer.best?.score, 18)
  assert.deepEqual(input, draft())
})
test('rejects contradictory model rates rather than silently correcting them', () => {
  const input = draft()
  input.plan.inputs.loadP.value = 12
  input.plan.inputs.loadW.value = 49
  assert.throws(() => readExperimentIntent(prompt, input), /矛盾/)
  assert.equal(input.plan.inputs.loadP.value, 12)
})
test('rejects missing, invented and reversed constraints and direction', () => {
  let d = draft()
  d.plan.constraints = []
  assert.throws(() => readExperimentIntent(prompt, d), /约束/)
  d = draft()
  d.plan.constraints[0] = d.plan.constraints[0].replace('>=', '<=')
  assert.throws(() => readExperimentIntent(prompt, d), /约束/)
  d = draft()
  d.plan.inputs.threshold.value = 24
  assert.throws(() => readExperimentIntent(prompt, d), /阈值/)
  d = draft()
  d.plan.objective.direction = 'max'
  assert.throws(() => readExperimentIntent(prompt, d), /方向/)
  d = draft()
  d.plan.variables.paper.max = 11
  assert.throws(() => readExperimentIntent(prompt, d), /范围/)
  assert.throws(() => readExperimentIntent(prompt + '木箱最多5个。', draft()), /约束|无法核实/)
  assert.throws(() => readExperimentIntent(prompt + '如果下雨则禁止木箱。', draft()), /条件|单项/)
  assert.throws(() => readExperimentIntent(prompt + '总量不等于23件。', draft()), /条件/)
})
test('rejects wrong dimensions, omissions, duplicate labels and unsupported source syntax', () => {
  let d = draft()
  d.plan.inputs.loadP.unit = 'CNY/count'
  assert.throws(() => readExperimentIntent(prompt, d), /单位/)
  d = draft()
  d.plan.objective.formula = 'paper * costP'
  assert.throws(() => readExperimentIntent(prompt, d), /遗漏/)
  d = draft()
  d.labels.wood = '纸箱'
  assert.throws(() => readExperimentIntent(prompt, d), /标签/)
  d = draft()
  ;(d.plan.inputs as any).bonus = { unit: 'CNY', value: 1 }
  assert.throws(() => readExperimentIntent(prompt, d), /多余输入/)
  assert.throws(() => readExperimentIntent('请帮我选择最划算的方案', draft()), /范围/)
  assert.throws(() => readExperimentIntent(prompt.replace('成本3元', '固定成本3元'), draft()), /条件/)
})

test('independently constructs the frozen two problems and checks every point against an oracle', () => {
  const cases = [
    {
      text: '小型包和大型包各可选1到5个。小型包每个装8份，费用9元；大型包每个装11份，费用13元。至少装44份，求最低总费用。',
      score: 53,
      feasible: 18,
      oracle: (v: Readonly<Record<string, number>>) => ({
        feasible: 8 * v.choice_0 + 11 * v.choice_1 >= 44,
        score: 9 * v.choice_0 + 13 * v.choice_1,
      }),
    },
    {
      text: '甲型服务和乙型服务各可选1到5个，甲型每个费用9元、收益8分，乙型每个费用14元、收益13分。总费用不超过57元，求最大总收益。',
      score: 50,
      feasible: 8,
      oracle: (v: Readonly<Record<string, number>>) => ({
        feasible: 9 * v.choice_0 + 14 * v.choice_1 <= 57,
        score: 8 * v.choice_0 + 13 * v.choice_1,
      }),
    },
  ]
  for (const c of cases) {
    const intent = evidenceExperiment(c.text),
      result = solveExperiment(intent.plan)
    assert.equal(result.best?.score, c.score)
    assert.equal(result.feasible, c.feasible)
    assert.deepEqual({ ...result.best?.values }, { choice_1: 2, choice_0: 3 })
    assert.equal(verifyExperiment(intent.plan, result, c.oracle).ok, true)
    assert.deepEqual(readExperimentIntent(c.text, intent), intent)
  }
})

test('retains previous three diverse examples, units and objective direction', () => {
  const examples = [
    [prompt, 18],
    [
      '小车和大车各可用0到8辆，小车每辆运5吨，费用4元，大车每辆运8吨，费用7元。至少运30吨，求最低费用。',
      24,
    ],
    [
      '甲方案和乙方案各选0到6项，甲方案每项收益8元，占用3小时，乙方案每项收益5元，占用2小时。总用时不超过12小时，求最高收益。',
      32,
    ],
  ] as const
  for (const [text, score] of examples)
    assert.equal(solveExperiment(evidenceExperiment(text).plan).best?.score, score)
})

test('general aliases, count metric, kilograms and independent constraints', () => {
  const text =
    '青组、蓝组各可选0到4份，青组每份数量2件、重量3公斤，蓝组每份数量3件、重量2千克。总重量不超过8公斤，求最大总数量。'
  const i = evidenceExperiment(text),
    r = solveExperiment(i.plan)
  assert.equal(r.best?.score, 12)
  assert.equal(i.plan.objective.unit, 'item')
  assert.equal(
    verifyExperiment(i.plan, r, (v) => ({
      feasible: 3 * v.choice_0 + 2 * v.choice_1 <= 8,
      score: 2 * v.choice_0 + 3 * v.choice_1,
    })).ok,
    true,
  )
})

test('rejects ambiguous abbreviations, contradictory limits and unsupported conditions', () => {
  const ambiguous = '甲型服务和甲型产品各可选1到3个，甲型每个费用2元，乙型每个费用3元。求最低费用。'
  assert.throws(() => evidenceExperiment(ambiguous), /歧义/)
  const conflicting =
    '青组和蓝组各可选0到3个，青组每个收益2分，蓝组每个收益3分。总收益至少9分，总收益不超过8分，求最高收益。'
  assert.throws(() => evidenceExperiment(conflicting), /矛盾/)
  assert.throws(() => evidenceExperiment(conflicting.replace('至少9分', '大于8分')), /矛盾/)
  assert.throws(() => evidenceExperiment(prompt + '如果下雨则不选纸箱。'), /条件|单项/)
  assert.throws(() => evidenceExperiment(prompt.replace('成本3元', '固定成本3元')), /条件/)
  assert.throws(() => evidenceExperiment(prompt.replace('至少装23件', '总费用至少23件')), /约束/)
})

test('retains model contradictions and requires matching units, thresholds and full information', () => {
  const original = evidenceExperiment(prompt),
    invalid = structuredClone(original)
  invalid.plan.inputs.rate_0_0.value += 1
  assert.throws(() => readExperimentIntent(prompt, invalid), /矛盾/)
  const inverted = structuredClone(original)
  inverted.plan.constraints[0] = inverted.plan.constraints[0].replace('>=', '<=')
  assert.throws(() => readExperimentIntent(prompt, inverted), /约束/)
  const dimension = structuredClone(original)
  dimension.plan.inputs.rate_0_0.unit = 'CNY/count'
  assert.throws(() => readExperimentIntent(prompt, dimension), /单位/)
  const unknown = structuredClone(original)
  unknown.plan.inputs.rate_0_0.value = NaN
  assert.throws(() => readExperimentIntent(prompt, unknown), /矛盾/)
  assert.throws(
    () => evidenceExperiment('红组和蓝组各可选0到3个，红组每个成本2分，蓝组每个成本3分。求最低成本。'),
    /不明确/,
  )
})

test('distinguishes metrics with the same unit and checks three categories', () => {
  const text =
    '红组、蓝组、绿组各可选0到2个，红组每个费用2元、收益5元，蓝组每个费用3元、收益4元，绿组每个费用4元、收益6元。总费用不超过8元，求最高总收益。'
  const intent = evidenceExperiment(text),
    result = solveExperiment(intent.plan)
  assert.equal(result.best?.score, 16)
  assert.equal(
    verifyExperiment(intent.plan, result, (v) => ({
      feasible: 2 * v.choice_0 + 3 * v.choice_1 + 4 * v.choice_2 <= 8,
      score: 5 * v.choice_0 + 4 * v.choice_1 + 6 * v.choice_2,
    })).ok,
    true,
  )
  assert.deepEqual(readExperimentIntent(text, intent), intent)
  const bad = structuredClone(intent)
  bad.plan.objective.formula = bad.plan.constraints[0].split(' <= ')[0]
  assert.throws(() => readExperimentIntent(text, bad), /矛盾|复用/)
})

test('the objective and a limit may safely share the same exact metric', () => {
  const text =
    '甲组和乙组各可选1到3个，甲组每个收益2分，乙组每个收益3分。总收益不超过10分，求最大总收益。'
  const intent = evidenceExperiment(text),
    result = solveExperiment(intent.plan)
  assert.equal(result.best?.score, 10)
  assert.deepEqual(readExperimentIntent(text, intent), intent)
})

test('retains repeated limits and binds same-unit limits by their own coefficients', () => {
  const text =
    '甲组和乙组各可选0到3个，甲组每个费用2元、收益3元，乙组每个费用3元、收益4元。总费用不超过8元，总收益不超过8元，求最大总收益。'
  const intent = evidenceExperiment(text)
  assert.deepEqual(readExperimentIntent(text, intent), intent)
  const repeated =
    '甲组和乙组各可选0到3个，甲组每个收益2分，乙组每个收益3分。总收益不超过8分，总收益不超过8分，求最大总收益。'
  const same = evidenceExperiment(repeated)
  assert.deepEqual(readExperimentIntent(repeated, same), same)
})

test('implicit integer ranges retain both total count and budget constraints', () => {
  const text =
    '做一个花圃规划面板：可放整盆花，每盆玫瑰花费6元、开4朵，每盆雏菊花费4元、开2朵；最多放5盆，预算24元，求最多开几朵并给出盆数。'
  const intent = evidenceExperiment(text),
    result = solveExperiment(intent.plan)
  assert.equal(result.best?.score, 16)
  assert.deepEqual({ ...result.best?.values }, { choice_0: 4, choice_1: 0 })
  assert.equal(
    verifyExperiment(intent.plan, result, (v) => ({
      feasible: v.choice_0 + v.choice_1 <= 5 && 6 * v.choice_0 + 4 * v.choice_1 <= 24,
      score: 4 * v.choice_0 + 2 * v.choice_1,
    })).ok,
    true,
  )
  assert.deepEqual(readExperimentIntent(text, intent), intent)
  const missing = structuredClone(intent)
  missing.plan.constraints.shift()
  assert.throws(() => readExperimentIntent(text, missing), /约束/)
  const cap = structuredClone(intent)
  cap.plan.inputs.limit_0.value = 6
  assert.throws(() => readExperimentIntent(text, cap), /约束|阈值/)
  const weakened = structuredClone(intent)
  weakened.plan.inputs.rate_2_1.value = 0
  assert.throws(() => readExperimentIntent(text, weakened), /矛盾/)
  const budget = structuredClone(intent)
  budget.plan.inputs.limit_1.value = 30
  assert.throws(() => readExperimentIntent(text, budget), /约束|阈值/)
  const bounds = structuredClone(intent)
  bounds.plan.variables.choice_0.max = 6
  assert.throws(() => readExperimentIntent(text, bounds), /范围/)
})

test('implicit grammar handles unrelated activities, classifiers, units and directions', () => {
  const text =
    '可制作整杯饮品，每杯果茶成本3元、获得5分，每杯奶茶成本4元、获得8分，最多制作4杯，预算13元，求最多获得几分并给出杯数。'
  const intent = evidenceExperiment(text),
    result = solveExperiment(intent.plan)
  assert.equal(result.best?.score, 24)
  assert.equal(
    verifyExperiment(intent.plan, result, (v) => ({
      feasible: v.choice_0 + v.choice_1 <= 4 && 3 * v.choice_0 + 4 * v.choice_1 <= 13,
      score: 5 * v.choice_0 + 8 * v.choice_1,
    })).ok,
    true,
  )
  assert.deepEqual(readExperimentIntent(text, intent), intent)
  const minimum = text.replace('求最多获得几分', '求最少获得几分')
  assert.equal(solveExperiment(evidenceExperiment(minimum).plan).best?.score, 0)
})

test('implicit grammar rejects omitted, extra, inconsistent or conditional source facts', () => {
  const text =
    '可放整盆花，每盆玫瑰花费6元、开4朵，每盆雏菊花费4元、开2朵，最多放5盆，预算24元，求最多开几朵并给出盆数。'
  for (const invalid of [
    text.replace('最多放5盆，', ''),
    text.replace('预算24元，', ''),
    text.replace('最多放5盆', '最多放5盆但玫瑰至少1盆'),
    text.replace('预算24元', '预算24元或30元'),
    text.replace('每盆雏菊花费4元', '每盆雏菊花费4元，至少放1盆'),
    text.replace('开2朵', '开2件'),
    text.replace('最多放5盆', '最多放5.5盆'),
    text + '玫瑰至少1盆。',
    text.replace('可放整盆花', '不可放整盆花'),
    text.replace('可放整盆花', '可放整盆花但不放玫瑰'),
    text.replace('预算24元', '预算24元，预算30元'),
  ])
    assert.throws(() => evidenceExperiment(invalid))
})
