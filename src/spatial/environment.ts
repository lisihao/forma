import { z } from 'zod'
import { compileExpression } from '../engine/expression'

const targets = [
  'weather',
  'scaleTilt',
  'fruitCount',
  'deskFog',
  'lampGlow',
  'rain',
  'birds',
  'wind',
  'blockNewTasks',
] as const
export const environmentBindingsSchema = z
  .array(
    z
      .object({
        id: z.string().min(1).max(100),
        title: z.string().min(1).max(200),
        when: z.string().min(1).max(1024),
        target: z.enum(targets),
        value: z.string().min(1).max(1024),
        operation: z.literal('add').optional(),
        unit: z.string().max(64).optional(),
      })
      .strict(),
  )
  .max(24)
  .superRefine((bindings, ctx) => {
    const seen = new Set<string>()
    bindings.forEach((b, i) => {
      if (seen.has(b.id)) ctx.addIssue({ code: 'custom', path: [i, 'id'], message: '绑定 id 重复' })
      if (b.operation && b.target !== 'fruitCount')
        ctx.addIssue({ code: 'custom', path: [i, 'operation'], message: '只有果实数量支持增量' })
      seen.add(b.id)
    })
  })
export type EnvironmentBinding = z.infer<typeof environmentBindingsSchema>[number]
export type EnvironmentFacts = {
  spent: number
  budget: number
  income: number
  surplus: number
  pending: number
  completed: number
  totalTasks: number
  over: number
}
export type EnvironmentFrame = Record<(typeof targets)[number], number>
const units = {
  spent: { money: 1 },
  budget: { money: 1 },
  income: { money: 1 },
  surplus: { money: 1 },
  pending: {},
  completed: {},
  totalTasks: {},
  over: { money: 1 },
}
const scalar = (d: Readonly<Record<string, number>> | undefined) => !d || Object.keys(d).length === 0

function isCondition(source: string) {
  let text = source.trim()
  while (text.startsWith('(') && text.endsWith(')')) {
    let depth = 0,
      wraps = true
    for (let i = 0; i < text.length - 1; i++) {
      if (text[i] === '(') depth++
      if (text[i] === ')' && --depth === 0) {
        wraps = false
        break
      }
    }
    if (!wraps) break
    text = text.slice(1, -1).trim()
  }
  if (/^(?:0|1)$/.test(text)) return true
  let depth = 0,
    comparisons = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++
    else if (text[i] === ')') depth--
    else if ('<>=!'.includes(text[i])) {
      if (depth !== 0 || (text[i] === '!' && text[i + 1] !== '=')) return false
      comparisons++
      if (text[i + 1] === '=') i++
    }
  }
  return comparisons === 1
}

function dimensions(scalars: readonly string[]) {
  for (const key of scalars)
    if (
      !/^[A-Za-z]\w{0,30}$/.test(key) ||
      Object.hasOwn(units, key) ||
      Object.hasOwn(Object.prototype, key)
    )
      throw Error('无效的环境变量 ' + key)
  return { ...units, ...Object.fromEntries(scalars.map((key) => [key, {}])) }
}
export function environmentCondition(source: string, scalars: readonly string[] = []) {
  const condition = compileExpression(source, dimensions(scalars))
  if (!scalar(condition.dimension) || !isCondition(source)) throw Error('环境条件必须是单一真假判断')
  return condition
}
export function assertEnvironmentBindings(
  bindings: unknown,
  scalars: readonly string[] = [],
): asserts bindings is EnvironmentBinding[] {
  const allowed = dimensions(scalars)
  const parsed = environmentBindingsSchema.parse(bindings)
  for (const b of parsed) {
    environmentCondition(b.when, scalars)
    const value = compileExpression(b.value, allowed)
    if (!scalar(value.dimension)) throw Error('环境值必须是无量纲数值')
  }
}

export function evaluateEnvironment(
  bindings: readonly EnvironmentBinding[],
  facts: EnvironmentFacts,
  states: Readonly<Record<string, number>> = {},
): EnvironmentFrame {
  const names = Object.keys(states)
  assertEnvironmentBindings(bindings, names)
  const allowed = dimensions(names)
  for (const name of names)
    if (!Number.isFinite(states[name])) throw Error('环境变量必须是有限数值 ' + name)
  for (const key of Object.keys(units) as (keyof EnvironmentFacts)[]) {
    if (!Object.hasOwn(facts, key) || typeof facts[key] !== 'number' || !Number.isFinite(facts[key]))
      throw Error(`环境事实 ${key} 必须是有限数值`)
  }
  const frame: EnvironmentFrame = {
    weather: 0,
    scaleTilt: 0,
    fruitCount: 0,
    deskFog: 0,
    lampGlow: 0,
    rain: 1,
    birds: 0,
    wind: 0,
    blockNewTasks: 0,
  }
  const explicit = new Set<string>()
  const env = { ...facts, ...states }
  for (const b of bindings) {
    const condition = compileExpression(b.when, allowed).evaluate(env)
    if (condition !== 0 && condition !== 1) throw Error('环境条件必须得到 0 或 1')
    if (!condition) continue
    const value = compileExpression(b.value, allowed).evaluate(env)
    const v = b.operation === 'add' ? frame[b.target] + value : value
    const clamp = (min: number, max: number) => Math.max(min, Math.min(max, v))
    frame[b.target] =
      b.target === 'scaleTilt'
        ? clamp(-0.28, 0.28)
        : b.target === 'fruitCount'
          ? Math.round(clamp(0, 8))
          : b.target === 'weather' || b.target === 'blockNewTasks'
            ? Number(v >= 0.5)
            : clamp(0, 1)
    explicit.add(b.target)
  }
  if (!explicit.has('rain')) frame.rain = 1 - frame.weather
  if (!explicit.has('birds')) frame.birds = frame.weather
  return frame
}
