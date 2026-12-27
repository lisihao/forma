import { compileExpression, type Dimension } from '../engine/expression'

export type Comparison = {
  metric: string
  op: '>' | '>=' | '<' | '<=' | '=='
  threshold: number
  when: string
}
export type RuleDomain = readonly number[] | { min: number; max: number }
export type RuleDomains = Readonly<Record<string, RuleDomain>>
export const businessMetrics = ['spent', 'surplus', 'over', 'pending', 'completed']

// This comparison is independent of the host expression compiler.
export function expected(op: Comparison['op'], value: number, boundary: number) {
  switch (op) {
    case '>':
      return value > boundary
    case '>=':
      return value >= boundary
    case '<':
      return value < boundary
    case '<=':
      return value <= boundary
    case '==':
      return value === boundary
  }
}
// Keep the original triplet first so the signed-off Apple recording can be
// checked verbatim. Probe farther inside the range and at its legal extremes.
export function ruleValues(metric: string, threshold: number) {
  const tasks = metric === 'pending' || metric === 'completed'
  const scale = tasks ? 1 : 100
  const min = metric === 'surplus' ? -999999900 : 0
  const max = tasks ? 12 : 999999900
  const boundary = Math.round(threshold * scale)
  if (boundary / scale !== threshold || boundary < min || boundary > max)
    throw Error(tasks ? '任务阈值须为 0 到 12 的整数' : '金额或数量阈值超界，最多两位小数')
  const first = Math.min(max - 2, Math.max(min, boundary - 1))
  const probes = [first, first + 1, first + 2, boundary - 2, boundary + 2, min, max, 0]
  return [...new Set(probes)].filter((n) => n >= min && n <= max).map((n) => n / scale)
}

function stateValues(domain: RuleDomain, threshold: number) {
  if (!('min' in domain)) return [...domain]
  const { min, max } = domain
  if (threshold < min || threshold > max) throw Error('阈值超出可读状态的有效范围')
  const step = Math.min((max - min) / 1000, Math.max(1, Math.abs(threshold)) * 0.001)
  return [
    ...new Set([
      min,
      max,
      Math.max(min, threshold - step),
      threshold,
      Math.min(max, threshold + step),
      (min + max) / 2,
    ]),
  ]
}

function compileRule({ metric, when }: Comparison) {
  const tasks = metric === 'pending' || metric === 'completed'
  const unit: Dimension = tasks ? { task: 1 } : businessMetrics.includes(metric) ? { amount: 1 } : {}
  const compiled = compileExpression(when, { [metric]: unit })
  if (Object.keys(compiled.dimension ?? {}).length) throw Error('规则条件必须无量纲')
  return compiled
}

// A detached widget has no authority to invent domains for other objects.
export function checkComparison(rule: Comparison, compiled = compileRule(rule)) {
  const { metric, when, op, threshold } = rule
  // Matching samples alone cannot prove an arbitrary function safe on
  // every future revision. Accept only a direct comparison with the same slots.
  const sides = when.split(op)
  if (
    sides.length !== 2 ||
    sides[0].trim() !== metric ||
    Number(sides[1]) !== threshold ||
    compiled.names.length !== 1 ||
    compiled.names[0] !== metric
  )
    throw Error('when 只允许变量、比较符和数值，须与 metric、op、threshold 完全一致')
}

export function verifyRule(rule: Comparison, domains: RuleDomains = {}) {
  const { metric, when, op, threshold } = rule
  const business = businessMetrics.includes(metric)
  if (!business && !Object.hasOwn(domains, metric)) throw Error('未声明的规则变量 ' + metric)
  const values = business ? ruleValues(metric, threshold) : stateValues(domains[metric], threshold)
  if (values.length < 2 || values.some((value) => !Number.isFinite(value)))
    throw Error('规则变量范围无效 ' + metric)
  const compiled = compileRule(rule)
  const checks = values.map((value) => {
    const want = expected(op, value, threshold)
    const result = compiled.evaluate({ [metric]: value })
    if (result !== Number(want))
      throw Error(`规则验算失败，${metric}=${value} 时期望 ${Number(want)}，${when} 实得 ${result}`)
    return { value, expected: want, observed: result === 1 }
  })
  if (checks.every((c) => c.observed === checks[0].observed))
    throw Error('规则在指标有效边界上恒真或恒假')
  checkComparison(rule, compiled)
  return { checks, active: (facts: Readonly<Record<string, number>>) => compiled.evaluate(facts) === 1 }
}

export function ruleActive(rule: Comparison, facts: Readonly<Record<string, number>>) {
  return compileRule(rule).evaluate(facts) === 1
}
