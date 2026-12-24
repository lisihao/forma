import { assertPlainData } from '../modeling/plain-data'
import { choiceSchema, choosePlan, goalOptions, goalRequest } from './goal-choice'
import { describeExperimentRelations } from '../modeling/experiment-plan'
import { z } from 'zod'
import { batchArticleVersion, type BatchMacro } from '../spatial/batch'
import type { Projection } from '../spatial/layout'
import type { Definition, World } from '../spatial/space-contract'
import type { Workspace } from '../spatial/workspace'
import { projectBoundLight } from '../spatial/bound-lights'
import {
  assertExperimentPlan,
  experimentDimension,
  solveExperiment,
  verifyExperiment,
  type ExperimentPlan,
  type ExperimentOracle,
} from '../modeling/experiment-plan'
import {
  checkModelExamples,
  modelExampleSchema,
  modelProgramSchema,
  inspectModelPoint,
  assertModelUnits,
  type ModelProgram,
  type ModelExample,
} from '../modeling/model-proof'
import { induceFormula } from '../modeling/induce'

const symbol = z
  .string()
  .regex(/^[a-zA-Z][A-Za-z0-9_]{0,30}$/)
  .refine(
    (k) =>
      !Object.hasOwn(Object.prototype, k) &&
      !['prototype', 'min', 'max', 'ceil', 'floor', 'round', 'abs', 'hypot'].includes(k),
  )
const label = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .regex(/^[^<>\x00-\x1f\x7f]*$/)
const key = z.string().min(1).max(4096)
const unit = z
  .string()
  .min(1)
  .max(48)
  .refine((v) => {
    try {
      experimentDimension(v)
      return true
    } catch {
      return false
    }
  })
const value = z.number().finite().min(-1e9).max(1e9)
const named = { label }
const control = z.strictObject({ ...named, key, field: symbol, step: z.number().positive().max(1e9) })
const point = z.union([
  z.strictObject({ key, heightM: z.number().min(0).max(24).optional() }),
  z.strictObject({ key, emitter: z.literal(true) }),
])
const input = z.discriminatedUnion('source', [
  z.strictObject({ ...named, source: z.literal('constant'), value, unit }),
  z.strictObject({ ...named, source: z.literal('field'), key, field: symbol }),
  z.strictObject({
    ...named,
    source: z.literal('state'),
    state: symbol,
    step: z.number().positive().max(1e9).optional(),
  }),
  z.strictObject({
    ...named,
    source: z.literal('distance'),
    from: point,
    to: point,
    minM: z.number().min(0).max(100).optional(),
    maxM: z.number().min(0).max(100).optional(),
  }),
  z.strictObject({
    ...named,
    source: z.literal('item'),
    key,
    property: z.enum(['x', 'z', 'width', 'depth', 'height', 'price']),
  }),
  z.strictObject({ ...named, source: z.literal('basket'), property: z.enum(['total', 'count']) }),
])
const limit = z.strictObject({
  label,
  unit,
  key: key.optional(),
  bound: symbol,
  op: z.enum(['<=', '>=', '<', '>', '==']),
})
const samples = z.array(modelExampleSchema).min(2).max(16)
export const spatialModelSchema = z.strictObject({
  format: z.literal('forma.model/1'),
  title: label,
  prompt: z.string().trim().min(1).max(500),
  assumption: z.string().trim().min(1).max(300),
  variables: z.record(symbol, control),
  inputs: z.record(symbol, input),
  goal: z.strictObject({
    label,
    unit,
    direction: z.enum(['min', 'max']),
    inputs: z.array(symbol).max(9).optional(),
    request: z.string().trim().min(1).max(500).optional(),
    compare: z.strictObject({ request: z.string().trim().min(1).max(500) }).optional(),
  }),
  comparison: choiceSchema.optional(),
  liveEstimate: z.boolean().optional(),
  limits: z.array(limit).max(6),
  examples: samples,
  calibration: samples.optional(),
  program: modelProgramSchema.optional(),
})
export type SpatialModel = z.infer<typeof spatialModelSchema>
export type SpatialModelHost = { definition: Definition; state: World; view(): Projection }
type Instance = Projection['rows'][number]
const pairs = Object.entries
const namedMap = <T, U>(data: Record<string, T>, fn: (d: T, k: string) => U): Record<string, U> =>
  Object.fromEntries(pairs(data).map(([k, d]) => [k, fn(d, k)]))
const dimension = (s = 'scalar') => (s === 'scalar' ? '1' : s)
function rowIndex(rows: Instance[]) {
  const byKey = new Map<string, Instance[]>()
  for (const row of rows) byKey.set(row.item.key, [...(byKey.get(row.item.key) ?? []), row])
  return (key: string) => {
    const matches = byKey.get(key)
    if (!matches || matches.length !== 1) throw Error('模型需要唯一且在场的物件 · ' + key)
    return matches[0]
  }
}
function measure(model: SpatialModel, host: SpatialModelHost) {
  const { state, definition } = host,
    view = host.view(),
    row = rowIndex(view.rows)
  const field = (v: { key: string; field: string }) => {
    const { object } = row(v.key)
    const domain = definition.measurements?.[v.field]
    if (!domain || !Object.hasOwn(object.fields, v.field))
      throw Error('物件缺少可绑定的字段 · ' + v.field)
    return { domain, value: object.fields[v.field], id: object.id }
  }
  const refs = new Set<string>()
  const controls = namedMap(model.variables, (v) => {
    const { domain, value, id } = field(v)
    if (
      !Number.isFinite(value) ||
      domain.max <= domain.min ||
      (domain.integer && !Number.isInteger(v.step))
    )
      throw Error('调节范围或步长无效 · ' + v.label)
    const ref = id + '.' + v.field
    if (refs.has(ref)) throw Error('同一字段不能绑定多个决策变量')
    refs.add(ref)
    return {
      id,
      label: v.label,
      value,
      unit: dimension(domain.unit),
      min: domain.min,
      max: domain.max,
      step: v.step,
    }
  })
  const pointAt = (ref: z.infer<typeof point>) => {
    const object = row(ref.key)
    if ('emitter' in ref) {
      const light = projectBoundLight(object)
      if (!light) throw Error('测距起点没有发光位置')
      return light.position
    }
    return { x: object.object.pose.x, y: ref.heightM ?? 0, z: object.object.pose.z }
  }
  const inputs = namedMap(model.inputs, (v): { unit: string; value: number } => {
    switch (v.source) {
      case 'constant':
        return { unit: v.unit, value: v.value }
      case 'state': {
        const s = definition.states?.[v.state],
          n = state.states?.[v.state]
        if (!s || n === undefined) throw Error('缺少模型绑定的状态 · ' + v.state)
        return { unit: dimension(s.unit), value: n }
      }
      case 'basket':
        return v.property === 'total'
          ? { unit: 'CNY', value: view.totalFen / 100 }
          : { unit: '1', value: state.basket.length }
      case 'distance': {
        const a = pointAt(v.from),
          b = pointAt(v.to)
        const distance = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
        const low = v.minM ?? 0,
          high = v.maxM ?? Infinity
        if (low > high || distance < low || distance > high)
          throw Error(v.label + '超出允许范围 · ' + low + ' 至 ' + (v.maxM ?? '∞') + ' m')
        return { unit: 'm', value: distance }
      }
      case 'field': {
        const source = field(v)
        if (refs.has(source.id + '.' + v.field)) throw Error('不能把待求变量同时当作已知量')
        return { unit: dimension(source.domain.unit), value: source.value }
      }
      case 'item': {
        const { object, item, shape } = row(v.key)
        if (v.property === 'price') {
          if (item.priceFen === undefined) throw Error('商品没有可核对的价格')
          return { unit: 'CNY', value: item.priceFen / 100 }
        }
        return {
          unit: 'm',
          value:
            v.property === 'width'
              ? shape.w
              : v.property === 'depth'
                ? shape.d
                : v.property === 'height'
                  ? item.model!.height
                  : object.pose[v.property],
        }
      }
    }
  })
  const exposed = model.goal.inputs ?? []
  if (new Set(exposed).size !== exposed.length || exposed.some((k) => !Object.hasOwn(inputs, k)))
    throw Error('目标引用的输入不存在或重复')
  for (const check of model.limits) {
    if (check.key) row(check.key)
    if (!Object.hasOwn(inputs, check.bound) || inputs[check.bound].unit !== check.unit)
      throw Error('约束参照量缺失或单位不一致 · ' + check.label)
  }
  const values = namedMap(controls, (c) => c.value)
  const variables = namedMap(controls, ({ unit, min, max, step }) => ({ unit, min, max, step }))
  return { controls, values, variables, inputs }
}
export type ModelFrame = ReturnType<typeof measure>
const planOf = (model: SpatialModel, frame: ModelFrame, program: ModelProgram): ExperimentPlan => ({
  variables: frame.variables,
  inputs: frame.inputs,
  objective: { direction: program.direction, formula: program.objective, unit: model.goal.unit },
  constraints: program.constraints,
})
function checkPointDomain(model: SpatialModel, frame: ModelFrame) {
  const first = Object.keys(frame.controls)[0]
  if (!first || Object.keys(frame.controls).length > 3 || Object.keys(frame.inputs).length > 12)
    throw Error('空间模型需要 1–3 个调节量和最多 12 个输入')
  const plan: ExperimentPlan = {
    variables: frame.variables,
    inputs: frame.inputs,
    objective: { direction: model.goal.direction, unit: frame.controls[first].unit, formula: first },
    constraints: [],
  }
  assertExperimentPlan(plan)
  return inspectModelPoint(plan, frame.values)
}
function compare(x: number, op: string, y: number) {
  return op === '>=' ? x >= y : op === '>' ? x > y : op === '<=' ? x <= y : op === '<' ? x < y : x === y
}
function verifyExamples(model: SpatialModel, frame: ModelFrame) {
  const seen = new Set<string>()
  const variableNames = Object.keys(frame.variables),
    inputNames = Object.keys(frame.inputs)
  const verify = (r: ModelExample) => {
    const same = (a: Record<string, number>, names: string[]) =>
      Object.keys(a).length === names.length && names.every((k) => Object.hasOwn(a, k))
    if (
      !same(r.values, variableNames) ||
      !same(r.inputs, inputNames) ||
      r.checks.length !== model.limits.length ||
      (model.limits.length > 0 && r.readings?.length !== model.limits.length)
    )
      throw Error('标定与核对数据必须分别包含全部变量、输入、约束读数和结果')
    const identity = JSON.stringify([
      variableNames.map((k) => r.values[k]),
      inputNames.map((k) => r.inputs[k]),
    ])
    if (seen.has(identity)) throw Error('标定与核对样本不能重合或重复')
    seen.add(identity)
    for (const [i, l] of model.limits.entries())
      if (compare(r.readings![i], l.op, r.inputs[l.bound]) !== r.checks[i])
        throw Error('样本的读数和约束结果不一致 · ' + l.label)
    const inputs = namedMap(frame.inputs, ({ unit }, name) => ({ unit, value: r.inputs[name] }))
    checkPointDomain(model, { ...frame, values: r.values, inputs })
  }
  model.examples.forEach(verify)
  model.calibration?.forEach(verify)
  for (const name of variableNames)
    if (model.examples.every((r) => r.values[name] === model.examples[0].values[name]))
      throw Error('核对数据缺少变量变化 · ' + name)
  for (const [i, l] of model.limits.entries())
    if (new Set(model.examples.map((r) => r.checks[i])).size < 2)
      throw Error('核对数据需要覆盖约束的通过与不通过两侧 · ' + l.label)
}
/** Validate evidence together with its binding, before any generated relation can run.
 * Never accept a result, receipt, callback, renderer path or capability from a model. */
export function readSpatialModel(raw: unknown, host: SpatialModelHost): SpatialModel {
  assertPlainData(raw)
  const s = spatialModelSchema.safeParse(raw)
  if (!s.success) throw Error('模型声明无效 · ' + s.error.issues[0].path.join('.'))
  const model = s.data,
    frame = measure(model, host)
  checkPointDomain(model, frame)
  verifyExamples(model, frame)
  if (model.goal.compare && !goalOptions(frame.controls, model.goal.unit).length)
    throw Error('目标比较需要两个或三个与目标同单位的调节量')
  if (model.comparison && (!model.goal.compare || !model.program))
    throw Error('当前应用未启用目标比较或尚未安装原始公式')
  if (model.program) certify(model, frame, model.program)
  return model
}
function checkScope(model: SpatialModel, plan: ExperimentPlan) {
  const { objectiveNames, constraints } = describeExperimentRelations(plan)
  const allowed = new Set([...Object.keys(model.variables), ...(model.goal.inputs ?? [])])
  if (objectiveNames.some((k) => !allowed.has(k))) throw Error('目标公式使用了未授权的输入')
  if (constraints.length !== model.limits.length) throw Error('约束数量与声明不一致')
  for (const [i, limit] of model.limits.entries()) {
    const { op, right } = constraints[i]
    if (op !== limit.op || right !== limit.bound)
      throw Error('约束的比较方向或参照量变化 · ' + limit.label)
  }
}
function certify(model: SpatialModel, frame: ModelFrame, program: ModelProgram) {
  if (program.direction !== model.goal.direction) throw Error('优化方向与任务不符')
  const plan = planOf(model, frame, program)
  assertModelUnits(
    plan,
    model.limits.map((l) => l.unit),
  )
  checkScope(model, plan)
  const result = checkModelExamples(plan, model.examples)
  if (!result.ok)
    throw Error('独立样例 ' + (result.failures[0].index + 1) + ' 未通过 · ' + result.failures[0].reason)
  if (model.calibration) {
    const fit = checkModelExamples(plan, model.calibration)
    if (!fit.ok)
      throw Error('标定样本 ' + (fit.failures[0].index + 1) + ' 未通过 · ' + fit.failures[0].reason)
  }
  // Switching objectives never rewrites the original measurements or expected
  // scores. Verify the base task first, then compare the new objective against
  // an independent numeric implementation on these same points.
  const active = choosePlan(plan, frame.controls, model.comparison)
  if (active.choice) {
    const ref = active.choice.reference
    const observations = [...model.examples, ...(model.calibration ?? [])]
    for (const row of observations) {
      const checking = {
        ...active.plan,
        inputs: namedMap(frame.inputs, ({ unit }, k) => ({ unit, value: row.inputs[k] })),
      }
      const actual = inspectModelPoint(checking, row.values)
      if (actual.score !== ref(row.values)) throw Error('比较目标的参考算例未通过')
    }
  }
  const current = inspectModelPoint(active.plan, frame.values)
  return { ...active, proof: result, current }
}
export function modelRequest(model: SpatialModel, host: SpatialModelHost, prompt = model.prompt) {
  const frame = measure(model, host)
  const text = z.string().trim().min(1).max(500).parse(prompt)
  return {
    mode: 'optimize' as const,
    prompt: text,
    objectiveUnit: model.goal.unit,
    variables: pairs(frame.controls).map(([name, { unit, label }]) => ({ name, unit, label })),
    inputs: pairs(frame.inputs).map(([name, { unit }]) => ({
      name,
      unit,
      label: model.inputs[name].label,
    })),
  }
}
/** One live evaluation only. Never search the grid on drag or animation frames. */
export function readModelFrame(model: SpatialModel, host: SpatialModelHost) {
  const frame = measure(model, host)
  if (!model.program) {
    checkPointDomain(model, frame)
    return { ...frame, current: undefined, goal: model.goal.label, formula: undefined }
  }
  const { plan, choice } = choosePlan(
    planOf(model, frame, model.program),
    frame.controls,
    model.comparison,
  )
  const current = inspectModelPoint(plan, frame.values)
  return { ...frame, current, goal: choice?.label ?? model.goal.label, formula: plan.objective.formula }
}
export function comparisonRequest(model: SpatialModel, host: SpatialModelHost, prompt: string) {
  if (!model.goal.compare || !model.program) throw Error('当前任务未授权更换目标')
  const { controls } = measure(model, host)
  return goalRequest(controls, model.goal.unit, prompt)
}
/** Proposal generation is deliberately separate from independent evaluation. */
export function discoverModel(model: SpatialModel, host: SpatialModelHost, objectiveProposal?: string) {
  const rows = model.calibration
  if (!rows?.length) throw Error('未提供用于发现关系的标定数据，核对样例不能用于拟合')
  const frame = measure(model, host)
  const symbols = namedMap({ ...frame.variables, ...frame.inputs }, (v) => v.unit)
  let examined = 0
  const find = (unit: string, select: (r: ModelExample) => number, scope = symbols) => {
    const result = induceFormula({
      symbols: scope,
      unit,
      samples: rows.map((r) => ({
        values: namedMap(scope, (_, k) => r.values[k] ?? r.inputs[k]),
        expected: select(r),
      })),
    })
    examined += result.examined
    if (result.status !== 'found' || !result.formula) throw Error(result.reason)
    return result.formula
  }
  const objectiveSymbols = Object.fromEntries(
    [...Object.keys(model.variables), ...(model.goal.inputs ?? [])].map((k) => [k, symbols[k]]),
  )
  const objective = objectiveProposal ?? find(model.goal.unit, (r) => r.score, objectiveSymbols)
  const constraints = model.limits.map(
    (l, i) => find(l.unit, (r) => r.readings![i]) + ' ' + l.op + ' ' + l.bound,
  )
  const program = modelProgramSchema.parse({ direction: model.goal.direction, objective, constraints })
  checkScope(model, planOf(model, frame, program))
  return { program, examined }
}
/** Only the objective and approved symbols go to the local author. The response
 * relations are discovered separately from measurements, not from check cases. */
export function objectiveRequest(model: SpatialModel, host: SpatialModelHost, prompt: string) {
  const spec = modelRequest(model, host, prompt)
  const exposed = new Set(model.goal.inputs ?? [])
  return {
    mode: 'relation' as const,
    prompt: spec.prompt,
    variables: [...spec.variables, ...spec.inputs.filter((i) => exposed.has(i.name))],
  }
}
export function solveSpatialModel(
  model: SpatialModel,
  host: SpatialModelHost,
  oracle?: ExperimentOracle,
) {
  if (!model.program) throw Error('需要先核对并安装模型')
  const frame = measure(model, host)
  const { plan, current, proof, choice } = certify(model, frame, model.program)
  const result = solveExperiment(plan)
  const verification = verifyExperiment(plan, result, oracle)
  if (!verification.ok) throw Error(verification.reason)
  const best = result.best && inspectModelPoint(plan, result.best.values)
  if (choice && result.best && choice.reference(result.best.values) !== best?.score)
    throw Error('新目标计算结果与参考实现不符')
  return { result, verification, proof, current, best, inputs: frame.inputs }
}
/** Optional recommendation for small grids after a committed input change.
 * Presentation never applies values or invokes a generative model. */
export function createModelEstimate() {
  let previous: SpatialModel | undefined
  let signature = ''
  let cached:
    | { kind: 'manual' }
    | { kind: 'estimate'; tested: number; feasible: number; score?: number }
    | undefined
  return (model: SpatialModel, host: SpatialModelHost) => {
    if (!model.liveEstimate || !model.program) return
    const frame = measure(model, host)
    const key = JSON.stringify([frame.variables, frame.inputs, model.program, model.comparison])
    if (model === previous && signature === key) return cached
    const upper = Object.values(frame.variables).reduce(
      (n, v) => n * (1 + Math.floor((v.max - v.min) / v.step + 1e-9)),
      1,
    )
    if (upper > 1024) cached = { kind: 'manual' }
    else {
      const { result } = solveSpatialModel(model, host)
      cached = {
        kind: 'estimate',
        tested: result.tested,
        feasible: result.feasible,
        score: result.best?.score,
      }
    }
    if (cached) Object.freeze(cached)
    previous = model
    signature = key
    return cached
  }
}
export function previewTuning(w: Workspace, model: SpatialModel, values: Record<string, number>) {
  const { controls } = measure(model, {
    definition: w.definition,
    state: w.state,
    view: () => w.project(),
  })
  if (pairs(values).length !== pairs(controls).length) throw Error('需要同时提交全部调节量')
  const roles: BatchMacro['roles'] = {},
    commands: BatchMacro['commands'] = [],
    bindings: Record<string, string> = {}
  const byId = new Map<string, string>()
  for (const [k, c] of pairs(controls)) {
    if (!Object.hasOwn(values, k)) throw Error('缺少调节量 · ' + k)
    const slot = model.variables[k]
    let role = byId.get(c.id)
    if (!role) {
      role = 'target' + byId.size
      byId.set(c.id, role)
      bindings[role] = c.id
      roles[role] = {
        key: slot.key,
        articleVersion: batchArticleVersion(w.kernel.item(slot.key)),
        allow: ['set'],
        fields: {},
      }
      commands.push({ op: 'set', role, fields: {} })
    }
    roles[role].fields![slot.field] = w.definition.measurements![slot.field].unit
    const entry = commands.find((c) => c.role === role)!
    if (entry.op === 'set') entry.fields[slot.field] = values[k]
  }
  const review = w.previewBatch({ format: 'forma.batch/1', roles, commands }, bindings)
  const actual = readModelFrame(model, {
    definition: w.definition,
    state: review.after,
    view: () => w.project(review.after),
  })
  for (const [k, value] of pairs(values))
    if (actual.values[k] !== value) throw Error('其他规则改写了待采用的调节量')
  return review
}
