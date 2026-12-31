import { z } from 'zod'

const id = z.string().regex(/^[a-z][a-z0-9-]{1,39}$/)
const version = z.string().regex(/^\d+\.\d+\.\d+$/)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const sampleKey = z.string().regex(/^[a-z0-9_-]{1,24}$/)
const vector = z.array(z.int32()).max(256)
const boundedText = (max: number) => z.string().min(1).max(max)
const status = z.enum(['ok', 'infeasible', 'invalid_input', 'missing_data', 'timeout'])
const effect = z.literal('show-summary')
const sample = z.strictObject({ key: sampleKey, label: boundedText(40), values: vector })
const textArray = z.array(z.string()).min(1).max(8)

export const capabilityDefinitionSchema = z.strictObject({
  id,
  version,
  title: z.strictObject({ zh: boundedText(40), en: boundedText(60) }),
  summary: boundedText(160),
  verbs: z.array(z.string()).min(1).max(12),
  digest,
  runtime: z.literal('wasm-local'),
  applicability: z.strictObject({
    entityKinds: textArray,
    entityIds: textArray.optional(),
    requiredTags: textArray.optional(),
  }),
  io: z.strictObject({
    inputFormat: boundedText(160),
    outputFormat: boundedText(160),
    metricLabel: z.strictObject({ zh: boundedText(24), en: boundedText(32) }),
    outputRule: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('cost-triples'), countIndex: z.number() }),
      z.strictObject({ kind: z.literal('cost-scalars'), minLength: z.number(), maxLength: z.number() }),
    ]),
  }),
  triggers: z.array(z.enum(['manual', 'book-open', 'entity-state-changed'])).min(1),
  allowedEffects: z.array(effect).min(1).max(4),
  budget: z.strictObject({
    maxMemoryBytes: z.literal(65536),
    timeoutMs: z.number().int().min(1).max(5000),
    maxOutputBytes: z.number().int().min(4).max(1024),
  }),
  samples: z.array(sample).min(1).max(8),
  requires: boundedText(160),
})
export type CapabilityDefinition = z.infer<typeof capabilityDefinitionSchema>

const verificationCase = z.strictObject({
  name: z.string(),
  input: z.array(z.number()).nullable(),
  expectedStatus: status,
  expectedCost: z.number().optional(),
  origin: z.enum(['author_supplied', 'model_drafted', 'model_drafted_edited']).optional(),
  actualStatus: z.string(),
  actualCost: z.number().optional(),
  passed: z.boolean(),
})
const count = z.number().int().nonnegative()
const elapsed = z.number().nonnegative()
export const verificationReceiptSchema = z
  .strictObject({
    format: z.literal('forma.capability-verification/1'),
    capabilityId: id,
    version,
    digest,
    hostVersion: z.literal('forma.habitat/1 + compute/1'),
    testVersion: z.literal('world-capabilities/2'),
    cases: z.array(verificationCase).min(2),
    counterexample: boundedText(160),
    measuredLimits: z.strictObject({
      wasmBytes: z.number(),
      memoryBytes: z.literal(65536),
      maxElapsedMs: z.number(),
      sampleOutputBytes: z.number(),
    }),
    provenance: z.strictObject({
      source: z.enum(['real_model', 'human_supplied', 'fixed_replay', 'local_rule']),
      provider: z.string().optional(),
      model: z.string().optional(),
      attempts: z.strictObject({ initial: z.number(), repairs: z.number(), maxRepairs: z.number() }),
      usage: z.strictObject({
        calls: z.number(),
        inputTokens: z.number().nullable(),
        outputTokens: z.number().nullable(),
        unknownUsageCalls: z.number(),
      }),
      timingsMs: z.strictObject({
        total: z.number(),
        model: z.number(),
        build: z.number(),
        verify: z.number(),
      }),
      estimatedCostUsd: z.number().nullable(),
      accounting: z
        .strictObject({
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
        .optional(),
    }),
    independentHoldout: z
      .strictObject({
        total: count,
        passed: count,
        okCount: count,
        refusalCount: count,
        uniqueInputs: count.optional(),
        effectiveVerified: count.optional(),
        revealedToCoder: z.literal(false),
        casesDigest: digest,
      })
      .optional(),
    verifiedAt: z.iso.datetime({ offset: true }),
    passed: z.boolean(),
  })
  .superRefine((receipt, ctx) => {
    if (
      !receipt.cases.some(
        (c) =>
          c.expectedStatus === 'ok' &&
          c.actualStatus === 'ok' &&
          c.passed &&
          (c.expectedCost === undefined ||
            c.actualCost === undefined ||
            c.expectedCost === c.actualCost),
      )
    )
      ctx.addIssue({ code: 'custom', path: ['cases'], message: 'A passing ok case is required' })
    if (!receipt.cases.some((c) => c.expectedStatus !== 'ok'))
      ctx.addIssue({ code: 'custom', path: ['cases'], message: 'A refusal case is required' })
    if (
      receipt.independentHoldout &&
      (receipt.independentHoldout.total <= 0 ||
        receipt.independentHoldout.passed > receipt.independentHoldout.total ||
        (receipt.independentHoldout.uniqueInputs !== undefined &&
          (receipt.independentHoldout.uniqueInputs > receipt.independentHoldout.total ||
            (receipt.passed &&
              receipt.independentHoldout.uniqueInputs !== receipt.independentHoldout.total))) ||
        (receipt.independentHoldout.effectiveVerified !== undefined &&
          (receipt.independentHoldout.effectiveVerified > receipt.independentHoldout.total ||
            (receipt.passed &&
              receipt.independentHoldout.effectiveVerified !== receipt.independentHoldout.total))) ||
        (receipt.passed && receipt.independentHoldout.passed !== receipt.independentHoldout.total))
    )
      ctx.addIssue({
        code: 'custom',
        path: ['independentHoldout'],
        message: 'Inconsistent independent holdout summary',
      })
  })
export type VerificationReceipt = z.infer<typeof verificationReceiptSchema>

/** Decode only canonical, bounded base64. Hash verification belongs in the isolated Worker. */
function decodedBytes(base64: string) {
  if (
    typeof base64 !== 'string' ||
    base64.length > 65536 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)
  )
    throw Error('Invalid Wasm base64')
  let decoded: string
  try {
    decoded = atob(base64)
  } catch {
    throw Error('Invalid Wasm base64')
  }
  if (!decoded.length || decoded.length > 49152 || btoa(decoded) !== base64)
    throw Error('Invalid Wasm base64 or byte length')
  return decoded
}

export function decodeWasm(base64: string): Uint8Array {
  return Uint8Array.from(decodedBytes(base64), (c) => c.charCodeAt(0))
}

export const capabilityPackageSchema = z
  .strictObject({
    format: z.literal('forma.capability-package/1'),
    definition: capabilityDefinitionSchema,
    artifact: z.strictObject({ encoding: z.literal('wasm-base64'), wasmBase64: z.string() }),
    source: z
      .strictObject({
        language: z.enum(['wat', 'ts-encoder', 'c23', 'rust']),
        files: z.array(z.strictObject({ path: z.string(), content: z.string() })),
      })
      .optional(),
    verification: verificationReceiptSchema,
  })
  .superRefine((value, ctx) => {
    const { definition, verification } = value
    if (
      definition.id !== verification.capabilityId ||
      definition.version !== verification.version ||
      definition.digest !== verification.digest
    )
      ctx.addIssue({
        code: 'custom',
        path: ['verification'],
        message: 'Receipt identity differs from definition',
      })
    try {
      const wasm = decodedBytes(value.artifact.wasmBase64)
      if (wasm.length !== verification.measuredLimits.wasmBytes)
        ctx.addIssue({
          code: 'custom',
          path: ['verification', 'measuredLimits', 'wasmBytes'],
          message: 'Wasm size differs from receipt',
        })
    } catch {
      ctx.addIssue({
        code: 'custom',
        path: ['artifact', 'wasmBase64'],
        message: 'Invalid Wasm base64 or byte length',
      })
    }
  })
export type CapabilityPackage = z.infer<typeof capabilityPackageSchema>

export const publicState = z.strictObject({
  open: z.boolean().optional(),
  on: z.boolean().optional(),
  playing: z.boolean().optional(),
  filled: z.boolean().optional(),
  occupied: z.boolean().optional(),
  glowing: z.boolean().optional(),
  cartridges: z.int().nonnegative().optional(),
})
const relation = z.strictObject({ kind: z.string(), targetId: z.string() })
const entity = z.strictObject({
  id: z.string(),
  kind: z.string(),
  label: z.string(),
  state: publicState,
  relations: z.array(relation),
  capabilities: z.array(z.string()),
})
const target = entity.omit({ capabilities: true }).extend({
  instanceOf: z.string(),
  generation: z.number(),
})
export const worldProjectionRequestSchema = z.strictObject({
  prompt: boundedText(500),
  targetId: z.string().optional(),
  constraints: z.array(z.string()).optional(),
  samples: z
    .array(sample.extend({ expectedCost: z.number().optional(), expectedStatus: status.optional() }))
    .optional(),
})
export type WorldProjectionRequest = z.infer<typeof worldProjectionRequestSchema>
export const worldProjectionSchema = z.strictObject({
  format: z.literal('forma.world-projection/1'),
  worldId: z.string(),
  worldRevision: z.number(),
  entityRevision: z.number(),
  capturedAt: z.iso.datetime({ offset: true }),
  target: target.nullable(),
  entities: z.array(entity),
  installedCapabilities: z.array(
    z.strictObject({
      id,
      version,
      digest,
      targetId: z.string(),
      targetGeneration: z.number(),
      verbs: z.array(z.string()),
    }),
  ),
  availableRuntime: z.strictObject({
    id: z.literal('wasm-local'),
    abiVersion: z.literal(1),
    maxWasmBytes: z.literal(49152),
    maxMemoryBytes: z.literal(65536),
    maxTimeoutMs: z.literal(5000),
    maxOutputBytes: z.literal(1024),
    allowedEffects: z.tuple([effect]),
  }),
  request: worldProjectionRequestSchema,
  budget: z.strictObject({
    maxRepairs: z.number().max(2),
    timeoutMs: z.number(),
    allowRealModel: z.boolean(),
  }),
})
export type WorldProjection = z.infer<typeof worldProjectionSchema>
