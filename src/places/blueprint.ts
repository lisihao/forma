import { z } from 'zod'
import { planSchema } from './room'
import { compileExpression } from '../engine/expression'
import { type Numbers, bytes } from '../engine/runtime'
import { pigments, profileFor, prop } from './props'
import { vesselStats } from './pottery'
import { solid, type Solid, type Vec } from './solid'

export const kinds = [
  'vase',
  'bowl',
  'cup',
  'bottle',
  'book',
  'lamp',
  'sculpture',
  'planter',
  'clock',
] as const
export const tones = ['jade', 'milk', 'ink', 'ember', 'ocean', 'honey'] as const
export const kindNames = {
  vase: '花瓶',
  bowl: '陶碗',
  cup: '茶杯',
  bottle: '长颈瓶',
  book: '书',
  lamp: '台灯',
  sculpture: '雕塑',
  planter: '盆栽',
  clock: '台钟',
  custom: '自定义物件',
}
export const toneNames = {
  jade: '青瓷',
  milk: '月白',
  ink: '墨黑',
  ember: '柿红',
  ocean: '海蓝',
  honey: '琥珀',
}
export const skies = { coast: '海岸', grove: '林间', dusk: '暮色' }
export const layouts = { pavilion: '工坊', loft: '书阁', court: '庭院' }
const line = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .regex(/^[^\u0000-\u001f\u007f]+$/u)
const text = line(32)
const finite = z.number().min(-1e7).max(1e7)
const seed = z.number().int().min(0).max(0x7fffffff)
const key = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/)
  .refine((k) => !(k in Object.prototype) && k !== 'prototype', '标识符不可使用保留字')
const expr = line(192)
const scalar = z.union([finite, expr])
const triple = z.tuple([scalar, scalar, scalar])
const part = z.strictObject({
  shape: z.enum(['box', 'oval', 'tube', 'capsule', 'ring']),
  at: triple,
  size: triple,
  rot: triple.optional(),
  round: scalar.optional(),
  color: z.number().int().min(0).max(0xffffff).optional(),
  material: z
    .enum([
      'matte',
      'wood',
      'stone',
      'paper',
      'cloth',
      'brass',
      'glaze',
      'clay',
      'leaves',
      'light',
      'leather',
      'ink',
      'steel',
      'woven',
    ])
    .optional(),
  show: expr.optional(),
})
const action = z.strictObject({ label: line(16), when: expr.optional(), set: z.record(key, scalar) })
export const toolSchema = z
  .strictObject({
    label: line(12),
    unit: line(8),
    start: z.number().int().min(-1e6).max(1e6),
    step: z.number().int().min(-1e6).max(1e6),
    goal: z.number().int().min(-1e6).max(1e6),
    action: line(12),
  })
  .refine((t) => (t.goal - t.start) * t.step > 0, '计数方向和目标不一致')
export type Tool = z.infer<typeof toolSchema>
const measure = z.strictObject({
  label: line(20),
  value: expr,
  unit: line(10).optional(),
  goal: finite.optional(),
  start: finite.optional(),
})
const vessel = z.strictObject({
  height: finite,
  base: finite,
  belly: finite,
  lip: finite,
  waistHeight: finite,
  wall: finite,
})
const coordinate = z.number().min(-5).max(5)
const item = z.strictObject({
  id: key.optional(),
  fields: z.record(key, finite).optional(),
  tag: key.optional(),
  proxy: z
    .strictObject({ radius: z.number().min(0.001).max(0.56), height: z.number().min(0.002).max(1.4) })
    .optional(),
  look: z.strictObject({ assetKey: key }).optional(),
  kind: z.enum([...kinds, 'custom']),
  name: text,
  tone: z.enum(tones).optional(),
  seed: seed.optional(),
  info: line(240).optional(),
  continuous: z.boolean().optional(),
  author: text.optional(),
  pages: z.array(z.string().max(800)).max(16).optional(),
  vessel: vessel.optional(),
  lit: z.boolean().optional(),
  loaned: z.boolean().optional(),
  stored: z.boolean().optional(),
  surface: key.optional(),
  x: coordinate.optional(),
  z: coordinate.optional(),
  yaw: z.number().min(-100).max(100).optional(),
  include: expr.optional(),
  parts: z.array(part).min(1).max(36).optional(),
  actions: z.array(action).max(6).optional(),
  metrics: z.array(measure).max(6).optional(),
})
const resident = z.strictObject({
  name: text,
  style: z.enum(['potter', 'reader']),
  role: line(30).optional(),
  intro: line(180).optional(),
})
const schema = z.strictObject({
  statement: z
    .strictObject({ title: text, when: expr.optional(), metrics: z.array(measure).min(1).max(4) })
    .optional(),
  version: z.literal(1).optional(),
  room: planSchema.optional(),
  title: text,
  sky: z.enum(['coast', 'grove', 'dusk']).optional(),
  layout: z.enum(['pavilion', 'loft', 'court']).optional(),
  seed: seed.optional(),
  resident: text.optional(),
  style: z.enum(['potter', 'reader']).optional(),
  role: line(30).optional(),
  intro: line(180).optional(),
  guests: z.array(resident).max(2).optional(),
  items: z.array(item).max(16),
  state: z.record(key, finite).optional(),
  extensions: z
    .array(z.strictObject({ key, version: z.number().int().min(1).max(65535), data: z.json() }))
    .max(8)
    .optional(),
})
export type PlaceSpec = z.input<typeof schema>
export type ItemSpec = z.input<typeof item>
type With<T, K extends keyof T> = T & Required<Pick<T, K>>
export type Item = With<ItemSpec, 'id' | 'tone' | 'seed' | 'surface' | 'x' | 'z' | 'yaw'>
export type World = Omit<
  With<PlaceSpec, 'version' | 'seed' | 'state' | 'sky' | 'layout' | 'style'>,
  'items'
> & { items: Item[] }
export type Resident = z.input<typeof resident> & { id: string }
export const materialsByKind = {
  vase: 'glaze',
  bottle: 'glaze',
  cup: 'glaze',
  bowl: 'glaze',
  book: 'cloth',
  lamp: 'brass',
  clock: 'wood',
  sculpture: 'stone',
  planter: 'clay',
  custom: 'matte',
} as const
export function people(w: World): Resident[] {
  const residents: Resident[] = []
  if (w.resident)
    residents.push({ id: 'host', name: w.resident, style: w.style, role: w.role, intro: w.intro })
  for (const [i, entry] of (w.guests ?? []).entries())
    residents.push({ ...entry, id: 'guest' + (i + 1) })
  return residents
}
export function hash(text: string) {
  let num = 0x123ab
  for (const c of text) num = Math.imul(num ^ c.codePointAt(0)!, 16777619)
  return num & 0x7fffffff
}
// Validate data before transformations. Record decoders may silently strip
// __proto__, which would make a successful import differ from its source.
function checkTree(node: unknown, depth = 0) {
  if (node === null || typeof node !== 'object') return
  if (depth > 10) throw Error('空间描述嵌套过深')
  const proto = Object.getPrototypeOf(node)
  if (!(Array.isArray(node) ? proto === Array.prototype : proto === Object.prototype || proto === null))
    throw Error('空间只能包含普通数据')
  const keys = Object.keys(node)
  if (keys.length > 64 || (Array.isArray(node) && node.length > 64))
    throw Error('空间描述中包含过多字段')
  for (const k of keys) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') throw Error('保留字段 ' + k)
    const field = Object.getOwnPropertyDescriptor(node, k)
    if (!field || !('value' in field)) throw Error('空间不能包含存取器')
    checkTree(field.value, depth + 1)
  }
}
export function parsePlace(raw: unknown) {
  checkTree(raw)
  const r = schema.safeParse(raw)
  if (!r.success) {
    const issue = r.error.issues[0]
    throw Error((issue.path.join('.') || '空间') + ' 的定义有误 · ' + issue.message)
  }
  if (bytes(r.data) > 128 * 1024) throw Error('单个空间描述最长为 128 KiB')
  if (Object.keys(r.data.state ?? {}).length > 32) throw Error('空间最多定义 32 个数值')
  if (r.data.guests?.length && !r.data.resident) throw Error('请先指定主理人')
  return r.data
}
export function inflate(spec: ItemSpec, w: Pick<World, 'items' | 'seed'>): Item {
  let i = 1
  while (w.items.some((n) => n.id === 'item' + i)) i++
  const id = spec.id ?? 'item' + i
  if (['host', 'guest1', 'guest2'].includes(id) || w.items.some((n) => n.id === id))
    throw Error('重复或保留的物件标识 ' + id)
  const s = spec.seed ?? (w.seed + i) % 2147483648
  const isCustom = spec.kind === 'custom'
  if (spec.look && (!spec.proxy || !isCustom)) throw Error('外观资源需要 custom 物件和独立的空间尺寸')
  if (isCustom && !spec.parts) throw Error('自定义物件需要 parts 定义')
  if (
    spec.kind !== 'book' &&
    (spec.pages || spec.continuous !== undefined || spec.author || spec.loaned !== undefined)
  )
    throw Error('只有书可以定义作者、内页和借阅状态')
  if (spec.kind !== 'lamp' && spec.lit !== undefined) throw Error('请用 lamp 定义可切换的灯')
  if (spec.loaned && spec.stored) throw Error('借阅的图书已有归属')
  const body = spec.kind === 'custom' ? undefined : profileFor(spec.kind, s)
  if (spec.vessel && !body) throw Error('只有陶器可指定轮廓')
  const vessel = spec.vessel ?? body
  if (vessel) vesselStats(vessel)
  if ((spec.x === undefined) !== (spec.z === undefined)) throw Error('请同时提供 x 和 z')
  const labels = new Set<string>()
  for (const a of spec.actions ?? []) {
    if (labels.has(a.label)) throw Error('同一物件上有重复的动作 ' + a.label)
    if (!Object.keys(a.set).length || Object.keys(a.set).length > 12)
      throw Error('一次动作需写入 1 至 12 个数值')
    labels.add(a.label)
  }
  return {
    ...spec,
    id,
    seed: s,
    tone: spec.tone ?? tones[(i - 1) % tones.length],
    surface: spec.surface ?? 'bench',
    x: spec.x ?? 0,
    z: spec.z ?? 0,
    yaw: spec.yaw ?? 0,
    ...(vessel ? { vessel } : {}),
    ...(spec.kind === 'lamp' ? { lit: spec.lit ?? true } : {}),
  }
}
const formulas = new Map<string, ReturnType<typeof compileExpression>>()
function compiled(expr: string) {
  let f = formulas.get(expr)
  if (!f) {
    f = compileExpression(expr)
    if (formulas.size >= 512) formulas.delete(formulas.keys().next().value!)
    formulas.set(expr, f)
  }
  return f
}
function value(arg: number | string, env: Numbers, limit = 1e7) {
  const n = typeof arg === 'number' ? arg : compiled(arg).evaluate(env)
  if (!Number.isFinite(n) || Math.abs(n) > limit) throw Error('计算结果超出范围')
  return n
}
export function globals(w: World) {
  return {
    count: w.items.length,
    loans: w.items.filter((i) => i.loaned).length,
    lights: w.items.filter((i) => i.lit).length,
  }
}
export function bindings(w: World, i: Item) {
  const stats = i.vessel ? vesselStats(i.vessel) : undefined
  const measures = {
    ...globals(w),
    capacity: stats?.capacityMl ?? 0,
    clay: stats?.clayCm3 ?? 0,
    height: i.vessel?.height ?? 0,
    diameter: i.vessel ? 2 * i.vessel.belly : 0,
    lit: Number(!!i.lit),
    loaned: Number(!!i.loaned),
  }
  for (const k in w.state) if (Object.hasOwn(measures, k)) throw Error('状态名和测量量冲突 ' + k)
  return { ...w.state, ...measures }
}
export function readings(w: World, i: Item) {
  const env = bindings(w, i)
  return (i.metrics ?? []).map((m) => ({ ...m, value: value(m.value, env, 1e12), unit: m.unit ?? '' }))
}
export function abilities(w: World, i: Item) {
  const env = bindings(w, i)
  return (i.actions ?? []).map((a) => {
    for (const [key, op] of Object.entries(a.set)) {
      if (!Object.hasOwn(w.state, key)) throw Error('动作引用了未定义的状态 ' + key)
      if (typeof op === 'string')
        for (const k of compiled(op).names)
          if (!Object.hasOwn(env, k)) throw Error('动作引用了未知变量 ' + k)
    }
    return { label: a.label, enabled: a.when === undefined || !!value(a.when, env) }
  })
}
export function invoke(w: World, i: Item, label: string) {
  const a = i.actions?.find((a) => a.label === label)
  if (!a) throw Error('找不到该动作')
  const env = bindings(w, i)
  if (a.when !== undefined && !value(a.when, env)) throw Error('当前条件不允许这项操作')
  // All right-hand sides observe the same snapshot. No partial writes.
  const next = Object.entries(a.set).map(([k, v]) => {
    if (!Object.hasOwn(w.state, k)) throw Error('动作不能创建新状态')
    return [k, value(v, env)] as const
  })
  Object.assign(w.state, Object.fromEntries(next))
}
export function geometry(w: World, i: Item, timeMinutes?: number): Solid[] {
  const parts =
    i.kind === 'custom'
      ? []
      : prop(i.kind, i.tone, i.seed, {
          timeMinutes,
          vessel: i.vessel,
          lit: i.lit,
          print: i.kind === 'book' ? i.id : undefined,
        })
  if (i.parts) {
    const env = bindings(w, i)
    const vec = (a: [string | number, string | number, string | number], limit: number) =>
      a.map((n) => value(n, env, limit)) as Vec
    for (const p of i.parts) {
      if (p.show !== undefined && !value(p.show, env)) continue
      const size = vec(p.size, 0.8)
      if (size.some((n) => n < 0.0001) || (p.shape === 'ring' && size[1] > size[0]))
        throw Error('部件尺寸无效')
      const round = value(p.round ?? 0, env, 0.4)
      if (round < 0) throw Error('圆角不能为负')
      const at = vec(p.at, 1)
      const rot = p.rot ? vec(p.rot, 100) : undefined
      parts.push(
        solid(
          p.shape,
          at,
          size,
          p.color ?? pigments[i.tone],
          p.material ?? materialsByKind[i.kind],
          rot,
          round,
        ),
      )
    }
  }
  if (!parts.length) throw Error('每件物品需要至少一个可见部件')
  return parts
}
export function extent(parts: Solid[]) {
  let height = 0,
    radius = 0
  for (const p of parts) {
    const [pitch, , roll] = p.rot ?? [0, 0, 0],
      [x, y, z] = p.at,
      [w, h, d] = p.size
    const vertical =
      Math.abs(Math.sin(roll) * Math.cos(pitch)) * w +
      Math.abs(Math.cos(roll) * Math.cos(pitch)) * h +
      Math.abs(Math.sin(pitch)) * d
    height = Math.max(height, y + vertical * 0.5)
    const r = p.shape === 'box' ? Math.hypot(w, d) * 0.5 : Math.max(w, d) * 0.5
    radius = Math.max(
      radius,
      Math.hypot(x, z) + r + Math.abs(Math.sin(pitch)) * h * 0.5 + Math.abs(Math.sin(roll)) * h * 0.5,
    )
  }
  if (height <= 0.001 || height > 1.4 || radius > 0.56) throw Error('物件超出桌面尺寸')
  return { height, radius }
}
/** Physical bounds never depend on a downloaded texture, mesh LOD, or render timing. */
export function proxyOf(w: World, i: Item) {
  const appearance = extent(geometry(w, i))
  if (!i.proxy) return appearance
  if (appearance.height > i.proxy.height + 1e-6 || appearance.radius > i.proxy.radius + 1e-6)
    throw Error('物件外观超出声明的占地或高度')
  return i.proxy
}
export function onDisplay(i: Item) {
  return !i.stored && !i.loaned
}
/** A small model may name a measure and supply bounded integer quantities.
 * Only this compiler creates expressions or writes new state variables. */
export function attach(w: World, i: Item, input: unknown) {
  const t = toolSchema.parse(input)
  if (
    (i.metrics?.length ?? 0) >= 6 ||
    (i.actions?.length ?? 0) > 4 ||
    Object.keys(w.state).length >= 32
  )
    throw Error('当前物件的工具栏或状态栏已满')
  const reset = '重置' + t.label
  if (
    i.actions?.some((a) => a.label === reset || a.label === t.action) ||
    reset === t.action ||
    i.metrics?.some((m) => m.label === t.label)
  )
    throw Error('这里已经有同名工具，请换个名称')
  let n = 1
  while (Object.hasOwn(w.state, 'record' + n)) n++
  const key = 'record' + n
  w.state[key] = t.start
  const inc = t.step > 0
  const update = (inc ? 'min' : 'max') + '(' + key + (inc ? '+' : '') + t.step + ',' + t.goal + ')'
  ;(i.metrics ??= []).push({ label: t.label, unit: t.unit, value: key, goal: t.goal, start: t.start })
  ;(i.actions ??= []).push(
    { label: t.action, when: key + (inc ? '<' : '>') + t.goal, set: { [key]: update } },
    { label: reset, when: key + '!=' + t.start, set: { [key]: t.start } },
  )
}
export function statement(w: World) {
  const spec = w.statement
  if (!spec) return
  const env = { ...w.state, ...globals(w) }
  const metrics = spec.metrics.map((m) => ({
    label: m.label,
    value: value(m.value, env, 1e12),
    unit: m.unit ?? '',
  }))
  const show = spec.when === undefined || !!value(spec.when, env)
  const entries = w.items
    .filter((i) => (i.include !== undefined ? !!value(i.include, bindings(w, i)) : !!i.metrics?.length))
    .map((i) => ({
      id: i.id,
      name: i.name,
      metrics: readings(w, i).map(({ label, value, unit }) => ({ label, value, unit })),
    }))
  return { title: spec.title, show, metrics, entries }
}
