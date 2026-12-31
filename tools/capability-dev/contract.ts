import { z } from 'zod'
import { assertPlainData } from '../../src/modeling/plain-data'

const text = (max: number) => z.string().min(1).max(max)
const id = z.string().regex(/^[a-z][a-z0-9-]{1,39}$/)
const version = z.string().regex(/^\d+\.\d+\.\d+$/)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const date = z.iso.datetime({ offset: true })
const count = z.int().nonnegative()
const elapsed = z.number().nonnegative()
const strings = (max: number) => z.array(z.string().min(1)).min(1).max(max)
const status = z.enum(['ok', 'infeasible', 'invalid_input', 'missing_data', 'timeout'])
const sample = z.strictObject({
  key: z.string().regex(/^[a-z0-9_-]{1,24}$/),
  label: text(40),
  values: z.array(z.int32()).max(256),
})
const expectations = { expectedStatus: status, expectedCost: z.number().optional() }
export const caseOriginSchema = z.enum(['author_supplied', 'model_drafted', 'model_drafted_edited'])
export type CaseOrigin = z.infer<typeof caseOriginSchema>
export const testCaseSchema = z.strictObject({
  name: z.string().min(1),
  input: z.array(z.number()).nullable(),
  ...expectations,
  origin: caseOriginSchema.optional(),
})
export type TestCase = z.infer<typeof testCaseSchema>
const caseResult = testCaseSchema.extend({
  actualStatus: z.string(),
  actualCost: z.number().optional(),
  passed: z.boolean(),
})

export const accountingSchema = z.strictObject({
  draft: z.strictObject({
    source: z.enum(['none', 'real_model', 'human_supplied']),
    provider: z.string().optional(),
    model: z.string().optional(),
    calls: count,
    inputTokens: count.nullable(),
    outputTokens: count.nullable(),
    elapsedMs: elapsed,
    estimatedCostUsd: elapsed.nullable(),
    reverted: z.boolean().optional(),
  }),
  cases: z.strictObject({
    publicTotal: count,
    authorSupplied: count,
    modelDrafted: count,
    modelDraftedEdited: count,
    hiddenIndependent: count,
  }),
})
export type ProvenanceAccounting = z.infer<typeof accountingSchema>

export const independentHoldoutSchema = z.strictObject({
  total: count,
  passed: count,
  okCount: count,
  refusalCount: count,
  uniqueInputs: count.optional(),
  effectiveVerified: count.optional(),
  revealedToCoder: z.literal(false),
  casesDigest: digest,
})
export type IndependentHoldout = z.infer<typeof independentHoldoutSchema>

export const provenanceSchema = z.strictObject({
  source: z.enum(['real_model', 'human_supplied', 'fixed_replay', 'local_rule']),
  provider: z.string().optional(),
  model: z.string().optional(),
  attempts: z
    .strictObject({ initial: count, repairs: count, maxRepairs: count.max(2) })
    .refine((a) => a.initial <= 1 && a.repairs <= a.maxRepairs),
  usage: z.strictObject({
    calls: count,
    inputTokens: count.nullable(),
    outputTokens: count.nullable(),
    unknownUsageCalls: count,
  }),
  timingsMs: z.strictObject({ total: elapsed, model: elapsed, build: elapsed, verify: elapsed }),
  estimatedCostUsd: elapsed.nullable(),
  accounting: accountingSchema.optional(),
})
export type Provenance = z.infer<typeof provenanceSchema>

export const verificationReceiptSchema = z
  .strictObject({
    format: z.literal('forma.capability-verification/1'),
    capabilityId: id,
    version,
    digest,
    hostVersion: z.literal('forma.habitat/1 + compute/1'),
    testVersion: z.literal('world-capabilities/2'),
    cases: z.array(caseResult).min(2),
    counterexample: text(160),
    measuredLimits: z.strictObject({
      wasmBytes: z.int().min(1).max(49152),
      memoryBytes: z.literal(65536),
      maxElapsedMs: elapsed,
      sampleOutputBytes: count.max(1024),
    }),
    provenance: provenanceSchema,
    independentHoldout: independentHoldoutSchema.optional(),
    verifiedAt: date,
    passed: z.boolean(),
  })
  .refine(
    ({ cases, passed, independentHoldout }) =>
      cases.some((c) => c.expectedStatus === 'ok' && c.passed) &&
      cases.some((c) => c.expectedStatus !== 'ok') &&
      cases.every(
        (c) =>
          !c.passed ||
          (c.expectedStatus === c.actualStatus &&
            (c.expectedCost === undefined || c.expectedCost === c.actualCost)),
      ) &&
      (!passed || cases.every((c) => c.passed)) &&
      (!independentHoldout ||
        (independentHoldout.total > 0 &&
          independentHoldout.passed <= independentHoldout.total &&
          (independentHoldout.uniqueInputs === undefined ||
            (independentHoldout.uniqueInputs <= independentHoldout.total &&
              (!passed || independentHoldout.uniqueInputs === independentHoldout.total))) &&
          (independentHoldout.effectiveVerified === undefined ||
            (independentHoldout.effectiveVerified <= independentHoldout.total &&
              (!passed || independentHoldout.effectiveVerified === independentHoldout.total))) &&
          (!passed || independentHoldout.passed === independentHoldout.total))),
    'Inconsistent verification cases',
  )
export type VerificationReceipt = z.infer<typeof verificationReceiptSchema>

export const capabilityDefinitionSchema = z.strictObject({
  id,
  version,
  title: z.strictObject({ zh: text(40), en: text(60) }),
  summary: text(160),
  verbs: strings(12),
  digest,
  runtime: z.literal('wasm-local'),
  applicability: z.strictObject({
    entityKinds: strings(8),
    entityIds: strings(8).optional(),
    requiredTags: strings(8).optional(),
  }),
  io: z.strictObject({
    inputFormat: text(160),
    outputFormat: text(160),
    metricLabel: z.strictObject({ zh: text(24), en: text(32) }),
    outputRule: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('cost-triples'), countIndex: count.max(255) }),
      z
        .strictObject({
          kind: z.literal('cost-scalars'),
          minLength: z.int().min(1),
          maxLength: z.int().max(255),
        })
        .refine((r) => r.minLength <= r.maxLength),
    ]),
  }),
  triggers: z.array(z.enum(['manual', 'book-open', 'entity-state-changed'])).min(1),
  allowedEffects: z.array(z.literal('show-summary')).min(1).max(4),
  budget: z.strictObject({
    maxMemoryBytes: z.literal(65536),
    timeoutMs: z.int().min(1).max(5000),
    maxOutputBytes: z.int().min(4).max(1024),
  }),
  samples: z.array(sample).min(1).max(8),
  requires: text(160),
})
export type CapabilityDefinition = z.infer<typeof capabilityDefinitionSchema>

export function decodeArtifact(base64: string) {
  if (base64.length < 4 || base64.length > 65536) throw Error('Invalid Wasm size')
  const raw = atob(base64)
  if (!raw.length || raw.length > 49152 || btoa(raw) !== base64) throw Error('Invalid Wasm base64')
  return Uint8Array.from(raw, (s) => s.charCodeAt(0))
}

// Web Crypto keeps this contract usable in the browser. Always parseAsync a package.
export const capabilityPackageSchema = z
  .strictObject({
    format: z.literal('forma.capability-package/1'),
    definition: capabilityDefinitionSchema,
    artifact: z.strictObject({ encoding: z.literal('wasm-base64'), wasmBase64: text(65536) }),
    source: z
      .strictObject({
        language: z.enum(['wat', 'ts-encoder', 'c23', 'rust']),
        files: z.array(z.strictObject({ path: z.string(), content: z.string() })),
      })
      .optional(),
    verification: verificationReceiptSchema,
  })
  .refine(async ({ artifact, definition: d, verification: v }) => {
    if (
      v.capabilityId !== d.id ||
      v.version !== d.version ||
      v.digest !== d.digest ||
      v.measuredLimits.sampleOutputBytes > d.budget.maxOutputBytes
    )
      return false
    let binary
    try {
      binary = decodeArtifact(artifact.wasmBase64)
    } catch {
      return false
    }
    if (binary.length !== v.measuredLimits.wasmBytes) return false
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', binary))
    return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('') === d.digest
  }, 'Package identity, digest or resource limits do not match')
export type CapabilityPackage = z.infer<typeof capabilityPackageSchema>

export const availableRuntime = {
  id: 'wasm-local',
  abiVersion: 1,
  maxWasmBytes: 49152,
  maxMemoryBytes: 65536,
  maxTimeoutMs: 5000,
  maxOutputBytes: 1024,
  allowedEffects: ['show-summary'],
} as const
const runtimeSchema = z.strictObject({
  id: z.literal(availableRuntime.id),
  abiVersion: z.literal(1),
  maxWasmBytes: z.literal(49152),
  maxMemoryBytes: z.literal(65536),
  maxTimeoutMs: z.literal(5000),
  maxOutputBytes: z.literal(1024),
  allowedEffects: z.tuple([z.literal('show-summary')]),
})

// Match the public World Query surface. In particular, no arbitrary nested state,
// private rows, provider settings or instance history can cross this boundary.
const reserved =
  /apikey|credential|password|secret|token|authorization|cookie|sharedmemory|earned|wardrobe|capabilitystate|instancestate|private|input|rows|dataset|parameters|lastresult|^key$|^memory$/i
// Reject obvious credential assignments and serialized private records even
// inside free text. Only the caller can decide which ordinary prose is public.
const privateText =
  /(?:api[_-]?key|credentials?|access[_-]?token|password|authorization|sharedMemory|earned|wardrobe|capabilityState|privateInput(?:Rows)?|rows)["']?\s*[:=]|\bbearer\s+\S+|\bsk-[a-zA-Z0-9_-]{16,}|https?:\/\/[^/:\s]+:[^/@\s]+@/i
export function hasPrivateText(value: unknown): boolean {
  return typeof value === 'string'
    ? privateText.test(value)
    : !!value && typeof value === 'object' && Object.values(value).some(hasPrivateText)
}
const publicKey = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/)
  .refine((key) => !reserved.test(key.replace(/[-_]/g, '')))
const entity = z.strictObject({
  id: text(128),
  kind: text(80),
  label: text(160),
  state: z
    .record(publicKey, z.union([z.boolean(), z.number(), text(80)]))
    .refine((state) => Object.keys(state).length <= 24),
  relations: z.array(z.strictObject({ kind: text(80), targetId: text(128) })).max(24),
})
const target = entity.extend({ instanceOf: text(256), generation: count })
const worldProjection = z.strictObject({
  format: z.literal('forma.world-projection/1'),
  worldId: z.string().min(1),
  worldRevision: count,
  entityRevision: count,
  capturedAt: date,
  target: target.nullable(),
  entities: z.array(entity.extend({ capabilities: z.array(z.string()).max(32) })).max(4096),
  installedCapabilities: z.array(
    z.strictObject({
      id,
      version,
      digest,
      targetId: z.string(),
      targetGeneration: count,
      verbs: strings(12),
    }),
  ),
  availableRuntime: runtimeSchema,
  request: z.strictObject({
    prompt: text(500),
    targetId: z.string().optional(),
    constraints: z.array(z.string()).optional(),
    samples: z.array(sample.extend({ ...expectations, expectedStatus: status.optional() })).optional(),
  }),
  budget: z.strictObject({
    maxRepairs: count.max(2),
    timeoutMs: z.int().positive(),
    allowRealModel: z.boolean(),
  }),
})
export const worldProjectionSchema = z
  .custom<unknown>((raw) => {
    try {
      assertPlainData(raw)
      return !hasPrivateText(raw)
    } catch {
      return false
    }
  }, 'Invalid projection data')
  .pipe(worldProjection)
export type WorldProjection = z.infer<typeof worldProjectionSchema>

// Local job metadata remains outside the shareable package.
export const candidateSchema = z.strictObject({
  jobId: z.uuid(),
  status: z.enum(['ready', 'cancelled', 'expired']),
  worldId: z.string(),
  target: target.pick({ id: true, kind: true, instanceOf: true, generation: true }),
  expiresAt: date,
  package: capabilityPackageSchema,
})
export type Candidate = z.infer<typeof candidateSchema>
export const jobSnapshotSchema = z.strictObject({
  jobId: z.uuid(),
  status: z.enum(['queued', 'running', 'ready', 'failed', 'cancelled', 'expired']),
  expiresAt: date,
  provenance: provenanceSchema,
  gap: z.string().optional(),
})
export type JobSnapshot = z.infer<typeof jobSnapshotSchema>

const canonicalInput = (input: number[] | null) => JSON.stringify(input)

function validOkCase(c: TestCase) {
  return (
    c.expectedStatus !== 'ok' ||
    (c.input !== null &&
      c.input.length > 0 &&
      c.expectedCost !== undefined &&
      Number.isInteger(c.expectedCost))
  )
}

function noConflictingDuplicates(rows: TestCase[]) {
  const seen = new Map<string, TestCase>()
  for (const c of rows) {
    const key = canonicalInput(c.input)
    const prev = seen.get(key)
    if (prev && (prev.expectedStatus !== c.expectedStatus || prev.expectedCost !== c.expectedCost)) {
      return false
    }
    seen.set(key, c)
  }
  return true
}

// A local host supplies this brief separately from every generator. All cases
// must be publishable. Only the declared examples are shown during generation.
export const developmentTaskSchema = z
  .strictObject({
    definition: capabilityDefinitionSchema.omit({ digest: true }),
    cases: z.array(testCaseSchema).min(2).max(64),
    hiddenCases: z.array(testCaseSchema).max(64).optional(),
    counterexample: text(160),
  })
  .refine(
    ({ definition, cases, hiddenCases }) => {
      const hidden = hiddenCases ?? []
      const publicKeys = new Set([
        ...definition.samples.map((s) => canonicalInput(s.values)),
        ...cases.map((c) => canonicalInput(c.input)),
      ])
      const hiddenKeys = hidden.map((h) => canonicalInput(h.input))
      return (
        new Set(definition.samples.map((s) => s.key)).size === definition.samples.length &&
        definition.samples.every((s) =>
          cases.some((c) => canonicalInput(c.input) === canonicalInput(s.values)),
        ) &&
        cases.every(validOkCase) &&
        noConflictingDuplicates(cases) &&
        cases.some((c) => c.expectedStatus === 'ok' && c.expectedCost !== undefined) &&
        cases.some((c) => c.expectedStatus !== 'ok' && c.input?.length) &&
        hidden.every(validOkCase) &&
        new Set(hiddenKeys).size === hiddenKeys.length &&
        !hiddenKeys.some((key) => publicKeys.has(key))
      )
    },
    'Supply integer expected costs for every ok case, non-conflicting public cases, a refusal, unique non-overlapping hidden cases and a test for every public sample',
  )
export type DevelopmentTask = z.infer<typeof developmentTaskSchema>
