import { evaluateExperimentPoint } from './experiment-plan'

export type ExperimentEvaluation = { score: number; feasible: boolean; checks: boolean[] }
export type ExperimentExample = { values: Record<string, number>; score: number; feasible: boolean }
export type ExperimentExampleResult = {
  index: number
  ok: boolean
  expected: ExperimentExample
  actual: ExperimentEvaluation
  differences: string[]
}
export type ExperimentExampleReport = {
  ok: boolean
  total: number
  passed: number
  failed: number
  examples: ExperimentExampleResult[]
}
function record(x: unknown, label: string): Record<string, unknown> {
  if (
    !x ||
    typeof x !== 'object' ||
    Array.isArray(x) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(x))
  )
    throw new Error(`${label} 必须是普通对象`)
  for (const k of Reflect.ownKeys(x)) {
    const d = Object.getOwnPropertyDescriptor(x, k)!
    if (typeof k !== 'string' || !d.enumerable || !('value' in d))
      throw new Error(`${label} 只能包含普通数据字段`)
  }
  return x as Record<string, unknown>
}
/** Evaluate one declared grid point; invalid plans or off-grid values throw. */
export function evaluateExperiment(
  plan: unknown,
  values: Record<string, number>,
): ExperimentEvaluation {
  return evaluateExperimentPoint(plan, values)
}
/** Compare caller-provided expected observations, never a proof of optimality. */
export function checkExperiment(plan: unknown, examples: unknown): ExperimentExampleReport {
  if (
    !Array.isArray(examples) ||
    Object.getPrototypeOf(examples) !== Array.prototype ||
    examples.length < 2 ||
    examples.length > 16
  )
    throw new Error('需要 2 至 16 个验例')
  for (const k of Reflect.ownKeys(examples)) {
    if (k === 'length') continue
    const d = Object.getOwnPropertyDescriptor(examples, k)!
    if (
      typeof k !== 'string' ||
      !/^(0|[1-9][0-9]*)$/.test(k) ||
      Number(k) >= examples.length ||
      !d.enumerable ||
      !('value' in d)
    )
      throw new Error('验例只能包含普通数据项')
  }
  if (Object.keys(examples).length !== examples.length) throw new Error('验例不能有空项')
  const rows = examples.map((raw, index): ExperimentExampleResult => {
    const item = record(raw, `验例 ${index}`)
    if (
      Object.keys(item).length !== 3 ||
      !['values', 'score', 'feasible'].every((k) => Object.hasOwn(item, k)) ||
      typeof item.score !== 'number' ||
      !Number.isFinite(item.score) ||
      typeof item.feasible !== 'boolean'
    )
      throw new Error(`验例 ${index} 格式无效`)
    const rawValues = record(item.values, `验例 ${index} 变量`)
    const actual = evaluateExperimentPoint(plan, rawValues)
    const expected = {
      values: { ...rawValues } as Record<string, number>,
      score: item.score,
      feasible: item.feasible,
    }
    const differences: string[] = []
    if (actual.score !== expected.score) differences.push('score')
    if (actual.feasible !== expected.feasible) differences.push('feasible')
    return { index, ok: differences.length === 0, expected, actual, differences }
  })
  const passed = rows.filter((row) => row.ok).length
  return {
    ok: passed === rows.length,
    total: rows.length,
    passed,
    failed: rows.length - passed,
    examples: rows,
  }
}
