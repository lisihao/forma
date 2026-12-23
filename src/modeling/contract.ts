/** A problem belongs to the host. An author can only return data.
 * Validators and (possibly held-out) witnesses never travel in the prompt.
 * All values are numeric magnitudes in declared units, including literals.
 */
import { z } from 'zod'
import { compileExpression } from '../engine/expression'

export type Values = Readonly<Record<string, number>>
export type Port = { unit: string; min: number; max: number; label: string }
export type ModelSpec = {
  key: string
  goal: string
  assumptions: Record<string, string>
  inputs: Record<string, Port>
  outputs: Record<string, Port>
}
export type Check = { ok: boolean; reason: string; evidence?: Values }
export type Problem = {
  spec: ModelSpec
  witnesses: readonly Values[]
  verify: (input: Values, output: Values | null) => Check
}
export type Program = { valid: string; outputs: Record<string, string> }
export type ModelCard = {
  version: 1
  task: string
  units: Record<string, string>
  assumes: string[]
  hypothesis: string
  falsifier: string
  program: Program
}
export type Evaluation = {
  kind: 'verified' | 'infeasible'
  input: Values
  output: Values | null
  check: Check
  elapsedMs: number
}
export type ModelIssue = 'contract' | 'program' | 'domain' | 'counterexample' | 'checker' | 'stale'
export class ModelFault extends Error {
  readonly code: ModelIssue
  readonly path: string
  readonly witness?: Values
  constructor(code: ModelIssue, path: string, message: string, witness?: Values) {
    super(message)
    this.name = 'ModelFault'
    this.code = code
    this.path = path
    this.witness = witness
  }
  toJSON() {
    return { code: this.code, path: this.path, message: this.message, witness: this.witness }
  }
}
export const modelLimits = Object.freeze({
  inputs: 12,
  outputs: 6,
  assumptions: 12,
  witnesses: 256,
  expression: 1024,
  nodes: 256,
  depth: 32,
  totalCharacters: 4096,
  cardBytes: 16384,
})
const name = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/)
  .refine((n) => !Object.hasOwn(Object.prototype, n) && n !== 'prototype', '禁用的变量名')
const text = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .regex(/^[^\p{Cc}]+$/u)
const key = z.string().regex(/^[a-z][a-z0-9.-]{0,62}@[1-9]\d{0,5}$/)
const port = z
  .strictObject({ unit: text(24), min: z.number(), max: z.number(), label: text(80) })
  .refine((p) => p.min <= p.max, '最小值大于最大值')
const specSchema = z.strictObject({
  key,
  goal: text(1400),
  assumptions: z.record(name, text(360)),
  inputs: z.record(name, port),
  outputs: z.record(name, port),
})
const expr = z.string().min(1).max(modelLimits.expression)
const cardSchema = z.strictObject({
  version: z.literal(1),
  task: key,
  units: z.record(name, text(24)),
  assumes: z.array(name).min(1).max(modelLimits.assumptions),
  hypothesis: text(640),
  falsifier: text(640),
  program: z.strictObject({ valid: expr, outputs: z.record(name, expr) }),
})
const message = (e: unknown) => (e instanceof Error ? e.message : '未知错误')
const sameKeys = (a: object, b: object) =>
  Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => Object.hasOwn(b, k))
function checked<T>(schema: z.ZodType<T>, value: unknown, path: string): T {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  const first = result.error.issues[0]
  throw new ModelFault('contract', [path, ...first.path].join('.'), first.message)
}

function validate(spec: ModelSpec): ModelSpec {
  const s = checked(specSchema, spec, 'spec')
  for (const group of ['inputs', 'outputs', 'assumptions'] as const) {
    const n = Object.keys(s[group]).length
    if (n < 1 || n > modelLimits[group])
      throw new ModelFault('contract', group, '字段数量超出上限或为空')
  }
  if (Object.keys(s.inputs).some((k) => Object.hasOwn(s.outputs, k)))
    throw new ModelFault('contract', 'outputs', '输入与输出不能重名')
  return s
}

function values(ports: Record<string, Port>, data: unknown, path: string): Values {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !sameKeys(ports, data))
    throw new ModelFault('domain', path, '字段和任务约定不一致')
  const copy: Record<string, number> = {}
  for (const [k, p] of Object.entries(ports)) {
    const x = (data as Values)[k]
    if (!Number.isFinite(x) || x < p.min || x > p.max)
      throw new ModelFault(
        'domain',
        path + '.' + k,
        p.label + ' 需要在 ' + p.min + ' 到 ' + p.max + ' ' + p.unit + ' 范围内',
      )
    copy[k] = x
  }
  return Object.freeze(copy)
}
function header(s: ModelSpec) {
  const units = Object.fromEntries(
    Object.entries({ ...s.inputs, ...s.outputs }).map(([k, p]) => [k, p.unit]),
  )
  return { version: 1 as const, task: s.key, units, assumes: Object.keys(s.assumptions) }
}
/** Discoverable JSON schema and the task facts only. No witness values, solver or executable hooks. */
export function describe(spec: ModelSpec) {
  const s = validate(spec)
  return {
    ...s,
    limits: modelLimits,
    language:
      'Numeric magnitudes in the stated units. Decimal numbers, parentheses, + - * / < <= > >= == !=, abs round floor ceil min max. Inputs only. No exponent, assignments, code or output dependencies. valid must be 1 for a solution, 0 for proved infeasibility.',
    reply: {
      ...header(s),
      hypothesis: '<relation and competing explanation>',
      falsifier: '<observation or counterexample>',
      program: {
        valid: '<expression>',
        outputs: Object.fromEntries(Object.keys(s.outputs).map((k) => [k, '<expression>'])),
      },
    },
  }
}
export function makeCard(
  spec: ModelSpec,
  program: Program,
  hypothesis: string,
  falsifier: string,
): ModelCard {
  return { ...header(validate(spec)), hypothesis, falsifier, program }
}
function prepare(spec: ModelSpec, raw: unknown) {
  const card = checked(cardSchema, raw, 'card')
  const required = header(spec)
  if (card.task !== spec.key) throw new ModelFault('contract', 'task', '问题或版本不一致')
  if (
    !sameKeys(card.units, required.units) ||
    Object.keys(card.units).some((k) => card.units[k] !== required.units[k])
  )
    throw new ModelFault('contract', 'units', '单位与任务不一致')
  if (
    card.assumes.length !== required.assumes.length ||
    required.assumes.some((k) => !card.assumes.includes(k))
  )
    throw new ModelFault('contract', 'assumes', '必须逐项确认当前假设')
  if (!sameKeys(card.program.outputs, spec.outputs))
    throw new ModelFault('contract', 'outputs', '需要精确匹配输出字段')
  const chars = [card.program.valid, ...Object.values(card.program.outputs)].join('').length
  if (
    chars > modelLimits.totalCharacters ||
    new TextEncoder().encode(JSON.stringify(card)).length > modelLimits.cardBytes
  )
    throw new ModelFault('program', 'program', '程序超过预算')
  const compile = (source: string, path: string) => {
    try {
      const c = compileExpression(source)
      for (const k of c.names) if (!Object.hasOwn(spec.inputs, k)) throw Error('未知输入 ' + k)
      return c.evaluate
    } catch (error) {
      throw new ModelFault('program', 'program.' + path, message(error))
    }
  }
  const predicate = compile(card.program.valid, 'valid')
  const outputs = Object.entries(card.program.outputs).map(
    ([k, v]) => [k, compile(v, 'outputs.' + k)] as const,
  )
  return {
    card,
    chars,
    evaluate(input: Values): Values | null {
      try {
        const v = predicate(input)
        if (v === 0) return null
        if (v !== 1) throw Error('valid 必须返回 0 或 1')
        return values(
          spec.outputs,
          Object.fromEntries(outputs.map(([k, fn]) => [k, fn(input)])),
          'output',
        )
      } catch (e) {
        throw new ModelFault('program', 'program', message(e), input)
      }
    },
  }
}
/** Compile once. The independent host check runs both on admission and on every new input. */
export function admit(problem: Problem, candidate: unknown) {
  const start = performance.now()
  const spec = validate(problem.spec)
  const { verify, witnesses } = problem
  if (
    typeof verify !== 'function' ||
    !Array.isArray(witnesses) ||
    witnesses.length < 1 ||
    witnesses.length > modelLimits.witnesses
  )
    throw new ModelFault('contract', 'witnesses', '需要独立验证器和至少一个验收样本')
  const engine = prepare(spec, candidate)
  let uses = 0
  function check(data: unknown): Evaluation {
    const t0 = performance.now()
    const input = values(spec.inputs, data, 'input')
    const output = engine.evaluate(input)
    let check: Check
    try {
      check = verify(input, output)
      if (
        typeof check?.ok !== 'boolean' ||
        typeof check.reason !== 'string' ||
        !check.reason ||
        (check.evidence !== undefined &&
          (!check.evidence ||
            typeof check.evidence !== 'object' ||
            Array.isArray(check.evidence) ||
            !Object.values(check.evidence).every(Number.isFinite)))
      )
        throw Error('验证器没有返回有效依据')
    } catch (e) {
      throw new ModelFault('checker', 'verify', message(e), input)
    }
    if (!check.ok) throw new ModelFault('counterexample', 'verify', check.reason, input)
    return {
      kind: output === null ? 'infeasible' : 'verified',
      input,
      output,
      check,
      elapsedMs: performance.now() - t0,
    }
  }
  for (const input of witnesses) check(input)
  const audit = Object.freeze({
    witnesses: witnesses.length,
    characters: engine.chars,
    elapsedMs: performance.now() - start,
  })
  return Object.freeze({
    get card() {
      return structuredClone(engine.card)
    },
    audit,
    get uses() {
      return uses
    },
    run(input: Values) {
      const result = check(input)
      uses++
      return result
    },
  })
}
export type AcceptedModel = ReturnType<typeof admit>
export type TokenUsage = { input: number; output: number; cached: number }
export type Author = (
  request: ReturnType<typeof describe>,
) => Promise<{ card: unknown; usage: TokenUsage | null }>
/** A provider has no access to write APIs. Callers must still review and adopt results. */
export async function authorModel(problem: Problem, author: Author) {
  const start = performance.now()
  const response = await author(describe(problem.spec))
  const elapsedMs = performance.now() - start
  const usage = checked(
    z
      .strictObject({
        input: z.int().nonnegative(),
        output: z.int().nonnegative(),
        cached: z.int().nonnegative(),
      })
      .refine((u) => u.cached <= u.input)
      .nullable(),
    response?.usage,
    'usage',
  )
  return { model: admit(problem, response.card), usage, elapsedMs }
}
