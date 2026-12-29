import { z } from 'zod'
import {
  schedulerBinary,
  schedulerDigest,
  shelfBinary,
  shelfDigest,
} from '../../plugins/compute-wasm-local/solvers'
import type { ComputeBudget } from './contract'

export const capabilityIds = ['scheduler-wasm', 'shelf-fit-wasm'] as const
export type CapabilityId = (typeof capabilityIds)[number]
const capabilityId = z.enum(capabilityIds)
const target = z.string().regex(/^[a-z][a-z0-9_]{0,23}$/)
const generation = z.int().positive()
export const vector = z.array(z.int32()).max(256)
const jobs = [0, 3, 4, 2, 0, 2, 4, 5, 1, 3, 2, 4, 2, 2, 4, 1]
const books = [1, 2, 2, 5, 3, 1, 6, 4]

/** Public data is pinned to reviewed bytes and examples. A document cannot
 * change a limit, smuggle rows in a "sample", or choose an executable URL. */
export function definition(id: CapabilityId) {
  const schedule = id === 'scheduler-wasm'
  const budget: ComputeBudget = {
    maxMemoryBytes: 65536,
    timeoutMs: 1500,
    maxOutputBytes: schedule ? 68 : 200,
  }
  return {
    id,
    version: '1.0.0',
    digest: schedule ? schedulerDigest : shelfDigest,
    runtime: 'wasm-local' as const,
    input: schedule
      ? 'i32[count,horizon,capacity,...(earliest,duration,slots,weight)]'
      : 'i32[count,width,blockedMask,...(preferred,weight)]',
    output: 'i32[cost,...(start,duration,units)]',
    requires: schedule
      ? 'desk_book, 1-5 jobs, 1-10 periods, 1-64 GPUs'
      : 'shelf or desk asset, 1-16 books, 1-24 positions',
    budget,
    samples: schedule
      ? [8, 6, 1].map((capacity) => ({
          key: String(capacity),
          label: capacity + ' 卡',
          values: [4, 8, capacity, ...jobs],
        }))
      : [
          { key: 'open', label: '预留第 3、7 格', values: [4, 9, 68, ...books] },
          { key: 'full', label: '全部占用', values: [4, 9, 511, ...books] },
        ],
  }
}
export type Definition = ReturnType<typeof definition>

export function evidence(id: CapabilityId) {
  const schedule = id === 'scheduler-wasm'
  return {
    testVersion: 'world-capabilities/1',
    digest: definition(id).digest,
    counterexample: schedule ? '1 GPU: infeasible' : '9 blocked slots: infeasible',
    hostVersion: 'forma.habitat/1 + compute/1',
    measuredLimits: {
      wasmBytes: (schedule ? schedulerBinary : shelfBinary).byteLength,
      memoryBytes: 65536,
      sampleOutputBytes: 56,
    },
  }
}

const bindingSchema = z.strictObject({
  id: target,
  capabilityId,
  targetId: target,
  targetGeneration: generation,
  dataSource: z.literal('local-or-sample'),
  trigger: z.enum(['book-open', 'manual']),
  allowedEffects: z.tuple([z.literal('show-summary')]),
  anchor: z.literal('target'),
})
export type Binding = z.infer<typeof bindingSchema>
export function bindingFor(id: CapabilityId, targetId: string, targetGeneration: number): Binding {
  const schedule = id === 'scheduler-wasm'
  return {
    id: schedule ? 'book_schedule' : 'shelf_fit',
    capabilityId: id,
    targetId,
    targetGeneration,
    dataSource: 'local-or-sample',
    trigger: schedule ? 'book-open' : 'manual',
    allowedEffects: ['show-summary'],
    anchor: 'target',
  }
}

// Object order is not semantic in editable World IR. Require exactly the same
// keys, values and array order, then return a fresh, canonical declaration.
export function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => Object.hasOwn(b, k) && sameData(Reflect.get(a, k), Reflect.get(b, k)))
  )
}
const publishedItem = z
  .strictObject({ definition: z.json(), binding: bindingSchema })
  .transform(({ binding, definition: raw }, ctx) => {
    const id = binding.capabilityId
    const expected = definition(id)
    if (
      !sameData(raw, expected) ||
      !sameData(binding, bindingFor(id, binding.targetId, binding.targetGeneration)) ||
      (id === 'scheduler-wasm' && binding.targetId !== 'desk_book')
    ) {
      ctx.addIssue({ code: 'custom', message: '能力定义、版本或绑定与受信任制品不符' })
      return z.NEVER
    }
    return { definition: expected, binding }
  })

/** Current generations are independent of the generation originally bound.
 * Keep a tombstone while a binding still refers to a removed instance. */
export const capabilityArchive = z
  .strictObject({
    version: z.literal(1),
    items: z.array(publishedItem).min(1).max(2),
    targets: z
      .array(z.strictObject({ id: target, generation, present: z.boolean() }))
      .min(1)
      .max(2),
  })
  .refine(({ items, targets }) => {
    const ids = new Set(items.map((i) => i.binding.id))
    const known = new Map(targets.map((row) => [row.id, row.generation]))
    return (
      ids.size === items.length &&
      known.size === targets.length &&
      targets.every((row) => items.some((i) => i.binding.targetId === row.id)) &&
      items.every(({ binding: b }) => (known.get(b.targetId) ?? 0) >= b.targetGeneration)
    )
  }, '能力绑定重复或目标世代不匹配')
export type CapabilityArchive = z.infer<typeof capabilityArchive>
export type CapabilityItem = CapabilityArchive['items'][number]

export const parameters = z.discriminatedUnion('dataset', [
  z.strictObject({ dataset: z.enum(['8', '6', '1', 'open', 'full']) }),
  z.strictObject({ dataset: z.literal('local'), rows: vector.nullable() }),
])
export type Parameters = z.infer<typeof parameters>
export const summary = z.union([
  z.strictObject({ status: z.literal('ok'), cost: z.int32().nonnegative() }),
  z.strictObject({ status: z.enum(['infeasible', 'invalid_input', 'missing_data', 'timeout']) }),
])
const instanceState = z.strictObject({
  parameters,
  inputVersion: z.int().nonnegative(),
  lastResult: summary.optional(),
})
export type InstanceState = z.infer<typeof instanceState>
export function initialState(id: CapabilityId): InstanceState {
  return { parameters: { dataset: id === 'scheduler-wasm' ? '8' : 'open' }, inputVersion: 0 }
}
export function localEntry(binding: Binding, state = initialState(binding.capabilityId)) {
  return {
    bindingId: binding.id,
    targetId: binding.targetId,
    targetGeneration: binding.targetGeneration,
    instanceState: state,
    evidence: evidence(binding.capabilityId),
  }
}

// Private state belongs to the Studio project, never to a widget or World IR.
export const privateCapabilities = z.strictObject({
  version: z.literal(1),
  items: z
    .array(
      z.strictObject({
        bindingId: target,
        targetId: target,
        targetGeneration: generation,
        instanceState,
        evidence: z.json(),
      }),
    )
    .min(1)
    .max(2),
})
export type PrivateCapabilities = z.infer<typeof privateCapabilities>
export function validateState(archive: CapabilityArchive | undefined, state: PrivateCapabilities) {
  if (!archive || new Set(state.items.map((i) => i.bindingId)).size !== state.items.length) return false
  return state.items.every((row) => {
    const item = archive.items.find((i) => i.binding.id === row.bindingId)
    const key = row.instanceState.parameters.dataset
    return (
      item &&
      item.binding.targetId === row.targetId &&
      item.binding.targetGeneration === row.targetGeneration &&
      sameData(row.evidence, evidence(item.definition.id)) &&
      (key === 'local' || item.definition.samples.some((s) => s.key === key))
    )
  })
}
