import { Check, Sparkles } from 'lucide'
import { readHabitat } from '../composer/habitat'
import type { StudioSession } from '../composer/studio'
import { button, el, message } from '../studio/controls'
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
  DevelopmentTask,
  JobSnapshot,
  TestCase,
} from '../../tools/capability-dev/contract'

type CaseRow = {
  name: string
  input: string
  expectedStatus: 'ok' | 'infeasible' | 'invalid_input' | 'missing_data'
  expectedCost: string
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
  trigger: 'book-open' | 'manual'
  cases: CaseRow[]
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
    trigger: isBook ? 'book-open' : 'manual',
    cases: [
      { name: '正向样例', input: '', expectedStatus: 'ok', expectedCost: '' },
      { name: '拒绝反例', input: '', expectedStatus: 'infeasible', expectedCost: '' },
    ],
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
  let draftNotice = ''
  let preDraftForm: DraftBriefForm | undefined
  let pollTimer: number | undefined
  let draftAbort: AbortController | undefined
  let verifyAbort: AbortController | undefined
  let activeJobId: string | undefined
  let badgeLabel: string | undefined
  let formOpen = false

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
      statusError = '当前为离线成品，新建程序需要本机开发服务（npm run dev）。已安装能力仍可离线 0 请求运行。'
      render()
      return
    }
    try {
      serverStatus = await client.status()
      statusError = undefined
    } catch (error) {
      serverStatus = undefined
      statusError = '未连接到本机开发服务：' + message(error)
    }
    render()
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

  function open(promptText = '', targetId?: string, fresh = false) {
    owner = ctx.current()
    formOpen = true
    root.hidden = false
    if (
      state.phase === 'idle' ||
      state.phase === 'installed' ||
      state.phase === 'cancelled' ||
      (fresh && (state.phase === 'failed' || state.phase === 'stale'))
    ) {
      const world = roomRegistry(readHabitat(owner.current)).snapshot()
      const chosen =
        targetId && world.entities.some((e) => e.id === targetId)
          ? targetId
          : world.entities.some((e) => e.id === 'desk_book')
            ? 'desk_book'
            : (world.entities[0]?.id ?? 'desk_book')
      const kind = world.entities.find((e) => e.id === chosen)?.kind ?? 'book'
      form = defaultForm(chosen, promptText.trim(), kind === 'book')
      draftNotice = ''
      preDraftForm = undefined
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
    state = { phase: 'editing' }
    notify()
  }

  async function draftWithModel() {
    if (!owner || owner !== ctx.current() || ctx.portable) return
    if (!form.prompt.trim()) {
      state = { phase: 'editing', error: '请先写下希望实现的功能需求。' }
      return notify()
    }
    const world = roomRegistry(readHabitat(owner.current)).snapshot()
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
      const b = res.brief
      form = {
        ...form,
        titleZh: b.titleZh,
        titleEn: b.titleEn,
        summary: b.summary,
        verbs: b.verbs.join('、'),
        metricZh: b.metricZh,
        metricEn: b.metricEn,
        inputFormat: b.inputFormat,
        cases: [
          {
            name: b.okName,
            input: b.okInput.join(', '),
            expectedStatus: 'ok',
            expectedCost: String(b.okExpected),
          },
          {
            name: b.failName,
            input: b.failInput.join(', '),
            expectedStatus: b.failStatus,
            expectedCost: '',
          },
        ],
      }
      draftNotice = `本机 ${res.model} 已起草（输入 ${res.usage?.input ?? '?'} / 输出 ${res.usage?.output ?? '?'} token，$0），请核对并可自由修改正反例后再授权开发。`
      state = { phase: 'editing' }
    } catch (error) {
      if (controller.signal.aborted || owner !== ctx.current()) return
      state = { phase: 'editing', error: '起草失败：' + message(error) }
    }
    notify()
  }

  function buildTask(): DevelopmentTask {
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

    const parsedCases: TestCase[] = []
    for (const row of form.cases) {
      const name = row.name.trim() || (row.expectedStatus === 'ok' ? '正向样例' : '拒绝反例')
      const vec = parseVector(row.input)
      if (vec === null) throw Error(`样例「${name}」只能包含用逗号分隔的 32 位整数。`)
      if (row.expectedStatus === 'ok') {
        const expected = Number(row.expectedCost.trim())
        if (!row.expectedCost.trim() || !Number.isInteger(expected))
          throw Error(`正向样例「${name}」需要填写预期整数结果。`)
        if (!vec.length) throw Error(`正向样例「${name}」输入不能为空。`)
        parsedCases.push({ name, input: vec, expectedStatus: 'ok', expectedCost: expected })
      } else {
        parsedCases.push({ name, input: vec, expectedStatus: row.expectedStatus })
      }
    }
    const okCases = parsedCases.filter((c) => c.expectedStatus === 'ok')
    const failCases = parsedCases.filter((c) => c.expectedStatus !== 'ok' && c.input && c.input.length > 0)
    if (!okCases.length) throw Error('至少需要 1 个正向（ok）样例。')
    if (!failCases.length) throw Error('至少需要 1 个带输入向量的拒绝/反例样例。')
    const seenInputs = new Map<string, TestCase>()
    for (const c of parsedCases) {
      const key = JSON.stringify(c.input)
      const prev = seenInputs.get(key)
      if (
        prev &&
        (prev.expectedStatus !== c.expectedStatus || prev.expectedCost !== c.expectedCost)
      ) {
        throw Error(
          `样例「${prev.name}」与「${c.name}」输入完全相同但预期冲突，请先核正后再授权。`,
        )
      }
      seenInputs.set(key, c)
    }

    const world = roomRegistry(readHabitat(ctx.current().current)).snapshot()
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
          metricLabel: { zh: metricZh.slice(0, 24), en: (form.metricEn.trim() || 'Value').slice(0, 32) },
          outputRule: { kind: 'cost-scalars', minLength: 1, maxLength: 16 },
        },
        triggers: form.trigger === 'book-open' ? ['book-open', 'manual'] : ['manual'],
        allowedEffects: ['show-summary'],
        budget: { maxMemoryBytes: 65536, timeoutMs: 2000, maxOutputBytes: 1024 },
        samples,
        requires: '有界整数数组输入（<= 256 项），64 KiB 隔离 Wasm，仅显示摘要',
      },
      cases: parsedCases,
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
    try {
      const job = await client.submitTask({
        projection,
        task,
        model: serverStatus?.mode === 'real_model' ? 'apple' : undefined,
      })
      activeJobId = job.jobId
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
      const reverified = await verifyCapabilityPackage(candidate.package, controller.signal)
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
      const entity = roomRegistry(readHabitat(session.current))
        .snapshot()
        .entities.find((e) => e.id === finalCandidate.target.id)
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
      preDraftForm = undefined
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
    const costText = p.estimatedCostUsd === 0 ? '$0（本机）' : p.estimatedCostUsd === null ? '未知' : `$${p.estimatedCostUsd}`
    box.append(
      el(
        'span',
        `${sourceLabels[p.source] ?? p.source}${p.model ? ` · ${p.model}` : ''}${p.provider ? ` (${p.provider})` : ''}`,
      ),
      el('span', `调用 ${p.usage.calls} 次 · ${usageText} · 费用 ${costText}`),
      el(
        'span',
        `初稿 ${p.attempts.initial} · 修复 ${p.attempts.repairs}/${p.attempts.maxRepairs} · 模型 ${Math.round(p.timingsMs.model)} ms / 编译 ${Math.round(p.timingsMs.build)} ms / 验算 ${Math.round(p.timingsMs.verify)} ms`,
      ),
    )
    return box
  }

  function render() {
    if (!formOpen || !owner || owner !== ctx.current()) return
    root.replaceChildren()

    if (statusError) {
      const warn = el('p', statusError, 'cap-dev-warn')
      root.append(warn)
    } else if (serverStatus) {
      const apple = serverStatus.providers.find((p) => p.id === 'apple')
      const modeText =
        serverStatus.mode === 'real_model'
          ? apple?.available
            ? '当前后端：Apple 本机模型 (FoundationModels) · $0 本地推理不外传'
            : `Apple 本机模型不可用：${apple?.reason ?? '未知'}`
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

      const world = roomRegistry(readHabitat(owner.current)).snapshot()
      const targetWrap = el('label', '绑定原物件', 'cap-dev-field')
      const targetSel = el('select')
      targetSel.id = 'cap-dev-target'
      for (const e of world.entities) targetSel.add(new Option(`${e.labels.zh} (${e.id})`, e.id))
      targetSel.value = form.targetId
      targetSel.disabled = busy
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

      const draftBtn = button(
        busy ? '正在起草…' : '让本机模型起草正反例',
        () => void draftWithModel(),
        Sparkles,
      )
      draftBtn.id = 'cap-dev-draft'
      draftBtn.disabled = busy || ctx.portable || serverStatus?.mode !== 'real_model' || !serverStatus.available
      const draftRow = el('div', undefined, 'intent-actions')
      draftRow.append(draftBtn)
      if (preDraftForm) {
        const revertBtn = button('退回起草前', () => {
          if (!preDraftForm) return
          form = preDraftForm
          preDraftForm = undefined
          draftNotice = ''
          state = { phase: 'editing' }
          notify()
        })
        revertBtn.id = 'cap-dev-revert-draft'
        revertBtn.disabled = busy
        draftRow.append(revertBtn)
      }

      const field = (labelText: string, id: string, value: string, onChange: (v: string) => void, placeholder = '') => {
        const wrap = el('label', labelText, 'cap-dev-field')
        const input = el('input')
        input.id = id
        input.value = value
        input.placeholder = placeholder
        input.disabled = busy
        input.oninput = () => onChange(input.value)
        wrap.append(input)
        return wrap
      }

      const trigWrap = el('label', '触发方式', 'cap-dev-field')
      const trigSel = el('select')
      trigSel.id = 'cap-dev-trigger'
      trigSel.add(new Option('翻开书时重算 + 手动', 'book-open'))
      trigSel.add(new Option('仅手动计算', 'manual'))
      trigSel.value = form.trigger
      trigSel.disabled = busy
      trigSel.onchange = () => (form.trigger = trigSel.value as 'book-open' | 'manual')
      trigWrap.append(trigSel)

      const casesBox = el('div', undefined, 'cap-dev-cases')
      casesBox.append(el('strong', '公开正反例（核对无误后再授权）'))
      form.cases.forEach((row, idx) => {
        const card = el('div', undefined, 'cap-dev-case')
        card.dataset.caseIndex = String(idx)
        const nameIn = el('input')
        nameIn.value = row.name
        nameIn.placeholder = '样例说明'
        nameIn.disabled = busy
        nameIn.oninput = () => (row.name = nameIn.value)
        const vecIn = el('input')
        vecIn.value = row.input
        vecIn.placeholder = '整数数组，如 120, 30, 45'
        vecIn.setAttribute('aria-label', `样例 ${idx + 1} 输入数组`)
        vecIn.disabled = busy
        vecIn.oninput = () => (row.input = vecIn.value)
        const stSel = el('select')
        stSel.setAttribute('aria-label', `样例 ${idx + 1} 预期状态`)
        stSel.add(new Option('通过 (ok)', 'ok'))
        stSel.add(new Option('无解 (infeasible)', 'infeasible'))
        stSel.add(new Option('输入无效 (invalid_input)', 'invalid_input'))
        stSel.add(new Option('缺少数据 (missing_data)', 'missing_data'))
        stSel.value = row.expectedStatus
        stSel.disabled = busy
        const costIn = el('input')
        costIn.value = row.expectedCost
        costIn.placeholder = '预期整数结果'
        costIn.setAttribute('aria-label', `样例 ${idx + 1} 预期结果`)
        costIn.hidden = row.expectedStatus !== 'ok'
        costIn.disabled = busy
        costIn.oninput = () => (row.expectedCost = costIn.value)
        stSel.onchange = () => {
          row.expectedStatus = stSel.value as CaseRow['expectedStatus']
          costIn.hidden = row.expectedStatus !== 'ok'
        }
        const rm = button('删除', () => {
          form.cases.splice(idx, 1)
          render()
        })
        rm.disabled = busy || form.cases.length <= 2
        card.append(nameIn, vecIn, stSel, costIn, rm)
        casesBox.append(card)
      })
      const addBtns = el('div', undefined, 'intent-actions')
      const addOk = button('加正向例', () => {
        form.cases.push({ name: '正向例', input: '', expectedStatus: 'ok', expectedCost: '' })
        render()
      })
      const addFail = button('加反例', () => {
        form.cases.push({ name: '反例', input: '', expectedStatus: 'infeasible', expectedCost: '' })
        render()
      })
      addOk.id = 'cap-dev-add-ok'
      addFail.id = 'cap-dev-add-fail'
      addOk.disabled = addFail.disabled = busy
      addBtns.append(addOk, addFail)
      casesBox.append(addBtns)

      const start = button('授权后台开发', () => void startJob(), Check, 'primary')
      start.id = 'cap-dev-start'
      start.disabled = busy || ctx.portable || !serverStatus?.available

      root.append(
        targetWrap,
        promptWrap,
        draftRow,
        field('能力名称', 'cap-dev-title', form.titleZh, (v) => (form.titleZh = v), '例如：训练排程'),
        field('触发动词（逗号分隔）', 'cap-dev-verbs', form.verbs, (v) => (form.verbs = v), '安排训练, 训练'),
        field('输出指标名称', 'cap-dev-metric', form.metricZh, (v) => (form.metricZh = v), '例如：可安排项数'),
        field('输入数组格式说明', 'cap-dev-input-format', form.inputFormat, (v) => (form.inputFormat = v)),
        trigWrap,
        casesBox,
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
        el('p', `${def.summary} · Wasm ${ver.measuredLimits.wasmBytes} B · SHA-256 ${def.digest.slice(0, 12)}…`),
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
      btns.append(discard, adopt)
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
      owner = undefined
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
        gap:
          state.phase === 'failed'
            ? state.gap
            : state.phase === 'stale'
              ? state.reason
              : null,
      }
    },
    dispose() {
      clearPoll()
      draftAbort?.abort()
      verifyAbort?.abort()
      activeJobId = undefined
      root.remove()
    },
  }
}
