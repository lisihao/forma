import { z } from 'zod'
import { compileExpression, type Dimension } from '../engine/expression'

const metric = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,30}$/)
  .refine((name) => !Object.hasOwn(Object.prototype, name))
const actions = z.enum(['lift', 'tilt', 'spin', 'glow'])
export const objectRule = z.strictObject({
  metric,
  op: z.enum(['>', '>=', '<', '<=', '==']),
  threshold: z.number().min(-9999999).max(9999999),
  when: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[^\x00-\x1f\x7f]+$/)
    .refine((s) => !!s.trim()),
  actions: z
    .array(actions)
    .min(1)
    .max(4)
    .refine((xs) => new Set(xs).size === xs.length, '动作重复'),
  color: z.enum(['amber', 'warm', 'mint', 'blue', 'red']),
  message: z
    .string()
    .max(96)
    .regex(/^[^\x00-\x1f\x7f]*$/),
})
export type ObjectRule = z.infer<typeof objectRule>
export type Comparison = Pick<ObjectRule, 'metric' | 'op' | 'threshold' | 'when'>
export type RuleDomain = readonly number[] | { min: number; max: number }
export type RuleDomains = Readonly<Record<string, RuleDomain>>
export const businessMetrics = ['spent', 'surplus', 'over', 'pending', 'completed']

export function comparisonFields(when: string) {
  const match = /^([a-zA-Z]\w*)\s*(>=|<=|==|>|<)\s*(-?(?:\d+(?:\.\d*)?|\.\d+))$/.exec(when.trim())
  if (match) return { metric: match[1], op: match[2] as Comparison['op'], threshold: Number(match[3]) }
}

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

export const glowColors = {
  red: 0xff182a,
  amber: 0xffa126,
  warm: 0xffd3a0,
  mint: 0x8bffcf,
  blue: 0x68baff,
} as const

export function objectPose(
  app: { rule: ObjectRule; click: string } | undefined,
  turn: number,
  triggered: boolean,
) {
  const click = app?.click ?? 'turn'
  const on = (key: 'glow' | 'lift' | 'tilt') =>
    (triggered && !!app?.rule.actions.includes(key)) !== (click === key && turn % 2 === 1)
  return {
    lift: (on('lift') ? 0.105 : 0) + (on('tilt') ? 0.028 : 0),
    yaw:
      (click === 'turn' ? (turn * Math.PI) / 4 : 0) +
      (triggered && app?.rule.actions.includes('spin') ? Math.PI / 2 : 0),
    tilt: on('tilt') ? -0.24 : 0,
    glow: app && on('glow') ? app.rule.color : null,
  }
}
