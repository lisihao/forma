import { z } from 'zod'
import { extensionId } from '../../src/plugins/registry'
import type { ModelExtension } from '../../src/plugins/types'
import { compileExpression } from '../../src/engine/expression'
import { materials } from '../material-matsynth/kernel'

const label = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^[^\x00-\x1f\x7f]+$/)
    .refine((s) => !!s.trim())
const unique = (values: readonly unknown[]) => new Set(values).size === values.length
const metric = z.enum(['spent', 'surplus', 'over', 'pending', 'completed'])
const actions = z.enum(['lift', 'tilt', 'spin', 'glow'])
const rule = z.strictObject({
  metric,
  op: z.enum(['>', '>=', '<', '<=', '==']),
  threshold: z.number().min(-9999999).max(9999999),
  when: label(128),
  actions: z.array(actions).min(1).max(4).refine(unique, '动作重复'),
  color: z.enum(['amber', 'warm', 'mint', 'blue']),
  message: z
    .string()
    .max(96)
    .regex(/^[^\x00-\x1f\x7f]*$/),
})
const binding = z.strictObject({
  part: z
    .string()
    .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/, '每个部件必须有唯一的英文标识符，不能用中文或省略赋值'),
  matter: z.enum(materials),
  tint: z.enum(['natural', 'brass', 'copper', 'ebony', 'ivory']),
  emitter: z.boolean().optional(),
})
export const forgeProposal = z.strictObject({
  title: label(40),
  source: z
    .string()
    .min(1)
    .max(8000)
    .refine((value) => !!value.trim() && !value.includes('\0')),
  materials: z
    .array(binding)
    .min(1)
    .max(24)
    .refine((xs) => unique(xs.map((x) => x.part)), '部件名重复'),
  rule,
  click: z.enum(['turn', 'lift', 'tilt', 'glow']),
})
export type ForgeProposal = z.infer<typeof forgeProposal>
export const ruleRepair = forgeProposal.pick({ rule: true })
export const geometryRepair = forgeProposal.pick({ source: true, materials: true })
export const finishRepair = forgeProposal.pick({ materials: true })
// Keep only validated intent fields when the model misspells a part name
// or duplicates a row. No geometry is accepted from this partial parse.
const interaction = forgeProposal.extend({ source: z.unknown(), materials: z.unknown() })
export function verifiedInteraction(value: unknown) {
  const result = interaction.safeParse(value)
  if (!result.success) return
  const { title, rule, click } = result.data
  try {
    verifyRule(rule)
    return { title, rule, click }
  } catch {
    return
  }
}
export type ForgeRule = ForgeProposal['rule']
export type ForgeFacts = Readonly<Record<ForgeRule['metric'], number>>

export function checkBindings(bindings: ForgeProposal['materials'], parts: readonly string[]) {
  const missing = parts.filter((p) => !bindings.some((b) => b.part === p))
  const unknown = bindings.filter((b) => !parts.includes(b.part)).map((b) => b.part)
  if (missing.length || unknown.length || parts.length !== bindings.length)
    throw Error(
      'Matsynth 部件必须与导出的实体一一对应。缺少 ' +
        JSON.stringify(missing) +
        '，多出 ' +
        JSON.stringify(unknown),
    )
}

// This independent oracle reads only the declared intent slots. The executable
// condition always comes from the model and goes through the host compiler.
function expected(op: ForgeRule['op'], value: number, boundary: number) {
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
export function verifyRule({ metric, when, op, threshold }: ForgeRule) {
  const tasks = metric === 'pending' || metric === 'completed'
  const scale = tasks ? 1 : 100
  const min = metric === 'surplus' ? -999999900 : 0
  const max = tasks ? 12 : 999999900
  const boundary = Math.round(threshold * scale)
  if (boundary / scale !== threshold || boundary < min || boundary > max)
    throw Error(tasks ? '任务阈值须为 0 到 12 的整数' : '金额或数量阈值超界，最多两位小数')
  const compiled = compileExpression(when, { [metric]: tasks ? { task: 1 } : { amount: 1 } })
  // At 0 and other domain edges use three distinct admissible values.
  const first = Math.min(max - 2, Math.max(min, boundary - 1))
  const checks = [first, first + 1, first + 2].map((n) => {
    const value = n / scale
    const want = expected(op, value, threshold)
    const result = compiled.evaluate({ [metric]: value })
    if (result !== Number(want))
      throw Error(`规则验算失败，${metric}=${value} 时期望 ${Number(want)}，${when} 实得 ${result}`)
    return { value, expected: want, observed: result === 1 }
  })
  if (checks.every((c) => c.observed === checks[0].observed))
    throw Error('规则在指标有效边界上恒真或恒假')
  // Three matching samples alone cannot prove an arbitrary function safe on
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
  return { checks, active: (facts: ForgeFacts) => compiled.evaluate(facts) === 1 }
}

const duration = z.number().nonnegative().max(3_600_000)
export const usageSchema = z
  .strictObject({
    input: z.int().nonnegative(),
    output: z.int().nonnegative(),
    cached: z.int().nonnegative().optional(),
  })
  .refine((u) => u.cached === undefined || u.cached <= u.input, '无效的缓存用量')
export const attemptSchema = z
  .strictObject({
    stage: z.enum(['model', 'draft', 'geometry', 'materials', 'rule', 'preview', 'budget', 'verified']),
    repair: z.enum(['rule', 'geometry', 'materials', 'assembly']).optional(),
    usage: usageSchema.nullable(),
    elapsedMs: duration,
    modelMs: duration,
    compileMs: duration.optional(),
    error: z.string().min(1).max(4096).optional(),
  })
  .refine((x) => (x.stage === 'verified') === !x.error, '尝试结果与诊断矛盾')
export const limit = { attempts: 3, output: 1600, total: 16_000 } as const
export const receiptSchema = z
  .strictObject({
    prompt: label(500),
    provider: extensionId,
    model: label(120),
    attempts: z.array(attemptSchema).min(1).max(limit.attempts),
    elapsedMs: duration,
  })
  .refine((r) => r.attempts.slice(0, -1).every((a) => !!a.error), '通过后不应再请求模型')
export type ForgeReceipt = z.infer<typeof receiptSchema>
export const applicationSchema = forgeProposal
  .omit({ source: true })
  .extend({
    receipt: receiptSchema,
    glb: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .superRefine((app, ctx) => {
    if (app.receipt.attempts.at(-1)?.stage !== 'verified')
      ctx.addIssue({ code: 'custom', message: '缺少通过验证的回执' })
    try {
      verifyRule(app.rule)
    } catch (e) {
      ctx.addIssue({
        code: 'custom',
        message: e instanceof Error ? e.message : '规则无效',
        path: ['rule'],
      })
    }
  })
export type ForgeApp = z.infer<typeof applicationSchema>

const fields = z.strictObject({
  unit: label(12),
  amount: label(12),
  surplus: label(12),
  over: label(12),
  tasks: label(12),
})
export type WorkspaceLabels = z.infer<typeof fields>
// S0 already declares transport and settings. Keep discovery identical on
// the client and server, regardless of the name of the installed provider.
export function endpointModel(model: ModelExtension) {
  return (
    model.mode === 'remote' &&
    ['baseUrl', 'model'].every((key) =>
      model.settings?.some((field) => field.key === key && !field.secret),
    )
  )
}
export function forgeModels(models: readonly ModelExtension[]) {
  return models
    .filter((m) => m.mode !== 'offline')
    .sort((a, b) => Number(endpointModel(b)) - Number(endpointModel(a)))
}

export const generateRequest = z.strictObject({
  provider: extensionId,
  prompt: label(500),
  workspace: fields,
  settings: z
    .record(
      z.string().min(1).max(120),
      z
        .string()
        .max(2048)
        .regex(/^[^\x00-\x1f\x7f]*$/),
    )
    .optional(),
})
export type GenerateRequest = z.infer<typeof generateRequest>

export function validSettings(model: ModelExtension, settings: GenerateRequest['settings']) {
  if (Object.keys(settings ?? {}).some((key) => !model.settings?.some((m) => m.key === key)))
    return false
  if (!endpointModel(model)) return true
  return z
    .object({
      baseUrl: label(512),
      model: label(120),
      apiKey: z
        .string()
        .max(2048)
        .regex(/^[\x20-\x7e]*$/)
        .optional(),
      timeoutMs: z.string().max(6).optional(),
    })
    .safeParse(settings).success
}
