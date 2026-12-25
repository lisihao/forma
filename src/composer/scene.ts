import { checkFormulaUnits } from './named-formula'
import { distanceFormula } from './measure'
import { z } from 'zod'
import { openScript, type SceneScript } from '../spatial/script'
import { batchArticleVersion, type BatchMacro } from '../spatial/batch'
import { type Workspace } from '../spatial/workspace'
import { compileExpression } from '../engine/expression'
import { type Tool } from '../spatial/program'
import { type Pose } from '../spatial/footprint'

const text = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .regex(/^[^\x00-\x1f\x7f<>]+$/)
const value = z.number().min(-1e9).max(1e9)
export const appearance = z.enum(['tower', 'vessel', 'stack', 'grove', 'exhibit'])
const item = z.strictObject({
  name: text(48),
  amount: value,
  unit: text(12).optional(),
  style: appearance.optional(),
  color: z.number().int().min(0).max(0xffffff).optional(),
})
const threshold = z.strictObject({ op: z.enum(['>', '>=', '<', '<=']), value })
export const blueprintSchema = z.strictObject({
  title: text(64),
  style: appearance,
  layout: z.enum(['row', 'arc', 'grid']),
  metric: text(40),
  unit: z
    .string()
    .trim()
    .max(12)
    .regex(/^[^\x00-\x1f\x7f<>]*$/),
  items: z.array(item).min(1).max(8),
  readout: text(48),
  formula: z
    .string()
    .trim()
    .min(1)
    .max(256)
    .regex(/^[a-zA-Z0-9_+*/().,\s-]+$/),
  mode: z.enum(['measure', 'tally', 'pick']).optional(),
  countSelected: z.boolean().optional(),
  summaryLimit: value.optional(),
  alert: threshold.optional(),
  link: z
    .strictObject({
      from: text(48),
      to: text(48),
      metric: z.enum(['straight', 'grid']),
      alert: threshold.optional(),
      block: threshold.optional(),
    })
    .optional(),
  guard: threshold.extend({ basis: z.enum(['item', 'sum']) }).optional(),
  memory: z.number().int().min(0).max(6).optional(),
  preventOverlap: z.boolean().optional(),
  step: z.number().positive().max(1e9).optional(),
})
export type Blueprint = z.infer<typeof blueprintSchema>
export type LayoutStyle = Blueprint['layout']
export type Appearance = z.infer<typeof appearance>
export const slot = (i: number) => String.fromCharCode(97 + i)
export const palette = [0x35687b, 0xc27845, 0x437462, 0x927658, 0x51628b, 0x876052, 0x589089, 0x875a73]
export const isAlert = (a: number, limit?: Blueprint['alert']) =>
  !limit
    ? false
    : limit.op === '>'
      ? a > limit.value
      : limit.op === '<'
        ? a < limit.value
        : limit.op === '>='
          ? a >= limit.value
          : a <= limit.value

export function locations(count: number, layout: LayoutStyle): Pose[] {
  if (!Number.isInteger(count) || count < 1 || count > 8) throw Error('物件数量应在 1 到 8 之间')
  const cols = Math.ceil(Math.sqrt(count)),
    rows = Math.ceil(count / cols)
  return Array.from({ length: count }, (_, i) => {
    const offset = i - (count - 1) / 2
    return layout === 'grid'
      ? {
          x: 9 + ((i % cols) - (Math.min(cols, count - Math.floor(i / cols) * cols) - 1) / 2) * 2.02,
          z: 6 + (Math.floor(i / cols) - (rows - 1) / 2) * 2.16,
          yaw: 0,
        }
      : {
          x: 9 + offset * 1.93,
          z: 6 + (layout === 'arc' ? Math.min(2.1, Math.abs(offset) * 0.77) - 0.58 : 0),
          yaw: layout === 'arc' ? -offset * 0.064 : 0,
        }
  })
}

/** The geometry and labels may change; values, guards and action bindings stay in
 * the same public Workspace as a hand-written application. */
export function compileBlueprint(input: unknown, poses?: Readonly<Record<string, Pose>>): SceneScript {
  const plan = blueprintSchema.parse(input)
  // Verify mixed units before lowering a checked expression to numeric tool slots.
  const typed = checkFormulaUnits(plan)
  if (plan.summaryLimit !== undefined && (plan.guard || plan.alert))
    throw Error('预算提醒不能同时充当硬限制或单项标记')
  const n = plan.items.length
  if (new Set(plan.items.map((i) => i.name)).size !== n) throw Error('请给每件物品不同的名称')
  const aliases = plan.items.map((_, i) => slot(i))
  const formula = compileExpression(plan.formula, Object.fromEntries(aliases.map((k) => [k, {}])))
  if (!formula.names.length || formula.names.some((k) => !aliases.includes(k)))
    throw Error('读数必须引用现有物件，用 a、b、c 依次表示')
  if (plan.mode === 'tally' && plan.items.some((i) => !Number.isSafeInteger(i.amount)))
    throw Error('计数器的初始值必须为整数')
  if (plan.mode === 'tally' && plan.step !== undefined && !Number.isSafeInteger(plan.step))
    throw Error('计数器步长须为整数')
  const poses0 = locations(n, plan.layout),
    sum = aliases.join('+')
  const pick = plan.mode === 'pick'
  if (plan.countSelected && (!pick || plan.items.some((i) => i.amount !== 1) || plan.formula !== sum))
    throw Error('按件选择时，每件物品只能贡献一件')
  const refs: NonNullable<SceneScript['definition']['references']> = {}
  const init = plan.items.map((i, j) => {
    const key = slot(j)
    refs[key] = { key, field: 'amount' }
    if (pick) refs['use' + key] = { key, field: 'chosen' }
    return {
      key,
      name: i.name,
      fields: { amount: i.amount, ...(pick ? { chosen: 0 } : {}) },
      appearance: {
        shape: i.style ?? plan.style,
        heightField: 'amount',
        color: i.color ?? palette[j],
        alertColor: 0xbe4b33,
        ...(pick ? { activeField: 'chosen', activeColor: 0x187749 } : {}),
        labelField: 'amount',
        labelUnit: i.unit ?? plan.unit,
      },
      parts: [
        {
          role: 'frame' as const,
          x: 0,
          y: 0.12,
          z: 0,
          w: 1.44,
          h: 0.24,
          d: 1.44,
          r: 0.055,
          color: i.color ?? palette[j],
        },
      ],
    }
  })
  const script: SceneScript = {
    version: 1,
    definition: {
      space: plan.title,
      room: { w: 18, d: 12, obstacles: [], clearance: 0, route: [] },
      uncertainty: 0,
      budgetFen: 0,
      catalogue: init,
      measurements: {
        amount: {
          unit: typed ? 'scalar' : 'quantity',
          min: plan.countSelected ? 1 : -1e9,
          max: plan.countSelected ? 1 : 1e9,
          integer: plan.mode === 'tally',
        },
        ...(pick ? { chosen: { unit: 'scalar', min: 0, max: 1, integer: true } } : {}),
      },
      references: refs,
    },
    changes: init.map(({ key }, i) => ({
      op: 'add',
      key,
      pose: poses?.[plan.items[i].name] ?? poses0[i],
    })),
  }
  const install = (tool: Tool) => script.changes.push({ op: 'install', tool })
  const aggregate = pick
    ? plan.formula.replace(/\b[a-h]\b/g, (k) => '(' + k + '*use' + k + ')')
    : plan.formula
  const observed = { event: 'change', limit: 1, anchor: 'wall', when: '1' } as const
  install({
    ...observed,
    action: 'show',
    title: plan.readout,
    value: aggregate,
    unit: typed ? '' : 'quantity',
  })
  if (pick)
    install({
      event: 'click',
      action: 'set',
      targetField: 'chosen',
      title: '点选切换',
      when: '1',
      value: '1-chosen',
      unit: '',
      limit: 1,
      anchor: 'object',
    })
  else if (plan.mode === 'tally')
    install({
      event: 'click',
      action: 'set',
      targetField: 'amount',
      title: '点击计数',
      when: '1',
      value: 'amount+' + (plan.step ?? 1),
      unit: typed ? '' : 'quantity',
      limit: 1,
      anchor: 'object',
    })
  if (typed)
    for (const [i, item] of plan.items.entries()) {
      if (!item.unit || !/^(?:人|人次|人数|份|件|台|套|辆|枚|组|本|个|名|张)$/.test(item.unit)) continue
      if (!Number.isSafeInteger(item.amount) || item.amount < 0) throw Error('计件输入必须为非负整数')
      const name = slot(i)
      install({
        ...observed,
        action: 'deny',
        title: '数量范围',
        reason: item.name + '必须是非负整数',
        when: 'abs(' + name + ')-floor(' + name + ') != 0',
        value: '0',
        unit: '',
      })
    }
  if (plan.link) {
    const { from, to, metric, block } = plan.link
    const a = plan.items.findIndex((i) => i.name === from),
      b = plan.items.findIndex((i) => i.name === to)
    if (a < 0 || b < 0 || a === b) throw Error('测距需要两个不同且存在的物件')
    for (const [s, idx] of [
      ['A', a],
      ['B', b],
    ] as const)
      for (const dim of ['x', 'z'] as const) refs[dim + s] = { key: slot(idx), field: dim }
    const distance = distanceFormula(metric)
    install({
      ...observed,
      action: 'show',
      title: from + ' ↔ ' + to,
      value: distance,
      unit: 'cm',
      anchor: 'floor',
    })
    if (block)
      install({
        ...observed,
        action: 'deny',
        event: 'move',
        title: '保持距离',
        reason: '不允许中心间距 ' + block.op + ' ' + block.value + ' 厘米',
        when: '(' + distance + ') ' + block.op + ' ' + block.value,
        value: '0',
        unit: '',
      })
  }
  if (plan.memory)
    install({
      ...observed,
      action: 'remember',
      title: '可恢复方案',
      unit: '',
      value: '0',
      includeInitial: true,
      when: plan.preventOverlap ? 'clear == 1' : '1',
      limit: plan.memory,
    })
  if (plan.preventOverlap)
    install({
      ...observed,
      action: 'deny',
      event: 'move',
      title: '保持间距',
      reason: '物件不能重叠，请放到空处',
      when: 'clear == 0',
      unit: '',
      value: '0',
    })
  if (plan.guard) {
    const g = plan.guard,
      basis = g.basis === 'sum' ? (pick ? aliases.map((k) => k + '*use' + k).join('+') : sum) : 'amount'
    const description =
      (g.basis === 'sum' ? (pick ? '已选合计' : '合计') : '单项') +
      ' ' +
      g.op +
      ' ' +
      g.value +
      plan.unit
    if (
      (g.basis === 'sum' && isAlert(pick ? 0 : plan.items.reduce((a, b) => a + b.amount, 0), g)) ||
      (g.basis === 'item' && plan.items.some((i) => isAlert(i.amount, g)))
    )
      throw Error('初始数据违反限制 · ' + description)
    install({
      ...observed,
      action: 'deny',
      title: '数值限制',
      reason: '不允许' + description,
      when: '(' + basis + ') ' + g.op + ' ' + g.value,
      unit: '',
      value: '0',
    })
  }
  // Compile, bind, and evaluate against the proposed initial state now.
  const w = openScript(script)
  if (plan.preventOverlap && !w.project().clear) throw Error('初始布局发生重叠')
  return script
}

/** A distinct object binding per slot protects the preview from a stale layout.
 * Selecting "undo" after adoption rolls back all positions at once. */
export function arrangement(w: Workspace, layout: LayoutStyle) {
  const objects = w.state.layout.objects,
    poses = locations(objects.length, layout)
  const roles: BatchMacro['roles'] = {},
    bindings: Record<string, string> = {}
  const commands: BatchMacro['commands'] = objects.map((o, i) => {
    const role = slot(i)
    bindings[role] = o.id
    roles[role] = {
      key: o.key,
      articleVersion: batchArticleVersion(w.kernel.item(o.key)),
      allow: ['move'],
    }
    return { op: 'move', role, pose: poses[i] }
  })
  const macro: BatchMacro = { format: 'forma.batch/1', roles, commands }
  return { macro, bindings }
}

export function parseBlueprint(input: unknown) {
  const plan = blueprintSchema.parse(input)
  compileBlueprint(plan)
  return plan
}

export function describeBlueprint() {
  return {
    version: 1,
    format: 'forma.blueprint/1',
    schema: z.toJSONSchema(blueprintSchema),
    variables:
      'a through h map to items by order. Either share a unit or provide explicit item units and a dimension-checked formula. Only bounded arithmetic. No IO.',
    interaction:
      'measure edits a value, tally changes an integer, pick toggles contributions. alert marks an item, summaryLimit reports over-budget without rejecting a selection, guard rejects the change. memory keeps up to six states.',
  }
}
