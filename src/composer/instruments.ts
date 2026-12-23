import { z } from 'zod'
import { appearance } from './scene'
import { evaluateExperiment } from '../modeling/experiment-evidence'
import type { ExperimentPlan } from '../modeling/experiment-plan'
const skin = z.strictObject({
  style: z.union([appearance, z.literal('gauge')]),
  color: z.number().int().min(0).max(0xffffff).optional(),
})
const caption = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[^\x00-\x1f\x7f<>]+$/)
const dial = skin
  .extend({
    name: caption,
    formula: z.string().min(1).max(512),
    unit: z.string().min(1).max(64),
    min: z.number().min(-1e12).max(1e12),
    max: z.number().min(-1e12).max(1e12),
  })
  .refine((c) => c.max > c.min, '读数范围无效')
export const instrumentsSchema = z.strictObject({
  objectiveLabel: caption.optional(),
  controls: z.record(z.string().regex(/^[a-zA-Z][\w]{0,31}$/), skin).optional(),
  editable: z
    .record(
      z.string().regex(/^[a-zA-Z][\w]{0,31}$/),
      z.strictObject({ min: z.number().finite(), max: z.number().finite() }),
    )
    .optional(),
  outputs: z.array(dial).max(4).optional(),
})
export type Instruments = z.infer<typeof instrumentsSchema>
export type OutputMeter = z.infer<typeof dial>
export type DisplayReading = OutputMeter & { value: number; level: number; offScale: boolean }
/** Bind a meter to the checks that actually compare its expression, not the
 * ordinal position of the meter or its label. A different expression has no
 * implied limit. Results come exclusively from the checked model. */
export function meterStatus(
  formula: string,
  constraints: readonly string[],
  checks: readonly boolean[],
): boolean | undefined {
  if (constraints.length !== checks.length) throw Error('约束与复核结果不一致')
  const key = formula.replace(/\s/g, '')
  const results = constraints.flatMap((text, i) =>
    text
      .replace(/\s/g, '')
      .split(/<=|>=|==|!=|<|>/)
      .includes(key)
      ? [checks[i]]
      : [],
  )
  return results.length ? results.every(Boolean) : undefined
}
export function checkInstruments(plan: ExperimentPlan, v?: Instruments) {
  if (!v) return
  for (const key of Object.keys(v.controls ?? {})) {
    if (!Object.hasOwn(plan.variables, key)) throw Error('外观没有对应的决策变量 · ' + key)
  }
  for (const [key, range] of Object.entries(v.editable ?? {})) {
    const current = plan.inputs[key]?.value
    if (
      !Object.hasOwn(plan.inputs, key) ||
      !Number.isFinite(current) ||
      current < range.min ||
      current > range.max
    )
      throw Error('参数不在可调整范围 · ' + key)
  }
  const names = (v.outputs ?? []).map((o) => o.name)
  if (new Set(names).size !== names.length) throw Error('派生读数不能重名')
}
/** Reuse exactly the expression, dimension, range and input checking that
 * protects the solve. Outputs have no authority over constraints or writes. */
export function readInstruments(
  plan: ExperimentPlan,
  values: Record<string, number>,
  config: unknown,
): DisplayReading[] {
  const v = instrumentsSchema.parse(config)
  checkInstruments(plan, v)
  return (v.outputs ?? []).map((d) => {
    const { score: value } = evaluateExperiment(
      { ...plan, objective: { formula: d.formula, unit: d.unit, direction: 'min' } },
      values,
    )
    const ratio = (value - d.min) / (d.max - d.min)
    if (!Number.isFinite(ratio)) throw Error('仪表读数超出可显示范围')
    return { ...d, value, level: Math.max(0, Math.min(1, ratio)), offScale: ratio < 0 || ratio > 1 }
  })
}
