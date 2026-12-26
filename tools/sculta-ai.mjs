// Authoring only. The browser receives a reviewed, portable widget revision.
// No credentials, planner executable or compiler go into a saved application.
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tsImport } from 'tsx/esm/api'
import { allowedRequest, forgeSculta } from './sculta-forge.mjs'
import { probeSculta } from './capabilities.mjs'

const planner = fileURLToPath(new URL('../.local/model-planner', import.meta.url))
const clock = () => performance.now()
const elapsed = (start) => +(clock() - start).toFixed(2)
const errorText = (error) => (error instanceof Error ? error.message : '造物失败').slice(0, 4096)
const reject = (status, message) => Object.assign(Error(message), { status })
let modules
function runtime() {
  // Use exactly the same registered models, compiler and artifact parser in
  // dev, production and tests, without shipping Node code in the web player.
  return (modules ??= Promise.all([
    tsImport('../src/plugins/plan.ts', import.meta.url),
    tsImport('../src/plugins/catalog.ts', import.meta.url),
    tsImport('../plugins/forge-sculta/prompt.ts', import.meta.url),
    tsImport('../plugins/forge-sculta/proposal.ts', import.meta.url),
    tsImport('../plugins/forge-sculta/intent.ts', import.meta.url),
    tsImport('../plugins/forge-sculta/artifact.ts', import.meta.url),
  ]).then((parts) => Object.assign({}, ...parts)))
}
function apple(prompt, signal, account, usageSchema, repair) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ mode: 'forge', prompt, repair })
    if (Buffer.byteLength(body) > 24 * 1024) return reject(Error('Apple 模型输入过长'))
    const child = execFile(
      planner,
      [],
      {
        signal,
        timeout: 90_000,
        maxBuffer: 128 * 1024,
        killSignal: 'SIGKILL',
        encoding: 'utf8',
      },
      (error, stdout) => {
        if (error)
          return reject(
            Error(
              error.code === 'ENOENT'
                ? '请先运行 npm run native 启用 Apple 模型'
                : error.killed
                  ? 'Apple 模型超时'
                  : 'Apple 模型进程中止',
            ),
          )
        try {
          const result = JSON.parse(stdout)
          if (result.usage !== undefined) account(usageSchema.parse(result.usage))
          if (result.available !== true || result.error || !result.forge)
            throw Error(typeof result.error === 'string' ? result.error : 'Apple 模型未返回草案')
          resolve(result.forge)
        } catch (e) {
          reject(e)
        }
      },
    )
    child.stdin.on('error', () => {}) // execFile reports launch/pipe failure once.
    child.stdin.end(body)
  })
}

// A clean visual lint may still describe unrelated parts floating apart.
// This route promises one assembled object. Require one contact component.
function checkAssembly({ parts, lint }) {
  const attached = new Set([parts[0]])
  for (let previous = 0; previous !== attached.size;) {
    previous = attached.size
    for (const edge of lint.contacts) {
      if (edge.kind !== 'FlushContact' || !parts.includes(edge.a) || !parts.includes(edge.b)) continue
      if (attached.has(edge.a)) attached.add(edge.b)
      if (attached.has(edge.b)) attached.add(edge.a)
    }
  }
  const detached = parts.filter((name) => !attached.has(name))
  if (detached.length)
    throw Error(
      '装配未接触：' +
        detached.join(', ') +
        '。相邻部件的底面 z0 必须等于下面部件的顶面高度，不能悬空或重叠。',
    )
}

// A rejected draft can have an incomplete material list and no native output.
// Remember the distinct part assignments from the prompt's line grammar too.
function proposedAssembly(draft) {
  const bindings = Array.isArray(draft?.materials) ? draft.materials : []
  if (new Set(bindings.map((m) => m?.part).filter(Boolean)).size > 1) return true
  if (typeof draft?.source !== 'string') return false
  const solids = draft.source.matchAll(/^[ \t]*([A-Za-z]\w*)\s*=\s*\w+\(/gm)
  return new Set(Array.from(solids, (m) => m[1])).size > 1
}

export async function generateSculta(
  raw,
  { signal = new AbortController().signal, compile = forgeSculta, device = apple, observe } = {},
) {
  const api = await runtime()
  const request = api.generateRequest.safeParse(raw)
  if (!request.success) throw reject(400, '请检查需求、模型配置与空间字段。')
  const input = request.data
  const { limit, instruction } = api
  const { settings } = input
  const provider = api.forgeModels(api.plugins.models.list()).find((m) => m.id === input.provider)
  if (!provider || !api.validSettings(provider, settings)) throw reject(400, '请检查模型配置。')
  const attempts = []
  const current = input.mode === 'refine' ? input.current : undefined
  let preserveAssembly = (current?.parts.length ?? 0) > 1
  let conflict = false
  let compiled, verification
  const start = clock()
  const receipt = () =>
    api.receiptSchema.parse({
      mode: input.mode,
      verification,
      prompt: input.prompt,
      provider: input.provider,
      model: api.endpointModel(provider) ? settings.model.trim() : provider.title,
      attempts,
      elapsedMs: elapsed(start),
    })
  let previous,
    spent = 0
  for (let round = 0; round < limit.attempts; round++) {
    signal.throwIfAborted()
    const prompt = api.forgePrompt(input, previous)
    // Reserve the full response window and a conservative UTF-8 input bound
    // before each call. Unknown usage is charged at that reservation locally,
    // but always reported as unknown, never as measured tokens.
    const reserve = Buffer.byteLength(prompt + instruction) + limit.output + 1024
    if (spent + reserve > limit.total) {
      if (!attempts.length) throw reject(400, '当前作品与需求超出本次造物输入预算。')
      break
    }
    const at = clock()
    const scope = previous?.scope
    const attempt = { stage: 'model', usage: null, modelMs: 0, ...(scope ? { repair: scope } : {}) }
    const account = (usage) => {
      attempt.usage = usage
    }
    let rawDraft, verified, message, proposal, parts
    verification = {
      geometry: { status: 'pending' },
      rule: { status: 'pending' },
      materials: { status: 'pending' },
      interaction: { status: 'pending' },
    }
    try {
      try {
        rawDraft = await api.planWithModel(input.provider, prompt, signal, {
          settings,
          output: { instruction, maxTokens: limit.output },
          usage: account,
          device: (text, lifetime) => device(text, lifetime, account, api.usageSchema, scope),
        })
      } finally {
        attempt.modelMs = elapsed(at)
        const usage = attempt.usage
        spent += usage ? usage.input + usage.output : reserve
        if (spent > limit.total || (usage && usage.output > limit.output)) {
          attempt.stage = 'budget'
          throw Error('模型回执超出 Token 预算，已停止生成')
        }
      }
      signal.throwIfAborted()
      attempt.stage = 'draft'
      // The host only merges explicitly proposed fields. Repair replies
      // cannot change a different section of the accepted draft.
      const section = {
        rule: api.ruleRepair,
        geometry: api.geometryRepair,
        materials: api.finishRepair,
      }[scope]
      proposal = section
        ? api.forgeProposal.parse({ ...previous.proposal, ...section.parse(rawDraft) })
        : current
          ? api.refineProposal(current, rawDraft)
          : api.forgeProposal.parse(rawDraft)
      attempt.stage = 'geometry'
      if (compiled?.source !== proposal.source) {
        const native = await compile(proposal.source, { signal })
        signal.throwIfAborted()
        attempt.compileMs = native.compileMs
        checkAssembly(native)
        compiled = { source: proposal.source, native }
      }
      const { native } = compiled
      parts = native.parts
      if (preserveAssembly && parts.length === 1)
        throw Error('多部件装配被合并成单个实体。保留原有部件和各自的名称，分别修正几何。')
      const missing = current?.parts.filter((name) => !parts.includes(name))
      if (missing?.length) throw Error('雕琢丢失原部件，请保留名称：' + missing.join(', '))
      verification.geometry = {
        status: 'passed',
        strict: true,
        watertight: native.watertight,
        parts: parts.length,
      }
      attempt.stage = 'materials'
      api.checkBindings(proposal.materials, parts)
      verification.materials = api.finishEvidence(proposal.materials)
      attempt.stage = 'rule'
      const { checks } = api.verifyRule(proposal.rule)
      let intent
      try {
        intent = api.checkIntent(input.prompt, proposal.rule, current?.rule, input.workspace)
      } catch (error) {
        conflict = true
        throw error
      }
      verification.rule = {
        status: 'passed',
        when: proposal.rule.when,
        checks,
        intent: conflict && intent === 'passed' ? 'repaired' : intent,
      }
      attempt.stage = 'preview'
      const review = await api.createLibrary().compile(proposal.source, native)
      signal.throwIfAborted()
      verification.interaction = {
        status: 'passed',
        click: proposal.click,
        actions: proposal.rule.actions,
      }
      const { source, ...behavior } = proposal
      verified = { review, behavior, checks }
      attempt.stage = 'verified'
    } catch (error) {
      signal.throwIfAborted()
      // Only a received draft or native diagnostic can justify a repair.
      // Network errors, unknown delivery, busy workers and missing tools stop.
      if (attempt.stage === 'model' && error?.invalidDraft) attempt.stage = 'draft'
      if (attempt.stage in verification) verification[attempt.stage] = { status: 'failed' }
      if (attempt.stage === 'preview') verification.geometry = { status: 'failed' }
      message = errorText(error)
      let validRule = false
      if (proposal && ['geometry', 'materials'].includes(attempt.stage)) {
        try {
          api.verifyRule(proposal.rule)
          validRule = true
        } catch (e) {
          message = (errorText(e) + '\n' + message).slice(0, 4096)
        }
      }
      attempt.error = message
      const repairable =
        ['draft', 'materials', 'rule', 'preview'].includes(attempt.stage) ||
        (attempt.stage === 'geometry' && (error.status === 422 || !error.status))
      let nextScope
      if (attempt.stage === 'rule') nextScope = 'rule'
      if (attempt.stage === 'preview') nextScope = 'geometry'
      if (attempt.stage === 'geometry' || attempt.stage === 'materials')
        nextScope = validRule ? attempt.stage : 'assembly'
      if (attempt.stage === 'draft') {
        if (!scope && !current) proposal = api.verifiedInteraction(rawDraft)
        nextScope = scope ?? (proposal ? 'geometry' : 'assembly')
      }
      if (repairable) preserveAssembly ||= parts?.length > 1 || proposedAssembly(rawDraft)
      previous = repairable
        ? {
            draft: proposal?.source ? proposal : rawDraft,
            error: message,
            scope: nextScope,
            proposal: proposal ?? previous?.proposal,
            parts: parts ?? previous?.parts,
          }
        : undefined
    }
    attempt.elapsedMs = elapsed(at)
    attempts.push(api.attemptSchema.parse(attempt))
    observe?.({ round: round + 1, draft: rawDraft, attempt: attempts.at(-1) })
    if (verified) {
      const { review, behavior, checks } = verified
      const app = api.applicationSchema.parse({
        ...behavior,
        glb: review.asset.digest,
        receipt: receipt(),
      })
      return { ok: true, design: review.design, app, checks }
    }
    if (!previous) break
  }
  return {
    ok: false,
    receipt: receipt(),
    error:
      attempts.length < limit.attempts && previous
        ? '剩余 Token 预算不足以修复，已停止。'
        : attempts.at(-1).error,
  }
}

const endpoint = '/api/forma/sculta/generate'
let running = false
export function aiForgeMiddleware(req, res, next) {
  if (req.url?.split('?')[0] !== endpoint) return next()
  function send(status, value) {
    if (res.destroyed || res.writableEnded) return
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(JSON.stringify(value))
  }
  void (async () => {
    if (!allowedRequest(req)) throw reject(403, 'Forbidden')
    if (req.method !== 'POST') throw reject(405, 'Method not allowed')
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] || ''))
      throw reject(415, 'Expected application/json')
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      if ((size += chunk.length) > 16 * 1024) throw reject(413, 'Request too large')
      chunks.push(chunk)
    }
    let body
    try {
      body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
    } catch {
      throw reject(400, 'Invalid JSON')
    }
    if (running) throw reject(429, '本机造物任务正在进行')
    running = true
    const owner = new AbortController()
    res.once('close', () => {
      if (!res.writableEnded) owner.abort()
    })
    try {
      const signal = AbortSignal.any([owner.signal, AbortSignal.timeout(420_000)])
      const capability = await probeSculta(signal)
      if (capability.status !== 'available') throw reject(503, capability.next)
      send(200, await generateSculta(body, { signal }))
    } finally {
      running = false
    }
  })().catch((error) =>
    send(Number.isInteger(error.status) ? error.status : 500, { error: errorText(error) }),
  )
}
