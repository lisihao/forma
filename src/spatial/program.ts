import { z } from 'zod'
import { compileExpression, type Dimension, type Units } from '../engine/expression'

export const toolSchema = z.strictObject({
  title: z
    .string()
    .trim()
    .min(1)
    .max(48)
    .regex(/^[^\x00-\x1f\x7f]+$/),
  event: z.enum(['move', 'drop', 'basket', 'change', 'click', 'tick']),
  when: z.string().trim().min(1).max(256),
  action: z.enum(['remember', 'show', 'propose', 'deny', 'set', 'state']),
  value: z.string().trim().min(1).max(256),
  unit: z
    .string()
    .max(12)
    .regex(/^[^\x00-\x1f\x7f]*$/),
  limit: z.number().int().min(1).max(6),
  anchor: z.enum(['wall', 'object', 'floor']),
  includeInitial: z.boolean().optional(),
  distinctBy: z.enum(['layout', 'positions']).optional(),
  capture: z.enum(['layout', 'placement']).optional(),
  targetField: z
    .string()
    .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,30}$/)
    .optional(),
  targetState: z
    .string()
    .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,30}$/)
    .optional(),
  intervalSec: z.number().min(0.1).max(3600).optional(),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .regex(/^[^\x00-\x1f\x7f]+$/)
    .optional(),
  scope: z.strictObject({ key: z.string().min(1).max(4096) }).optional(),
})
export type Tool = z.infer<typeof toolSchema>
export type Facts = Readonly<Record<string, number>>
const length = { length: 1 },
  money = { money: 1 },
  count = { count: 1 }
export const units: Units = {
  clear: {},
  margin: length,
  width: length,
  depth: length,
  price: money,
  budget: money,
  total: money,
  count,
  items: count,
  x: length,
  z: length,
}
function dimension(unit: string): Dimension {
  switch (unit) {
    case 'cm':
    case '厘米':
    case 'm':
    case '米':
      return length
    case '元':
    case 'CNY':
      return money
    case '件':
      return count
    case '平方米':
    case 'm²':
    case 'cm²':
      return { length: 2 }
    case '':
    case '%':
      return {}
    default:
      throw Error('这个单位需要在应用的字段声明中定义')
  }
}
function same(a: Dimension, b: Dimension) {
  return [...Object.keys(a), ...Object.keys(b)].every((k) => a[k] === b[k])
}
/** The host supplies numeric measurements. A model can only propose a bounded
 * event, predicate, reducer and spatial projection. No script or I/O facility. */
export function compileTool(input: unknown, custom: Units = {}) {
  const draft = toolSchema.safeParse(input)
  if (!draft.success)
    throw Error('工具缺少必要字段或超出限制 · ' + draft.error.issues[0].path.join('.'))
  const t = draft.data
  if (t.action === 'deny' && (!t.reason || t.value !== '0' || t.unit !== '' || t.limit !== 1))
    throw Error('拒绝规则需要原因，且 value 为 0、unit 为空、limit 为 1')
  if (t.action !== 'deny' && t.reason !== undefined) throw Error('只有拒绝规则可以指定原因')
  if (t.scope !== undefined && t.action !== 'deny' && t.action !== 'set' && t.event !== 'click')
    throw Error('只有拒绝规则或点击/写入动作可以指定作用对象')
  if (t.action === 'set' && (!t.targetField || t.limit !== 1))
    throw Error('字段写入动作需要指定 targetField 且 limit 为 1')
  if (t.action !== 'set' && t.targetField !== undefined)
    throw Error('只有字段写入动作可以指定 targetField')
  if (t.action === 'state' && (!t.targetState || t.limit !== 1))
    throw Error('状态写入动作需要指定 targetState 且 limit 为 1')
  if (t.action !== 'state' && t.targetState !== undefined)
    throw Error('只有状态写入动作可以指定 targetState')
  if (t.intervalSec !== undefined && t.event !== 'tick')
    throw Error('只有定时触发工具可以指定 intervalSec')
  const vars = { ...units, ...custom }
  for (const key of Object.keys(custom)) {
    if (
      Object.hasOwn(units, key) ||
      key === 'previous' ||
      !/^[a-zA-Z][a-zA-Z0-9_]{0,30}$/.test(key) ||
      Object.hasOwn(Object.prototype, key)
    )
      throw Error('字段名冲突或无效')
  }
  if (
    (t.includeInitial !== undefined || t.distinctBy !== undefined || t.capture !== undefined) &&
    t.action !== 'remember'
  )
    throw Error('只有记忆工具可以指定初始记录与去重方式')
  if (t.capture === 'placement' && (t.value !== '0' || t.unit !== ''))
    throw Error('仅记录摆位时不能附带依赖测量的读数')
  if (t.action === 'propose' && (t.limit !== 1 || t.unit !== 'cm'))
    throw Error('位置建议需要一个以 cm 为单位的余量')
  if (t.action === 'show' && t.limit !== 1) throw Error('每个显示工具只维护一个读数')
  // For domain extensions, a custom dimension can name its base unit.
  const resultUnit =
    t.unit && Object.values(custom).some((u) => same(u, { [t.unit]: 1 }))
      ? { [t.unit]: 1 }
      : dimension(t.unit)
  const names = { ...vars, previous: resultUnit }
  const condition = compileExpression(t.when, names)
  if (
    (t.when.match(/>=|<=|!=|==|<|>/g) ?? []).length > 1 ||
    (condition.dimension && !same(condition.dimension, {}))
  )
    throw Error('条件必须是单一的真假判断')
  const formula = compileExpression(t.value, names)
  if (t.action === 'remember' && !formula.names.length && (t.value !== '0' || t.unit !== ''))
    throw Error('不需要随布局保存读数时，请将 value 设为 0、unit 设为空字符串')
  if (
    t.action === 'remember' &&
    formula.names.some((k) => ['previous', 'budget', 'total', 'count', 'clear', 'margin'].includes(k))
  )
    throw Error('保存的读数不能依赖购物篮、可变通道或其他历史')
  if (t.action === 'show' && formula.names.length === 0) throw Error('读数必须引用至少一个现场变量')
  if (formula.dimension && !same(formula.dimension, resultUnit)) throw Error('结果单位和公式量纲不一致')
  if (t.action !== 'show' && [...formula.names, ...condition.names].includes('previous'))
    throw Error('只有读数工具可以引用上一次读数')
  const evaluate = (facts: Facts, previous = 0) => {
    const env = { ...facts, previous }
    const match = condition.evaluate(env)
    if (match !== 0 && match !== 1) throw Error('条件必须得到 0 或 1')
    if (!match) return undefined
    const n = formula.evaluate(env)
    if (Math.abs(n) > 1e12) throw Error('读数超出范围')
    if (t.action === 'propose' && (n < 0 || n > 1000)) throw Error('额外余量应在 0 到 1000 cm 内')
    return n
  }
  if (!condition.names.length && ![0, 1].includes(condition.evaluate({})))
    throw Error('条件必须得到 0 或 1')
  if (!formula.names.length) {
    const n = formula.evaluate({})
    if (t.action === 'propose' && (n < 0 || n > 1000)) throw Error('额外余量应在 0 到 1000 cm 内')
  }
  return {
    definition: t,
    evaluate,
    stateful: [...condition.names, ...formula.names].includes('previous'),
    metric: t.action === 'remember' && formula.names.length ? formula : undefined,
  }
}
export function parseTool(input: unknown, custom: Units = {}): Tool {
  return compileTool(input, custom).definition
}
