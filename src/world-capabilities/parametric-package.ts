import { z } from 'zod'
import { compileCapability } from '../../tools/capability-dev/compiler'
import { assertPlainData } from '../modeling/plain-data'
import { plugins } from '../plugins/catalog'
import { entityId } from '../world-query/schema'
import { capabilityDefinitionSchema, type CapabilityPackage } from './package-schema'
import { verifyCapabilityPackage } from './verification'

export type ActionRecipe = {
  id: string
  title: string
  verbs: string[]
  entityKind: string
  source: string
  cases: { input: number[]; expected: number | 'infeasible' | 'invalid_input' }[]
}

const recipeSchema = z.strictObject({
  id: capabilityDefinitionSchema.shape.id,
  title: z.string().trim().min(1).max(40),
  verbs: z.array(z.string().trim().min(1).max(40)).min(1).max(12),
  entityKind: entityId,
  source: z.string().min(1).max(49152),
  cases: z
    .array(
      z.strictObject({
        input: z.array(z.int32()).min(1).max(256),
        expected: z.union([z.int32(), z.literal('infeasible'), z.literal('invalid_input')]),
      }),
    )
    .min(2)
    .max(32),
})

// Cache a complete recipe only after the actual host Worker and replay passed.
// A replaced/disabled adapter cannot inherit another adapter's evidence.
const cache = new WeakMap<object, Map<string, CapabilityPackage>>()

/** Compile an author-supplied, zero-model recipe and replay every declared case.
 * Independent host replay remains mandatory on restore or a new adapter. */
export async function buildActionPackage(raw: ActionRecipe): Promise<CapabilityPackage> {
  assertPlainData(raw)
  const recipe = recipeSchema.parse(raw)
  if (recipe.source.trim().startsWith('{') || !recipe.source.trim()) throw Error('invalid_program')
  if (
    !recipe.cases.some((item) => typeof item.expected === 'number') ||
    !recipe.cases.some((item) => typeof item.expected === 'string')
  )
    throw Error('positive_and_refusal_required')
  if (new Set(recipe.cases.map((item) => JSON.stringify(item.input))).size !== recipe.cases.length)
    throw Error('duplicate_case_input')
  if (!globalThis.crypto?.subtle) throw Error('crypto_unavailable')
  const adapter = plugins.compute.get('wasm-local')
  if (!adapter) throw Error('计算插件已停用')
  const key = JSON.stringify(recipe)
  const found = cache.get(adapter)?.get(key)
  if (found) return structuredClone(found)

  const start = performance.now()
  const binary = compileCapability(recipe.source)
  const hash = await crypto.subtle.digest('SHA-256', Uint8Array.from(binary))
  const digest = Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('')
  const buildMs = performance.now() - start
  const budget = { maxMemoryBytes: 65536 as const, timeoutMs: 2000, maxOutputBytes: 1024 }
  const results: CapabilityPackage['verification']['cases'] = []
  let maxElapsedMs = 0
  let sampleOutputBytes = 0
  const verifyStart = performance.now()
  for (const [index, test] of recipe.cases.entries()) {
    if (plugins.compute.get('wasm-local') !== adapter) throw Error('计算插件已更换')
    const before = performance.now()
    const result = await plugins.compute.run('wasm-local', {
      binary,
      digest,
      input: test.input,
      budget,
      allowedEffects: ['show-summary'],
    })
    maxElapsedMs = Math.max(maxElapsedMs, performance.now() - before)
    let actualCost: number | undefined
    if (result.status === 'ok') {
      sampleOutputBytes = Math.max(sampleOutputBytes, (result.data.values.length + 1) * 4)
      if (
        result.data.values.length !== 1 ||
        result.effects.length !== 1 ||
        result.effects[0].type !== 'show-summary'
      )
        throw Error('invalid_output')
      actualCost = result.data.values[0]
    }
    const expectedStatus = typeof test.expected === 'number' ? 'ok' : test.expected
    const expectedCost = typeof test.expected === 'number' ? test.expected : undefined
    if (result.status !== expectedStatus || (expectedCost !== undefined && expectedCost !== actualCost))
      throw Error('case_failed:' + (index + 1))
    results.push({
      name: 'case-' + (index + 1),
      input: [...test.input],
      expectedStatus,
      ...(expectedCost === undefined ? {} : { expectedCost }),
      origin: 'author_supplied',
      actualStatus: result.status,
      ...(actualCost === undefined ? {} : { actualCost }),
      passed: true,
    })
  }
  const verifyMs = performance.now() - verifyStart
  const definition: CapabilityPackage['definition'] = {
    id: recipe.id,
    version: '1.0.0',
    title: { zh: recipe.title, en: recipe.title },
    summary: recipe.title,
    verbs: [...recipe.verbs],
    digest,
    runtime: 'wasm-local',
    applicability: { entityKinds: [recipe.entityKind] },
    io: {
      inputFormat: 'i32 vector',
      outputFormat: 'i32 value',
      metricLabel: { zh: '结果', en: 'Result' },
      outputRule: { kind: 'cost-scalars', minLength: 1, maxLength: 1 },
    },
    triggers: ['entity-state-changed', 'manual'],
    allowedEffects: ['show-summary'],
    budget,
    samples: recipe.cases
      .filter((item) => typeof item.expected === 'number')
      .slice(0, 8)
      .map((item, index) => ({
        key: 'case-' + (index + 1),
        label: '示例 ' + (index + 1),
        values: [...item.input],
      })),
    requires: 'User-approved target and input fields',
  }
  const pkg: CapabilityPackage = {
    format: 'forma.capability-package/1',
    definition,
    artifact: {
      encoding: 'wasm-base64',
      wasmBase64: btoa(Array.from(binary, (v) => String.fromCharCode(v)).join('')),
    },
    // The package source grammar does not yet include forma-calc/1. Retain the
    // supplied source only as part of this in-memory cache key.
    verification: {
      format: 'forma.capability-verification/1',
      capabilityId: recipe.id,
      version: definition.version,
      digest,
      hostVersion: 'forma.habitat/1 + compute/1',
      testVersion: 'world-capabilities/2',
      cases: results,
      counterexample: 'Author-supplied refusal case',
      measuredLimits: { wasmBytes: binary.length, memoryBytes: 65536, maxElapsedMs, sampleOutputBytes },
      provenance: {
        source: 'human_supplied',
        attempts: { initial: 1, repairs: 0, maxRepairs: 0 },
        usage: { calls: 0, inputTokens: 0, outputTokens: 0, unknownUsageCalls: 0 },
        timingsMs: { total: buildMs + verifyMs, model: 0, build: buildMs, verify: verifyMs },
        estimatedCostUsd: 0,
      },
      verifiedAt: new Date().toISOString(),
      passed: true,
    },
  }
  const verified = await verifyCapabilityPackage(pkg)
  // Include both the builder's case runs and the independent host replay.
  // The host caches exact receipts, so its next use will reverify this final
  // timing-bearing form before caching it for subsequent calls.
  verified.verification.provenance.timingsMs.verify = performance.now() - verifyStart
  verified.verification.provenance.timingsMs.total = performance.now() - start
  if (plugins.compute.get('wasm-local') !== adapter) throw Error('计算插件已更换')
  const byRecipe = cache.get(adapter) ?? new Map<string, CapabilityPackage>()
  byRecipe.set(key, structuredClone(verified))
  while (byRecipe.size > 16) byRecipe.delete(byRecipe.keys().next().value!)
  cache.set(adapter, byRecipe)
  return verified
}
