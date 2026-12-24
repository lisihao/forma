import { z } from 'zod'
import { blueprintSchema, compileBlueprint, isAlert, type Blueprint } from './scene'
import { compileLanes, type LanePlan } from './lanes'
import { compileFormulaSlot, extractFormulaSlot, formulaSlotSchema } from './formula-slot'
import { chineseNumber, quantityText } from './spoken'
import { compileWorld, type WorldPlan } from './world-plan'
import { openScript, type SceneScript } from '../spatial/script'
import { solveExperiment, verifyExperiment } from '../modeling/experiment-plan'
import type { ExperimentIntent } from '../modeling/experiment-intent'

export type PendingConfirmation = {
  field: string
  value: unknown
  reason: string
}

const safetyBlocked =
  /(下单|扣款|付款|支付|转账|联系客户|发邮件|发短信|自动采购|交易接口|银行账户|私钥|实时(?:股价|行情|天气|市值|库存)|爬取|https?:\/\/|删除文件|授权登录|<script|执行代码|运行代码|javascript:|药物剂量|医疗诊断)/i

/** Hard security/capability boundary only — never rejects phrasing or sentence templates. */
export function checkSafetyBoundary(request: string) {
  if (
    typeof request !== 'string' ||
    !request.trim() ||
    request.length > 2000 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(request)
  )
    throw Error('请用有效文本说明要构建的应用')
  const s = request.normalize('NFKC').replace(/\s+/g, ' ').trim()
  if (safetyBlocked.test(s))
    throw Error('这里可以模拟本地数据，不能获取实时资料、控制设备或执行外部操作。请给出试算数据。')
  return s
}

/**
 * Lightweight audit of numbers and names against the user's original prompt.
 * Never rejects a valid schema draft over phrasing differences; instead flags
 * unverified numbers or names for explicit user confirmation in preview.
 */
export function auditDraftAgainstPrompt(
  request: string,
  entries: { field: string; name?: string; amount?: number }[],
): PendingConfirmation[] {
  const raw = request.normalize('NFKC')
  const normalized = auditText(raw)
  const present = (s: string, n: number) =>
    (s.match(/-?\d+(?:\.\d+)?/g) ?? []).some((v) => Number(v) === n)
  const pending: PendingConfirmation[] = []

  for (const entry of entries) {
    if (entry.name && !raw.includes(entry.name.normalize('NFKC'))) {
      pending.push({
        field: `${entry.field}.name`,
        value: entry.name,
        reason: `原文未逐字出现名称「${entry.name}」，请确认`,
      })
    }
    if (entry.amount === undefined) continue
    const amount = entry.amount
    const tag = entry.name?.normalize('NFKC')
    const occurrences = tag ? normalized.split(tag).slice(1) : []
    // The same bag of numbers can describe two opposite assignments. Read from
    // the source label up to the next list boundary or named value.
    const local = occurrences.some((s) => {
      const end = entries.reduce((end, e) => {
        if (!e.name || e.name === entry.name) return end
        const at = s.indexOf(e.name.normalize('NFKC'))
        return at >= 0 ? Math.min(at, end) : end
      }, s.length)
      const fragment = s.slice(0, end).split(/[、,;。!?]/u)[0]
      return Number(fragment.match(/-?\d+(?:\.\d+)?/)?.[0]) === amount
    })
    if (!present(normalized, amount) || (occurrences.length && !local)) {
      pending.push({
        field: `${entry.field}.amount`,
        value: entry.amount,
        reason: tag
          ? '无法从原文核实「' + entry.name + '」对应的数值 ' + amount
          : '未核实数值 ' + amount + '，请确认是否为预期值',
      })
    }
  }
  return pending
}

function auditText(s: string) {
  return quantityText(s)
    .replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, '')
    .replace(/[零一二两三四五六七八九十]+(?=\s*(?:秒|米|元|倍))/g, (v) => {
      try {
        return String(chineseNumber(v))
      } catch {
        return v
      }
    })
}

function auditWorld(prompt: string, plan: WorldPlan) {
  const pending = auditDraftAgainstPrompt(prompt, [
    ...plan.items.map((item, i) => ({
      field: 'items[' + i + ']',
      name: item.name,
      amount: item.priceYuan || undefined,
    })),
    ...(plan.guideName ? [{ field: 'guideName', name: plan.guideName }] : []),
    ...(['widthM', 'depthM', 'budgetYuan', 'intervalSec'] as const).flatMap((field) =>
      plan[field] ? [{ field, amount: plan[field] }] : [],
    ),
  ])
  const declared = [
    plan.budgetYuan,
    plan.widthM,
    plan.depthM,
    plan.intervalSec,
    ...plan.items.map((i) => i.priceYuan),
  ]
  const normalized = auditText(prompt)
  for (const m of normalized.matchAll(/(\d+(?:\.\d+)?)\s*(元|米|秒)/gu)) {
    if (!declared.includes(Number(m[1])))
      pending.push({
        field: 'source',
        value: m[0],
        reason: '原文的「' + m[0] + '」没有对应到草案，请核对是否漏项',
      })
  }
  const zones = { left: '左侧', right: '右侧', center: '居中', front: '前方', back: '后方' }
  const zoneClues = {
    left: /左/,
    right: /右/,
    center: /中间|正中|中央|居中|中心/,
    front: /前/,
    back: /后/,
  }
  plan.items.forEach((item, i) => {
    if (item.zone !== 'auto' && !zoneClues[item.zone].test(normalized))
      pending.push({
        field: 'items[' + i + '].zone',
        value: item.zone,
        reason: '「' + item.name + '」的摆放由模型推断为' + zones[item.zone],
      })
  })
  // Text alone cannot prove a policy is the intended one. Expose the actual
  // executable choices, even if all names and numbers matched the request.
  const policy = { none: '不设预算拦截或提醒', deny: '超额时拒绝加入购物篮', warn: '超额时仅提醒' }[
    plan.policy
  ]
  const behavior = [
    policy,
    plan.click === 'toggle' ? '点击切换选中' : '点击只查看',
    plan.intervalSec ? '每 ' + plan.intervalSec + ' 秒检查通道' : '关闭定时巡检',
  ]
  pending.push({
    field: 'behavior',
    value: { policy: plan.policy, click: plan.click, intervalSec: plan.intervalSec },
    reason: behavior.join(' · '),
  })
  return pending
}

const modelSceneSchema = blueprintSchema.omit({ formula: true }).extend({
  kind: z.literal('scene').optional(),
  formula: blueprintSchema.shape.formula.optional(),
  formulaSlot: formulaSlotSchema.optional(),
  aggregation: formulaSlotSchema.shape.aggregation.optional(),
  weights: formulaSlotSchema.shape.weights,
  constant: formulaSlotSchema.shape.constant,
  include: formulaSlotSchema.shape.include,
})

const modelLanesSchema = z.strictObject({
  kind: z.literal('lanes'),
  title: z.string().trim().min(1).max(48),
  lanes: z.array(z.string().trim().min(1).max(46)).min(2).max(4),
  items: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(48),
        lane: z.number().int().min(0).max(3).default(0),
      }),
    )
    .min(1)
    .max(6),
  limit: z
    .strictObject({ lane: z.number().int().min(0).max(3), max: z.number().int().min(0).max(1000) })
    .optional(),
})

const modelScriptSchema = z.strictObject({
  kind: z.literal('script'),
  script: z.unknown(),
})

const modelExperimentSchema = z.strictObject({
  kind: z.literal('experiment'),
  plan: z.strictObject({
    title: z.string().trim().min(1).max(64),
    labels: z.record(z.string().regex(/^[A-Za-z]\w{0,31}$/), z.string().trim().min(1).max(48)),
    plan: z.unknown(),
  }),
})

/** Detect whether `generated` is a complete model-authored application draft. */
export function isModelFirstDraft(generated: unknown): boolean {
  if (!generated || typeof generated !== 'object' || Array.isArray(generated)) return false
  const rec = generated as Record<string, unknown>
  if (
    rec.kind === 'scene' ||
    rec.kind === 'lanes' ||
    rec.kind === 'experiment' ||
    rec.kind === 'script' ||
    rec.kind === 'world'
  )
    return true
  if (rec.version === 1 && typeof rec.definition === 'object' && Array.isArray(rec.changes)) return true
  if ('formulaSlot' in rec || 'aggregation' in rec) return true
  return false
}

export type ModelFirstResult = {
  project:
    | { kind: 'scene'; plan: Blueprint }
    | { kind: 'lanes'; plan: LanePlan }
    | { kind: 'experiment'; plan: ExperimentIntent }
    | { kind: 'script'; plan: { title: string }; script: SceneScript }
  corrections: string[]
  checks: number
  assumptions: string[]
  pendingConfirm: PendingConfirmation[]
}

/**
 * Model-first authoring gatekeeper (Fable audit #1 & #2):
 * 1. The model directly declares the application kind & full structure (no regex modeFor override).
 * 2. Structured formula slots are compiled deterministically by the framework.
 * 3. Schema validation + dry-run compilation/execution verify feasibility.
 * 4. Regex only audits numbers & names, flagging discrepancies in `pendingConfirm`.
 */
export function authorModelFirst(request: string, generated: unknown): ModelFirstResult {
  const prompt = checkSafetyBoundary(request)
  if (!generated || typeof generated !== 'object' || Array.isArray(generated))
    throw Error('模型草案必须是结构化对象')
  const rec = generated as Record<string, unknown>

  if (rec.kind === 'world') {
    const { plan, script, assumptions } = compileWorld(rec)
    const w = openScript(script)
    return {
      project: { kind: 'script', plan: { title: plan.title }, script },
      corrections: [],
      checks: w.state.layout.objects.length + w.state.tools.length + 1,
      assumptions,
      pendingConfirm: auditWorld(prompt, plan),
    }
  }

  // A full SceneScript can also arrive from a developer or an agent.
  if (
    rec.kind === 'script' ||
    (rec.version === 1 && typeof rec.definition === 'object' && Array.isArray(rec.changes))
  ) {
    const rawScript = rec.kind === 'script' ? modelScriptSchema.parse(rec).script : rec
    const workspace = openScript(rawScript)
    const script = rawScript as SceneScript
    const entries = script.definition.catalogue.map((a, i) => ({
      field: `definition.catalogue[${i}]`,
      name: a.name,
      amount: a.priceFen !== undefined ? a.priceFen / 100 : undefined,
    }))
    const pendingConfirm = auditDraftAgainstPrompt(prompt, entries)
    return {
      project: { kind: 'script', plan: { title: script.definition.space }, script },
      corrections: [],
      checks: workspace.state.layout.objects.length + workspace.state.tools.length + 1,
      assumptions: ['草案已通过 SceneScript schema 校验与试算，等待预览确认。'],
      pendingConfirm,
    }
  }

  if (rec.kind === 'lanes') {
    const parsed = modelLanesSchema.parse(rec)
    const plan: LanePlan = {
      title: parsed.title,
      lanes: parsed.lanes,
      items: parsed.items,
      ...(parsed.limit ? { limit: parsed.limit } : {}),
    }
    compileLanes(plan)
    const pendingConfirm = auditDraftAgainstPrompt(prompt, [
      ...plan.lanes.map((name, i) => ({ field: `lanes[${i}]`, name })),
      ...plan.items.map((item, i) => ({ field: `items[${i}]`, name: item.name })),
      ...(plan.limit ? [{ field: 'limit.max', amount: plan.limit.max }] : []),
    ])
    return {
      project: { kind: 'lanes', plan },
      corrections: [],
      checks: plan.items.length + plan.lanes.length,
      assumptions: ['模型直接声明分区流转应用，已通过 schema 与编译校验。'],
      pendingConfirm,
    }
  }

  if (rec.kind === 'experiment') {
    const parsed = modelExperimentSchema.parse(rec)
    const intent = parsed.plan as ExperimentIntent
    const result = solveExperiment(intent.plan)
    const check = verifyExperiment(intent.plan, result)
    if (!check.ok) throw Error('未能复核求解结果 · ' + check.reason)
    const pendingConfirm = auditDraftAgainstPrompt(
      prompt,
      Object.entries(intent.plan.inputs).map(([k, v]) => ({
        field: `inputs.${k}`,
        name: intent.labels[k],
        amount: v.value,
      })),
    )
    return {
      project: { kind: 'experiment', plan: intent },
      corrections: [],
      checks: result.tested,
      assumptions: ['模型直接声明优化问题，已通过全网格试算与独立复核。'],
      pendingConfirm,
    }
  }

  // Scene (supports structured formulaSlot / aggregation+weights+constant)
  const parsed = modelSceneSchema.parse(rec)
  const slot = extractFormulaSlot(rec)
  if ((slot && parsed.formula) || (parsed.formulaSlot && parsed.aggregation))
    throw Error('草案含有多份计算依据，请只保留一份')
  if (!parsed.aggregation && (parsed.weights || parsed.constant !== undefined || parsed.include))
    throw Error('系数必须和聚合方式一起填写')
  const corrections: string[] = []
  let formula = parsed.formula
  let readout = parsed.readout
  if (slot) {
    const compiled = compileFormulaSlot(slot, parsed.items.length)
    formula = compiled.formula
    if (!readout) readout = compiled.readout
    corrections.push(`由结构化公式槽位编译为 ${formula}`)
  } else if (!formula) {
    const fallback = compileFormulaSlot({ aggregation: 'sum' }, parsed.items.length)
    formula = fallback.formula
    corrections.push(`未提供公式槽位，默认合计 ${formula}`)
  }

  const {
    kind: _k,
    formulaSlot: _fs,
    aggregation: _ag,
    weights: _w,
    constant: _c,
    include: _inc,
    ...rest
  } = parsed
  let plan = blueprintSchema.parse({
    ...rest,
    readout,
    formula,
  })
  // If including every value would immediately violate a hard total, the
  // same quantities can be previewed as optional contributions. This changes
  // interaction semantics and therefore always requires explicit review.
  const guard = plan.guard
  const offerChoice =
    plan.mode === 'measure' &&
    guard?.basis === 'sum' &&
    slot?.aggregation === 'sum' &&
    !slot.constant &&
    !slot.include &&
    !isAlert(0, guard) &&
    isAlert(
      plan.items.reduce((n, item) => n + item.amount, 0),
      guard,
    )
  if (offerChoice) {
    plan = { ...plan, mode: 'pick' }
    corrections.push('全部计入会违反合计限制，建议改为按需点选，初始不选。')
  }
  // Dry-run compile to SceneScript + openScript to guarantee executable validity
  const script = compileBlueprint(plan)
  openScript(script)

  const pendingConfirm = auditDraftAgainstPrompt(prompt, [
    ...plan.items.map((item, i) => ({
      field: `items[${i}]`,
      name: item.name,
      amount: item.amount,
    })),
    ...(plan.summaryLimit !== undefined ? [{ field: 'summaryLimit', amount: plan.summaryLimit }] : []),
    ...(plan.guard ? [{ field: 'guard.value', amount: plan.guard.value }] : []),
    ...(plan.alert ? [{ field: 'alert.value', amount: plan.alert.value }] : []),
  ])

  if (offerChoice)
    pendingConfirm.push({
      field: 'mode',
      value: 'pick',
      reason: '全部初值已超限。请确认按点选项计算，未选项不计入合计。',
    })
  if (plan.guard || plan.alert || plan.summaryLimit !== undefined) {
    const limit = plan.guard ?? plan.alert ?? { op: '>', value: plan.summaryLimit }
    const subject = plan.guard?.basis === 'sum' || plan.summaryLimit !== undefined ? '合计' : '单项'
    pendingConfirm.push({
      field: 'threshold',
      value: limit,
      reason:
        subject +
        ' ' +
        limit.op +
        ' ' +
        limit.value +
        ' 时' +
        (plan.guard ? '拒绝修改' : '仅提醒，不拦截'),
    })
  }
  if (!plan.unit && /\d\s*(?:元|米|秒|升|度|千克|公斤|厘米|分钟|小时|毫升)/.test(prompt))
    pendingConfirm.push({ field: 'unit', value: '', reason: '模型未给出计量单位，请核对读数含义' })
  if (!slot && !parsed.formula)
    pendingConfirm.push({ field: 'formula', value: formula, reason: '没有指定算法，草案暂按合计计算' })
  return {
    project: { kind: 'scene', plan },
    corrections,
    checks: plan.items.length + 1,
    assumptions: ['草案已由框架编译并试算通过，待确认项需用户核对后采用。'],
    pendingConfirm,
  }
}
