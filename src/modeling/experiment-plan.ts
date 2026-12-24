import { symbolicDimension as unit } from '../engine/symbolic-unit'
import { compileExpression, type Dimension, type Units } from '../engine/expression'

/** A finite, explicitly discretized model. Units are symbolic: no conversion is performed. */
export type ExperimentPlan = {
  variables: Record<string, { unit: string; min: number; max: number; step: number }>
  inputs: Record<string, { unit: string; value: number }>
  objective: { direction: 'min' | 'max'; formula: string; unit: string }
  constraints: string[]
}
export type ExperimentResult = {
  status: 'optimal' | 'infeasible'
  tested: number
  feasible: number
  best?: { values: Record<string, number>; score: number }
}
export type ExperimentOracle = (
  values: Readonly<Record<string, number>>,
  inputs: Readonly<Record<string, number>>,
) => { feasible: boolean; score?: number }

const MAX_POINTS = 100_000
const own = (x: object, k: string) => Object.hasOwn(x, k)
function object(x: unknown, label: string): Record<string, unknown> {
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error(`${label} 必须是对象`)
  const proto = Object.getPrototypeOf(x)
  if (proto !== Object.prototype && proto !== null) throw new Error(`${label} 必须是普通对象`)
  for (const key of Reflect.ownKeys(x)) {
    const descriptor = Object.getOwnPropertyDescriptor(x, key)!
    if (typeof key !== 'string' || !descriptor.enumerable || !('value' in descriptor))
      throw new Error(`${label} 只能包含普通数据字段`)
  }
  return x as Record<string, unknown>
}
function keys(x: Record<string, unknown>, allowed: string[], label: string) {
  for (const k of Object.keys(x)) if (!allowed.includes(k)) throw new Error(`${label} 不支持字段 ${k}`)
}
function number(x: unknown, label: string): number {
  if (typeof x !== 'number' || !Number.isFinite(x) || Math.abs(x) > 1e9)
    throw new Error(`${label} 必须是绝对值不超过 1e9 的有限数`)
  return x
}
function name(x: string) {
  if (
    !/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(x) ||
    own(Object.prototype, x) ||
    ['constructor', 'prototype', '__proto__', 'abs', 'round', 'ceil', 'floor', 'min', 'max'].includes(x)
  )
    throw new Error(`无效名称：${x}`)
}
/** Symbolic dimension used by bounded formula discovery and the grid evaluator. */
export function experimentDimension(raw: unknown): Dimension {
  return unit(raw)
}
function same(a: Dimension | undefined, b: Dimension | undefined): boolean {
  if (!a || !b) return false
  return Object.keys(a).every((k) => a[k] === b[k]) && Object.keys(b).every((k) => b[k] === a[k])
}
function formula(x: unknown, units: Units) {
  if (
    typeof x !== 'string' ||
    !x.trim() ||
    /(?:^|[^A-Za-z0-9_])(?:\d|\.\d)/.test(x) ||
    /[<>=!]/.test(x)
  )
    throw new Error('公式必须使用命名常数，不能含数字或比较')
  return compileExpression(x, units)
}
// Convert decimal source representation exactly before creating a grid. Reject precision
// beyond six decimal places, including values introduced by previous binary arithmetic.
function decimal(x: number): bigint {
  const s = x.toString()
  if (!/^-?\d+(?:\.\d{1,6})?$/.test(s)) throw new Error('网格数字最多支持六位小数且不得使用指数记法')
  const negative = s.startsWith('-')
  const [whole, fraction = ''] = (negative ? s.slice(1) : s).split('.')
  const n = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, '0'))
  return negative ? -n : n
}
type Prepared = ReturnType<typeof prepare>
function prepare(raw: unknown) {
  const p = object(raw, '计划')
  keys(p, ['variables', 'inputs', 'objective', 'constraints'], '计划')
  const vs = object(p.variables, '变量'),
    ins = object(p.inputs, '输入')
  const names = Object.keys(vs),
    inputNames = Object.keys(ins)
  if (names.length < 1 || names.length > 3 || inputNames.length > 32)
    throw new Error('需要 1 至 3 个变量及最多 32 个输入')
  const units: Record<string, Dimension> = Object.create(null)
  const inputs: Record<string, number> = Object.create(null)
  let total = 1
  const grids = names.map((k) => {
    name(k)
    const v = object(vs[k], k)
    keys(v, ['unit', 'min', 'max', 'step'], k)
    units[k] = unit(v.unit)
    const lo = decimal(number(v.min, `${k}.min`)),
      hi = decimal(number(v.max, `${k}.max`)),
      step = decimal(number(v.step, `${k}.step`))
    if (step <= 0n || hi < lo) throw new Error(`${k} 的范围或步长无效`)
    const count = (hi - lo) / step + 1n
    if (count > BigInt(MAX_POINTS)) throw new Error('网格超过预算')
    total *= Number(count)
    if (total > MAX_POINTS) throw new Error('网格超过预算')
    return { lo, step, count: Number(count) }
  })
  for (const k of inputNames) {
    name(k)
    if (own(units, k)) throw new Error(`名称重复：${k}`)
    const v = object(ins[k], k)
    keys(v, ['unit', 'value'], k)
    units[k] = unit(v.unit)
    inputs[k] = number(v.value, `${k}.value`)
  }
  const o = object(p.objective, '目标')
  keys(o, ['direction', 'formula', 'unit'], '目标')
  if (o.direction !== 'min' && o.direction !== 'max') throw new Error('目标方向无效')
  const objective = formula(o.formula, units)
  if (!same(objective.dimension, unit(o.unit))) throw new Error('目标单位不匹配')
  if (
    !Array.isArray(p.constraints) ||
    Object.getPrototypeOf(p.constraints) !== Array.prototype ||
    p.constraints.length > 16
  )
    throw new Error('约束最多 16 条')
  for (const k of Reflect.ownKeys(p.constraints)) {
    if (k === 'length') continue
    const d = Object.getOwnPropertyDescriptor(p.constraints, k)!
    if (
      typeof k !== 'string' ||
      !/^(0|[1-9][0-9]*)$/.test(k) ||
      Number(k) >= p.constraints.length ||
      !d.enumerable ||
      !('value' in d)
    )
      throw new Error('约束只能包含普通数据项')
  }
  if (Object.keys(p.constraints).length !== p.constraints.length) throw new Error('约束不能有空项')
  const constraints = p.constraints.map((s: unknown) => {
    if (typeof s !== 'string' || s.length > 2048) throw new Error('无效约束')
    const m = /^([^<>=!]+)(<=|>=|==|!=|<|>)([^<>=!]+)$/.exec(s)
    if (!m) throw new Error('约束必须是单个比较')
    const a = formula(m[1], units),
      b = formula(m[3], units)
    if (!same(a.dimension, b.dimension)) throw new Error('约束单位不匹配')
    return { a, b, op: m[2], right: m[3].trim() }
  })
  const expressionBudget =
    (o.formula as string).length +
    (p.constraints as string[]).reduce((sum, text) => sum + text.length, 0)
  if (expressionBudget * total > 20_000_000) throw new Error('表达式与网格的组合超过预算')
  return { names, grids, inputs, total, objective, constraints, direction: o.direction }
}

/** Syntactic references from the validated compiled plan, without exposing executable code. */
export function describeExperimentRelations(plan: ExperimentPlan): {
  objectiveNames: string[]
  constraints: { op: string; right: string }[]
} {
  const p = prepare(plan)
  return {
    objectiveNames: [...p.objective.names],
    constraints: p.constraints.map(({ op, right }) => ({ op, right })),
  }
}
function point(p: Prepared, index: number) {
  const values: Record<string, number> = Object.create(null)
  for (let i = p.names.length - 1; i >= 0; i--) {
    const g = p.grids[i],
      digit = index % g.count
    index = Math.floor(index / g.count)
    values[p.names[i]] = Number(g.lo + BigInt(digit) * g.step) / 1_000_000
  }
  return values
}
function evaluate(
  p: Prepared,
  values: Record<string, number>,
  terms?: { left: number; right: number; op: string }[],
) {
  const env = { ...p.inputs, ...values }
  const score = p.objective.evaluate(env)
  const checks: boolean[] = []
  for (const { a, b, op } of p.constraints) {
    const x = a.evaluate(env),
      y = b.evaluate(env)
    if (terms) terms.push({ left: x, right: y, op })
    if (
      x !== y &&
      Math.abs(x - y) <= 8 * Number.EPSILON * Math.max(Math.abs(x), Math.abs(y), Number.MIN_VALUE)
    )
      throw new Error('约束比较接近浮点精度极限，结果不确定')
    const ok =
      op === '<='
        ? x <= y
        : op === '>='
          ? x >= y
          : op === '=='
            ? x === y
            : op === '!='
              ? x !== y
              : op === '<'
                ? x < y
                : x > y
    checks.push(ok)
  }
  return { score, feasible: checks.every(Boolean), checks }
}

/** Internal shared point validation for the public evidence module. */
function validatePoint(p: Prepared, rawValues: unknown) {
  const values = object(rawValues, '变量值')
  if (Object.keys(values).length !== p.names.length || p.names.some((k) => !own(values, k)))
    throw new Error('变量值必须恰好包含所有决策变量')
  const safe: Record<string, number> = Object.create(null)
  p.names.forEach((k, i) => {
    const value = number(values[k], k),
      d = decimal(value),
      g = p.grids[i],
      offset = d - g.lo
    if (offset < 0n || offset % g.step !== 0n || offset / g.step >= BigInt(g.count))
      throw new Error(`${k} 不在声明网格上`)
    safe[k] = value
  })
  return safe
}
export function evaluateExperimentPoint(
  plan: unknown,
  rawValues: unknown,
): { score: number; feasible: boolean; checks: boolean[] } {
  const p = prepare(plan)
  return evaluate(p, validatePoint(p, rawValues))
}
/** Same bounded point evaluation, with each compared value exposed for independent samples. */
export function inspectExperimentPoint(plan: unknown, rawValues: unknown) {
  const p = prepare(plan)
  const terms: { left: number; right: number; op: string }[] = []
  const result = evaluate(p, validatePoint(p, rawValues), terms)
  return { ...result, terms }
}
/** Check the plan's structure and budgets without evaluating a particular point. */
export function assertExperimentPlan(plan: unknown) {
  prepare(plan)
}
/** Compare declared display units to the actual dimensions of each constraint side. */
export function assertExperimentConstraintUnits(plan: unknown, declared: unknown) {
  const p = prepare(plan)
  if (
    !Array.isArray(declared) ||
    Object.getPrototypeOf(declared) !== Array.prototype ||
    declared.length !== p.constraints.length ||
    Object.keys(declared).length !== declared.length ||
    Reflect.ownKeys(declared).length !== declared.length + 1
  )
    throw Error('约束单位数量不匹配')
  for (let i = 0; i < declared.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(declared, String(i))
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor))
      throw Error('约束单位格式无效')
    if (!same(p.constraints[i].a.dimension, unit(descriptor.value)))
      throw Error(`约束 ${i + 1} 单位不匹配`)
  }
}
export function solveExperiment(plan: unknown): ExperimentResult {
  const p = prepare(plan)
  let feasible = 0,
    best: ExperimentResult['best']
  for (let i = 0; i < p.total; i++) {
    const values = point(p, i),
      x = evaluate(p, values)
    if (!x.feasible) continue
    feasible++
    if (!best || (p.direction === 'min' ? x.score < best.score : x.score > best.score))
      best = { values, score: x.score }
  }
  return best
    ? { status: 'optimal', tested: p.total, feasible, best }
    : { status: 'infeasible', tested: p.total, feasible }
}
/** Independently enumerate the grid in reverse, and optionally compare each point to a host oracle. */
export function verifyExperiment(
  plan: unknown,
  result: unknown,
  oracle?: ExperimentOracle,
): { ok: boolean; reason: string; oracleChecked: boolean } {
  const p = prepare(plan)
  const fail = (reason: string) => ({ ok: false, reason, oracleChecked: !!oracle })
  if (oracle !== undefined && typeof oracle !== 'function') throw new Error('独立检查器必须是函数')
  let r: Record<string, unknown>
  try {
    r = { ...object(result, '结果') }
  } catch {
    return fail('结果无效')
  }
  if (
    typeof r.status !== 'string' ||
    !['optimal', 'infeasible'].includes(r.status) ||
    !Number.isSafeInteger(r.tested) ||
    !Number.isSafeInteger(r.feasible)
  )
    return fail('结果格式无效')
  let reported: Record<string, unknown> | undefined, reportedValues: Record<string, unknown> | undefined
  if (r.status === 'optimal') {
    try {
      reported = { ...object(r.best, '最佳解') }
      reportedValues = { ...object(reported.values, '最佳变量') }
    } catch {
      return fail('最佳解无效')
    }
    if (
      Object.keys(reportedValues).length !== p.names.length ||
      p.names.some((k) => !own(reportedValues!, k) || typeof reportedValues![k] !== 'number') ||
      typeof reported.score !== 'number' ||
      !Number.isFinite(reported.score)
    )
      return fail('最佳解字段无效')
  } else if (r.best !== undefined) return fail('不可行结果不能包含最佳解')
  let count = 0,
    bestScore: number | undefined,
    found = false
  for (let i = p.total - 1; i >= 0; i--) {
    const values = point(p, i),
      x = evaluate(p, values)
    if (oracle) {
      const independent = oracle(Object.freeze({ ...values }), Object.freeze({ ...p.inputs }))
      if (
        !independent ||
        typeof independent.feasible !== 'boolean' ||
        independent.feasible !== x.feasible ||
        (independent.feasible &&
          (typeof independent.score !== 'number' ||
            !Number.isFinite(independent.score) ||
            Math.abs(independent.score - x.score) >
              1e-9 * Math.max(1, Math.abs(independent.score), Math.abs(x.score))))
      )
        return fail(`独立检查器在网格点 ${JSON.stringify(values)} 不一致`)
    }
    if (!x.feasible) continue
    count++
    if (bestScore === undefined || (p.direction === 'min' ? x.score < bestScore : x.score > bestScore))
      bestScore = x.score
    if (
      reportedValues &&
      p.names.every((k) => reportedValues![k] === values[k]) &&
      reported!.score === x.score
    )
      found = true
  }
  if (r.tested !== p.total || r.feasible !== count) return fail('遍历计数不匹配')
  if (!count)
    return r.status === 'infeasible'
      ? { ok: true, reason: '有限网格已穷举；物理假设未由此证明', oracleChecked: !!oracle }
      : fail('结果状态不匹配')
  if (r.status !== 'optimal' || !found || reported!.score !== bestScore)
    return fail('最佳解不属于网格、不可行或非最优')
  return { ok: true, reason: '有限网格已穷举；物理假设未由此证明', oracleChecked: !!oracle }
}
