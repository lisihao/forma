import { z } from 'zod'
import { builtin, definition, evidence, legacyDefinition } from './builtins'
import {
  capabilityDefinitionSchema,
  capabilityPackageSchema,
  type CapabilityDefinition,
  type CapabilityPackage,
} from './package-schema'

export { definition, evidence, capabilityIds } from './builtins'
export type CapabilityId = string
export type Definition = CapabilityDefinition
export const maxCapabilities = 16
const target = z.string().regex(/^[a-z][a-z0-9_]{0,23}$/)
const bindingId = z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/)
const generation = z.int().positive()
export const vector = z.array(z.int32()).max(256)
const bindingSchema = z.strictObject({
  id: bindingId,
  capabilityId: capabilityDefinitionSchema.shape.id,
  targetId: target,
  targetGeneration: generation,
  dataSource: z.enum(['local-or-sample', 'component-observations']),
  trigger: capabilityDefinitionSchema.shape.triggers.element,
  allowedEffects: z.tuple([z.literal('show-summary')]),
  anchor: z.literal('target'),
  instanceScoped: z.literal(true).optional(),
})
export type Binding = z.infer<typeof bindingSchema>

export function bindingFor(
  def: CapabilityDefinition,
  targetId: string,
  targetGeneration: number,
  instanceScoped = false,
): Binding {
  return {
    id: instanceScoped
      ? bindingId.parse('p-' + def.id + '-' + targetId)
      : (builtin(def.id)?.binding ?? 'package-' + def.id),
    ...(instanceScoped ? { instanceScoped: true as const } : {}),
    capabilityId: def.id,
    targetId,
    targetGeneration,
    dataSource: instanceScoped ? 'component-observations' : 'local-or-sample',
    trigger: def.triggers[0],
    allowedEffects: ['show-summary'],
    anchor: 'target',
  }
}

// Object order is not semantic in editable World IR.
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

export type CapabilityItem = {
  binding: Binding
  definition: CapabilityDefinition
  artifact?: CapabilityPackage['artifact']
  verification?: CapabilityPackage['verification']
}

export function packageFor(item: CapabilityItem): CapabilityPackage | undefined {
  if (item.artifact && item.verification)
    return {
      format: 'forma.capability-package/1',
      definition: item.definition,
      artifact: item.artifact,
      verification: item.verification,
    }
}

// Structural validation is synchronous. Restored bytes carry no authority:
// the runtime replays the verification cases before the first execution.
const publishedItem = z
  .strictObject({
    definition: z.json(),
    binding: bindingSchema,
    artifact: z.json().optional(),
    verification: z.json().optional(),
  })
  .transform(({ binding, definition: raw, artifact, verification }, ctx): CapabilityItem => {
    const reject = (message: string) => {
      ctx.addIssue({ code: 'custom', message })
      return z.NEVER
    }
    const id = binding.capabilityId
    let item: CapabilityItem
    if (builtin(id)) {
      const expected = definition(id)
      if (
        artifact !== undefined ||
        verification !== undefined ||
        (!sameData(raw, expected) && !sameData(raw, legacyDefinition(expected)))
      )
        return reject('内置能力定义与受信任制品不符')
      item = { definition: expected, binding }
    } else {
      const parsed = capabilityPackageSchema.safeParse({
        format: 'forma.capability-package/1',
        definition: raw,
        artifact,
        verification,
      })
      if (!parsed.success) return reject(parsed.error.issues[0].message)
      const pkg = parsed.data
      if (!pkg.verification.passed || pkg.verification.cases.some((c) => !c.passed))
        return reject('能力包缺少通过的验证记录')
      item = {
        definition: pkg.definition,
        binding,
        artifact: pkg.artifact,
        verification: pkg.verification,
      }
    }
    if (
      (binding.instanceScoped && (builtin(id) || ('p-' + id + '-' + binding.targetId).length > 47)) ||
      !sameData(
        binding,
        bindingFor(item.definition, binding.targetId, binding.targetGeneration, binding.instanceScoped),
      ) ||
      (item.definition.applicability.entityIds &&
        !item.definition.applicability.entityIds.includes(binding.targetId))
    )
      return reject('能力与目标绑定不匹配')
    return item
  })

/** One generation record per target, including a tombstone for an absent asset. */
export const capabilityArchive = z
  .strictObject({
    version: z.literal(1),
    items: z.array(publishedItem).min(1).max(maxCapabilities),
    targets: z
      .array(z.strictObject({ id: target, generation, present: z.boolean() }))
      .min(1)
      .max(maxCapabilities),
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

// A sample named "local" is still public. Only the second form has rows.
export const parameters = z.union([
  z.strictObject({ dataset: capabilityDefinitionSchema.shape.samples.element.shape.key }),
  z.strictObject({ dataset: z.literal('local'), rows: vector.nullable() }),
])
export type Parameters = z.infer<typeof parameters>
export const summary = z.union([
  z.strictObject({ status: z.literal('ok'), cost: z.int32() }),
  z.strictObject({ status: z.enum(['infeasible', 'invalid_input', 'missing_data', 'timeout']) }),
])
const instanceState = z.strictObject({
  parameters,
  inputVersion: z.int().nonnegative(),
  lastResult: summary.optional(),
})
export type InstanceState = z.infer<typeof instanceState>
export function initialState(def: CapabilityDefinition): InstanceState {
  return { parameters: { dataset: def.samples[0].key }, inputVersion: 0 }
}
function itemEvidence(item: CapabilityItem) {
  if (!item.verification) return evidence(item.definition.id)
  const { testVersion, digest, counterexample, hostVersion, measuredLimits } = item.verification
  return { testVersion, digest, counterexample, hostVersion, measuredLimits }
}
export function localEntry(item: CapabilityItem, state = initialState(item.definition)) {
  const { binding } = item
  return {
    bindingId: binding.id,
    targetId: binding.targetId,
    targetGeneration: binding.targetGeneration,
    instanceState: state,
    evidence: itemEvidence(item),
  }
}

export const privateCapabilities = z.strictObject({
  version: z.literal(1),
  items: z
    .array(
      z.strictObject({
        bindingId,
        targetId: target,
        targetGeneration: generation,
        instanceState,
        evidence: z.json(),
      }),
    )
    .min(1)
    .max(maxCapabilities),
})
export type PrivateCapabilities = z.infer<typeof privateCapabilities>
export function validateState(archive: CapabilityArchive | undefined, state: PrivateCapabilities) {
  if (!archive || new Set(state.items.map((i) => i.bindingId)).size !== state.items.length) return false
  return state.items.every((row) => {
    const item = archive.items.find((i) => i.binding.id === row.bindingId)
    const choice = row.instanceState.parameters
    return (
      item &&
      item.binding.targetId === row.targetId &&
      item.binding.targetGeneration === row.targetGeneration &&
      sameData(row.evidence, itemEvidence(item)) &&
      ('rows' in choice || item.definition.samples.some((s) => s.key === choice.dataset))
    )
  })
}
