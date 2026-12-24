import { z } from 'zod'
import { chineseNumber } from './spoken'
import {
  StackSession,
  parseStackSpec,
  stackPlanSchema,
  type StackPlan,
  type StackSpec,
} from '../spatial/stacks'

const int = z.number().int()
export const stackSlotsSchema = z.strictObject({
  scope: z.enum(['本地模拟', '外部操作']),
  site: z.enum(['船舶', '露天场地', '列车', '未知']),
  columns: int,
  tiers: int,
  cellLimitT: int,
  balanceT: int,
  order: z.enum(['先取在上', '不限', '未知']),
  heavyBelow: z.enum(['重在下', '不限', '未知']),
})
export type StackSlots = z.infer<typeof stackSlotsSchema>
export const stackReceiptSchema = z.strictObject({
  available: z.literal(true),
  stack: stackSlotsSchema,
  usage: z
    .strictObject({ input: int.nonnegative(), output: int.nonnegative(), cached: int.nonnegative() })
    .refine((s) => s.cached <= s.input),
})
export type StackReceipt = z.infer<typeof stackReceiptSchema>
export type StackDecision =
  | { decision: 'reject'; reason: string }
  | { decision: 'clarify'; reason: string; fields?: StackPlan }
  | { decision: 'apply'; plan: StackPlan; warnings: string[] }

/** Numeric orthography only. The model assigns quantities to concepts. */
export function prepareStackPrompt(input: string) {
  const text = z.string().trim().min(1).max(500).parse(input).normalize('NFKC').replace(/\s+/gu, ' ')
  if (/[\x00-\x1f\x7f]/u.test(text)) throw Error('需求包含无效控制字符')
  return text.replace(/[一二两三四五六七八九十零]+(?=\s*(?:个|格|层|吨|列|垛|位|组|箱))/gu, (n) => {
    try {
      return String(chineseNumber(n))
    } catch {
      return n
    }
  })
}

export function readStackPolicy(prompt: string, raw: unknown): StackDecision {
  const s = stackSlotsSchema.parse(raw)
  const source = prepareStackPrompt(prompt)
  if (s.scope === '外部操作')
    return { decision: 'reject', reason: '这里只能本地试排，不会操作设备或发送消息。' }
  const fieldNames = {
    site: '场地',
    columns: '每排格数',
    tiers: '最高层数',
    cellLimitT: '每垛限重',
    balanceT: '重量差上限',
    order: '取用顺序',
    heavyBelow: '上下层轻重',
  } as const
  const missing: string[] = []
  for (const key of Object.keys(fieldNames) as (keyof typeof fieldNames)[]) {
    if (s[key] === '未知' || (typeof s[key] === 'number' && s[key] < (key === 'balanceT' ? 0 : 1)))
      missing.push(fieldNames[key])
  }
  if (missing.length || s.site === '未知')
    return { decision: 'clarify', reason: '请补充或核对' + missing.join('、') + '。' }
  // Preserve complete but out-of-range input for local correction. Do not
  // manufacture a value for unknown fields or make a rejected request editable.
  const fields: StackPlan = {
    kind: 'stack',
    site: ({ 船舶: 'vessel', 列车: 'rail', 露天场地: 'yard' } as const)[s.site],
    columns: s.columns,
    tiers: s.tiers,
    cellLimitT: s.cellLimitT,
    balanceT: s.balanceT,
    order: s.order === '先取在上',
    heavyBelow: s.heavyBelow === '重在下',
  }
  const plan = stackPlanSchema.safeParse(fields)
  if (!plan.success)
    return {
      decision: 'clarify',
      reason: '此版本支持每排 2–5 格、1–3 层、每垛 8–60 吨、两排相差 0–20 吨。请按整数核对。',
      fields,
    }
  const numbers = new Set(Array.from(source.matchAll(/-?\d+(?:\.\d+)?/g), (m) => Number(m[0])))
  const warnings: string[] = []
  for (const key of ['columns', 'tiers', 'cellLimitT', 'balanceT'] as const)
    if (!numbers.has(s[key]))
      warnings.push('原文未直接出现' + fieldNames[key] + '的数值 ' + s[key] + '，请确认。')
  return { decision: 'apply', plan: plan.data, warnings }
}

/** Bind the existing inventory by identity, retaining the same row, column and tier
 * where possible. Never silently drop items when a new plan has fewer slots. */
export function bindStackPolicy(current: StackSpec, next: StackPlan) {
  const prior = parseStackSpec(current),
    plan = stackPlanSchema.parse(next)
  const slots: string[][] = Array.from({ length: 2 * plan.columns }, () => [])
  const returned: string[] = []
  prior.slots.forEach((stack, idx) => {
    const col = idx % prior.plan.columns
    if (col >= plan.columns) {
      returned.push(...stack)
      return
    }
    const to = (idx >= prior.plan.columns ? plan.columns : 0) + col
    slots[to] = stack.slice(0, plan.tiers)
    returned.push(...stack.slice(plan.tiers))
  })
  const app = new StackSession({ ...prior, plan, slots })
  return { app, returned }
}
