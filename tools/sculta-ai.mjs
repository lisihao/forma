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
  const start = clock()
  const receipt = () =>
    api.receiptSchema.parse({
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
    if (spent + reserve > limit.total) break
    const at = clock()
    const scope = previous?.scope
    const attempt = { stage: 'model', usage: null, modelMs: 0, ...(scope ? { repair: scope } : {}) }
    const account = (usage) => {
      attempt.usage = usage
    }
    let rawDraft, verified, message, proposal, parts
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
      // Replace only failed sections with model output. Never calculate a
      // formula, fill a missing field or alter any line of model code here.
      const section = {
        rule: api.ruleRepair,
        geometry: api.geometryRepair,
        materials: api.finishRepair,
      }[scope]
      proposal = api.forgeProposal.parse(
        section ? { ...previous.proposal, ...section.parse(rawDraft) } : rawDraft,
      )
      attempt.stage = 'geometry'
      const native = await compile(proposal.source, { signal })
      signal.throwIfAborted()
      attempt.compileMs = native.compileMs
      checkAssembly(native)
      attempt.stage = 'materials'
      parts = native.parts
      api.checkBindings(proposal.materials, parts)
      attempt.stage = 'rule'
      const { checks } = api.verifyRule(proposal.rule)
      attempt.stage = 'preview'
      const review = await api.createLibrary().compile(proposal.source, native)
      signal.throwIfAborted()
      const { source, ...behavior } = proposal
      verified = { review, behavior, checks }
      attempt.stage = 'verified'
    } catch (error) {
      signal.throwIfAborted()
      // Only a received draft or native diagnostic can justify a repair.
      // Network errors, unknown delivery, busy workers and missing tools stop.
      if (attempt.stage === 'model' && error?.invalidDraft) attempt.stage = 'draft'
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
      if (provider.mode === 'device') {
        if (attempt.stage === 'rule') nextScope = 'rule'
        if (attempt.stage === 'geometry' || attempt.stage === 'materials')
          nextScope = validRule ? attempt.stage : 'assembly'
        if (attempt.stage === 'draft') {
          if (!scope) proposal = api.verifiedInteraction(rawDraft)
          nextScope = scope ?? (proposal ? 'geometry' : 'assembly')
        }
      }
      previous = repairable
        ? {
            round: round + 1,
            draft: rawDraft,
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
