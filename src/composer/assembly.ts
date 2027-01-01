import { templateStamp } from './template-info'
import { z } from 'zod'
import { Euler, Vector3 } from 'three'
import { compileExpression } from '../engine/expression'
import { assertPlainData } from '../modeling/plain-data'
import { entityState } from '../world-query/schema'

const ID = /^[a-z][a-z0-9_]{0,22}$/
const key = z
  .string()
  .regex(ID)
  .refine((v) => !Object.hasOwn(Object.prototype, v))
const reserved = new Set([
  'progress',
  'total',
  'position',
  'angle',
  'scale',
  'constructor',
  'prototype',
])
const parameterKey = key.refine((v) => !reserved.has(v) && entityState.keyType.safeParse(v).success)
const text = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\x00-\x1f\x7f]+$/)
const bounded = z.number().finite().min(-100000).max(100000)
const expression = z.union([bounded, z.string().trim().min(1).max(256)])
const vector = z.tuple([expression, expression, expression])
const finish = z.enum([
  'oak',
  'metal',
  'stone',
  'plaster',
  'concrete',
  'brick',
  'slate',
  'water',
  'glass',
  'matte',
  'glow',
])
const shape = z.enum(['box', 'cylinder', 'ellipsoid', 'cone', 'prism', 'pyramid'])

const parameter = z.strictObject({
  key: parameterKey,
  label: text,
  min: bounded,
  max: bounded,
  step: z.number().finite().positive().max(100000),
  unit: z
    .string()
    .trim()
    .max(16)
    .regex(/^[^\x00-\x1f\x7f]*$/),
  initial: bounded,
})
export const interiorUri = z.string().regex(/^depth-interior:\/\/[a-z][a-z0-9-]{0,55}$/)
const interiorFields = {
  interior: interiorUri.optional(),
  exposure: z.number().min(0.2).max(4).optional(),
  glassReflectivity: z.number().min(0).max(1).optional(),
}
const piece = z.strictObject({
  ...interiorFields,
  component: key.optional(),
  shape: shape.optional(),
  size: vector,
  at: vector,
  rotate: vector.optional(),
  pivot: vector.optional(),
  finish,
  tint: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  radius: expression.optional(),
  /** Optional edge break in model metres. Zero keeps a precisely sharp edge. */
  bevel: z.number().finite().min(0).max(0.03).optional(),
  /** Optional upper edge of a four-sided pyramid, along its local X axis. */
  ridge: expression.optional(),
  light: z
    .strictObject({ intensity: z.number().positive().max(100), range: z.number().positive().max(30) })
    .optional(),
  repeat: expression.optional(),
  offset: vector.optional(),
})
const step = z.strictObject({
  id: key,
  title: text,
  after: z.array(key).max(28).optional(),
  pieces: z.array(piece).min(1).max(512),
})
export const assemblyComponent = z.strictObject({
  id: key,
  title: text,
  parameters: z.array(parameterKey).max(20),
})
export const assemblyChanges = z.strictObject({
  format: z.literal('forma.design-change/1'),
  summary: text,
  removeSteps: z.array(key).max(28),
  removeComponents: z.array(key).max(64),
  removeParameters: z.array(parameterKey).max(20),
  parameters: z.array(parameter).max(20),
  components: z.array(assemblyComponent).max(64),
  steps: z.array(step).max(28),
})
const coreSchema = z.strictObject({
  template: templateStamp.optional(),
  position: z
    .tuple([z.number().finite().min(-10000).max(10000), z.number().finite().min(-10000).max(10000)])
    .default([0, 0]),
  angle: bounded.default(0),
  scale: z.number().finite().min(0.005).max(3),
  progress: z.number().int().nonnegative().max(28).optional(),
  values: z.record(parameterKey, bounded).default({}),
  design: z.strictObject({
    enterable: z.boolean().optional(),
    parameters: z.array(parameter).max(20),
    components: z.array(assemblyComponent).max(64).optional(),
    steps: z.array(step).min(1).max(28),
  }),
})
// Transfers contain the parameter schema and pure blueprint, never a
// placement, in-progress playback, unrelated workspace state or a second stamp.
export const templateBlueprint = coreSchema.pick({ scale: true, angle: true, design: true })
type Parsed = z.infer<typeof coreSchema>

export type AssemblyPiece = {
  interior?: string
  exposure?: number
  glassReflectivity?: number
  component?: string
  shape: z.infer<typeof shape>
  size: [number, number, number]
  at: [number, number, number]
  rotate: [number, number, number]
  finish: z.infer<typeof finish>
  tint?: string
  light?: { intensity: number; range: number }
  radius: number
  bevel?: number
  ridge?: number
}
type Compilation = {
  progress: number
  values: Record<string, number>
  steps: { id: string; title: string; pieces: AssemblyPiece[] }[]
}
const compilationCache = new WeakMap<object, Compilation>()
const expressionCache = new Map<string, ReturnType<typeof compileExpression>>()
function programFor(source: string) {
  const cached = expressionCache.get(source)
  if (cached) {
    expressionCache.delete(source)
    expressionCache.set(source, cached)
    return cached
  }
  const program = compileExpression(source)
  if (expressionCache.size >= 512) expressionCache.delete(expressionCache.keys().next().value!)
  expressionCache.set(source, program)
  return program
}

function onStep(value: number, min: number, step: number) {
  const n = (value - min) / step
  const tolerance = Math.max(1e-8, Number.EPSILON * 16 * Math.max(1, Math.abs(n)))
  return Number.isFinite(n) && Math.abs(n - Math.round(n)) <= tolerance
}

function makeCompilation(c: Parsed): Compilation {
  const values: Record<string, number> = Object.create(null)
  for (const p of c.design.parameters) {
    if (Object.hasOwn(values, p.key)) throw Error('重复参数 ' + p.key)
    if (p.min >= p.max || p.initial < p.min || p.initial > p.max || !onStep(p.initial, p.min, p.step))
      throw Error('参数初始值超出范围或未对齐步长 ' + p.key)
    const v = Object.hasOwn(c.values, p.key) ? c.values[p.key] : p.initial
    if (v < p.min || v > p.max || !onStep(v, p.min, p.step))
      throw Error('参数值超出范围或未对齐步长 ' + p.key)
    values[p.key] = v
  }
  for (const name of Object.keys(c.values))
    if (!Object.hasOwn(values, name)) throw Error('未知参数 ' + name)
  if (c.progress !== undefined && c.progress > c.design.steps.length) throw Error('进度超过步骤数')

  const components = new Map((c.design.components ?? []).map((part) => [part.id, part]))
  if (components.size !== (c.design.components ?? []).length) throw Error('重复部件 ID')
  const bindings = new Map<string, string>()
  for (const part of components.values()) {
    if (new Set(part.parameters).size !== part.parameters.length) throw Error('重复部件参数 ' + part.id)
    for (const name of part.parameters) {
      if (!Object.hasOwn(values, name)) throw Error('未知部件参数 ' + name)
      if (bindings.has(name)) throw Error('参数不能属于多个部件 ' + name)
      bindings.set(name, part.id)
    }
  }
  const steps = new Map(c.design.steps.map((s) => [s.id, s]))
  for (const id of components.keys()) if (steps.has(id)) throw Error('部件与步骤 ID 重复 ' + id)
  const usedComponents = new Set<string>()
  for (const s of c.design.steps)
    for (const p of s.pieces) {
      if (p.component && !components.has(p.component)) throw Error('未知部件 ' + p.component)
      if (p.component) usedComponents.add(p.component)
      const expressions = [
        ...p.size,
        ...p.at,
        ...(p.rotate ?? []),
        ...(p.pivot ?? []),
        ...(p.offset ?? []),
        p.repeat,
        p.ridge,
        p.radius,
      ]
      for (const e of expressions)
        if (typeof e === 'string') {
          for (const name of programFor(e).names) {
            const owner = bindings.get(name)
            if (owner && owner !== p.component) throw Error('部件参数用于其他构件 ' + name)
          }
        }
    }
  for (const id of components.keys()) if (!usedComponents.has(id)) throw Error('部件没有构件 ' + id)
  if (steps.size !== c.design.steps.length) throw Error('重复步骤 ID')
  if (c.design.steps.reduce((n, s) => n + s.pieces.length, 0) > 512) throw Error('构件模板超过上限')
  for (const s of c.design.steps) {
    const parents = s.after ?? []
    if (new Set(parents).size !== parents.length) throw Error('重复步骤依赖 ' + s.id)
    for (const name of parents) if (!steps.has(name)) throw Error('未知步骤依赖 ' + name)
  }
  const completed = new Set<string>()
  const ordered: Parsed['design']['steps'] = []
  while (ordered.length < steps.size) {
    const next = c.design.steps.find(
      (s) => !completed.has(s.id) && (s.after ?? []).every((id) => completed.has(id)),
    )
    if (!next) throw Error('步骤依赖存在循环')
    ordered.push(next)
    completed.add(next.id)
  }

  function number(e: z.infer<typeof expression>): number {
    let value: number
    if (typeof e === 'number') value = e
    else {
      if (!/^[a-zA-Z0-9_+\-*/().\s]+$/.test(e) || /[a-zA-Z_][a-zA-Z0-9_]*\s*\(/.test(e))
        throw Error('表达式仅支持参数和四则运算')
      const program = programFor(e)
      for (const name of program.names)
        if (!Object.hasOwn(values, name)) throw Error('表达式引用未知参数 ' + name)
      value = program.evaluate(values)
    }
    if (!Number.isFinite(value) || Math.abs(value) > 100000) throw Error('计算值超出范围')
    return value
  }
  function vec(v: z.infer<typeof vector>): [number, number, number] {
    return [number(v[0]), number(v[1]), number(v[2])]
  }
  let expanded = 0
  let lights = 0
  const result = ordered.map((s) => {
    const pieces: AssemblyPiece[] = []
    for (const p of s.pieces) {
      if (p.interior && (p.finish !== 'glass' || (p.shape ?? 'box') !== 'box'))
        throw Error('窗景只能用于平面玻璃构件')
      const size = vec(p.size)
      if (size.some((v) => v <= 0)) throw Error('构件尺寸必须为正数')
      const at = vec(p.at),
        rotate = p.rotate ? vec(p.rotate) : ([0, 0, 0] as [number, number, number])
      const pivot = p.pivot ? vec(p.pivot) : ([0, 0, 0] as [number, number, number])
      const rotatedPivot = new Vector3(...pivot).applyEuler(
        new Euler(...(rotate.map((v) => (v * Math.PI) / 180) as [number, number, number])),
      )
      const offset = p.offset ? vec(p.offset) : ([0, 0, 0] as [number, number, number])
      const radius = p.radius === undefined ? 0 : number(p.radius)
      if (radius < 0) throw Error('圆角半径不能为负数')
      const ridge = p.ridge === undefined ? undefined : number(p.ridge)
      if (ridge !== undefined && (p.shape !== 'pyramid' || ridge <= 0 || ridge >= size[0]))
        throw Error('棱锥顶部棱长须在零与底面宽度之间')
      const repeat = p.repeat === undefined ? 1 : number(p.repeat)
      if (!Number.isSafeInteger(repeat) || repeat < 1 || repeat > 1536)
        throw Error('重复数必须为正整数')
      expanded += repeat
      if (p.light) {
        lights += repeat
        if (p.finish !== 'glow' || lights > 3)
          throw Error('仅发光构件可设置局部光源，每件模型至多三盏。')
      }
      if (expanded > 1536) throw Error('展开构件超过上限')
      for (let i = 0; i < repeat; i++) {
        const position = at.map(
          (v, axis) => v + i * offset[axis] + pivot[axis] - rotatedPivot.getComponent(axis),
        ) as [number, number, number]
        if (position.some((v) => !Number.isFinite(v) || Math.abs(v) > 100000))
          throw Error('构件位置超出范围')
        const yaw = (c.angle * Math.PI) / 180
        const x = c.position[0] + c.scale * (position[0] * Math.cos(yaw) + position[2] * Math.sin(yaw))
        const y = c.scale * position[1]
        const z = c.position[1] + c.scale * (position[2] * Math.cos(yaw) - position[0] * Math.sin(yaw))
        const extent = (c.scale * Math.hypot(...size)) / 2
        if ([x, y, z].some((v) => Math.abs(v) + extent > 10000)) throw Error('世界空间构件超出范围')
        pieces.push({
          ...(p.component ? { component: p.component } : {}),
          shape: p.shape ?? 'box',
          size: [...size],
          at: position,
          rotate: [...rotate],
          finish: p.finish,
          ...(p.interior && {
            interior: p.interior,
            exposure: p.exposure ?? 1,
            glassReflectivity: p.glassReflectivity ?? 0.17,
          }),
          ...(p.tint === undefined ? {} : { tint: p.tint }),
          ...(p.light ? { light: { ...p.light } } : {}),
          radius,
          ...(p.bevel === undefined ? {} : { bevel: p.bevel }),
          ...(ridge === undefined ? {} : { ridge }),
        })
      }
    }
    return { id: s.id, title: s.title, pieces }
  })
  return { progress: c.progress ?? ordered.length, values: { ...values }, steps: result }
}

export const assemblySchema = coreSchema.superRefine((c, ctx) => {
  try {
    compilationCache.set(c, makeCompilation(c))
  } catch (error) {
    ctx.addIssue({ code: 'custom', message: error instanceof Error ? error.message : '装配数据无效' })
  }
})
export type AssemblyConfig = z.infer<typeof assemblySchema>

/** Compile validated declarative steps, preserving stable identities and dependency order. */
export function compileAssembly(input: AssemblyConfig): Compilation {
  assertPlainData(input)
  const parsed = assemblySchema.parse(input)
  const compiled = compilationCache.get(parsed)
  if (!compiled) throw Error('装配未完成验证')
  return compiled
}
