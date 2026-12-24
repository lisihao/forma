import { z } from 'zod'
import {
  assertExperimentConstraintUnits,
  assertExperimentPlan,
  inspectExperimentPoint,
  type ExperimentPlan,
} from './experiment-plan'

const expression = z.string().trim().min(1).max(256)
export const modelProgramSchema = z.strictObject({
  direction: z.enum(['min', 'max']),
  objective: expression,
  constraints: z.array(expression).max(6),
})
export type ModelProgram = z.infer<typeof modelProgramSchema>

const finite = z.number().finite()
export const modelExampleSchema = z.strictObject({
  values: z.record(z.string(), finite),
  inputs: z.record(z.string(), finite),
  score: finite,
  checks: z.array(z.boolean()).max(16),
  readings: z.array(finite).max(16).optional(),
})
export type ModelExample = z.infer<typeof modelExampleSchema>

/** Exposes values compared by the same compiler and point validator as the solver. */
export function inspectModelPoint(plan: ExperimentPlan, values: Record<string, number>) {
  return inspectExperimentPoint(plan, values)
}

export function assertModelUnits(plan: ExperimentPlan, units: string[]) {
  assertExperimentConstraintUnits(plan, units)
}

// Do not read getters, symbols or custom array properties from externally supplied evidence.
function dataRecord(value: unknown, label: string): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    throw Error(label + '必须是普通对象')
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    if (typeof key !== 'string' || !descriptor.enumerable || !('value' in descriptor))
      throw Error(label + '只能包含普通数据字段')
  }
}

function dataArray(value: unknown, label: string): asserts value is unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype)
    throw Error(label + '必须是普通数组')
  for (const key of Reflect.ownKeys(value)) {
    if (key === 'length') continue
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    if (
      typeof key !== 'string' ||
      !/^(0|[1-9][0-9]*)$/.test(key) ||
      Number(key) >= value.length ||
      !descriptor.enumerable ||
      !('value' in descriptor)
    )
      throw Error(label + '只能包含普通数据项')
  }
  if (Object.keys(value).length !== value.length) throw Error(label + '不能有空项')
}

function sameKeys(value: Record<string, unknown>, names: string[]) {
  const keys = Object.keys(value)
  return keys.length === names.length && names.every((k) => Object.hasOwn(value, k))
}

// Divide before subtracting to avoid overflow with large finite observations.
function close(expected: number, actual: number) {
  const scale = Math.max(1, Math.abs(expected), Math.abs(actual))
  return Math.abs(expected / scale - actual / scale) <= 1e-9
}

export type ModelExampleReport = {
  ok: boolean
  passed: number
  total: number
  failures: { index: number; reason: string }[]
}

/** Compare independent caller-provided observations. A passing sample is not a proof of the model. */
export function checkModelExamples(plan: ExperimentPlan, examples: unknown): ModelExampleReport {
  dataArray(examples, '验例')
  if (examples.length < 2 || examples.length > 16) throw Error('需要 2 至 16 个验例')
  // Validate before reading model names, and before Zod can normalize record keys.
  assertExperimentPlan(plan)
  const variableNames = Object.keys(plan.variables)
  const inputNames = Object.keys(plan.inputs)
  const parsed: ModelExample[] = examples.map((item, i) => {
    const label = `验例 ${i + 1} `
    dataRecord(item, label)
    dataRecord(item.values, label + '变量')
    dataRecord(item.inputs, label + '输入')
    if (!sameKeys(item.values, variableNames)) throw Error(label + '变量字段不匹配')
    if (!sameKeys(item.inputs, inputNames)) throw Error(label + '输入字段不匹配')
    dataArray(item.checks, label + '约束结果')
    if (item.readings !== undefined) dataArray(item.readings, label + '读数')
    const result = modelExampleSchema.safeParse(item)
    if (!result.success) throw Error(label + '格式无效')
    return result.data
  })

  const seen = new Set<string>()
  for (const [i, item] of parsed.entries()) {
    if (!sameKeys(item.values, variableNames)) throw Error(`验例 ${i + 1} 变量字段不匹配`)
    if (!sameKeys(item.inputs, inputNames)) throw Error(`验例 ${i + 1} 输入字段不匹配`)
    if (
      item.checks.length !== plan.constraints.length ||
      (item.readings !== undefined && item.readings.length !== plan.constraints.length)
    )
      throw Error(`验例 ${i + 1} 约束数量不匹配`)
    const identity = JSON.stringify([
      variableNames.map((k) => item.values[k]),
      inputNames.map((k) => item.inputs[k]),
    ])
    if (seen.has(identity)) throw Error(`验例 ${i + 1} 与其他验例重复`)
    seen.add(identity)
  }
  for (const key of variableNames)
    if (parsed.every((item) => item.values[key] === parsed[0].values[key]))
      throw Error(`验例中的决策变量 ${key} 没有变化`)

  const failures: ModelExampleReport['failures'] = []
  for (const [index, item] of parsed.entries()) {
    // prepare() validates every overridden input, grid point, unit and expression.
    const inputs = Object.fromEntries(
      inputNames.map((key) => [
        key,
        {
          unit: plan.inputs[key].unit,
          value: item.inputs[key],
        },
      ]),
    )
    let actual: ReturnType<typeof inspectExperimentPoint>
    try {
      actual = inspectExperimentPoint({ ...plan, inputs }, item.values)
    } catch (error) {
      throw Error(`验例 ${index + 1} 无效 · ${error instanceof Error ? error.message : '计算失败'}`)
    }
    const differences: string[] = []
    if (!close(item.score, actual.score))
      differences.push(`目标预期 ${item.score}，实际 ${actual.score}`)
    actual.terms.forEach((term, i) => {
      if (actual.checks[i] !== item.checks[i])
        differences.push(
          `约束 ${i + 1} 预期 ${item.checks[i]}，实际 ${actual.checks[i]}（${term.left} ${term.op} ${term.right}）`,
        )
      if (item.readings && !close(item.readings[i], term.left))
        differences.push(`约束 ${i + 1} 左侧预期 ${item.readings[i]}，实际 ${term.left}`)
    })
    if (differences.length) failures.push({ index, reason: differences.join('；') })
  }
  return {
    ok: failures.length === 0,
    passed: parsed.length - failures.length,
    total: parsed.length,
    failures,
  }
}
