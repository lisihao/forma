import { homeConfig } from '../../plugins/world-co-built-home/config'
import { componentSnapshot } from '../world-query'
import { Check, Sparkles } from 'lucide'
import { readHabitat } from '../composer/habitat'
import type { StudioSession } from '../composer/studio'
import { button, el, message } from '../studio/controls'
import {
  checkParameterCreation,
  type ParameterCreation,
} from '../world-capabilities/parameter-creation'
import type { CapabilityPackage } from '../world-capabilities/package-schema'
import { buildWorldProjection } from '../world-capabilities/package-contract'
import { installCapabilityPackage, verifyCapabilityPackage } from '../world-capabilities/runtime'
import {
  createCapabilityDevClient,
  type CandidateAdoption,
  type CapabilityDevStatus,
} from './capability-dev-client'
import { roomRegistry } from './home-room'
import type { HabitatStage } from './stage'
import { frameEntity } from './world-query-panel'
import type {
  Candidate,
  CaseOrigin,
  DevelopmentTask,
  JobSnapshot,
  ProvenanceAccounting,
  TestCase,
} from '../../tools/capability-dev/contract'

type CaseRow = {
  name: string
  input: string
  expectedStatus: 'ok' | 'infeasible' | 'invalid_input' | 'missing_data'
  expectedCost: string
  origin: CaseOrigin
}

type DraftBriefForm = {
  targetId: string
  prompt: string
  titleZh: string
  titleEn: string
  summary: string
  verbs: string
  metricZh: string
  metricEn: string
  inputFormat: string
  fixedInputCount: number | undefined
  trigger: 'book-open' | 'manual'
  cases: CaseRow[]
  hiddenCases: CaseRow[]
}

const originLabels: Record<CaseOrigin, string> = {
  author_supplied: '自拟',
  model_drafted: '模型起草·待核正',
  model_drafted_edited: '模型起草·已核正',
}

type DevState =
  | { phase: 'idle' }
  | { phase: 'editing'; error?: string }
  | { phase: 'drafting' }
  | { phase: 'running'; job: JobSnapshot; targetId: string; titleZh: string }
  | { phase: 'verifying'; job: JobSnapshot; titleZh: string }
  | { phase: 'preview'; candidate: Candidate; adoption: CandidateAdoption }
  | { phase: 'stale'; reason: string; candidate?: Candidate }
  | { phase: 'failed'; gap: string; job?: JobSnapshot }
  | { phase: 'cancelled'; titleZh: string }
  | { phase: 'installed'; titleZh: string; targetId: string; verbs: string[] }

const sourceLabels: Record<string, string> = {
  real_model: '真实模型',
  fixed_replay: '固定回放 (测试)',
  human_supplied: '人工供源',
  local_rule: '本地规则',
}

const adoptionLabels: Record<CandidateAdoption, string> = {
  eligible: '可采纳并安装',
  stale_target: '原物件已变更或换代，候选已过期，未改动房间',
  already_installed: '相同能力已安装',
  cancelled: '任务已取消，迟到结果已丢弃',
  expired: '候选已超时过期，未改动房间',
  unverified: '候选未通过验证，已拒绝',
}

function slugify(value: string, fallback: string) {
  const clean = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  return /^[a-z][a-z0-9-]{1,39}$/.test(clean) ? clean : fallback
}

function parseVector(text: string): number[] | null {
  const trimmed = text.trim()
  if (!trimmed) return []
  const parts = trimmed.split(/[\s,，]+/).filter(Boolean)
  const nums = parts.map((p) => Number(p))
  if (nums.some((n) => !Number.isInteger(n) || n < -2147483648 || n > 2147483647)) return null
  return nums
}

function defaultDraftAccounting(): ProvenanceAccounting['draft'] {
  return {
    source: 'none',
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    elapsedMs: 0,
    estimatedCostUsd: 0,
  }
}

function defaultForm(targetId: string, prompt: string, isBook: boolean): DraftBriefForm {
  return {
    targetId,
    prompt,
    titleZh: '',
    titleEn: '',
    summary: prompt.slice(0, 140),
    verbs: '',
    metricZh: '结果值',
    metricEn: 'Result',
    inputFormat: '有界整数数组（用逗号分隔）',
    fixedInputCount: undefined,
    trigger: isBook ? 'book-open' : 'manual',
    cases: [
      {
        name: '正向样例',
        input: '',
        expectedStatus: 'ok',
        expectedCost: '',
        origin: 'author_supplied',
      },
      {
        name: '拒绝反例',
        input: '',
        expectedStatus: 'infeasible',
        expectedCost: '',
        origin: 'author_supplied',
      },
    ],
    hiddenCases: [],
  }
}

export function capabilityDevPanel(
  ctx: {
    current(): StudioSession
    stage(): HabitatStage | undefined
    refresh(): void
    portable: boolean
  },
  onChanged: () => void,
  onBadge: (text: string | undefined) => void,
  onParameterReady?: (pkg: CapabilityPackage, target: ParameterCreation) => Promise<void>,
) {
  const client = createCapabilityDevClient()
  const root = el('section', undefined, 'cap-dev-panel')
  root.id = 'cap-dev-panel'
  root.setAttribute('aria-label', '后台开发新能力')
  root.hidden = true

  let owner: StudioSession | undefined
  let state: DevState = { phase: 'idle' }
  let form: DraftBriefForm = defaultForm('desk_book', '', true)
  let serverStatus: CapabilityDevStatus | undefined
  let statusError: string | undefined
  let selectedProvider = 'apple'
  let selectedModel = ''
  let draftNotice = ''
  let preDraftForm: DraftBriefForm | undefined
  let draftAccounting: ProvenanceAccounting['draft'] = defaultDraftAccounting()
  let activeHiddenCases: TestCase[] = []
  let advancedOpen = true
  let pollTimer: number | undefined
  let draftAbort: AbortController | undefined
  let verifyAbort: AbortController | undefined
  let activeJobId: string | undefined
  let badgeLabel: string | undefined
  let formOpen = false
  let parameterTarget: ParameterCreation | undefined

  function setBadge(text: string | undefined) {
    badgeLabel = text
    onBadge(text)
  }

  function clearPoll() {
    if (pollTimer !== undefined) {
      window.clearTimeout(pollTimer)
      pollTimer = undefined
    }
  }

  function updateBadge() {
    if (state.phase === 'running' || state.phase === 'verifying') setBadge('开发中')
    else if (state.phase === 'preview') setBadge('待预览')
    else if (state.phase === 'failed') setBadge('开发未过')
    else if (state.phase === 'stale') setBadge('需重查')
    else setBadge(undefined)
  }

  function notify() {
    updateBadge()
    render()
    onChanged()
  }

  async function refreshStatus() {
    if (ctx.portable) {
      serverStatus = undefined
      statusError =
        '当前为离线成品，新建程序需要本机开发服务（npm run dev）。已安装能力仍可离线 0 请求运行。'
      render()
      return
    }
    try {
      serverStatus = await client.status()
      statusError = undefined
      if (
        !parameterTarget &&
        serverStatus.providers.length &&
        !serverStatus.providers.some((p) => p.id === selectedProvider)
      ) {
        selectedProvider =
          serverStatus.providers.find((p) => p.id === 'apple')?.id ?? serverStatus.providers[0].id
        selectedModel = ''
      }
    } catch (error) {
      serverStatus = undefined
      statusError = '未连接到本机开发服务：' + message(error)
    }
    render()
  }

  function devSnapshot(session: StudioSession) {
    const view = readHabitat(session.current)
    if (homeConfig(view.spec)) return roomRegistry(view).snapshot()
    const snapshot = componentSnapshot(view.spec)
    return {
      ...snapshot,
      entities: snapshot.entities.filter((e) => !e.relations.some((r) => r.kind === 'partOf')),
    }
  }

  function latestProjection(session: StudioSession, targetId: string, prompt: string) {
    return buildWorldProjection(
      readHabitat(session.current),
      { prompt: prompt.trim() || '开发新能力', targetId },
      {
        worldRevision: session.revision,
        capturedAt: new Date().toISOString(),
        budget: { maxRepairs: 2, timeoutMs: 180_000, allowRealModel: true },
      },
    )
  }

  function open(promptText = '', targetId?: string, fresh = false, target?: ParameterCreation) {
    if (target && !['idle', 'installed', 'cancelled', 'failed', 'stale'].includes(state.phase))
      throw Error('请先完成或取消当前开发任务。')
    owner = ctx.current()
    if (target) checkParameterCreation(target, owner)
    formOpen = true
    root.hidden = false
    if (
      state.phase === 'idle' ||
      state.phase === 'installed' ||
      state.phase === 'cancelled' ||
      (fresh && (state.phase === 'failed' || state.phase === 'stale'))
    ) {
      parameterTarget = target
      const world = devSnapshot(owner)
      const chosen =
        targetId && world.entities.some((e) => e.id === targetId)
          ? targetId
          : world.entities.some((e) => e.id === 'desk_book')
            ? 'desk_book'
            : (world.entities[0]?.id ?? 'desk_book')
      const kind = world.entities.find((e) => e.id === chosen)?.kind ?? 'book'
      form = defaultForm(chosen, promptText.trim(), kind === 'book')
      if (target) {
        selectedProvider = 'apple'
        form.fixedInputCount = 1
        form.trigger = 'manual'
        form.metricZh = target.label
        form.inputFormat = `一个整数，输入和输出均以 ${1 / target.scale} ${target.unit || '单位'} 为一个刻度；程序无需转换单位`
      }
      draftNotice = ''
      preDraftForm = undefined
      draftAccounting = defaultDraftAccounting()
      activeHiddenCases = []
      state = { phase: 'editing' }
    }
    void refreshStatus()
    notify()
  }

  function hide() {
    formOpen = false
    root.hidden = true
    // Keep background polling running while user interacts with the room.
    updateBadge()
  }

  function resetToEdit() {
    clearPoll()
    draftAbort?.abort()
    verifyAbort?.abort()
    activeJobId = undefined
    activeHiddenCases = []
    state = { phase: 'editing' }
    notify()
  }

  async function draftWithModel() {
    if (!owner || owner !== ctx.current() || ctx.portable) return
    if (!form.prompt.trim()) {
      state = { phase: 'editing', error: '请先写下希望实现的功能需求。' }
      return notify()
    }
    const world = devSnapshot(owner)
    const target = world.entities.find((e) => e.id === form.targetId)
    if (!target) {
      state = { phase: 'editing', error: '找不到目标物件。' }
      return notify()
    }
    draftAbort?.abort()
    const controller = (draftAbort = new AbortController())
    const snapshot = structuredClone(form)
    state = { phase: 'drafting' }
    draftNotice = ''
    notify()
    try {
      const res = await client.draft(
        {
          prompt: form.prompt.trim(),
          target: { id: target.id, kind: target.kind, label: target.labels.zh },
        },
        controller.signal,
      )
      if (controller.signal.aborted || owner !== ctx.current()) return
      preDraftForm = snapshot
      draftAccounting = {
        source: 'real_model',
        provider: res.provider,
        model: res.model,
        calls: draftAccounting.calls + 1,
        inputTokens:
          res.usage && draftAccounting.inputTokens !== null
            ? draftAccounting.inputTokens + res.usage.input
            : null,
        outputTokens:
          res.usage && draftAccounting.outputTokens !== null
            ? draftAccounting.outputTokens + res.usage.output
            : null,
        elapsedMs: draftAccounting.elapsedMs + (res.elapsedMs ?? 0),
        estimatedCostUsd: 0,
        reverted: false,
      }
      const b = res.brief
      form = {
        ...form,
        titleZh: b.titleZh,
        titleEn: b.titleEn,
        summary: b.summary,
        verbs: b.verbs.join('、'),
        metricZh: b.metricZh,
        metricEn: b.metricEn,
        inputFormat: parameterTarget ? form.inputFormat : b.inputFormat,
        cases: [
          {
            name: b.okName,
            input: b.okInput.join(', '),
            expectedStatus: 'ok',
            expectedCost: String(b.okExpected),
            origin: 'model_drafted',
          },
          {
            name: b.failName,
            input: b.failInput.join(', '),
            expectedStatus: b.failStatus,
            expectedCost: '',
            origin: 'model_drafted',
          },
        ],
      }
      draftNotice = `本机 ${res.model} 已起草（输入 ${res.usage?.input ?? '?'} / 输出 ${res.usage?.output ?? '?'} token，耗时 ${Math.round(res.elapsedMs ?? 0)} ms，$0），请核对并可自由修改正反例后再授权开发。`
      state = { phase: 'editing' }
    } catch (error) {
      if (controller.signal.aborted || owner !== ctx.current()) return
      state = { phase: 'editing', error: '起草失败：' + message(error) }
    }
    notify()
  }

  function buildTask(): DevelopmentTask {
    if (parameterTarget) {
      checkParameterCreation(parameterTarget, ctx.current())
      if (form.targetId !== parameterTarget.owner || form.fixedInputCount !== 1)
        throw Error('授权目标或输入约定已改变。')
    }
    const titleZh = form.titleZh.trim()
    if (!titleZh) throw Error('请填写能力名称（例如：训练排程）。')
    const verbs = form.verbs
      .split(/[,，、;\n]+/)
      .map((v) => v.trim())
      .filter(Boolean)
    if (!verbs.length) throw Error('请至少填写 1 个触发动词（例如：安排训练）。')
    const metricZh = form.metricZh.trim()
    if (!metricZh) throw Error('请填写输出指标名称。')
    const inputFormat = form.inputFormat.trim()
    if (!inputFormat) throw Error('请说明输入整数数组的含义。')
    if (form.cases.length < 2) throw Error('请至少保留 1 个正向样例和 1 个反例。')

    const parseRows = (rows: CaseRow[], label: string): TestCase[] => {
      const out: TestCase[] = []
      for (const row of rows) {
        const name =
          row.name.trim() || (row.expectedStatus === 'ok' ? `${label}正向例` : `${label}反例`)
        const vec = parseVector(row.input)
        if (vec === null) throw Error(`${label}「${name}」只能包含用逗号分隔的 32 位整数。`)
        if (row.expectedStatus === 'ok') {
          const expected = Number(row.expectedCost.trim())
          if (!row.expectedCost.trim() || !Number.isInteger(expected))
            throw Error(`${label}正向样例「${name}」需要填写预期整数结果。`)
          if (!vec.length) throw Error(`${label}正向样例「${name}」输入不能为空。`)
          if (form.fixedInputCount !== undefined && vec.length !== form.fixedInputCount)
            throw Error(`${label}正向样例「${name}」须有 ${form.fixedInputCount} 项。`)
          out.push({
            name,
            input: vec,
            expectedStatus: 'ok',
            expectedCost: expected,
            origin: row.origin,
          })
        } else {
          out.push({ name, input: vec, expectedStatus: row.expectedStatus, origin: row.origin })
        }
      }
      return out
    }

    const parsedCases = parseRows(form.cases, '公开样例')
    const parsedHidden = parseRows(form.hiddenCases, '隐藏复验样例')
    const okCases = parsedCases.filter((c) => c.expectedStatus === 'ok')
    const failCases = parsedCases.filter(
      (c) => c.expectedStatus !== 'ok' && c.input && c.input.length > 0,
    )
    if (!okCases.length) throw Error('至少需要 1 个正向（ok）样例。')
    if (!failCases.length) throw Error('至少需要 1 个带输入向量的拒绝/反例样例。')
    const seenInputs = new Map<string, TestCase>()
    for (const c of parsedCases) {
      const key = JSON.stringify(c.input)
      const prev = seenInputs.get(key)
      if (prev && (prev.expectedStatus !== c.expectedStatus || prev.expectedCost !== c.expectedCost)) {
        throw Error(`样例「${prev.name}」与「${c.name}」输入完全相同但预期冲突，请先核正后再授权。`)
      }
      seenInputs.set(key, c)
    }
    const seenHidden = new Map<string, TestCase>()
    for (const h of parsedHidden) {
      const key = JSON.stringify(h.input)
      const pub = seenInputs.get(key)
      if (pub) {
        throw Error(
          `隐藏复验样例「${h.name}」与公开样例「${pub.name}」输入重复，请改用模型未见过的新输入。`,
        )
      }
      const prevHidden = seenHidden.get(key)
      if (prevHidden) {
        throw Error(
          `隐藏复验样例「${prevHidden.name}」与「${h.name}」输入重复，每个隐藏样例必须使用不同的输入向量。`,
        )
      }
      seenHidden.set(key, h)
    }

    const world = devSnapshot(ctx.current())
    const target = world.entities.find((e) => e.id === form.targetId)
    if (!target) throw Error('找不到目标物件。')
    const idBase = slugify(form.titleEn || form.titleZh, `custom-${Date.now().toString(36)}`)
    const capId = idBase.endsWith('-wasm') ? idBase : `${idBase.slice(0, 34)}-wasm`
    const samples = okCases.slice(0, 4).map((c, idx) => ({
      key: `s${idx + 1}`,
      label: c.name.slice(0, 40),
      values: c.input!,
    }))
    if (failCases[0] && samples.length < 8) {
      samples.push({
        key: 'counter',
        label: failCases[0].name.slice(0, 40),
        values: failCases[0].input!,
      })
    }

    return {
      definition: {
        id: capId,
        version: '1.0.0',
        title: { zh: titleZh.slice(0, 40), en: (form.titleEn.trim() || capId).slice(0, 60) },
        summary: (form.summary.trim() || form.prompt.trim() || titleZh).slice(0, 160),
        verbs: [...new Set(verbs)].slice(0, 12),
        runtime: 'wasm-local',
        applicability: { entityKinds: [target.kind] },
        io: {
          inputFormat: inputFormat.slice(0, 160),
          outputFormat: 'i32[result,...]',
          metricLabel: {
            zh: metricZh.slice(0, 24),
            en: (form.metricEn.trim() || 'Value').slice(0, 32),
          },
          outputRule: { kind: 'cost-scalars', minLength: 1, maxLength: 16 },
        },
        triggers: form.trigger === 'book-open' ? ['book-open', 'manual'] : ['manual'],
        allowedEffects: ['show-summary'],
        budget: { maxMemoryBytes: 65536, timeoutMs: 2000, maxOutputBytes: 1024 },
        samples,
        requires: '有界整数数组输入（<= 256 项），64 KiB 隔离 Wasm，仅显示摘要',
      },
      cases: parsedCases,
      ...(parsedHidden.length ? { hiddenCases: parsedHidden } : {}),
      counterexample: `${failCases[0].name}: ${failCases[0].expectedStatus}`.slice(0, 160),
    }
  }

  async function startJob() {
    if (!owner || owner !== ctx.current() || ctx.portable) return
    let task: DevelopmentTask
    let projection: ReturnType<typeof latestProjection>
    try {
      task = buildTask()
      projection = latestProjection(owner, form.targetId, form.prompt)
    } catch (error) {
      state = { phase: 'editing', error: message(error) }
      return notify()
    }
    clearPoll()
    verifyAbort?.abort()
    const hiddenSnapshot = task.hiddenCases ? structuredClone(task.hiddenCases) : []
    try {
      const isReal = serverStatus?.mode === 'real_model'
      if (parameterTarget && isReal && selectedProvider !== 'apple')
        throw Error('此参数流程仅支持本机 Apple 模型。')
      const job = await client.submitTask({
        projection,
        task,
        ...(isReal ? { provider: selectedProvider } : {}),
        ...(isReal && selectedModel.trim() ? { model: selectedModel.trim() } : {}),
        draftAccounting: structuredClone(draftAccounting),
        ...(form.fixedInputCount === undefined ? {} : { fixedInputCount: form.fixedInputCount }),
      })
      activeJobId = job.jobId
      activeHiddenCases = hiddenSnapshot
      state = { phase: 'running', job, targetId: form.targetId, titleZh: task.definition.title.zh }
      notify()
      schedulePoll(job.jobId, owner)
    } catch (error) {
      state = { phase: 'editing', error: '提交任务失败：' + message(error) }
      notify()
    }
  }

  function schedulePoll(jobId: string, session: StudioSession) {
    clearPoll()
    pollTimer = window.setTimeout(() => {
      void poll(jobId, session)
    }, 600)
  }

  async function poll(jobId: string, session: StudioSession) {
    if (activeJobId !== jobId || owner !== session || ctx.current() !== session) return
    try {
      const job = await client.get(jobId)
      if (activeJobId !== jobId || owner !== session || ctx.current() !== session) return
      if (job.status === 'queued' || job.status === 'running') {
        state = {
          phase: 'running',
          job,
          targetId: state.phase === 'running' ? state.targetId : form.targetId,
          titleZh: state.phase === 'running' ? state.titleZh : form.titleZh,
        }
        notify()
        schedulePoll(jobId, session)
        return
      }
      if (job.status === 'cancelled') {
        activeJobId = undefined
        state = { phase: 'cancelled', titleZh: form.titleZh }
        return notify()
      }
      if (job.status === 'expired') {
        activeJobId = undefined
        state = { phase: 'failed', gap: '后台任务已超时过期，房间未改动。', job }
        return notify()
      }
      if (job.status === 'failed') {
        activeJobId = undefined
        state = { phase: 'failed', gap: job.gap ?? '开发未能通过验证，房间未改动。', job }
        return notify()
      }
      // Job is ready: fetch candidate, verify freshness, then reverify in browser Worker!
      state = {
        phase: 'verifying',
        job,
        titleZh: state.phase === 'running' ? state.titleZh : form.titleZh,
      }
      notify()
      const candidate = await client.candidate(jobId)
      if (activeJobId !== jobId || owner !== session || ctx.current() !== session) return
      const freshProj = latestProjection(session, candidate.target.id, form.prompt)
      const adoption = client.evaluate(candidate, freshProj)
      if (adoption !== 'eligible') {
        activeJobId = undefined
        state = { phase: 'stale', reason: adoptionLabels[adoption], candidate }
        return notify()
      }
      verifyAbort?.abort()
      const controller = (verifyAbort = new AbortController())
      const reverified = await verifyCapabilityPackage(
        candidate.package,
        controller.signal,
        activeHiddenCases.length ? activeHiddenCases : undefined,
      )
      if (
        controller.signal.aborted ||
        activeJobId !== jobId ||
        owner !== session ||
        ctx.current() !== session
      )
        return
      const finalCandidate: Candidate = { ...candidate, package: reverified }
      const latestAdoption = client.evaluate(
        finalCandidate,
        latestProjection(session, finalCandidate.target.id, form.prompt),
      )
      if (latestAdoption !== 'eligible') {
        activeJobId = undefined
        state = { phase: 'stale', reason: adoptionLabels[latestAdoption], candidate: finalCandidate }
        return notify()
      }
      state = { phase: 'preview', candidate: finalCandidate, adoption: latestAdoption }
      if (parameterTarget && formOpen && onParameterReady) {
        await handoffParameter()
        return
      }
      const entity = devSnapshot(session).entities.find((e) => e.id === finalCandidate.target.id)
      const stage = ctx.stage()
      if (stage && entity) frameEntity(stage, entity)
      notify()
    } catch (error) {
      if (activeJobId !== jobId || owner !== session || ctx.current() !== session) return
      activeJobId = undefined
      state = { phase: 'failed', gap: '读取或复验候选失败：' + message(error) }
      notify()
    }
  }

  async function cancelActive() {
    clearPoll()
    draftAbort?.abort()
    verifyAbort?.abort()
    const id = activeJobId
    activeJobId = undefined
    activeHiddenCases = []
    const titleZh =
      state.phase === 'running' || state.phase === 'verifying' ? state.titleZh : form.titleZh
    state = { phase: 'cancelled', titleZh }
    notify()
    if (id) {
      try {
        await client.cancel(id)
      } catch {
        // Local cancellation already blocks late adoption.
      }
    }
  }

  async function handoffParameter() {
    if (state.phase !== 'preview' || !owner || !parameterTarget || !onParameterReady) return
    const candidate = state.candidate
    try {
      checkParameterCreation(parameterTarget, ctx.current())
      if (
        candidate.target.id !== parameterTarget.owner ||
        client.evaluate(candidate, latestProjection(owner, candidate.target.id, form.prompt)) !==
          'eligible'
      )
        throw Error('stale_preview')
      await onParameterReady(candidate.package, parameterTarget)
      activeJobId = undefined
      activeHiddenCases = []
      parameterTarget = undefined
      state = { phase: 'idle' }
      formOpen = false
      root.hidden = true
      notify()
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') {
        activeJobId = undefined
        activeHiddenCases = []
        parameterTarget = undefined
        state = { phase: 'cancelled', titleZh: candidate.package.definition.title.zh }
        notify()
        return
      }
      formOpen = true
      root.hidden = false
      state = { phase: 'stale', reason: '试算前复核未通过：' + message(e), candidate }
      notify()
    }
  }

  async function adoptCandidate() {
    if (state.phase !== 'preview' || !owner || owner !== ctx.current()) return
    const session = owner
    const candidate = state.candidate
    const check = client.evaluate(
      candidate,
      latestProjection(session, candidate.target.id, form.prompt),
    )
    if (check !== 'eligible') {
      activeJobId = undefined
      state = { phase: 'stale', reason: adoptionLabels[check], candidate }
      return notify()
    }
    try {
      await installCapabilityPackage(session, candidate.package, candidate.target.id)
      activeJobId = undefined
      activeHiddenCases = []
      preDraftForm = undefined
      draftAccounting = defaultDraftAccounting()
      state = {
        phase: 'installed',
        titleZh: candidate.package.definition.title.zh,
        targetId: candidate.target.id,
        verbs: candidate.package.definition.verbs,
      }
      ctx.refresh()
      notify()
    } catch (error) {
      activeJobId = undefined
      state = { phase: 'stale', reason: '安装前复核未通过：' + message(error), candidate }
      notify()
    }
  }

  function discardCandidate() {
    activeJobId = undefined
    activeHiddenCases = []
    state = { phase: 'idle' }
    hide()
    onChanged()
  }

  function renderProvenance(p: JobSnapshot['provenance']) {
    const box = el('div', undefined, 'cap-dev-meta')
    const usageText =
      p.usage.inputTokens === null
        ? '用量未报告'
        : `输入 ${p.usage.inputTokens} / 输出 ${p.usage.outputTokens} token`
    const costText =
      p.estimatedCostUsd === 0
        ? '$0（本机）'
        : p.estimatedCostUsd === null
          ? '按服务方计费 / 未知'
          : `$${p.estimatedCostUsd}`
    box.append(
      el(
        'span',
        `编程：${sourceLabels[p.source] ?? p.source}${p.model ? ` · ${p.model}` : ''}${p.provider ? ` (${p.provider})` : ''}`,
      ),
      el('span', `调用 ${p.usage.calls} 次 · ${usageText} · 费用 ${costText}`),
      el(
        'span',
        `初稿 ${p.attempts.initial} · 修复 ${p.attempts.repairs}/${p.attempts.maxRepairs} · 模型 ${Math.round(p.timingsMs.model)} ms / 编译 ${Math.round(p.timingsMs.build)} ms / 验算 ${Math.round(p.timingsMs.verify)} ms`,
      ),
    )
    if (p.accounting?.draft && (p.accounting.draft.calls > 0 || p.accounting.draft.reverted)) {
      const d = p.accounting.draft
      const dUsage =
        d.inputTokens === null ? '用量未报告' : `输入 ${d.inputTokens} / 输出 ${d.outputTokens} token`
      box.append(
        el(
          'span',
          `起草账目：${d.model ?? d.provider ?? d.source} · ${d.calls} 次 · ${dUsage} · ${Math.round(d.elapsedMs)} ms${d.reverted ? '（已退回重填）' : ''}`,
        ),
      )
    }
    if (p.accounting?.cases) {
      const c = p.accounting.cases
      box.append(
        el(
          'span',
          `算例分账：公开 ${c.publicTotal} 例（自拟 ${c.authorSupplied} / 模型起草待核正 ${c.modelDrafted} / 模型起草已核正 ${c.modelDraftedEdited}）· 独立隐藏复验 ${c.hiddenIndependent} 例`,
        ),
      )
    }
    return box
  }

  function render() {
    if (!formOpen || !owner || owner !== ctx.current()) return
    root.replaceChildren()

    if (statusError) {
      const warn = el('p', statusError, 'cap-dev-warn')
      root.append(warn)
    } else if (serverStatus) {
      const modeText =
        serverStatus.mode === 'real_model'
          ? '选择编程模型（默认本机 Apple $0；强模型仅在主动选择并授权后发送公开信息）'
          : `当前后端：${sourceLabels[serverStatus.mode] ?? serverStatus.mode}`
      root.append(el('p', modeText, 'cap-dev-note'))
    }
    root.append(
      el(
        'p',
        '能力边界：有界整数数组输入，64 KiB 隔离 Wasm，仅输出摘要。不传私人数据、凭据或留存输入。',
        'cap-dev-note',
      ),
    )

    if (state.phase === 'editing' || state.phase === 'drafting') {
      const busy = state.phase === 'drafting'
      if (state.phase === 'editing' && state.error) {
        const err = el('p', state.error, 'cap-dev-error')
        err.id = 'cap-dev-error'
        root.append(err)
      }
      if (draftNotice) root.append(el('p', draftNotice, 'cap-dev-note'))

      const world = devSnapshot(owner)
      const targetWrap = el('label', '绑定原物件', 'cap-dev-field')
      const targetSel = el('select')
      targetSel.id = 'cap-dev-target'
      for (const e of world.entities) targetSel.add(new Option(`${e.labels.zh} (${e.id})`, e.id))
      targetSel.value = form.targetId
      targetSel.disabled = busy || !!parameterTarget
      targetSel.onchange = () => {
        form.targetId = targetSel.value
        const kind = world.entities.find((e) => e.id === form.targetId)?.kind
        form.trigger = kind === 'book' ? 'book-open' : 'manual'
        render()
      }
      targetWrap.append(targetSel)

      const promptWrap = el('label', '你想新增什么功能？', 'cap-dev-field')
      const promptInput = el('textarea')
      promptInput.id = 'cap-dev-prompt'
      promptInput.rows = 2
      promptInput.maxLength = 500
      promptInput.value = form.prompt
      promptInput.disabled = busy
      promptInput.oninput = () => (form.prompt = promptInput.value)
      promptWrap.append(promptInput)

      const activeProvider = serverStatus?.providers.find((p) => p.id === selectedProvider)
      const providerWrap = el('label', '编程模型提供方', 'cap-dev-field')
      const providerSel = el('select')
      providerSel.id = 'cap-dev-provider'
      if (serverStatus?.providers.length) {
        for (const item of serverStatus.providers) {
          const suffix = item.available
            ? item.external
              ? '（主动选择后外发）'
              : '（本机 $0）'
            : `（不可用：${item.reason ?? '未配置'}）`
          const opt = new Option(`${item.title}${suffix}`, item.id)
          opt.disabled = !item.available
          providerSel.add(opt)
        }
        providerSel.value = selectedProvider
      } else {
        providerSel.add(new Option('Apple 本机模型 (FoundationModels)', 'apple'))
      }
      providerSel.disabled =
        busy || !!parameterTarget || ctx.portable || serverStatus?.mode !== 'real_model'
      providerSel.onchange = () => {
        selectedProvider = providerSel.value
        if (selectedProvider !== 'apple') form.fixedInputCount = undefined
        selectedModel = ''
        render()
      }
      providerWrap.append(providerSel)

      const modelWrap = el('label', '指定模型名（可选，留空用默认）', 'cap-dev-field')
      const modelIn = el('input')
      modelIn.id = 'cap-dev-model'
      modelIn.value = selectedModel
      modelIn.placeholder = activeProvider?.model || 'default'
      modelIn.disabled =
        busy || ctx.portable || serverStatus?.mode !== 'real_model' || selectedProvider === 'apple'
      modelIn.oninput = () => (selectedModel = modelIn.value)
      modelWrap.append(modelIn)

      const disclosure = el('div', undefined, 'cap-dev-disclosure')
      disclosure.id = 'cap-dev-disclosure'
      const providerSummary = activeProvider
        ? `${activeProvider.title}${selectedModel.trim() ? ` · ${selectedModel.trim()}` : activeProvider.model ? ` · ${activeProvider.model}` : ''}`
        : selectedProvider
      disclosure.append(
        el('strong', `发送披露：${providerSummary}`),
        el(
          'span',
          activeProvider?.external
            ? '授权后仅将公开需求、公开格式说明与下方「公开样例」发往所选服务（按服务方计费）；不会发送私人存档、凭据或「独立隐藏复验样例」。'
            : '仅在本机推理（$0，不外传）。「独立隐藏复验样例」不会提供给编程模型。',
        ),
      )
      if (form.cases.some((c) => c.origin === 'model_drafted')) {
        disclosure.append(
          el('span', '提示：存在尚未手动核正的模型起草样例，请确认语义与预期结果无误。'),
        )
      }
      if (!form.hiddenCases.length) {
        disclosure.append(
          el('span', '建议至少添加 1–2 个「独立隐藏复验样例」，防止模型硬编码公开样例。'),
        )
      }

      const appleProvider = serverStatus?.providers.find((p) => p.id === 'apple')
      const draftBtn = button(
        busy ? '正在起草…' : '让本机模型起草正反例',
        () => void draftWithModel(),
        Sparkles,
      )
      draftBtn.id = 'cap-dev-draft'
      draftBtn.disabled = busy || !!parameterTarget || ctx.portable || !appleProvider?.available
      const draftRow = el('div', undefined, 'intent-actions')
      draftRow.append(draftBtn)
      if (preDraftForm) {
        const revertBtn = button('退回起草前', () => {
          if (!preDraftForm) return
          form = preDraftForm
          preDraftForm = undefined
          draftAccounting = { ...draftAccounting, reverted: true }
          draftNotice = '已退回起草前表单（起草调用与 token 仍如实单列记账）。'
          state = { phase: 'editing' }
          notify()
        })
        revertBtn.id = 'cap-dev-revert-draft'
        revertBtn.disabled = busy
        draftRow.append(revertBtn)
      }

      const field = (
        labelText: string,
        id: string,
        value: string,
        onChange: (v: string) => void,
        placeholder = '',
      ) => {
        const wrap = el('label', labelText, 'cap-dev-field')
        const input = el('input')
        input.id = id
        input.value = value
        input.placeholder = placeholder
        input.disabled = busy || (!!parameterTarget && id === 'cap-dev-input-format')
        input.oninput = () => onChange(input.value)
        wrap.append(input)
        return wrap
      }

      const countWrap = el('label', '固定输入个数', 'cap-dev-field')
      const countSel = el('select')
      countSel.id = 'cap-dev-fixed-input-count'
      countSel.add(new Option('自动判断（默认）', ''))
      for (let count = 1; count <= 6; count++) countSel.add(new Option(String(count), String(count)))
      countSel.value = form.fixedInputCount === undefined ? '' : String(form.fixedInputCount)
      countSel.disabled =
        busy || !!parameterTarget || selectedProvider !== 'apple' || serverStatus?.mode !== 'real_model'
      countSel.onchange = () => {
        form.fixedInputCount = countSel.value ? Number(countSel.value) : undefined
      }
      countWrap.append(
        countSel,
        el('span', '选择固定个数后，本机 Apple 模型跳过布局判断；正向样例须匹配该个数。'),
      )

      const trigWrap = el('label', '触发方式', 'cap-dev-field')
      const trigSel = el('select')
      trigSel.id = 'cap-dev-trigger'
      trigSel.add(new Option('翻开书时重算 + 手动', 'book-open'))
      trigSel.add(new Option('仅手动计算', 'manual'))
      trigSel.value = form.trigger
      trigSel.disabled = busy
      trigSel.onchange = () => (form.trigger = trigSel.value as 'book-open' | 'manual')
      trigWrap.append(trigSel)

      const renderCaseRow = (row: CaseRow, idx: number, rows: CaseRow[], kind: 'public' | 'hidden') => {
        const card = el('div', undefined, 'cap-dev-case')
        card.dataset.caseIndex = String(idx)
        card.dataset.caseKind = kind
        const markEdited = () => {
          if (row.origin === 'model_drafted') {
            row.origin = 'model_drafted_edited'
            const badge = card.querySelector('.cap-dev-origin')
            if (badge) badge.textContent = originLabels[row.origin]
          }
        }
        const labelPrefix = kind === 'hidden' ? `隐藏样例 ${idx + 1}` : `样例 ${idx + 1}`
        const originTag = el('span', originLabels[row.origin], 'cap-dev-origin')
        const nameIn = el('input')
        nameIn.value = row.name
        nameIn.placeholder = kind === 'hidden' ? '隐藏复验说明' : '样例说明'
        nameIn.disabled = busy
        nameIn.oninput = () => {
          row.name = nameIn.value
          markEdited()
        }
        const vecIn = el('input')
        vecIn.value = row.input
        vecIn.placeholder = '整数数组，如 120, 30, 45'
        vecIn.setAttribute('aria-label', `${labelPrefix} 输入数组`)
        vecIn.disabled = busy
        vecIn.oninput = () => {
          row.input = vecIn.value
          markEdited()
        }
        const stSel = el('select')
        stSel.setAttribute('aria-label', `${labelPrefix} 预期状态`)
        stSel.add(new Option('通过 (ok)', 'ok'))
        stSel.add(new Option('无解 (infeasible)', 'infeasible'))
        stSel.add(new Option('输入无效 (invalid_input)', 'invalid_input'))
        stSel.add(new Option('缺少数据 (missing_data)', 'missing_data'))
        stSel.value = row.expectedStatus
        stSel.disabled = busy
        const costIn = el('input')
        costIn.value = row.expectedCost
        costIn.placeholder = '预期整数结果'
        costIn.setAttribute('aria-label', `${labelPrefix} 预期结果`)
        costIn.hidden = row.expectedStatus !== 'ok'
        costIn.disabled = busy
        costIn.oninput = () => {
          row.expectedCost = costIn.value
          markEdited()
        }
        stSel.onchange = () => {
          row.expectedStatus = stSel.value as CaseRow['expectedStatus']
          costIn.hidden = row.expectedStatus !== 'ok'
          markEdited()
        }
        const rm = button('删除', () => {
          rows.splice(idx, 1)
          render()
        })
        rm.disabled = busy || (kind === 'public' && rows.length <= 2)
        card.append(originTag, nameIn, vecIn, stSel, costIn, rm)
        return card
      }

      const casesBox = el('div', undefined, 'cap-dev-cases')
      casesBox.append(el('strong', '公开正反例（随需求发给所选模型，核对无误后再授权）'))
      form.cases.forEach((row, idx) => casesBox.append(renderCaseRow(row, idx, form.cases, 'public')))
      const addBtns = el('div', undefined, 'intent-actions')
      const addOk = button('加正向例', () => {
        form.cases.push({
          name: '正向例',
          input: '',
          expectedStatus: 'ok',
          expectedCost: '',
          origin: 'author_supplied',
        })
        render()
      })
      const addFail = button('加反例', () => {
        form.cases.push({
          name: '反例',
          input: '',
          expectedStatus: 'infeasible',
          expectedCost: '',
          origin: 'author_supplied',
        })
        render()
      })
      addOk.id = 'cap-dev-add-ok'
      addFail.id = 'cap-dev-add-fail'
      addOk.disabled = addFail.disabled = busy
      addBtns.append(addOk, addFail)
      casesBox.append(addBtns)

      const hiddenBox = el('div', undefined, 'cap-dev-hidden-cases')
      hiddenBox.id = 'cap-dev-hidden-cases'
      hiddenBox.append(
        el('strong', '独立隐藏复验样例（编写模型不可见，防硬编码）'),
        el(
          'p',
          '仅在本机验算阶段与浏览器隔离 Worker 复验阶段使用；不写入模型提示词或公开回执明细。',
          'cap-dev-note',
        ),
      )
      form.hiddenCases.forEach((row, idx) =>
        hiddenBox.append(renderCaseRow(row, idx, form.hiddenCases, 'hidden')),
      )
      const hiddenBtns = el('div', undefined, 'intent-actions')
      const addHiddenOk = button('加隐藏正向例', () => {
        form.hiddenCases.push({
          name: '隐藏正向例',
          input: '',
          expectedStatus: 'ok',
          expectedCost: '',
          origin: 'author_supplied',
        })
        render()
      })
      const addHiddenFail = button('加隐藏反例', () => {
        form.hiddenCases.push({
          name: '隐藏反例',
          input: '',
          expectedStatus: 'infeasible',
          expectedCost: '',
          origin: 'author_supplied',
        })
        render()
      })
      addHiddenOk.id = 'cap-dev-add-hidden-ok'
      addHiddenFail.id = 'cap-dev-add-hidden-fail'
      addHiddenOk.disabled = addHiddenFail.disabled = busy
      hiddenBtns.append(addHiddenOk, addHiddenFail)
      hiddenBox.append(hiddenBtns)

      const start = button('授权后台开发', () => void startJob(), Check, 'primary')
      start.id = 'cap-dev-start'
      const providerReady =
        serverStatus?.mode === 'real_model'
          ? Boolean(activeProvider?.available)
          : Boolean(serverStatus?.available)
      start.disabled = busy || ctx.portable || !providerReady

      const targetLabel = world.entities.find((e) => e.id === form.targetId)?.labels.zh ?? form.targetId
      const plainSummary = el('div', undefined, 'cap-dev-plain-summary')
      plainSummary.id = 'cap-dev-plain-summary'
      plainSummary.append(
        el('strong', `简报摘要：为「${targetLabel}」新增本地能力`),
        el('span', `目标：${(form.titleZh.trim() || form.prompt.trim() || '待填写需求').slice(0, 60)}`),
        el('span', '运行边界：仅处理有界整数数组，64 KiB 隔离 Wasm，仅输出摘要，不读取私人存档。'),
        el(
          'span',
          `当前验证样例：公开 ${form.cases.length} 例 · 独立隐藏复验 ${form.hiddenCases.length} 例（隐藏样例仅本机验算使用）。`,
        ),
      )

      const advanced = el('details', undefined, 'cap-dev-advanced')
      advanced.id = 'cap-dev-advanced'
      advanced.open = advancedOpen
      advanced.ontoggle = () => {
        advancedOpen = advanced.open
      }
      const advSummary = el(
        'summary',
        `展开开发者参数与算例（${form.cases.length} 公开 / ${form.hiddenCases.length} 隐藏）`,
      )
      const advBody = el('div', undefined, 'cap-dev-advanced-body')
      advBody.append(
        modelWrap,
        field(
          '触发动词（逗号分隔）',
          'cap-dev-verbs',
          form.verbs,
          (v) => (form.verbs = v),
          '安排训练, 训练',
        ),
        field(
          '输出指标名称',
          'cap-dev-metric',
          form.metricZh,
          (v) => (form.metricZh = v),
          '例如：可安排项数',
        ),
        field(
          '输入数组格式说明',
          'cap-dev-input-format',
          form.inputFormat,
          (v) => (form.inputFormat = v),
        ),
        trigWrap,
        casesBox,
        hiddenBox,
      )
      advanced.append(advSummary, advBody)

      if (parameterTarget)
        root.append(
          el(
            'p',
            `授权范围：${parameterTarget.title} / ${parameterTarget.partTitle} / ${parameterTarget.label}，当前 ${parameterTarget.value} ${parameterTarget.unit}。仅在本机读取该参数；每个输入和输出整数对应 ${1 / parameterTarget.scale} ${parameterTarget.unit}。请用公开合成样例验证计算。`,
            'cap-dev-note',
          ),
        )
      root.append(
        targetWrap,
        providerWrap,
        disclosure,
        promptWrap,
        draftRow,
        field('能力名称', 'cap-dev-title', form.titleZh, (v) => (form.titleZh = v), '例如：训练排程'),
        countWrap,
        plainSummary,
        advanced,
        start,
      )
    } else if (state.phase === 'running' || state.phase === 'verifying') {
      root.append(
        el(
          'p',
          state.phase === 'verifying'
            ? `「${state.titleZh}」已生成，正在浏览器隔离 Worker 中独立复验…`
            : `「${state.titleZh}」正在后台开发与验算（初稿 ${state.job.provenance.attempts.initial} · 修复 ${state.job.provenance.attempts.repairs}/${state.job.provenance.attempts.maxRepairs}）。你可以先关闭面板继续操作房间。`,
        ),
        renderProvenance(state.job.provenance),
      )
      const cancel = button('取消开发', () => void cancelActive())
      cancel.id = 'cap-dev-cancel'
      root.append(cancel)
    } else if (state.phase === 'preview') {
      const { candidate } = state
      const def = candidate.package.definition
      const ver = candidate.package.verification
      root.append(
        el('strong', `已通过独立复验：${def.title.zh}（${candidate.target.id}）`),
        el(
          'p',
          `${def.summary} · Wasm ${ver.measuredLimits.wasmBytes} B · SHA-256 ${def.digest.slice(0, 12)}…`,
        ),
        ...(ver.independentHoldout
          ? [
              el(
                'p',
                `独立隐藏复验：有效核验 ${ver.independentHoldout.effectiveVerified ?? ver.independentHoldout.passed}/${ver.independentHoldout.total} 例（去重输入 ${ver.independentHoldout.uniqueInputs ?? ver.independentHoldout.total} 个，正向 ${ver.independentHoldout.okCount} / 拒绝 ${ver.independentHoldout.refusalCount}，未向编写模型披露，SHA-256 ${ver.independentHoldout.casesDigest.slice(0, 12)}…）`,
                'cap-dev-note',
              ),
            ]
          : []),
        renderProvenance(ver.provenance),
      )
      const list = el('div', undefined, 'cap-dev-cases')
      for (const c of ver.cases) {
        list.append(
          el(
            'p',
            `${c.passed ? '✓' : '✕'} ${c.name} ${JSON.stringify(c.input)} → ${c.actualStatus}${c.actualCost !== undefined ? ` (${c.actualCost})` : ''} / 预期 ${c.expectedStatus}${c.expectedCost !== undefined ? ` (${c.expectedCost})` : ''}`,
          ),
        )
      }
      root.append(list)
      const btns = el('div', undefined, 'intent-actions')
      const adopt = button('采纳并装到原物件', () => void adoptCandidate(), Check, 'primary')
      adopt.id = 'cap-dev-adopt'
      const discard = button('放弃候选', discardCandidate)
      discard.id = 'cap-dev-discard'
      const exportPackage = button('导出已复验能力包', () => {
        const url = URL.createObjectURL(
          new Blob([JSON.stringify(candidate.package, null, 2)], { type: 'application/json' }),
        )
        const link = document.createElement('a')
        link.href = url
        link.download = candidate.package.definition.id + '.json'
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 0)
      })
      exportPackage.id = 'cap-dev-export'
      if (parameterTarget && onParameterReady) {
        const trial = button('授权并试算所选参数', () => void handoffParameter(), Check, 'primary')
        trial.id = 'cap-dev-parameter-preview'
        btns.append(discard, trial)
      } else btns.append(discard, exportPackage, adopt)
      root.append(btns)
    } else if (state.phase === 'stale') {
      root.append(
        el('p', state.reason, 'cap-dev-error'),
        button('重新编辑并重查', resetToEdit, undefined, 'primary'),
      )
    } else if (state.phase === 'failed') {
      root.append(
        el('p', state.gap, 'cap-dev-error'),
        ...(state.job ? [renderProvenance(state.job.provenance)] : []),
        button('修改简报并重试', resetToEdit, undefined, 'primary'),
      )
    } else if (state.phase === 'cancelled') {
      root.append(
        el('p', `已取消「${state.titleZh}」开发，未改动房间。`),
        button('重新发起开发', resetToEdit),
      )
    } else if (state.phase === 'installed') {
      root.append(
        el(
          'p',
          `已安装「${state.titleZh}」到 ${state.targetId}。现在可以直接说「${state.verbs[0] ?? state.titleZh}」或翻开书自动重算，也可点撤销移除。`,
        ),
        button('返回房间指令', () => {
          state = { phase: 'idle' }
          hide()
          onChanged()
        }),
      )
    }
  }

  return {
    root,
    open,
    hide,
    isOpen: () => formOpen,
    badge: () => badgeLabel,
    clearForSessionChange() {
      clearPoll()
      draftAbort?.abort()
      verifyAbort?.abort()
      activeJobId = undefined
      activeHiddenCases = []
      owner = undefined
      parameterTarget = undefined
      formOpen = false
      root.hidden = true
      state = { phase: 'idle' }
      setBadge(undefined)
    },
    diagnostics() {
      return {
        open: formOpen,
        phase: state.phase,
        activeJobId: activeJobId ?? null,
        badge: badgeLabel ?? null,
        targetId:
          state.phase === 'preview'
            ? state.candidate.target.id
            : state.phase === 'installed'
              ? state.targetId
              : form.targetId,
        provenance:
          state.phase === 'preview'
            ? state.candidate.package.verification.provenance
            : state.phase === 'running' || state.phase === 'verifying' || state.phase === 'failed'
              ? (state.job?.provenance ?? null)
              : null,
        independentHoldout:
          state.phase === 'preview'
            ? (state.candidate.package.verification.independentHoldout ?? null)
            : null,
        accounting:
          state.phase === 'preview'
            ? (state.candidate.package.verification.provenance.accounting ?? null)
            : state.phase === 'running' || state.phase === 'verifying' || state.phase === 'failed'
              ? (state.job?.provenance.accounting ?? null)
              : null,
        gap: state.phase === 'failed' ? state.gap : state.phase === 'stale' ? state.reason : null,
      }
    },
    dispose() {
      clearPoll()
      draftAbort?.abort()
      verifyAbort?.abort()
      activeJobId = undefined
      activeHiddenCases = []
      root.remove()
    },
  }
}
