import { z } from 'zod'
import { compileExpression } from '../engine/expression'
import { ModelFault, type Values } from './contract'

export type Indicator = { label: string; unit: string; expression: string }
export type IndicatorTest = { at: Values; expected: number }
const clean = (n: number) =>
  z
    .string()
    .trim()
    .max(n)
    .regex(/^[^\p{Cc}]*$/u)
const schema = z.strictObject({
  label: clean(32).min(1),
  unit: clean(12),
  expression: z.string().min(1).max(512),
})
/** A read-only indicator is useful even before a general verifier exists.
 * Never promote passing examples or successful parsing to an optimality claim. */
export function indicator(
  fields: readonly string[],
  raw: unknown,
  samples: readonly IndicatorTest[] = [],
  reference?: (input: Values) => number,
) {
  const parsed = schema.safeParse(raw)
  if (!parsed.success)
    throw new ModelFault('contract', 'indicator', '需要指标名称、单位和一个受限表达式')
  if (
    !Array.isArray(fields) ||
    !fields.length ||
    fields.length > 12 ||
    !Array.isArray(samples) ||
    samples.length > 128
  )
    throw new ModelFault('contract', 'indicator', '变量或样本数量不符合限制')
  const program = compileExpression(parsed.data.expression)
  if (!program.names.length || program.names.some((k) => !fields.includes(k)))
    throw new ModelFault('program', 'indicator', '必须使用已声明的变量')
  function run(input: Values, expected?: number) {
    const result = program.evaluate(input)
    if (
      expected !== undefined &&
      (!Number.isFinite(expected) ||
        Math.abs(expected - result) > 1e-8 * Math.max(1, Math.abs(expected)))
    )
      throw new ModelFault(
        'counterexample',
        'indicator',
        '样本应为 ' + expected + '，公式算出 ' + Number(result.toPrecision(8)),
        input,
      )
    return result
  }
  for (const test of samples) {
    if (!Number.isFinite(test?.expected))
      throw new ModelFault('contract', 'samples', '需要独立的有限样本读数')
    run(test.at, test.expected)
  }
  return Object.freeze({
    definition: Object.freeze(parsed.data),
    samples: samples.length,
    verified: !!reference,
    read: (input: Values) => {
      const expected = reference?.(input)
      if (reference && !Number.isFinite(expected))
        throw new ModelFault('checker', 'indicator', '参考值无效')
      return run(input, expected)
    },
  })
}
