import { z } from 'zod'
import { extensionId } from '../../src/plugins/registry'
import type { ModelExtension } from '../../src/plugins/types'
import { businessMetrics, checkComparison, verifyRule } from '../../src/composer/behavior'
export { verifyRule, ruleActive, expected, ruleValues } from '../../src/composer/behavior'
import { materials } from '../material-matsynth/kernel'

const label = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^[^\x00-\x1f\x7f]+$/)
    .refine((s) => !!s.trim())
const unique = (values: readonly unknown[]) => new Set(values).size === values.length
const metric = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,30}$/)
  .refine((name) => !Object.hasOwn(Object.prototype, name))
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
// Refinements carry the current data only, never the packed mesh, prior
// requests, receipts, endpoint or ledger. A missing key means keep it.
const current = forgeProposal
  .extend({
    parts: z.array(binding.shape.part).min(1).max(24).refine(unique),
  })
  .superRefine((value, ctx) => {
    try {
      checkBindings(value.materials, value.parts)
      verifyRule(value.rule)
    } catch (error) {
      ctx.addIssue({ code: 'custom', message: String(error) })
    }
  })
export type RefineContext = z.infer<typeof current>
const patch = forgeProposal
  .partial()
  .extend({
    materials: z
      .array(binding.partial().required({ part: true }))
      .min(1)
      .max(24)
      .refine((xs) => unique(xs.map((x) => x.part)), '部件名重复')
      .optional(),
    rule: rule.partial().optional(),
  })
  .refine((p) => Object.keys(p).length > 0, '未返回雕琢内容')

export function refineProposal(base: RefineContext, raw: unknown): ForgeProposal {
  const { parts: _, ...original } = base
  const change = patch.parse(raw)
  const byPart = new Map(original.materials.map((m) => [m.part, m]))
  for (const row of change.materials ?? [])
    byPart.set(row.part, binding.parse({ ...byPart.get(row.part), ...row }))
  const next = forgeProposal.parse({
    ...original,
    ...change,
    materials: [...byPart.values()],
    rule: { ...original.rule, ...change.rule },
  })
  if (JSON.stringify(next) === JSON.stringify(original))
    throw Error('雕琢没有改变作品，请仅返回要改的字段。')
  return next
}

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
export type ForgeFacts = Readonly<Record<string, number>>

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
export const limit = { attempts: 3, output: 4096, total: 32_768 } as const
export const ruleChecks = z
  .array(
    z.strictObject({
      value: z.number(),
      expected: z.boolean(),
      observed: z.boolean(),
    }),
  )
  .min(3)
  .max(8)
const resultOf = <T extends z.ZodRawShape>(details: T) =>
  z.union([
    z.strictObject({ status: z.literal('passed'), ...details }),
    z.strictObject({ status: z.enum(['pending', 'failed']) }),
  ])
const verification = z.strictObject({
  geometry: resultOf({
    strict: z.literal(true),
    watertight: z.literal(true),
    parts: z.int().positive(),
  }),
  rule: resultOf({
    when: rule.shape.when,
    checks: ruleChecks,
    intent: z.enum(['passed', 'repaired', 'manual']),
  }),
  materials: resultOf({
    recipes: z.array(binding.shape.matter).min(1).max(24),
    emitters: z.array(binding.shape.part).max(24),
  }),
  interaction: resultOf({ click: forgeProposal.shape.click, actions: rule.shape.actions }),
})
export type Verification = z.infer<typeof verification>

export function finishEvidence(materials: ForgeProposal['materials']) {
  return {
    status: 'passed' as const,
    recipes: [...new Set(materials.map((b) => b.matter))],
    emitters: materials.filter((b) => b.emitter).map((b) => b.part),
  }
}
export const receiptSchema = z
  .strictObject({
    // Older offline works and the immutable Apple recording predate these fields.
    mode: z.enum(['generate', 'refine']).optional(),
    verification: verification.optional(),
    prompt: label(500),
    provider: extensionId,
    model: label(120),
    attempts: z.array(attemptSchema).min(1).max(limit.attempts),
    elapsedMs: duration,
  })
  .refine((r) => r.attempts.slice(0, -1).every((a) => !!a.error), '通过后不应再请求模型')
export type ForgeReceipt = z.infer<typeof receiptSchema>
// World Compiler owns its own bill. A compiled object has no model attempt
// (and in particular a hand-authored world has never called a model).
const worldReceipt = z.strictObject({
  mode: z.literal('world'),
  provider: z.literal('world-ir'),
  attempts: z.tuple([]),
})
export const applicationSchema = forgeProposal
  .omit({ source: true })
  .extend({
    receipt: z.union([receiptSchema, worldReceipt]),
    glb: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .superRefine((app, ctx) => {
    if (app.receipt.mode !== 'world' && app.receipt.attempts.at(-1)?.stage !== 'verified')
      ctx.addIssue({ code: 'custom', message: '缺少通过验证的回执' })
    try {
      if (app.receipt.mode === 'world' && !businessMetrics.includes(app.rule.metric))
        checkComparison(app.rule)
      else verifyRule(app.rule)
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

const request = z.strictObject({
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
export const generateRequest = z.union([
  request.extend({ mode: z.literal('generate').default('generate') }),
  request.extend({ mode: z.literal('refine'), current }),
])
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
