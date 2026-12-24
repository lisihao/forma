import { z } from 'zod'
import type { ExperimentPlan } from '../modeling/experiment-plan'

/** Fixed capability names remain stable when labels change or a project is
 * reopened. c0..c3 only identify entries in one model request. */
export const choiceSchema = z.enum(['sum', 'peak', 'floor', 'spread'])
export type GoalChoice = z.infer<typeof choiceSchema>
export type GoalControl = { label: string; unit: string }
type Values = Record<string, number>
type Option = {
  key: GoalChoice
  id: string
  label: string
  formula: string
  reference: (v: Values) => number
}
export function goalRequest(controls: Record<string, GoalControl>, unit: string, prompt: string) {
  const scope = Object.values(controls)
    .map((v) => v.label)
    .join('、')
  const options = goalOptions(controls, unit).map(({ id, label }) => ({
    id,
    label: (scope.length <= 88 ? scope : '各调节项') + '的' + label,
  }))
  if (!options.length) throw Error('无法在不同单位之间比较')
  return { mode: 'choose' as const, prompt: z.string().trim().min(1).max(500).parse(prompt), options }
}

export function goalOptions(controls: Record<string, GoalControl>, unit: string): Option[] {
  const keys = Object.keys(controls)
  if (keys.length < 2 || keys.length > 3 || keys.some((k) => controls[k].unit !== unit)) return []
  const args = keys.join(',')
  const readings = (values: Values) => keys.map((k) => values[k])
  return [
    {
      key: 'sum',
      id: 'c0',
      label: '合计值',
      formula: keys.join('+'),
      reference: (v) => readings(v).reduce((a, b) => a + b, 0),
    },
    {
      key: 'peak',
      id: 'c1',
      label: '最高单项',
      formula: 'max(' + args + ')',
      reference: (v) => Math.max(...readings(v)),
    },
    {
      key: 'floor',
      id: 'c2',
      label: '最低单项',
      formula: 'min(' + args + ')',
      reference: (v) => Math.min(...readings(v)),
    },
    {
      key: 'spread',
      id: 'c3',
      label: '最大差距',
      formula: 'max(' + args + ')-min(' + args + ')',
      reference: (v) => {
        const sorted = readings(v).sort((a, b) => a - b)
        return sorted[sorted.length - 1] - sorted[0]
      },
    },
  ]
}

export function choosePlan(
  plan: ExperimentPlan,
  controls: Record<string, GoalControl>,
  key?: GoalChoice,
) {
  if (!key) return { plan }
  const choice = goalOptions(controls, plan.objective.unit).find((o) => o.key === key)
  if (!choice) throw Error('比较目标需要两到三个同单位的调节量')
  const active = { ...plan, objective: { ...plan.objective, formula: choice.formula } }
  return { plan: active, choice }
}
