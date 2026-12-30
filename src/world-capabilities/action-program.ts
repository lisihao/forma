import { compileCapability } from '../../tools/capability-dev/compiler'
import { plugins } from '../plugins/catalog'
import { createReadAccess } from '../world-query/read-access'
import { entityId, readSnapshot, type WorldSnapshot } from '../world-query/schema'
import { assertPlainData } from '../modeling/plain-data'
import { capabilityArchive, type CapabilityItem } from './schema'
import { executeProgram } from './verification'

export type ActionScope = {
  targetId: string
  action: string
  fields: string[]
  parameter: string
  min: number
  max: number
  step: number
}

type Scalar = number | string | boolean
type Proposal = Readonly<{ value: number; commit(apply: (value: number) => void): void }>
type Grant = {
  scope: Readonly<ActionScope>
  instanceOf: string
  access: ReturnType<typeof createReadAccess>
}

const reader = 'action-program'
const i32 = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= -2147483648 && value <= 2147483647
const fail = (reason: string): never => {
  throw Error(reason)
}

/** One explicit, ephemeral authority. Generated Wasm can return data only;
 * the host owns action authorization, preview, transaction and persistence. */
export function createActionProgram(snapshot: () => WorldSnapshot, revision: () => number) {
  let active: Grant | undefined
  let sequence = 0
  let running: AbortController | undefined

  function cancel() {
    sequence++
    running?.abort()
    running = undefined
  }

  function revoke() {
    cancel()
    active?.access.revoke(reader)
    active = undefined
  }

  function epoch() {
    const value = revision()
    if (!Number.isSafeInteger(value) || value < 0) return fail('invalid_revision')
    return value
  }

  function grant(input: ActionScope) {
    revoke()
    if (
      !input ||
      typeof input !== 'object' ||
      !entityId.safeParse(input.targetId).success ||
      !entityId.safeParse(input.action).success ||
      typeof input.parameter !== 'string' ||
      !/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(input.parameter) ||
      !i32(input.min) ||
      !i32(input.max) ||
      !i32(input.step) ||
      input.min > input.max ||
      input.step <= 0 ||
      !Array.isArray(input.fields) ||
      input.fields.length === 0 ||
      input.fields.length > 25 ||
      input.fields.some((field) => typeof field !== 'string') ||
      new Set(input.fields).size !== input.fields.length
    )
      return fail('invalid_scope')
    const at = epoch()
    const target = readSnapshot(snapshot()).entities.find((entity) => entity.id === input.targetId)
    if (!target) return fail('stale_target')
    if (!target.capabilities.includes(input.action)) return fail('unauthorized')
    const access = createReadAccess(snapshot)
    try {
      access.grant(reader, input.targetId, input.fields)
    } catch {
      return fail('invalid_scope')
    }
    if (epoch() !== at) return fail('stale_preview')
    const scope = Object.freeze({
      ...input,
      fields: Object.freeze([...input.fields]) as unknown as string[],
    })
    active = { scope, instanceOf: target.instanceOf, access }
  }

  /** Returns detached facts only if the same authorized target and action
   * are still present. A revision is checked before and after every read. */
  function check(grant: Grant, ticket: number, at: number): Record<string, Scalar> {
    if (!active) return fail('unauthorized')
    if (active !== grant || sequence !== ticket) return fail('stale_preview')
    if (epoch() !== at) return fail('stale_preview')
    const target = readSnapshot(snapshot()).entities.find(
      (entity) => entity.id === grant.scope.targetId,
    )
    if (
      !target ||
      target.instanceOf !== grant.instanceOf ||
      !target.capabilities.includes(grant.scope.action)
    )
      return fail('stale_target')
    const result = grant.access.read(reader, grant.scope.targetId, grant.scope.fields)
    if (result.status !== 'ok') return fail(result.status)
    if (epoch() !== at) return fail('stale_preview')
    return result.values
  }

  function checkItem(item: CapabilityItem, grant: Grant) {
    const graph = readSnapshot(snapshot())
    const target = graph.entities.find((entity) => entity.id === grant.scope.targetId)
    const owner = graph.entities.find((entity) => entity.id === item.binding.targetId)
    if (!target || !owner) return fail('stale_target')
    if (
      target.id !== owner.id &&
      !target.relations.some((relation) => relation.kind === 'partOf' && relation.targetId === owner.id)
    )
      return fail('unauthorized')
    const applicability = item.definition.applicability
    if (
      !applicability.entityKinds.includes(owner.kind) ||
      (applicability.entityIds && !applicability.entityIds.includes(owner.id)) ||
      applicability.requiredTags?.some((tag) => !owner.tags.includes(tag))
    )
      return fail('unauthorized')
  }

  async function propose(
    source: string | CapabilityItem,
    encode: (values: Record<string, Scalar>) => number[],
  ): Promise<Proposal> {
    if (!active) return fail('unauthorized')
    const grant = active
    cancel()
    const ticket = sequence
    const controller = new AbortController()
    running = controller
    try {
      const at = epoch()
      const values = check(grant, ticket, at)
      if (typeof encode !== 'function') return fail('invalid_input')
      let item: CapabilityItem | undefined
      if (typeof source === 'string') {
        if (!source.trim() || source.trim().startsWith('{')) return fail('invalid_input')
      } else {
        try {
          assertPlainData(source)
          item = capabilityArchive.parse({
            version: 1,
            items: [source],
            targets: [
              {
                id: source.binding.targetId,
                generation: source.binding.targetGeneration,
                present: true,
              },
            ],
          }).items[0]
        } catch {
          return fail('invalid_package')
        }
        checkItem(item, grant)
      }
      let input: number[]
      try {
        input = encode({ ...values })
      } catch {
        return fail('invalid_input')
      }
      if (
        !Array.isArray(input) ||
        !input.length ||
        input.length > 256 ||
        Array.from({ length: input.length }, (_, index) => index).some(
          (index) => !Object.hasOwn(input, index) || !i32(input[index]),
        )
      )
        return fail('invalid_input')
      input = [...input]
      let value: number
      if (item) {
        let summary
        try {
          ;({ summary } = await executeProgram(item, input, controller.signal))
        } catch (error) {
          check(grant, ticket, at)
          const detail = error instanceof Error ? error.message : 'worker failed'
          return fail('worker_error: ' + detail)
        }
        check(grant, ticket, at)
        checkItem(item, grant)
        if (summary.status !== 'ok') return fail(summary.status)
        value = summary.cost
      } else {
        let binary: Uint8Array
        try {
          binary = compileCapability(source as string)
        } catch (error) {
          const detail = error instanceof Error ? error.message : 'invalid source'
          return fail('invalid_program: ' + detail)
        }
        if (binary.length > 48 * 1024) return fail('invalid_program')
        if (!globalThis.crypto?.subtle) return fail('crypto_unavailable')
        const hash = await globalThis.crypto.subtle.digest('SHA-256', Uint8Array.from(binary))
        const digest = Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('')
        check(grant, ticket, at)
        let result
        try {
          result = await plugins.compute.run(
            'wasm-local',
            {
              binary,
              digest,
              input,
              budget: { maxMemoryBytes: 65536, timeoutMs: 2000, maxOutputBytes: 1024 },
              allowedEffects: ['show-summary'],
            },
            controller.signal,
          )
        } catch (error) {
          check(grant, ticket, at)
          const detail = error instanceof Error ? error.message : 'worker failed'
          return fail('worker_error: ' + detail)
        }
        check(grant, ticket, at)
        if (result.status !== 'ok') return fail(result.status)
        if (result.data.values.length !== 1) return fail('invalid_output')
        value = result.data.values[0]
      }
      check(grant, ticket, at)
      if (!i32(value)) return fail('invalid_output')
      const { min, max, step } = grant.scope
      if (value < min || value > max || (value - min) % step !== 0) return fail('invalid_output')
      let used = false
      return Object.freeze({
        value,
        commit(apply: (value: number) => void) {
          if (used) return fail('stale_preview')
          const now = check(grant, ticket, at)
          if (item) checkItem(item, grant)
          if (grant.scope.fields.some((field) => !Object.is(now[field], values[field])))
            return fail('stale_preview')
          if (typeof apply !== 'function') return fail('invalid_input')
          used = true
          cancel()
          apply(value)
        },
      })
    } finally {
      if (running === controller) running = undefined
    }
  }

  return { grant, revoke, propose }
}
