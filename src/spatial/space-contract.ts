import { z } from 'zod'
import { toolSchema, units } from './program'
import type { Room } from './floor'
import { packAssembly, type Assembly, type Piece } from './upholstery'
import { worldParts } from './footprint'
import type { Units } from '../engine/expression'
import { symbolicDimension } from '../engine/symbolic-unit'
import {
  assertEnvironmentBindings,
  environmentBindingsSchema,
  type EnvironmentBinding,
} from './environment'

const coord = z.number().min(-48).max(48)
const measurementUnit = z
  .string()
  .min(1)
  .max(48)
  .refine((text) => {
    if (
      !/^[A-Za-z][A-Za-z0-9]{0,11}(?:\^-?[1-9][0-9]?)?(?:[*/][A-Za-z][A-Za-z0-9]{0,11}(?:\^-?[1-9][0-9]?)?)*$/.test(
        text,
      )
    )
      return false
    try {
      symbolicDimension(text)
      return true
    } catch {
      return false
    }
  })
const theta = z.number().min(-100000).max(100000)
const size = z.number().min(0.002).max(24)
const position = { x: coord, z: coord }
const pose = z.strictObject({ ...position, yaw: theta })
const rect = pose.extend({ w: size, d: size })
const key = z.string().min(1).max(4096)
const id = z.string().regex(/^i[1-9][0-9]{0,11}$/)
const slot = z.number().int().min(0).max(219)
const money = z.number().int().min(0).max(1e11)
const reading = z.number().min(-1e12).max(1e12)
const fields = z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,30}$/), reading)
const ref = { id, index: slot }
export const itemSchema = z.strictObject({ id, key, pose, fields })
const partSchema = z.strictObject({
  ...ref,
  host: id.nullable(),
  ...position,
  y: z.number().min(0).max(24),
  yaw: theta,
  tilt: theta,
  roll: theta,
})
export const layoutSchema = z.strictObject({
  objects: z.array(itemSchema).max(16),
  parts: z.array(partSchema).max(160),
  focus: id.nullable(),
})
export type Layout = z.infer<typeof layoutSchema>
export type Instance = Layout['objects'][number]
export type Binding = Layout['parts'][number]
const runtimeTool = z.strictObject({
  id: z.string().regex(/^t[1-9][0-9]{0,11}$/),
  def: toolSchema,
  memory: z.array(layoutSchema.extend({ metric: reading.optional() })).max(6),
  reading: reading.optional(),
  previous: reading.optional(),
  subject: id.optional(),
})
const stateName = z.string().regex(/^[A-Za-z]\w{0,30}$/)
const charId = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/)
const actionName = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/)
const colorInt = z.number().int().min(0).max(0xffffff)

export const lightBindingSchema = z.strictObject({
  field: stateName,
  x: coord,
  y: z.number().min(0).max(24),
  z: coord,
  color: colorInt,
  cdPerUnit: z.number().positive().max(1e6),
  rangeM: z.number().min(0.01).max(200),
  part: slot.optional(),
})
export const appearanceBindingSchema = z.strictObject({
  light: lightBindingSchema.optional(),
  fitAsset: z
    .string()
    .max(256)
    .regex(/^\/objects\/[a-zA-Z0-9_-]+\.glb$/)
    .optional(),
  shape: z.enum(['tower', 'vessel', 'stack', 'grove', 'exhibit', 'gauge', 'mesh']).optional(),
  variant: z.enum(['unit', 'crate', 'carton']).optional(),
  heightField: stateName.optional(),
  heightMin: z.number().min(0.05).max(12).optional(),
  heightMax: z.number().min(0.05).max(12).optional(),
  color: colorInt.optional(),
  alertColor: colorInt.optional(),
  activeField: stateName.optional(),
  activeColor: colorInt.optional(),
  labelField: stateName.optional(),
  labelUnit: z.string().max(16).optional(),
  assetUrl: z
    .string()
    .max(256)
    .regex(/^[a-zA-Z0-9_./-]+$/)
    .optional(),
})
export type AppearanceBinding = z.infer<typeof appearanceBindingSchema>

export const roomEnclosureSchema = z.strictObject({
  height: z.number().min(2).max(8),
  finish: z.literal('daylight').optional(),
  floorColor: colorInt.optional(),
  wallColor: colorInt.optional(),
  windowWall: z.enum(['left', 'right', 'back', 'none']).optional(),
  doorwayWall: z.enum(['left', 'right', 'back', 'none']).optional(),
  rug: z
    .strictObject({
      x: coord,
      z: coord,
      w: size,
      d: size,
      color: colorInt.optional(),
    })
    .optional(),
})

export const characterSpecSchema = z.strictObject({
  id: charId,
  name: z.string().trim().min(1).max(48),
  role: z.string().trim().min(1).max(48).optional(),
  modelKey: z.string().min(1).max(128).optional(),
  pose,
  greeting: z.string().trim().min(1).max(200),
  lines: z
    .array(
      z.strictObject({
        when: z.string().trim().min(1).max(256),
        say: z.string().trim().min(1).max(240),
      }),
    )
    .max(16),
  canSit: z.boolean().optional(),
  canWalk: z.boolean().optional(),
})
export type CharacterSpec = z.infer<typeof characterSpecSchema>

const characterRuntimeSchema = z.strictObject({
  id: charId,
  pose,
  sittingOn: id.nullable().optional(),
  lastLine: z.string().max(240).optional(),
})
export type CharacterState = z.infer<typeof characterRuntimeSchema>

export const worldSchema = z.strictObject({
  layout: layoutSchema,
  budgetFen: money,
  clearance: z.number().min(0).max(10),
  basket: z.array(z.strictObject({ id, key })).max(120),
  tools: z.array(runtimeTool).max(8),
  states: z.record(stateName, reading).optional(),
  clockSec: z.number().min(0).max(1e9).optional(),
  characters: z.array(characterRuntimeSchema).max(8).optional(),
})
export type World = z.infer<typeof worldSchema>
export type Installed = World['tools'][number]
export const saveSchema = z.strictObject({
  format: z.literal('forma.room/1'),
  dependencies: z.string().max(12_000_000),
  sequence: z.number().int().min(0).max(999999999999),
  world: worldSchema,
})
const baseOperation = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('trial'), key, pose: pose.optional() }),
  z.strictObject({ op: z.literal('add'), key, pose: pose.optional() }),
  z.strictObject({ op: z.literal('focus'), id }),
  z.strictObject({ op: z.literal('remove'), id }),
  z.strictObject({ op: z.literal('move'), id, pose }),
  z.strictObject({
    op: z.literal('place'),
    ids: z.array(id).min(1).max(4),
    extra: z.number().min(0).max(10),
  }),
  z.strictObject({
    op: z.literal('drop'),
    ...ref,
    ...position,
    yaw: theta,
    flat: z.union([z.boolean(), z.literal('auto')]),
    host: id.nullable().optional(),
  }),
  z.strictObject({ op: z.literal('return'), id, index: slot.optional() }),
  z.strictObject({ op: z.literal('basket'), id, include: z.boolean() }),
  z.strictObject({ op: z.literal('rules'), budgetFen: money, clearance: z.number().min(0).max(10) }),
  z.strictObject({ op: z.literal('set'), id, fields }),
  z.strictObject({ op: z.literal('click'), id }),
  z.strictObject({ op: z.literal('tick'), elapsedSec: z.number().positive().max(3600) }),
  z.strictObject({ op: z.literal('setState'), name: stateName, value: reading }),
  z.strictObject({
    op: z.literal('moveCharacter'),
    characterId: charId,
    pose,
    sittingOn: id.nullable().optional(),
  }),
  z.strictObject({ op: z.literal('install'), tool: toolSchema }),
  z.strictObject({ op: z.literal('forget'), tool: z.string().max(24) }),
  z.strictObject({
    op: z.literal('restore'),
    tool: z.string().max(24),
    at: z.union([z.number().int().min(0).max(5), z.literal('different')]),
  }),
])
export const customActionSchema = z.strictObject({
  name: actionName,
  label: z.string().trim().min(1).max(48),
  description: z.string().trim().max(160).optional(),
  steps: z.array(baseOperation).min(1).max(16),
})
export type CustomAction = z.infer<typeof customActionSchema>
export const operation = z.discriminatedUnion('op', [
  ...baseOperation.options,
  z.strictObject({ op: z.literal('action'), name: actionName }),
])
export type Change = z.infer<typeof operation>
export type Article = {
  key: string
  name: string
  priceFen?: number
  model?: Assembly
  fields?: Record<string, number>
  fixedYaw?: number
  fixedPose?: { x: number; z: number; yaw: number }
  appearance?: AppearanceBinding
}
export type StateSpec = { value: number; min: number; max: number; unit?: string }
export type Definition = {
  space: string
  room: Room
  catalogue: Article[]
  budgetFen: number
  uncertainty: number
  /** Optional pointer grid in metres. Explicit API poses are never rounded. */
  dragStep?: number
  boundsPolicy?: 'clamp' | 'report'
  movement?: { keepClear?: boolean; allowParts?: boolean }
  measurements?: Record<string, { unit: string; min: number; max: number; integer?: boolean }>
  references?: Record<string, { key: string; field: string }>
  constants?: Record<string, { unit: string; value: number }>
  states?: Record<string, StateSpec>
  environmentBindings?: EnvironmentBinding[]
  characters?: CharacterSpec[]
  actions?: CustomAction[]
}
const nonnegative = z.number().min(0).max(10)
export const modelSchema = z.object({
  height: size,
  area: z.number().positive().max(600),
  shape: z.strictObject({ w: size, d: size, parts: z.array(rect).min(1).max(48).optional() }),
  pieces: z
    .array(
      z.strictObject({
        ...position,
        y: coord,
        yaw: theta,
        tilt: theta,
        roll: theta,
        w: size,
        h: size,
        d: size,
        role: z.enum([
          'seat',
          'back',
          'pillow',
          'bolster',
          'headrest',
          'base',
          'arm',
          'frame',
          'leg',
          'module',
          'platform',
        ]),
        r: nonnegative,
        puff: nonnegative,
        form: z.number().int().min(0).max(4),
        finish: z.number().int().min(0).max(4),
        color: z.number().int().min(0).max(0xffffff),
        stitching: z.number().min(-100).max(100),
        ground: z.boolean(),
        alert: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(220),
})
export const manifest = z.strictObject({
  space: z.string().min(1).max(1024),
  dragStep: z.number().min(0.0001).max(24).optional(),
  boundsPolicy: z.enum(['clamp', 'report']).optional(),
  movement: z
    .strictObject({ keepClear: z.boolean().optional(), allowParts: z.boolean().optional() })
    .optional(),
  budgetFen: money,
  uncertainty: nonnegative,
  room: z.strictObject({
    w: size,
    d: size,
    clearance: nonnegative,
    obstacles: z.array(rect).max(64),
    route: z.array(z.strictObject(position)).max(512),
    enclosure: roomEnclosureSchema.optional(),
  }),
  catalogue: z
    .array(
      z.strictObject({
        key,
        name: z.string().min(1).max(500),
        priceFen: money.optional(),
        model: modelSchema.optional(),
        fields: fields.optional(),
        fixedYaw: theta.optional(),
        fixedPose: pose.optional(),
        appearance: appearanceBindingSchema.optional(),
      }),
    )
    .min(1)
    .max(1500),
  measurements: z
    .record(
      z.string().regex(/^[A-Za-z]\w{0,30}$/),
      z.strictObject({
        unit: measurementUnit,
        min: reading,
        max: reading,
        integer: z.boolean().optional(),
      }),
    )
    .optional(),
  references: z
    .record(
      z.string().regex(/^[A-Za-z]\w{0,30}$/),
      z.strictObject({
        key,
        field: z.string().regex(/^[A-Za-z]\w{0,30}$/),
      }),
    )
    .optional(),
  constants: z
    .record(
      z.string().regex(/^[A-Za-z]\w{0,30}$/),
      z.strictObject({
        value: reading,
        unit: z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,11}(?:\/cm[123]?)?$/),
      }),
    )
    .optional(),
  states: z
    .record(
      stateName,
      z.strictObject({
        value: reading,
        min: reading,
        max: reading,
        unit: measurementUnit.optional(),
      }),
    )
    .optional(),
  environmentBindings: environmentBindingsSchema.optional(),
  characters: z.array(characterSpecSchema).max(8).optional(),
  actions: z.array(customActionSchema).max(16).optional(),
})

export function checkFields(def: Definition, fields: Record<string, number>) {
  for (const [name, value] of Object.entries(fields)) {
    const m = def.measurements?.[name]
    if (
      !m ||
      !Object.hasOwn(def.measurements!, name) ||
      (m.integer && !Number.isSafeInteger(value)) ||
      value < m.min ||
      value > m.max ||
      !Number.isFinite(value)
    )
      throw Error('测量值超出声明范围 · ' + name)
  }
}
export function customUnits(def: Definition): Units {
  const result: Record<string, Record<string, number>> = Object.create(null)
  const unit = (text: string) => {
    const [name, denominator] = text.split('/')
    if (
      Object.hasOwn(Object.prototype, name) ||
      ['prototype', 'length', 'money', 'count'].includes(name)
    )
      throw Error('无效的基础单位 · ' + name)
    const dimension: Record<string, number> =
      name === 'cm'
        ? { length: 1 }
        : name === 'CNY'
          ? { money: 1 }
          : name === 'scalar'
            ? {}
            : { [name]: 1 }
    if (denominator) {
      const power = (dimension.length ?? 0) - Number(denominator.slice(2) || 1)
      if (power) dimension.length = power
      else delete dimension.length
    }
    return dimension
  }
  const measured = (text: string) => {
    const signature: Record<string, number> = Object.create(null)
    for (const [symbol, exponent] of Object.entries(symbolicDimension(text))) {
      for (const [d, power] of Object.entries(unit(symbol))) {
        signature[d] = (signature[d] ?? 0) + power * exponent
        if (!signature[d]) delete signature[d]
      }
    }
    return signature
  }
  for (const [name, m] of Object.entries(def.measurements ?? {})) result[name] = measured(m.unit)
  for (const [name, m] of Object.entries(def.constants ?? {})) result[name] = unit(m.unit)
  for (const [name, s] of Object.entries(def.states ?? {})) result[name] = measured(s.unit ?? 'scalar')
  for (const [alias, ref] of Object.entries(def.references ?? {})) {
    const dim = Object.hasOwn(def.measurements ?? {}, ref.field)
      ? result[ref.field]
      : ['x', 'z', 'margin', 'width', 'depth', 'price'].includes(ref.field)
        ? units[ref.field]
        : undefined
    if (!dim || !def.catalogue.some((item) => item.key === ref.key))
      throw Error('跨物件引用不存在 · ' + alias)
    result[alias] = { ...dim }
  }
  return result
}
export function validateDefinition(def: Definition) {
  const result = manifest.safeParse(def)
  if (!result.success)
    throw Error(
      '应用定义无效 · ' + result.error.issues[0].path.join('.') + ' ' + result.error.issues[0].message,
    )
  if (new Set(def.catalogue.map((item) => item.key)).size !== def.catalogue.length)
    throw Error('商品或物件标识重复')
  const names = [
    ...Object.keys(def.measurements ?? {}),
    ...Object.keys(def.references ?? {}),
    ...Object.keys(def.constants ?? {}),
    ...Object.keys(def.states ?? {}),
  ]
  if (names.length > 48 || Object.keys(def.measurements ?? {}).length > 24)
    throw Error('自定义字段超出容量')
  if (
    new Set(names).size !== names.length ||
    names.some(
      (name) =>
        Object.hasOwn(units, name) ||
        Object.hasOwn(Object.prototype, name) ||
        ['previous', 'prototype'].includes(name),
    )
  )
    throw Error('测量、常数、状态和引用必须使用不同的有效字段名')
  customUnits(def)
  if (def.environmentBindings)
    assertEnvironmentBindings(
      def.environmentBindings,
      Object.keys(def.states ?? {}).filter((k) => (def.states![k].unit ?? 'scalar') === 'scalar'),
    )
  for (const [name, state] of Object.entries(def.states ?? {})) {
    if (state.min > state.max || state.value < state.min || state.value > state.max)
      throw Error('命名状态初值超出声明范围 · ' + name)
  }
  if (def.characters && new Set(def.characters.map((c) => c.id)).size !== def.characters.length)
    throw Error('人物标识重复')
  if (def.actions && new Set(def.actions.map((a) => a.name)).size !== def.actions.length)
    throw Error('自定义动作名称重复')
  for (const [name, field] of Object.entries(def.measurements ?? {})) {
    if (
      field.min > field.max ||
      Object.hasOwn(Object.prototype, name) ||
      Object.hasOwn(Object.prototype, field.unit) ||
      [
        'price',
        'width',
        'depth',
        'total',
        'margin',
        'budget',
        'x',
        'z',
        'count',
        'items',
        'clear',
        'previous',
        'prototype',
      ].includes(name)
    )
      throw Error('无效的测量字段 · ' + name)
  }
  for (const item of def.catalogue) {
    if (
      item.fixedPose &&
      item.fixedYaw !== undefined &&
      Math.abs(item.fixedPose.yaw - item.fixedYaw) > 1e-8
    )
      throw Error('固定位置与锁定朝向不一致 · ' + item.key)
    if (item.appearance?.fitAsset && item.appearance.assetUrl)
      throw Error('请选择原始网格或部件适配中的一种')
    const light = item.appearance?.light
    if (light) {
      if (
        !Object.hasOwn(item.fields ?? {}, light.field) ||
        !def.measurements?.[light.field] ||
        def.measurements[light.field].min < 0
      )
        throw Error('灯光需要绑定物件上已有的非负测量字段')
      if (light.part !== undefined && !item.model?.pieces[light.part]) throw Error('发光部件不存在')
    }
    if (item.model) {
      const origin = { x: 0, z: 0, yaw: 0 }
      packAssembly(item.model, origin, 1, false)
      worldParts(item.model.shape, origin)
    }
    checkFields(def, item.fields ?? {})
  }
}

/** Compose a stack of rounded solids without any product-specific adapter. */
export function solids(
  parts: Array<Pick<Piece, 'role' | 'x' | 'y' | 'z' | 'w' | 'h' | 'd' | 'color'> & Partial<Piece>>,
): Assembly {
  if (!parts.length) throw Error('至少需要一个实体')
  const pieces = parts.map((p) => ({
    yaw: 0,
    tilt: 0,
    roll: 0,
    puff: 0,
    form: 0,
    finish: 3,
    r: Math.min(p.w, p.h, p.d) * 0.08,
    stitching: 0,
    ground: p.y - p.h / 2 <= 0.01,
    ...p,
  }))
  const width = (p: Piece) => Math.abs(p.w * Math.cos(p.yaw)) + Math.abs(p.d * Math.sin(p.yaw))
  const depth = (p: Piece) => Math.abs(p.d * Math.cos(p.yaw)) + Math.abs(p.w * Math.sin(p.yaw))
  const w = Math.max(...pieces.map((p) => 2 * Math.abs(p.x) + width(p)))
  const d = Math.max(...pieces.map((p) => 2 * Math.abs(p.z) + depth(p)))
  return { shape: { w, d }, height: Math.max(...pieces.map((p) => p.y + p.h / 2)), area: w * d, pieces }
}
export type Review = {
  revision: number
  change: Change
  after: World
  summary: string
  examined: number
}
