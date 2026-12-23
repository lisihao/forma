import { z } from 'zod'
import type { Article, Change, Definition, World } from './space-contract'

const name = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,30}$/)
  .refine((s) => !Object.hasOwn(Object.prototype, s) && s !== 'prototype')
const coord = z.number().finite().min(-48).max(48)
const yaw = z.number().finite().min(-100000).max(100000)
const pose = z.strictObject({ x: coord, z: coord, yaw })
const role = name
const fieldMap = z.record(name, z.string().min(1).max(12))
const action = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('move'), role, pose }),
  z.strictObject({
    op: z.literal('set'),
    role,
    fields: z.record(name, z.number().finite().min(-1e12).max(1e12)),
  }),
  z.strictObject({
    op: z.literal('drop'),
    role,
    part: name,
    x: coord,
    z: coord,
    yaw,
    flat: z.union([z.boolean(), z.literal('auto')]),
    host: role.nullable().optional(),
  }),
  z.strictObject({ op: z.literal('return'), role, part: name }),
  z.strictObject({ op: z.literal('basket'), role, include: z.boolean() }),
])
export const batchSchema = z.strictObject({
  format: z.literal('forma.batch/1'),
  roles: z.record(
    name,
    z.strictObject({
      key: z.string().min(1).max(4096),
      articleVersion: z.string().min(1).max(300000),
      allow: z
        .array(z.enum(['move', 'set', 'drop', 'return', 'basket']))
        .min(1)
        .max(5),
      fields: fieldMap.optional(),
      parts: z
        .record(
          name,
          z.strictObject({ index: z.number().int().min(0).max(219), role: z.string().min(1).max(32) }),
        )
        .optional(),
    }),
  ),
  commands: z.array(action).min(1).max(16),
})
export type BatchMacro = z.infer<typeof batchSchema>
export type BatchBindings = Record<string, string>

/** Exact canonical article material: a local version lock, not a security signature. */
export function batchArticleVersion(article: Article): string {
  const version = JSON.stringify(article, (_key, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  )
  if (version.length > 300000) throw Error('物件规格超出批次容量')
  return version
}

/** Resolve only declared roles and permissions against the current live world. */
export function bindBatch(
  input: unknown,
  bindings: unknown,
  definition: Definition,
  world: World,
): Change[] {
  const parsed = batchSchema.safeParse(input)
  if (!parsed.success) throw Error('批次格式或版本无效 · ' + parsed.error.issues[0].path.join('.'))
  const macro = parsed.data
  const roles = Object.keys(macro.roles)
  if (!roles.length || roles.length > 16) throw Error('批次角色数量超出限制')
  if (roles.reduce((n, r) => n + macro.roles[r].articleVersion.length, 0) > 1000000)
    throw Error('批次规格总量超出限制')
  const bindingResult = z.record(name, z.string().regex(/^i[1-9][0-9]{0,11}$/)).safeParse(bindings)
  if (!bindingResult.success) throw Error('批次绑定无效')
  const bound = bindingResult.data
  if (Object.keys(bound).length !== roles.length || roles.some((r) => !Object.hasOwn(bound, r)))
    throw Error('批次必须恰好绑定全部角色')
  if (new Set(Object.values(bound)).size !== roles.length) throw Error('批次角色不能重复绑定同一实例')
  for (const r of roles) {
    const spec = macro.roles[r]
    if (new Set(spec.allow).size !== spec.allow.length) throw Error('批次权限重复')
    const object = world.layout.objects.find((o) => o.id === bound[r])
    if (!object || object.key !== spec.key) throw Error('角色实例或物件规格已变 · ' + r)
    const article = definition.catalogue.find((a) => a.key === spec.key)
    if (!article) throw Error('角色物件不存在 · ' + r)
    if (batchArticleVersion(article) !== spec.articleVersion) throw Error('角色物件版本已变 · ' + r)
    for (const [field, unit] of Object.entries(spec.fields ?? {}))
      if (
        !Object.hasOwn(definition.measurements ?? {}, field) ||
        definition.measurements![field].unit !== unit
      )
        throw Error('字段或单位已变 · ' + field)
    const parts = Object.values(spec.parts ?? {})
    if (new Set(parts.map((p) => p.index)).size !== parts.length) throw Error('部件声明重复')
    for (const part of parts)
      if (article.model?.pieces[part.index]?.role !== part.role) throw Error('部件规格已变 · ' + r)
  }
  const seen = new Set<string>()
  return macro.commands.map((c): Change => {
    const spec = macro.roles[c.role]
    if (!spec || !spec.allow.includes(c.op)) throw Error('批次动作未经角色授权 · ' + c.role)
    const duplicate =
      (c.op === 'drop' || c.op === 'return' ? 'part' : c.op) +
      ':' +
      c.role +
      (c.op === 'drop' || c.op === 'return' ? ':' + c.part : '')
    if (seen.has(duplicate)) throw Error('批次动作重复 · ' + duplicate)
    seen.add(duplicate)
    const id = bound[c.role]
    switch (c.op) {
      case 'move':
        return { op: 'move', id, pose: c.pose }
      case 'basket':
        return { op: 'basket', id, include: c.include }
      case 'set':
        if (
          !Object.keys(c.fields).length ||
          Object.keys(c.fields).some((key) => !Object.hasOwn(spec.fields ?? {}, key))
        )
          throw Error('批次字段未经授权 · ' + c.role)
        return { op: 'set', id, fields: c.fields }
      case 'return':
      case 'drop': {
        const part = spec.parts && Object.hasOwn(spec.parts, c.part) ? spec.parts[c.part] : undefined
        if (!part) throw Error('批次部件未经授权 · ' + c.part)
        if (c.op === 'return') return { op: 'return', id, index: part.index }
        if (c.host != null && !Object.hasOwn(macro.roles, c.host)) throw Error('承托角色未经绑定')
        return {
          op: 'drop',
          id,
          index: part.index,
          x: c.x,
          z: c.z,
          yaw: c.yaw,
          flat: c.flat,
          ...(c.host === undefined ? {} : { host: c.host === null ? null : bound[c.host] }),
        }
      }
    }
  })
}
