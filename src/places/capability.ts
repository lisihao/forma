import { z } from 'zod'
import type { World } from './blueprint'

/** A capability emits measurements, never a second mutable copy of the world. */
const short = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[^\p{Cc}]+$/u)
const fact = z.strictObject({
  key: short,
  label: short,
  value: z.number().finite().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),
  unit: z
    .string()
    .max(12)
    .regex(/^[^\p{Cc}]*$/u),
  warning: short.optional(),
  surface: short.optional(),
  item: short.optional(),
  divisor: z.number().int().positive().max(1e6).optional(),
  proximity: z
    .strictObject({
      first: short,
      second: short,
      meters: z.number().min(0).max(16),
      limit: z.number().positive().max(16),
    })
    .readonly()
    .optional(),
})
export type Fact = Readonly<z.infer<typeof fact>>
export type Observation = { readonly world: Readonly<World>; readonly facts: readonly Fact[] }
export type Capability = {
  readonly key: string
  readonly version: number
  readonly describe: string
  readonly project: (world: Readonly<World>, raw: unknown) => readonly Fact[]
  readonly transition?: (before: Observation, after: Observation) => void
}
export type PlaceOptions = {
  capabilities?: readonly Capability[]
  assets?: Readonly<Record<string, { radius: number; height: number }>>
}
export function defineCapability<T>(definition: {
  key: string
  version: number
  describe: string
  decode: (raw: unknown) => T
  project: (world: Readonly<World>, config: T) => readonly Fact[]
  transition?: (before: Observation, after: Observation) => void
}): Capability {
  const { key, version, describe, decode, project, transition } = definition
  return Object.freeze({
    key,
    version,
    describe,
    project: (world: Readonly<World>, raw: unknown) => project(world, decode(raw)),
    transition,
  })
}
const validKey = (key: string) =>
  /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(key) &&
  !Object.hasOwn(Object.prototype, key) &&
  key !== 'prototype'
const facts = z.array(fact).max(80)
/** An isolated registry per application. Only trusted host functions can register. */
export function registry(options: PlaceOptions = {}) {
  const keys = new Map<string, Capability>()
  const assets = Object.create(null) as Record<string, { radius: number; height: number }>
  for (const [key, d] of Object.entries(options.assets ?? {})) {
    if (!validKey(key) || !(d.radius > 0 && d.radius <= 0.56 && d.height > 0 && d.height <= 1.4))
      throw Error('资源尺寸或标识无效')
    assets[key] = Object.freeze({ radius: d.radius, height: d.height })
  }
  for (const cap of options.capabilities ?? []) {
    if (
      !validKey(cap.key) ||
      keys.has(cap.key) ||
      !Number.isSafeInteger(cap.version) ||
      cap.version < 1 ||
      cap.version > 65535 ||
      !short.safeParse(cap.describe).success ||
      typeof cap.project !== 'function'
    )
      throw Error('重复或无效的能力定义')
    keys.set(cap.key, Object.freeze({ ...cap }))
  }
  const config = Object.freeze({
    capabilities: Object.freeze([...keys.values()]),
    assets: Object.freeze(assets),
  })
  const cache = new WeakMap<Readonly<World>, readonly Fact[]>()
  function project(w: Readonly<World>): readonly Fact[] {
    const found = cache.get(w)
    if (found) return found
    const active = new Set<string>(),
      names = new Set<string>()
    const all: Fact[] = []
    for (const i of w.items)
      if (i.look) {
        const shape = assets[i.look.assetKey]
        if (
          !shape ||
          !i.proxy ||
          shape.radius > i.proxy.radius + 1e-6 ||
          shape.height > i.proxy.height + 1e-6
        )
          throw Error('资源未知或超出空间代理 ' + i.look.assetKey)
      }
    for (const { key, version, data } of w.extensions ?? []) {
      const cap = keys.get(key)
      if (!cap || version !== cap.version) throw Error('未注册的能力或版本 ' + key + '@' + version)
      if (active.has(key)) throw Error('重复的能力配置 ' + key)
      active.add(key)
      const values = facts.parse(cap.project(w, data))
      for (const x of values) {
        if (names.has(x.key)) throw Error('重复的投影读数 ' + x.key)
        if (x.item && !w.items.some((i) => i.id === x.item)) throw Error('读数对应的物件不存在')
        names.add(x.key)
        all.push(Object.freeze(x))
      }
    }
    const value = Object.freeze(all)
    if (Object.isFrozen(w)) cache.set(w, value)
    return value
  }
  function transition(before: World, after: World) {
    for (const e of after.extensions ?? []) {
      const validate = keys.get(e.key)?.transition
      if (validate)
        validate({ world: before, facts: project(before) }, { world: after, facts: project(after) })
    }
  }
  return { config, project, transition }
}
