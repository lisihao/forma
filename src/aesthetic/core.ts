import { z } from 'zod'

// Quantities affecting one technique live in an extension owned by its renderer.
const id = z
  .string()
  .regex(/^[a-z][a-zA-Z0-9_.-]{0,63}$/)
  .refine((s) => s !== 'constructor' && s !== 'prototype')
const scalar = z.union([z.boolean(), z.number(), z.string().max(128)])
const level = z.enum(['must', 'prefer'])
const fraction = z.number().min(0).max(1)
const revision = z.int().positive().max(99999999)
export const Landmark = z.strictObject({ id, kind: z.enum(['point', 'curve', 'patch']) })
export const Finish = z.strictObject({
  id,
  target: id,
  preset: id,
  tint: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  roughness: fraction.optional(),
  opacity: fraction.optional(),
})
export const Part = z.strictObject({ id, target: id, role: id })
export const Relation = z.strictObject({ id, op: id, a: id, b: id, when: id, level })
export const View = z.strictObject({
  id,
  target: id,
  frame: id,
  azDeg: z.number().min(-180).max(180),
  elDeg: z.number().min(-89).max(89),
  vfovDeg: z.number().min(5).max(100),
  margin: fraction.lt(0.5),
  when: id,
})
export const Assertion = z.strictObject({
  id,
  target: id,
  metric: id,
  units: id,
  view: id,
  when: id,
  level,
  test: z.enum(['gte', 'lte']),
  value: z.number(),
  minSamples: z.int().positive(),
})
export const Extension = z.strictObject({
  version: revision,
  required: z.boolean(),
  params: z.record(id, scalar).refine((p) => Object.keys(p).length <= 32),
})
const rows = <T extends z.ZodType>(t: T) => z.array(t).max(64)
export const aestheticSpec = z
  .strictObject({
    format: z.literal('forma.aesthetic-spec/1'),
    id,
    revision,
    landmarks: rows(Landmark),
    finishes: rows(Finish),
    parts: rows(Part),
    relations: rows(Relation),
    views: rows(View),
    assertions: rows(Assertion),
    extensions: z.record(id, Extension).default({}),
  })
  .superRefine((s, ctx) => {
    const seen = new Set<string>()
    const check = (ok: boolean, k: string) => {
      if (!ok) ctx.addIssue({ code: 'custom', message: '无效的美学声明 ' + k })
    }
    for (const row of [
      ...s.landmarks,
      ...s.parts,
      ...s.finishes,
      ...s.relations,
      ...s.views,
      ...s.assertions,
    ]) {
      check(!seen.has(row.id), row.id)
      seen.add(row.id)
    }
    const landmarks = new Set(s.landmarks.map((p) => p.id))
    for (const p of s.parts) check(landmarks.has(p.target), p.target)
    const roles = new Set([...landmarks, ...s.parts.map((p) => p.id)])
    for (const p of [...s.finishes, ...s.views]) check(roles.has(p.target), p.target)
    for (const r of s.relations) check(roles.has(r.a) && roles.has(r.b) && r.a !== r.b, r.id)
    for (const item of [...s.finishes, ...s.relations]) roles.add(item.id)
    for (const a of s.assertions)
      check(roles.has(a.target) && s.views.some((v) => v.id === a.view && v.when === a.when), a.id)
    check(Object.keys(s.extensions).length <= 16, 'extensions')
  })
export const aestheticPatch = z.strictObject({
  format: z.literal('forma.aesthetic-patch/1'),
  spec: id,
  baseRevision: revision,
  set: z
    .array(z.strictObject({ section: z.enum(['finishes', 'extensions']), id, key: id, value: scalar }))
    .min(1)
    .max(16),
})
export type Spec = z.infer<typeof aestheticSpec>
export type Patch = z.infer<typeof aestheticPatch>
export type ActorBinding = {
  actor: string
  meshDigest: string
  topology: string
  roles: Readonly<Record<string, 'direct' | 'proxy' | 'absent'>>
  extensions: Readonly<Record<string, { version: number; params: z.ZodType }>>
}
export type BuildPlan = { spec: Spec; changed: boolean; unavailable: string[] }
export function bind(raw: unknown, actor: ActorBinding): BuildPlan {
  const spec = aestheticSpec.parse(raw)
  const unavailable: string[] = []
  for (const [key, ext] of Object.entries(spec.extensions)) {
    const port = actor.extensions[key]
    if (!port || port.version !== ext.version) {
      if (ext.required) throw Error('不支持必需扩展 ' + key)
      unavailable.push(key)
    } else port.params.parse(ext.params)
  }
  const supports = (key: string) => actor.roles[key] === 'direct' || actor.roles[key] === 'proxy'
  for (const p of spec.landmarks) if (!supports(p.id)) unavailable.push(p.id)
  for (const p of spec.parts) if (!supports(p.target) || !supports(p.role)) unavailable.push(p.id)
  for (const f of spec.finishes)
    if (unavailable.includes(f.target)) throw Error('缺少涂装区域 ' + f.target)
  for (const r of spec.relations)
    if (unavailable.includes(r.a) || unavailable.includes(r.b)) {
      if (r.level === 'must') throw Error('关系缺少几何 ' + r.id)
      unavailable.push(r.id)
    }
  for (const a of spec.assertions)
    if (a.level === 'must' && unavailable.includes(a.target)) throw Error('缺少必需区域 ' + a.target)
  return { spec, changed: false, unavailable }
}
export function applyPatch(source: Spec, input: unknown, actor: ActorBinding): BuildPlan {
  const draft = aestheticSpec.parse(source),
    patch = aestheticPatch.parse(input)
  if (patch.spec !== draft.id || patch.baseRevision !== draft.revision) throw Error('美学版本已更新')
  const seen = new Set<string>()
  let changed = false
  for (const op of patch.set) {
    const k = JSON.stringify([op.section, op.id, op.key])
    if (seen.has(k)) throw Error('同一参数重复写入')
    seen.add(k)
    const field =
      op.section === 'extensions'
        ? draft.extensions[op.id]?.params
        : ['preset', 'roughness', 'opacity', 'tint'].includes(op.key)
          ? draft.finishes.find((f) => f.id === op.id)
          : undefined
    if (!field || !Object.hasOwn(field, op.key)) throw Error('未声明的参数 ' + op.key)
    if (Reflect.get(field, op.key) !== op.value) {
      Reflect.set(field, op.key, op.value)
      changed = true
    }
  }
  if (changed) draft.revision++
  return { ...bind(draft, actor), changed }
}

export type Evidence = {
  frameKey: string
  poseKey: string
  view: string
  target: string
  metric: string
  units: string
  n: number
  value: number
  error: number
}
export function verdict(
  g: z.infer<typeof Assertion>,
  e: Evidence | undefined,
  frameKey: string,
  poseKey: string,
) {
  if (
    !e ||
    !frameKey ||
    !poseKey ||
    e.frameKey !== frameKey ||
    e.poseKey !== poseKey ||
    e.view !== g.view ||
    e.target !== g.target ||
    e.metric !== g.metric ||
    e.units !== g.units ||
    !Number.isSafeInteger(e.n) ||
    e.n < g.minSamples ||
    !Number.isFinite(e.value) ||
    !Number.isFinite(e.error) ||
    e.error < 0 ||
    (e.units === 'ratio' && (e.value < 0 || e.value > 1))
  )
    return 'unknown'
  const margin = (g.test === 'lte' ? 1 : -1) * (g.value - e.value)
  return margin >= e.error ? 'pass' : margin < -e.error ? 'fail' : 'unknown'
}
export function bound(n: number, material: number, visible: number, min: number) {
  if (
    ![n, material, visible].every(Number.isSafeInteger) ||
    n <= 0 ||
    material > n ||
    visible > material ||
    visible < 0 ||
    !Number.isFinite(min) ||
    min < 0 ||
    min > 1
  )
    return 'unknown'
  return material / n < min
    ? 'rebuild-surface'
    : visible / n < min
      ? 'inspect-occlusion'
      : 'check-rim-and-continuity'
}
