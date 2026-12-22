import { z } from 'zod'
import { compileExpression, type Dimension } from '../engine/expression'
import { onDisplay, type World, type Item } from '../places/blueprint'
import { defineCapability, type Fact, type Observation } from '../places/capability'

const key = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,23}$/)
  .refine((s) => !Object.hasOwn(Object.prototype, s) && s !== 'prototype')
const label = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .regex(/^[^\p{Cc}]+$/u)
const integer = z.number().int().min(0).max(1e10)
const coord = z.number().min(-5).max(5)
const extent = z.number().min(0.02).max(5)
const unit = z.enum(['cent', 'gram', 'point'])
const query = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('count') }),
  z.strictObject({ kind: z.literal('same') }),
  z.strictObject({ kind: z.literal('near'), within: z.number().min(0.01).max(5), tag: key.optional() }),
])
const zone = z.strictObject({
  key,
  surface: key,
  label,
  rect: z.tuple([coord, coord, extent, extent]),
  value: z.string().trim().min(1).max(192),
  limit: z.number().int().min(1).max(16).optional(),
  budget: integer.optional(),
})
export const ruleSchema = z.strictObject({
  unit,
  facts: z.record(key, query).optional(),
  zones: z.array(zone).min(1).max(8),
})
export type RuleSet = z.infer<typeof ruleSchema>
export type Zone = z.infer<typeof zone>
export type FieldUnit = z.infer<typeof unit>
const labels = { cent: '元', gram: '克', point: '分' }
const maxQuantity = 1e10
export function zoneAt(spec: RuleSet, surface: string, x: number, z: number) {
  // Lower edges are inclusive, upper edges exclusive. Adjacent regions are unambiguous.
  return spec.zones.find((q) => {
    const [cx, cz, w, d] = q.rect
    return (
      q.surface === surface && x >= cx - w / 2 && x < cx + w / 2 && z >= cz - d / 2 && z < cz + d / 2
    )
  })
}
function validateRegions(w: Readonly<World>, spec: RuleSet) {
  const seen = new Set<string>()
  for (const [i, r] of spec.zones.entries()) {
    if (seen.has(r.key)) throw Error('区域标识重复')
    seen.add(r.key)
    const s = w.room?.stations.find((s) => s.key === r.surface)
    if (!s) throw Error('请为区域指定已有的自定义承托面')
    const [x, z, a, b] = r.rect
    if (Math.abs(x) + a / 2 > s.size[0] / 2 + 1e-9 || Math.abs(z) + b / 2 > s.size[1] / 2 + 1e-9)
      throw Error(r.label + '超出承托面')
    for (const prior of spec.zones.slice(0, i)) {
      const [px, pz, pa, pb] = prior.rect
      if (
        prior.surface === r.surface &&
        Math.abs(x - px) < (a + pa) / 2 - 1e-9 &&
        Math.abs(z - pz) < (b + pb) / 2 - 1e-9
      )
        throw Error('相同承托面上的区域不可重叠')
    }
  }
}
type Query = z.infer<typeof query>
function distance(a: Item, b: Item) {
  return Math.hypot(a.x - b.x, a.z - b.z)
}
function nearest(query: Extract<Query, { kind: 'near' }>, group: Item[]): Fact['proximity'] {
  let pair: Fact['proximity']
  for (let i = 0; i < group.length; i++)
    for (let j = i + 1; j < group.length; j++) {
      const a = group[i],
        b = group[j]
      if (!a.tag || a.tag !== b.tag || (query.tag && a.tag !== query.tag)) continue
      const meters = distance(a, b)
      if (!pair || meters < pair.meters)
        pair = { first: a.id, second: b.id, meters, limit: query.within }
    }
  return pair
}
function count(query: Query, item: Item, group: Item[]) {
  if (query.kind === 'count') return group.length
  if (!item.tag || (query.kind === 'near' && query.tag && query.tag !== item.tag)) return 0
  return group.filter(
    (x) =>
      x.id !== item.id &&
      x.tag === item.tag &&
      (query.kind === 'same' || distance(item, x) <= query.within + 1e-9),
  ).length
}
export const zoneKey = (id: string) => 'zones.' + id
export const rowKey = (id: string, item: string) => zoneKey(id) + '.' + item
export function regionRows(facts: readonly Fact[], region: string) {
  return facts.filter((f) => f.item && f.key.startsWith(zoneKey(region) + '.'))
}
const dimension = (u: string) => ({ [u]: 1 })
function correctUnit(d: Dimension | undefined, u: string) {
  return !d || (Object.keys(d).length === 1 && d[u] === 1)
}
/** The host declares the physical units of its fields, never the model or saved
 * rule. Item declarations, neighbour queries and legacy global state do not share a namespace. */
export function zoneCapability(fields: Readonly<Record<string, FieldUnit>>) {
  const fieldUnits = Object.freeze(z.record(key, unit).parse(fields))
  const table: Record<string, Dimension> = Object.fromEntries(
    Object.entries(fieldUnits).map(([k, u]) => [k, dimension(u)]),
  )
  return defineCapability({
    key: 'zones',
    version: 1,
    describe: '按位置统计物件，按同组距离计算读数，检查件数和总量。',
    decode: (v) => ruleSchema.parse(v),
    project(world, spec) {
      validateRegions(world, spec)
      const units = { ...table }
      const queries = Object.entries(spec.facts ?? {})
      if (queries.length > 8) throw Error('空间查询最多八条')
      for (const [name] of queries) {
        if (Object.hasOwn(units, name)) throw Error('空间测量和物件属性重名')
        units[name] = {}
      }
      const results: Fact[] = []
      const quantity = { unit: labels[spec.unit], divisor: spec.unit === 'cent' ? 100 : 1 }
      const live = world.items.filter(onDisplay)
      for (const region of spec.zones) {
        const expr = compileExpression(region.value, units)
        if (!correctUnit(expr.dimension, spec.unit)) throw Error(region.label + '的公式单位不匹配')
        for (const k of expr.names)
          if (Object.hasOwn(fieldUnits, k))
            for (const obj of world.items)
              if (!obj.fields || !Object.hasOwn(obj.fields, k)) throw Error(obj.name + '缺少属性 ' + k)
        const group = live.filter((i) => zoneAt(spec, i.surface, i.x, i.z)?.key === region.key)
        let total = 0
        for (const item of group) {
          const env = { ...item.fields }
          for (const [name, query] of queries) env[name] = count(query, item, group)
          const x = expr.evaluate(env)
          if (!Number.isFinite(x) || x < 0 || x > maxQuantity)
            throw Error(region.label + '的单件结果越界')
          // The source values of supported units are non-negative integers. Round once per item.
          const value = Math.round(x)
          total += value
          if (!Number.isSafeInteger(total) || total > maxQuantity) throw Error('区域合计过大')
          results.push({
            key: rowKey(region.key, item.id),
            surface: region.surface,
            item: item.id,
            label: item.name,
            value,
            ...quantity,
          })
        }
        const warning =
          region.limit != null && group.length > region.limit
            ? region.label + '最多放 ' + region.limit + ' 件'
            : region.budget != null && total > region.budget
              ? region.label + '超出 ' + region.budget / quantity.divisor + ' ' + quantity.unit
              : undefined
        const used = queries.filter(([k, q]) => q.kind === 'near' && expr.names.includes(k))
        const query = used.length === 1 ? used[0][1] : undefined
        const pair = query?.kind === 'near' ? nearest(query, group) : undefined
        results.push({
          key: zoneKey(region.key),
          label: region.label,
          surface: region.surface,
          value: total,
          ...quantity,
          ...(warning ? { warning } : {}),
          ...(pair ? { proximity: pair } : {}),
        })
      }
      return results
    },
    transition(before: Observation, after: Observation) {
      for (const total of after.facts) {
        if (!total.warning || total.item || !total.key.startsWith('zones.')) continue
        const key = total.key.slice(6)
        const old = regionRows(before.facts, key),
          current = regionRows(after.facts, key)
        const pureExit =
          old.length > current.length && current.every((a) => old.some((b) => a.item === b.item))
        const rule = rulesOf(after.world).zones.find((q) => q.key === key)!
        if (!rule) throw Error('投影引用的区域不存在')
        // An exit may remove somebody else's discount. The user must still be able to take it out.
        const prev = before.facts.find((f) => f.key === total.key)?.value ?? 0
        const overCount =
          rule.limit != null && current.length > rule.limit && current.length > old.length
        const overSum = rule.budget != null && total.value > rule.budget && total.value > prev
        if (!pureExit && (overCount || overSum)) throw Error(total.warning)
      }
    },
  })
}
export const zonesEntry = (data: RuleSet) => ({
  key: 'zones',
  version: 1,
  data: ruleSchema.parse(data),
})
export function rulesOf(w: Readonly<World>): RuleSet {
  const row = w.extensions?.find((c) => c.key === 'zones')
  if (row?.version !== 1) throw Error('缺少空间规则')
  return ruleSchema.parse(row.data)
}
