import { createHash, randomUUID } from 'node:crypto'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { z } from 'zod'
import { listProviders } from '../ai-providers.mjs'
import {
  draftCapabilityBrief,
  generateCapabilityCode,
  probeAppleModel,
  type CapabilityBrief,
} from './apple-model'
import { compileCapability, formatExprSource, lowerExprToCalc, type FormaExpr } from './compiler'
import {
  availableRuntime,
  capabilityPackageSchema,
  developmentTaskSchema,
  hasPrivateText,
  worldProjectionSchema,
  type Candidate,
  type DevelopmentTask,
  type JobSnapshot,
  type Provenance,
  type ProvenanceAccounting,
  type WorldProjection,
} from './contract'
import { demoProjection, demoTask, totalSource } from './fixtures'
import { invokeStrongModel, isLoopbackUrl } from './strong-model'
import { verifyCases } from './verifier'
import { createWorkspace } from './workspace'

const ALLOWED_PROVIDERS = new Set(['apple', 'codex', 'neon', 'ds', 'local', 'openai-compat'])

/** Fix wording false-positives such as "只接受这三个整数：宽, 高, 单价". */
export function extractInputPositionLabels(inputFormat: string): string[] {
  if (/(?:后接|再接|接着|[,，]\s*接|若干|\.\.\.|…|各项|多个|任意个|变长|不定长)/.test(inputFormat)) {
    return []
  }
  const tail =
    inputFormat.includes('：') || inputFormat.includes(':')
      ? (inputFormat.split(/[:：]/).pop() ?? '')
      : inputFormat
  return tail
    .split(/[,，、]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, 6)
}

// Configuration is local process policy. The HTTP request cannot supply
// arbitrary providers, source code, receipts or approvals.
const generatorSchema = z.discriminatedUnion('source', [
  z.strictObject({ source: z.literal('local_rule') }),
  z.strictObject({ source: z.literal('fixed_replay'), drafts: z.array(z.string()).min(1).max(3) }),
  z.strictObject({ source: z.literal('human_supplied'), sourceText: z.string() }),
  z.strictObject({
    source: z.literal('real_model'),
    authorized: z.literal(true),
    provider: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
    model: z.string().min(1).max(256),
  }),
])
export type Generator = z.infer<typeof generatorSchema>
export type ServiceOptions = {
  generator?: Generator
  task?: DevelopmentTask
  workspaceRoot?: string
  defaultRealModel?: 'apple'
}

const draftAccountingSchema = z.strictObject({
  source: z.enum(['none', 'real_model', 'human_supplied']),
  provider: z.string().max(40).optional(),
  model: z.string().max(256).optional(),
  calls: z.int().nonnegative(),
  inputTokens: z.int().nonnegative().nullable(),
  outputTokens: z.int().nonnegative().nullable(),
  elapsedMs: z.number().nonnegative(),
  estimatedCostUsd: z.number().nonnegative().nullable(),
  reverted: z.boolean().optional(),
})

const dynamicSubmissionSchema = z.strictObject({
  projection: z.unknown(),
  task: z.unknown(),
  provider: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,39}$/)
    .optional(),
  model: z.string().min(1).max(256).optional(),
  draftAccounting: draftAccountingSchema.optional(),
  fixedInputCount: z.int().min(1).max(6).optional(),
})

const draftRequestSchema = z.strictObject({
  prompt: z.string().trim().min(1).max(500),
  target: z.strictObject({
    id: z.string().min(1).max(128),
    kind: z.string().min(1).max(80),
    label: z.string().min(1).max(160),
  }),
})

type State =
  | { status: 'queued' | 'running' | 'cancelled' | 'expired' }
  | { status: 'failed'; gap: string }
  | { status: 'ready'; candidate: Candidate }

type Job = {
  id: string
  state: State
  started: number
  deadline: number
  controller: AbortController
  meter: Provenance
  done: Promise<void>
  timer?: NodeJS.Timeout
  fixedInputCount?: number
  workspace?: Awaited<ReturnType<typeof createWorkspace>>
}

function buildAccounting(
  task: DevelopmentTask,
  draft?: ProvenanceAccounting['draft'],
): ProvenanceAccounting {
  let authorSupplied = 0
  let modelDrafted = 0
  let modelDraftedEdited = 0
  for (const c of task.cases) {
    const origin = c.origin ?? 'author_supplied'
    if (origin === 'model_drafted') modelDrafted++
    else if (origin === 'model_drafted_edited') modelDraftedEdited++
    else authorSupplied++
  }
  return {
    draft: draft ?? {
      source: 'none',
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      elapsedMs: 0,
      estimatedCostUsd: 0,
    },
    cases: {
      publicTotal: task.cases.length,
      authorSupplied,
      modelDrafted,
      modelDraftedEdited,
      hiddenIndependent: task.hiddenCases?.length ?? 0,
    },
  }
}

function metering(
  source: Generator['source'],
  maxRepairs: number,
  accounting?: ProvenanceAccounting,
): Provenance {
  return {
    source,
    attempts: { initial: 0, repairs: 0, maxRepairs },
    usage: { calls: 0, inputTokens: 0, outputTokens: 0, unknownUsageCalls: 0 },
    timingsMs: { total: 0, model: 0, build: 0, verify: 0 },
    estimatedCostUsd: source === 'real_model' ? null : 0,
    ...(accounting ? { accounting } : {}),
  }
}

function snapshot(job: Job): JobSnapshot {
  const { state, id, deadline, meter } = job
  return {
    jobId: id,
    status: state.status,
    expiresAt: new Date(deadline).toISOString(),
    provenance: structuredClone(meter),
    ...(state.status === 'failed' ? { gap: state.gap } : {}),
  }
}

// This is the sole publication point. The wall-clock check also covers work
// that finishes before an overdue timer gets a turn on the event loop.
function transition(job: Job, next: State) {
  const before = job.state.status
  if (before === 'cancelled' || before === 'expired' || before === 'failed') return
  if (before === 'ready' && next.status !== 'cancelled' && next.status !== 'expired') return
  if (Date.now() >= job.deadline) next = { status: 'expired' }
  job.state = next
  if (before !== 'ready') job.meter.timingsMs.total = performance.now() - job.started
  if (next.status === 'ready')
    next.candidate.package.verification.provenance = structuredClone(job.meter)
  if (next.status !== 'running' && next.status !== 'ready') clearTimeout(job.timer)
  if (next.status === 'expired' || next.status === 'cancelled') job.controller.abort()
}

function checkLive(job: Job) {
  if (Date.now() >= job.deadline) transition(job, { status: 'expired' })
  job.controller.signal.throwIfAborted()
}

function validateRequest(
  raw: unknown,
  task: DevelopmentTask,
  generator: Generator,
  dynamicTask = false,
) {
  const parsed = worldProjectionSchema.safeParse(raw)
  if (!parsed.success) throw Error('Invalid public projection')
  const p = parsed.data
  const { request, target, budget } = p
  const { applicability, samples } = task.definition
  if (
    !target ||
    (request.targetId !== undefined && request.targetId !== target.id) ||
    !applicability.entityKinds.includes(target.kind) ||
    (applicability.entityIds && !applicability.entityIds.includes(target.id))
  )
    throw Error('Missing or incompatible target')
  if (budget.timeoutMs > 2_147_483_647) throw Error('Job timeout out of range')
  if (generator.source === 'real_model' && !budget.allowRealModel) throw Error('Model not authorized')
  // Only host-registered public examples may be forwarded for fixed-task jobs.
  // Dynamic in-room tasks carry user-reviewed synthetic cases already checked by
  // hasPrivateText + developmentTaskSchema.
  if (!dynamicTask) {
    for (const s of request.samples ?? []) {
      const sameInput = (input: number[] | null) => JSON.stringify(input) === JSON.stringify(s.values)
      if (
        !samples.some((r) => r.key === s.key && r.label === s.label && sameInput(r.values)) ||
        !task.cases.some(
          (c) =>
            sameInput(c.input) &&
            (s.expectedStatus === undefined || c.expectedStatus === s.expectedStatus) &&
            (s.expectedCost === undefined || c.expectedCost === s.expectedCost),
        )
      )
        throw Error('Unregistered public sample')
    }
  }
  return p
}

async function askAppleModel(
  job: Job,
  projection: WorldProjection,
  task: DevelopmentTask,
  round: number,
  diagnostic: string,
  previous: string | undefined,
): Promise<string> {
  const { meter } = job
  meter.provider = 'apple'
  meter.model = 'Apple FoundationModels'
  meter.estimatedCostUsd = 0
  const { usage } = meter
  const start = performance.now()
  let reported = false
  const labels = extractInputPositionLabels(task.definition.io.inputFormat)
  const positionLine = labels.length
    ? `Input positions: ${labels.map((lbl, idx) => `v${idx}=${lbl}`).join(', ')}`
    : ''
  const publicCases = task.cases.map((c) => {
    const arr = c.input ?? []
    const bindings = arr
      .slice(0, 6)
      .map((v, i) => `v${i}=${v}`)
      .join(', ')
    const pos = arr.length ? `n=${arr.length}, ${bindings} ` : 'n=0 '
    return `- ${c.name}: ${pos}(input=${JSON.stringify(c.input)}) -> expect status=${c.expectedStatus}${c.expectedCost !== undefined ? `, output=${c.expectedCost}` : ''}`
  })
  const lines = [
    `Request: ${projection.request.prompt}`,
    `Capability: ${task.definition.title.zh} (${task.definition.title.en})`,
    `Summary: ${task.definition.summary}`,
    `Input format: ${task.definition.io.inputFormat}`,
    ...(positionLine ? [positionLine] : []),
    `Output metric: ${task.definition.io.metricLabel.zh}`,
    'Public cases (implement the general algorithm for any valid input; never hardcode these inputs):',
    ...publicCases,
  ]
  if (round && diagnostic) {
    if (previous) lines.push(`Previous forma-expr/1:\n${formatExprSource(previous)}`)
    lines.push(`Defects to fix: ${diagnostic}`)
    if (/returned status invalid_input, expected ok/i.test(diagnostic)) {
      lines.push('Remember: valid and itemValid must be TRUE ("1" if no check) for valid inputs.')
    }
    lines.push('Fix all defects and return a complete working forma-expr/1 specification.')
  }
  try {
    const result = await generateCapabilityCode(
      lines.join('\n'),
      job.controller.signal,
      undefined,
      job.fixedInputCount,
    )
    usage.calls += result.usage?.calls ?? 1
    if (result.usage) {
      reported = true
      if (usage.inputTokens !== null) usage.inputTokens += result.usage.input
      if (usage.outputTokens !== null) usage.outputTokens += result.usage.output
    }
    return result.code
  } catch (error) {
    usage.calls += 1
    throw error
  } finally {
    meter.timingsMs.model += performance.now() - start
    if (!reported) {
      usage.unknownUsageCalls++
      usage.inputTokens = usage.outputTokens = null
    }
  }
}

async function askModel(
  generator: Extract<Generator, { source: 'real_model' }>,
  job: Job,
  projection: WorldProjection,
  task: DevelopmentTask,
  round: number,
  diagnostic: string,
  previous: string | undefined,
) {
  if (generator.provider === 'apple') {
    return askAppleModel(job, projection, task, round, diagnostic, previous)
  }
  const { meter } = job
  const { usage } = meter
  const start = performance.now()
  meter.provider = generator.provider
  meter.model = generator.model
  let reported = false
  try {
    const result = await invokeStrongModel({
      providerId: generator.provider,
      model: generator.model,
      projection,
      task,
      round,
      diagnostic,
      previous,
      signal: job.controller.signal,
      timeoutMs: Math.max(1000, Math.min(300_000, job.deadline - Date.now())),
    })
    meter.provider = result.providerId
    meter.model = result.model
    meter.estimatedCostUsd = result.estimatedCostUsd
    usage.calls += 1
    if (result.usage) {
      reported = true
      if (usage.inputTokens !== null) usage.inputTokens += result.usage.input
      if (usage.outputTokens !== null) usage.outputTokens += result.usage.output
    }
    return result.source
  } catch (error) {
    usage.calls += 1
    throw error
  } finally {
    meter.timingsMs.model += performance.now() - start
    if (!reported) {
      usage.unknownUsageCalls++
      usage.inputTokens = usage.outputTokens = null
    }
  }
}

async function develop(
  job: Job,
  projection: WorldProjection,
  task: DevelopmentTask,
  generator: Generator,
  root?: string,
) {
  transition(job, { status: 'running' })
  checkLive(job)
  if (
    generator.source === 'local_rule' &&
    (projection.request.prompt !== demoProjection().request.prompt ||
      projection.request.constraints?.length)
  )
    return transition(job, {
      status: 'failed',
      gap: 'No local rule for this request. Supply a task and source.',
    })
  const workspace = (job.workspace = await createWorkspace(root))
  const { meter } = job
  const { attempts, timingsMs } = meter
  let prior: string | undefined
  let gap = ''
  for (let round = 0; round <= attempts.maxRepairs; round++) {
    checkLive(job)
    if (
      (generator.source === 'human_supplied' && round) ||
      (generator.source === 'fixed_replay' && round >= generator.drafts.length)
    )
      break
    attempts.initial = 1
    attempts.repairs = round
    let source: string
    switch (generator.source) {
      case 'local_rule':
        source = totalSource()
        break
      case 'fixed_replay':
        source = generator.drafts[round]
        break
      case 'human_supplied':
        source = generator.sourceText
        break
      case 'real_model':
        try {
          source = await askModel(generator, job, projection, task, round, gap, prior)
        } catch (error) {
          const detail = error instanceof Error ? error.message.slice(0, 240) : ''
          // An external call with an unknown outcome is never replayed.
          return transition(job, {
            status: 'failed',
            gap: `Model request failed${detail ? `: ${detail}` : ''}. Check the provider and usage receipt before retrying.`,
          })
        }
    }
    checkLive(job)
    let binary: Uint8Array
    const buildStart = performance.now()
    try {
      binary = compileCapability(source)
    } catch (error) {
      const detail =
        error instanceof Error && error.message
          ? error.message.slice(0, 240)
          : 'Invalid capability source'
      gap = `Compilation failed: ${detail}`
      prior = source
      await workspace.record(round, { passed: false, gap })
      continue
    } finally {
      timingsMs.build += performance.now() - buildStart
    }
    prior = source
    await workspace.build(round, source, binary)
    checkLive(job)
    const definition = { ...task.definition, digest: createHash('sha256').update(binary).digest('hex') }
    const verifyStart = performance.now()
    const result = await verifyCases(definition, binary, task.cases, job.controller.signal)
    timingsMs.verify += performance.now() - verifyStart
    checkLive(job)
    if (!result.passed) {
      await workspace.record(round, result)
      checkLive(job)
      const failures = result.cases.filter((c) => !c.passed).slice(0, 4)
      gap = !failures.length
        ? 'Missing positive or refusal evidence.'
        : failures
            .map((wrong) => {
              if (wrong.actualStatus !== wrong.expectedStatus) {
                const hint =
                  wrong.actualStatus === 'timeout'
                    ? ' (possible infinite loop — ensure loop counter advances)'
                    : ''
                return `Case "${wrong.name}" (${JSON.stringify(wrong.input)}): Worker returned status ${wrong.actualStatus}, expected ${wrong.expectedStatus}.${hint}`
              }
              return `Case "${wrong.name}" (${JSON.stringify(wrong.input)}): Worker returned cost ${wrong.actualCost}, expected ${wrong.expectedCost}.`
            })
            .join('; ')
      if (generator.source === 'local_rule') break
      continue
    }
    let maxElapsedMs = result.measuredLimits.maxElapsedMs
    let sampleOutputBytes = result.measuredLimits.sampleOutputBytes
    let independentHoldout:
      | {
          total: number
          passed: number
          okCount: number
          refusalCount: number
          uniqueInputs: number
          effectiveVerified: number
          revealedToCoder: false
          casesDigest: string
        }
      | undefined
    if (task.hiddenCases?.length) {
      const hiddenStart = performance.now()
      const hiddenResult = await verifyCases(
        definition,
        binary,
        task.hiddenCases,
        job.controller.signal,
      )
      timingsMs.verify += performance.now() - hiddenStart
      checkLive(job)
      maxElapsedMs = Math.max(maxElapsedMs, hiddenResult.measuredLimits.maxElapsedMs)
      sampleOutputBytes = Math.max(sampleOutputBytes, hiddenResult.measuredLimits.sampleOutputBytes)
      const failedHidden = hiddenResult.cases.filter((c) => !c.passed)
      const valueMismatches = failedHidden.filter((c) => c.actualStatus === c.expectedStatus).length
      const statusMismatches = failedHidden.length - valueMismatches
      const summaryRecord = {
        ...result,
        passed: failedHidden.length === 0,
        hiddenHoldout: {
          total: hiddenResult.cases.length,
          passed: hiddenResult.cases.length - failedHidden.length,
          valueMismatches,
          statusMismatches,
        },
      }
      await workspace.record(round, summaryRecord)
      checkLive(job)
      if (failedHidden.length > 0) {
        // Strictly blind diagnostic: never reveal hidden inputs, names or expected outputs.
        gap = `Passed all public cases, but failed ${failedHidden.length}/${hiddenResult.cases.length} independent hidden verification case(s) (${valueMismatches} wrong value(s), ${statusMismatches} status mismatch(es)). Generalize the algorithm instead of hardcoding or overfitting the public examples.`
        if (generator.source === 'local_rule') break
        continue
      }
      const okCount = task.hiddenCases.filter((c) => c.expectedStatus === 'ok').length
      const uniqueInputs = new Set(task.hiddenCases.map((c) => JSON.stringify(c.input))).size
      const effectiveSet = new Set<string>()
      for (const c of hiddenResult.cases) {
        if (
          c.passed &&
          (c.expectedStatus !== 'ok' ||
            (c.input !== null &&
              c.input.length > 0 &&
              c.expectedCost !== undefined &&
              Number.isInteger(c.expectedCost)))
        ) {
          effectiveSet.add(JSON.stringify(c.input))
        }
      }
      independentHoldout = {
        total: task.hiddenCases.length,
        passed: task.hiddenCases.length,
        okCount,
        refusalCount: task.hiddenCases.length - okCount,
        uniqueInputs,
        effectiveVerified: effectiveSet.size,
        revealedToCoder: false,
        casesDigest: createHash('sha256').update(JSON.stringify(task.hiddenCases)).digest('hex'),
      }
    } else {
      await workspace.record(round, result)
      checkLive(job)
    }
    timingsMs.total = performance.now() - job.started
    const trimmedSource = source.trim()
    let sourceFiles: { path: string; content: string }[]
    if (trimmedSource.startsWith('{') && trimmedSource.includes('"forma-expr/1"')) {
      sourceFiles = [
        { path: 'run.expr.json', content: source },
        { path: 'run.calc', content: lowerExprToCalc(JSON.parse(source) as FormaExpr) },
      ]
    } else if (trimmedSource.startsWith('{')) {
      sourceFiles = [{ path: 'run.json', content: source }]
    } else {
      sourceFiles = [{ path: 'run.calc', content: source }]
    }
    const pkg = await capabilityPackageSchema.parseAsync({
      format: 'forma.capability-package/1',
      definition,
      artifact: { encoding: 'wasm-base64', wasmBase64: Buffer.from(binary).toString('base64') },
      source: { language: 'ts-encoder', files: sourceFiles },
      verification: {
        format: 'forma.capability-verification/1',
        capabilityId: definition.id,
        version: definition.version,
        digest: definition.digest,
        hostVersion: 'forma.habitat/1 + compute/1',
        testVersion: 'world-capabilities/2',
        ...result,
        measuredLimits: {
          ...result.measuredLimits,
          maxElapsedMs,
          sampleOutputBytes,
        },
        ...(independentHoldout ? { independentHoldout } : {}),
        counterexample: task.counterexample,
        provenance: meter,
        verifiedAt: new Date().toISOString(),
      },
    })
    const { id, kind, instanceOf, generation } = projection.target!
    transition(job, {
      status: 'ready',
      candidate: {
        jobId: job.id,
        worldId: projection.worldId,
        status: 'ready',
        target: { id, kind, instanceOf, generation },
        expiresAt: new Date(job.deadline).toISOString(),
        package: pkg,
      },
    })
    return
  }
  transition(job, { status: 'failed', gap: `${gap} Stopped after ${attempts.repairs} repair(s).` })
}

export function createCapabilityDevService(options: ServiceOptions = {}) {
  const defaultGenerator = generatorSchema.parse(options.generator ?? { source: 'local_rule' })
  if (options.task && !options.generator) throw Error('Custom tasks require an explicit generator')
  const defaultTask = developmentTaskSchema.parse(options.task ?? demoTask())
  const jobs = new Map<string, Job>()
  const lookup = (id: string) => {
    const job = jobs.get(id)
    if (job && Date.now() >= job.deadline) transition(job, { status: 'expired' })
    return job
  }

  function selectDynamicGenerator(requestedProvider?: string, requestedModel?: string): Generator {
    if (options.generator && options.generator.source !== 'local_rule') return defaultGenerator
    const provider =
      requestedProvider ??
      (requestedModel === 'apple'
        ? 'apple'
        : options.defaultRealModel === 'apple'
          ? 'apple'
          : undefined)
    if (!provider) return defaultGenerator
    if (!ALLOWED_PROVIDERS.has(provider)) {
      throw Error(`Unsupported provider: ${provider}`)
    }
    if (provider === 'apple') {
      return {
        source: 'real_model',
        authorized: true,
        provider: 'apple',
        model: 'Apple FoundationModels',
      }
    }
    const trimmedModel = requestedModel?.trim()
    return {
      source: 'real_model',
      authorized: true,
      provider,
      model: trimmedModel || (provider === 'codex' ? 'default' : 'configured'),
    }
  }

  function submit(raw: unknown) {
    let projectionRaw = raw
    let task = defaultTask
    let generator = defaultGenerator
    let isDynamic = false
    let draftAccounting: ProvenanceAccounting['draft'] | undefined
    let fixedInputCount: number | undefined
    if (raw && typeof raw === 'object' && !Array.isArray(raw) && 'task' in raw && 'projection' in raw) {
      if (hasPrivateText(raw)) throw Error('Request contains private or credential-like fields')
      const sub = dynamicSubmissionSchema.parse(raw)
      const parsedTask = developmentTaskSchema.safeParse(sub.task)
      if (!parsedTask.success)
        throw Error('Invalid development task: ' + parsedTask.error.issues[0]?.message)
      projectionRaw = sub.projection
      task = parsedTask.data
      generator = selectDynamicGenerator(sub.provider, sub.model)
      draftAccounting = sub.draftAccounting
      fixedInputCount = sub.fixedInputCount
      if (fixedInputCount !== undefined) {
        if (generator.source !== 'real_model' || generator.provider !== 'apple')
          throw Error('固定输入声明目前只支持本机 Apple 模型')
        for (const c of [...task.cases, ...(task.hiddenCases ?? [])])
          if (c.expectedStatus === 'ok' && c.input?.length !== fixedInputCount)
            throw Error('正向样例输入数量与固定输入声明不符')
      }
      isDynamic = true
    }
    const projection = validateRequest(projectionRaw, task, generator, isDynamic)
    if (jobs.size >= 64) {
      const old = Array.from(jobs.values()).find((j) =>
        ['expired', 'cancelled', 'failed'].includes(j.state.status),
      )
      if (!old) throw Object.assign(Error('Job capacity reached'), { status: 429 })
      jobs.delete(old.id)
    }
    const accounting =
      isDynamic || task.hiddenCases?.length ? buildAccounting(task, draftAccounting) : undefined
    const job: Job = {
      id: randomUUID(),
      state: { status: 'queued' },
      started: performance.now(),
      deadline: Date.now() + projection.budget.timeoutMs,
      controller: new AbortController(),
      meter: metering(generator.source, projection.budget.maxRepairs, accounting),
      fixedInputCount,
      done: Promise.resolve(),
    }
    jobs.set(job.id, job)
    job.timer = setTimeout(
      () => transition(job, { status: 'expired' }),
      projection.budget.timeoutMs,
    ).unref()
    job.done = nextTurn().then(async () => {
      try {
        await develop(job, projection, task, generator, options.workspaceRoot)
      } catch {
        transition(job, {
          status: 'failed',
          gap: 'Workspace or verification failed. Inspect the local build and test records.',
        })
      } finally {
        if (job.controller.signal.aborted) await job.workspace?.remove()
      }
    })
    return snapshot(job)
  }

  return {
    submit,
    async status() {
      const [apple, discovered] = await Promise.all([probeAppleModel(), listProviders()])
      const mode =
        options.generator && options.generator.source !== 'local_rule'
          ? options.generator.source
          : options.defaultRealModel === 'apple'
            ? 'real_model'
            : 'local_rule'
      const providers: {
        id: string
        title: string
        mode: string
        model?: string
        available: boolean
        external: boolean
        estimatedCostUsd: number | null
        note?: string
        reason?: string
      }[] = [
        {
          id: 'apple',
          title: 'Apple 本机模型 (FoundationModels)',
          mode: 'device',
          model: 'Apple FoundationModels',
          available: apple.available,
          external: false,
          estimatedCostUsd: 0,
          note: '本机起草 / 简单示例（通用编程受限）',
          ...(apple.available ? {} : { reason: apple.reason }),
        },
      ]
      for (const item of discovered) {
        if (!ALLOWED_PROVIDERS.has(item.id) || item.id === 'apple') continue
        const loopback = isLoopbackUrl(item.baseUrl)
        if (item.mode === 'cli' && item.id === 'codex') {
          providers.push({
            id: item.id,
            title: `${item.title} CLI`,
            mode: 'cli',
            model: process.env.FORMA_CODEX_MODEL || 'default',
            available: item.cliAvailable,
            external: true,
            estimatedCostUsd: null,
            note: '强模型 CLI（主动选择后发送公开需求与公开样例）',
            ...(item.cliAvailable ? {} : { reason: '未检测到本机 codex 命令' }),
          })
          continue
        }
        if (item.mode === 'http') {
          let available = false
          let reason: string | undefined
          if (loopback && item.baseUrl) {
            try {
              const probe = await fetch(item.baseUrl.replace(/\/+$/, '') + '/models', {
                signal: AbortSignal.timeout(250),
              })
              available = probe.ok
              if (!available) reason = `本机服务返回 HTTP ${probe.status}`
            } catch {
              available = false
              reason = '本机 HTTP 模型服务未启动'
            }
          } else if (item.baseUrl && item.hasKey) {
            available = true
          } else {
            reason = !item.baseUrl ? '未配置 API 地址' : '未配置 API 密钥'
          }
          providers.push({
            id: item.id,
            title: item.title,
            mode: 'http',
            ...(item.model ? { model: item.model } : {}),
            available,
            external: !loopback,
            estimatedCostUsd: loopback ? 0 : null,
            note: loopback
              ? '本机 HTTP 模型（不外传）'
              : '外部强模型 HTTP（主动选择后发送公开需求与公开样例，按服务方计费）',
            ...(available || !reason ? {} : { reason }),
          })
        }
      }
      return {
        available: providers.some((p) => p.available) || mode !== 'real_model',
        mode,
        providers,
        runtime: availableRuntime,
      }
    },
    async draft(
      raw: unknown,
      signal?: AbortSignal,
    ): Promise<{
      brief: CapabilityBrief
      provider: string
      model: string
      usage?: { input: number; output: number; cached?: number }
      elapsedMs: number
      estimatedCostUsd: number
    }> {
      if (hasPrivateText(raw)) throw Error('Request contains private or credential-like fields')
      const req = draftRequestSchema.parse(raw)
      const prompt = [
        `用户需求：${req.prompt}`,
        `目标物件：${req.target.label}（id=${req.target.id}, kind=${req.target.kind}）`,
        '请起草一份简短、公开、合成的有界整数向量能力简报与正反例。',
      ].join('\n')
      const start = performance.now()
      const result = await draftCapabilityBrief(prompt, signal)
      return {
        brief: result.brief,
        provider: 'apple',
        model: 'Apple FoundationModels',
        usage: result.usage,
        elapsedMs: performance.now() - start,
        estimatedCostUsd: 0,
      }
    },
    get(id: string) {
      const job = lookup(id)
      return job && snapshot(job)
    },
    cancel(id: string) {
      const job = lookup(id)
      if (!job) return
      transition(job, { status: 'cancelled' })
      return snapshot(job)
    },
    candidate(id: string) {
      const job = lookup(id)
      if (job?.state.status === 'ready') return structuredClone(job.state.candidate)
    },
    async wait(id: string) {
      const job = lookup(id)
      if (!job) throw Error('Unknown job')
      await job.done
      if (Date.now() >= job.deadline) transition(job, { status: 'expired' })
      return snapshot(job)
    },
    // Local CLI diagnostics only. Never returned by the HTTP boundary.
    workspace(id: string) {
      return jobs.get(id)?.workspace?.directory
    },
  }
}
