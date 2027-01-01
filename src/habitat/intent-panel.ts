import { Check, MessageSquareText, Redo2, Settings2, Undo2, X } from 'lucide'
import { readHabitat, type HabitatView } from '../composer/habitat'
import type { StudioSession } from '../composer/studio'
import { btn, button, byId, el, message } from '../studio/controls'
import type { WorldIR } from '../world-ir/ir'
import { isTakeover } from '../world-companion'
import { planIntent, type IntentPreview, type IntentResult } from '../world-planner/planner'
import { readback, type BoundStep, type Readback } from '../world-planner/executor'
import { PlannerMeter, type PlannerMode, type PlannerTelemetry } from '../world-planner/telemetry'
import { roomRegistry, type ModelSettings } from './home-runtime'
import type { HabitatStage } from './stage'
import { frameEntity } from './world-query-panel'
import { actionText, skillsPanel, triggerText } from './skills-panel'
import { capabilityDevPanel } from './capability-dev-panel'
import { plugins } from '../plugins/catalog'
import { computeDefinition } from '../world-capabilities/registry'
import { componentIntent } from './component-intent'
import { componentRegistry } from '../world-planner/components'

export type IntentContext = {
  current(): StudioSession
  stage(): HabitatStage | undefined
  refresh(): void
  source(): WorldIR | undefined
  useRoomTools?(request: string): void
  reviseDesign?(request: string, target: string): Promise<void>
  portable: boolean
}
type Configure = (
  existing: ModelSettings | undefined,
  update: (next?: ModelSettings) => void,
  disclosure: string,
  replay: (next: ModelSettings) => void,
) => void
type Outcome = {
  steps: BoundStep[]
  readback: Readback
  stance: string
  telemetry?: PlannerTelemetry
  removed?: string[]
  computations?: IntentPreview['computations']
}
type State =
  | { phase: 'idle' }
  | { phase: 'skills' }
  | { phase: 'planning'; controller: AbortController }
  | { phase: 'preview'; result: IntentPreview }
  | { phase: 'failed'; result: Exclude<IntentResult, IntentPreview> }
  | { phase: 'applied' | 'undone' | 'redone'; result: Outcome }

const places: Record<string, string> = {
  entry: '入口',
  desk: '书桌前',
  shelf: '矮柜前',
  window: '窗边',
  chair: '椅子旁',
  seated: '座位上',
  player: '唱机旁',
  console: '游戏机前',
  plant: '绿植旁',
}
const sourceNames = { local: '个人库', public: '公共库', simready: 'SimReady 本机缓存' }
const reasonNames = {
  unreachable: '距离太远',
  not_found: '没有找到',
  ambiguous: '需要确认',
  missing_capability: '缺少能力',
  precondition_failed: '未能执行',
}
const on = (e: Readback[number]) => e.relations.find((r) => r.kind === 'on')?.targetId
function details(e: Readback[number], label: (id: string) => string) {
  const values: string[] = []
  const surface = on(e)
  if (surface) values.push(label(surface) + '上')
  const state = e.state
  if ('on' in state) values.push(state.on ? '已亮起' : '已熄灭')
  if ('open' in state) values.push(state.open ? '已翻开' : '已合上')
  if ('playing' in state) values.push(state.playing ? '播放中' : '已停止')
  if ('filled' in state) values.push(state.filled ? '已装满' : '空杯')
  if ('occupied' in state) values.push(state.occupied ? '已占用' : '空闲')
  if (e.capabilities.includes('lamp_remote')) values.push('可遥控桌灯')
  return values.join('，') || '位于 ' + e.position.join(' / ') + ' 米'
}

export function intentPanel(
  ctx: IntentContext,
  reframe: () => void,
  configure: Configure,
  takeOver: () => boolean,
  running: () => boolean,
) {
  const room = byId('room')
  const panel = el('section')
  panel.id = 'intent-panel'
  let companion = '搭档'
  const dialogue = () => '和' + companion + '说话'
  panel.setAttribute('aria-label', dialogue())
  panel.hidden = true
  room.append(panel)
  const launcher = button('对话', open, MessageSquareText)
  launcher.id = 'intent-open'
  launcher.hidden = true
  launcher.setAttribute('aria-controls', panel.id)
  launcher.setAttribute('aria-expanded', 'false')
  btn('world-query-open').before(launcher)
  const heading = el('div', undefined, 'intent-row')
  const dismiss = button('', () => close(true), X)
  dismiss.id = 'intent-close'
  dismiss.setAttribute('aria-label', '关闭对话框')
  const title = el('h2', dialogue())
  const manage = button('技能与规则', showLibrary)
  manage.id = 'skills-open'
  const back = button('返回对话', reset)
  back.id = 'skills-back'
  heading.append(title, manage, back, dismiss)
  const library = skillsPanel(ctx, showLibrary)
  const updateLauncher = (badge?: string) => {
    const caption = panel.hasAttribute('data-component') ? '对话' : dialogue()
    launcher.replaceChildren(
      launcher.firstChild!,
      document.createTextNode(badge ? caption + ' · ' + badge : caption),
    )
  }
  const capabilityDev = capabilityDevPanel(
    ctx,
    () => {
      if (owner === ctx.current()) draw()
    },
    updateLauncher,
    async (pkg, target) => {
      capabilityDev.hide()
      await components.previewGenerated(pkg, target)
    },
  )
  const prompt = el('textarea')
  prompt.id = 'intent-prompt'
  prompt.rows = 2
  prompt.maxLength = 500
  prompt.autocomplete = 'off'
  prompt.placeholder = '比如，把茶杯挪到窗边矮柜，或用桌上的书帮我算点东西'
  const promptLabel = el('label', '想让搭档帮你做什么？')
  promptLabel.htmlFor = prompt.id
  const mode = el('div', undefined, 'intent-row')
  const credit = el('span')
  type Channel = Exclude<PlannerMode, { source: 'replay'; plan: unknown }>
  let channel: Channel = { source: 'offline_rule' }
  function select(next: Channel) {
    channel = next
    state = { phase: 'idle' }
    draw()
  }
  const settings = button(
    '设置',
    () =>
      configure(
        channel.source === 'real_model'
          ? channel.settings
          : channel.source === 'replay'
            ? channel.loopback
            : undefined,
        (settings) =>
          select(settings ? { source: 'real_model', settings } : { source: 'offline_rule' }),
        '预览时向选定服务发送指令、匹配物件、能力与资产索引。本机回放仅用于 HTTP 模拟服务，不发送密钥，模拟用量单列。',
        (loopback) => select({ source: 'replay', loopback }),
      ),
    Settings2,
  )
  settings.id = 'intent-settings'
  mode.append(credit, settings)
  const plan = button('预览计划', () => submit(), undefined, 'primary')
  plan.id = 'intent-plan'
  const accept = button('采纳', adopt, Check, 'primary')
  accept.id = 'intent-accept'
  const cancel = button('取消', reset)
  cancel.id = 'intent-cancel'
  const actions = el('div', undefined, 'intent-actions')
  actions.append(cancel, plan, accept)
  const output = el('div')
  output.id = 'intent-result'
  output.setAttribute('role', 'status')
  prompt.setAttribute('aria-describedby', output.id)
  const meter = el('div', undefined, 'intent-meter')
  const history = el('div', undefined, 'intent-history')
  const undo = button('撤销', () => stepHistory('undo'), Undo2)
  const redo = button('重做', () => stepHistory('redo'), Redo2)
  undo.id = 'intent-undo'
  redo.id = 'intent-redo'
  history.append(undo, redo)
  const input = el('div', undefined, 'intent-field')
  input.append(promptLabel, prompt)
  panel.append(heading, input, mode, output, actions, meter, library.panel, capabilityDev.root, history)
  const components = componentIntent(ctx, (target, request) => {
    capabilityDev.open(request, target.owner, true, target)
  })
  const originalPlaceholder = prompt.placeholder

  let owner: StudioSession | undefined
  let state: State = { phase: 'idle' }
  let revision = 0
  const usage = { calls: 0, input: 0, output: 0, unknown: 0 }
  const busy = () => components.busy() || state.phase === 'planning' || state.phase === 'preview'
  function open() {
    if (launcher.disabled || launcher.hidden) return
    if (!byId('inspector').hidden) btn('hide').click()
    owner = ctx.current()
    revision = owner.revision
    room.dataset.planning = ''
    panel.hidden = false
    launcher.setAttribute('aria-expanded', 'true')
    if (components.enabled()) components.open()
    else if (capabilityDev.badge() !== undefined) capabilityDev.open()
    draw()
    prompt.focus({ preventScroll: true })
  }
  function showLibrary() {
    if (!owner || busy()) return
    state = { phase: 'skills' }
    revision = owner.revision
    ctx.refresh()
    panel.scrollTop = 0
    back.focus({ preventScroll: true })
  }
  function discard() {
    components.discard()
    if (state.phase === 'planning') state.controller.abort()
    if (state.phase === 'preview') state.result.cancel()
    state = { phase: 'idle' }
  }
  function close(restore: boolean) {
    if (!owner) return
    const pending = busy()
    discard()
    capabilityDev.hide()
    owner = undefined
    panel.hidden = true
    prompt.value = ''
    delete room.dataset.planning
    launcher.setAttribute('aria-expanded', 'false')
    if (restore) {
      if (pending) ctx.refresh()
      if (!components.enabled()) reframe()
      launcher.focus({ preventScroll: true })
    }
  }
  function reset() {
    capabilityDev.hide()
    discard()
    ctx.refresh()
    prompt.focus()
  }
  function focus(rows: Readback, preferred?: string) {
    const target = rows.find((e) => e.id === preferred) ?? rows[0]
    const stage = ctx.stage()
    if (stage && target) frameEntity(stage, target)
  }
  async function submit(choice?: string) {
    if (components.enabled()) return components.submit()
    const source = ctx.source()
    if (!owner || !source || owner !== ctx.current() || busy()) return
    // Takeover is local even if a model is selected. No plan, grant or history entry.
    if (isTakeover(prompt.value)) {
      takeOver()
      close(true)
      return
    }
    const controller = new AbortController()
    state = { phase: 'planning', controller }
    const pending = planIntent(owner, source, prompt.value, {
      mode: channel,
      signal: controller.signal,
      choice,
    })
    ctx.refresh()
    const result = await pending
    const t = result.telemetry
    usage.calls += t.calls
    if (t.inputTokens === null || t.outputTokens === null) usage.unknown += t.calls
    else {
      usage.input += t.inputTokens
      usage.output += t.outputTokens
    }
    if (controller.signal.aborted || owner !== ctx.current()) return
    state = result.status === 'ok' ? { phase: 'preview', result } : { phase: 'failed', result }
    ctx.refresh()
    if (result.status === 'ok') {
      focus(result.before, result.steps[0].target)
      accept.focus({ preventScroll: true })
    } else if (result.status === 'ambiguous') reframe()
  }
  function adopt() {
    if (components.enabled()) return components.adopt()
    if (state.phase !== 'preview' || owner !== ctx.current()) return
    const review = state.result
    let committed: ReturnType<IntentPreview['accept']>
    try {
      committed = review.accept()
    } catch (error) {
      review.cancel()
      state = {
        phase: 'failed',
        result: {
          status: 'precondition_failed',
          steps: [],
          approach: undefined,
          targetId: undefined,
          choices: undefined,
          reason: message(error),
          telemetry: { ...review.telemetry, failures: 1 },
        },
      }
      return ctx.refresh()
    }
    const { steps, readback, stance, telemetry, computations } = committed
    revision = owner.revision
    if (review.trigger) {
      state = { phase: 'idle' }
      return showLibrary()
    }
    state = { phase: 'applied', result: { steps, readback, stance, telemetry, computations } }
    ctx.refresh()
    const changedLight = readback.find(
      (e) => 'on' in e.state && review.before.some((b) => b.id === e.id && b.state.on !== e.state.on),
    )
    focus(readback, changedLight?.id ?? steps.at(-1)?.target)
  }
  function stepHistory(direction: 'undo' | 'redo') {
    if (!owner || busy() || owner !== ctx.current()) return
    if (components.enabled()) return btn(direction).click()
    const meter = new PlannerMeter({ source: 'replay' })
    const before = roomRegistry(readHabitat(owner.current)).snapshot()
    const previous = owner.revision
    btn(direction).click()
    if (previous === owner.revision) return
    revision = owner.revision
    if (state.phase === 'skills') return draw()
    const world = roomRegistry(readHabitat(owner.current)).snapshot()
    const changed = world.entities.filter((e) => {
      const prior = before.entities.find((item) => item.id === e.id)
      return (
        !prior ||
        JSON.stringify([e.state, e.position, e.capabilities]) !==
          JSON.stringify([prior.state, prior.position, prior.capabilities])
      )
    })
    const rows = readback(
      world,
      changed.map((e) => e.id),
    )
    const removed = before.entities
      .filter((e) => !world.entities.some((item) => item.id === e.id))
      .map((e) => e.labels.zh)
    state = {
      phase: direction === 'undo' ? 'undone' : 'redone',
      result: { steps: [], readback: rows, stance: world.actor.at, removed, telemetry: meter.finish() },
    }
    draw()
    focus(rows)
  }
  function draw() {
    if (!owner) return
    if (components.enabled()) {
      const managing = state.phase === 'skills'
      const developing = capabilityDev.isOpen()
      title.textContent = developing
        ? '开发新能力'
        : managing
          ? '技能与规则'
          : panel.getAttribute('aria-label')
      promptLabel.textContent = components.model()
        ? '想改哪些尺寸或搭建进度？'
        : '希望物件如何响应现场变化？'
      manage.hidden = busy() || managing || developing
      back.hidden = !managing && !developing
      library.panel.hidden = !managing || developing
      capabilityDev.root.hidden = !developing
      mode.hidden = true
      for (const area of [input, output, actions, meter, byId('intent-observations')])
        area.hidden = managing || developing
      if (developing) return
      if (managing) {
        undo.disabled = !owner.canUndo
        redo.disabled = !owner.canRedo
        const { registry } = componentRegistry(
          readHabitat(owner.current).spec,
          ctx.stage()?.outdoor()?.minutes ?? 0,
        )
        const world = registry.snapshot()
        return library.draw(
          registry,
          (id) => world.entities.find((e) => e.id === id)?.labels.zh ?? id,
          components.authorized,
        )
      }
      components.draw()
      const assembly = components.editable()
      if (assembly && !components.busy() && ctx.reviseDesign && ctx.source()) {
        const edit = button('用这句话改结构或材质', () => {
          const text = prompt.value
          close(false)
          return ctx.reviseDesign?.(text, assembly)
        })
        edit.id = 'intent-revise-design'
        output.prepend(edit)
        if (ctx.useRoomTools) {
          const tools = button('交给房间应用', () => {
            const request = prompt.value.trim()
            close(false)
            ctx.useRoomTools!(request)
          })
          tools.id = 'intent-room-apps'
          output.append(tools)
        }
      }
      const develop = button('开发新能力', () =>
        capabilityDev.open(prompt.value, components.model()?.id, true),
      )
      develop.id = 'component-cap-dev-open'
      develop.hidden = components.busy()
      output.append(develop)
      return
    }
    promptLabel.textContent = '想让' + companion + '帮你做什么？'
    prompt.placeholder = originalPlaceholder
    const registry = roomRegistry(readHabitat(owner.current))
    const world = registry.snapshot()
    const label = (id: string) => world.entities.find((e) => e.id === id)?.labels.zh ?? id
    const managing = state.phase === 'skills'
    const developing = capabilityDev.isOpen()
    title.textContent = developing ? '开发新能力' : managing ? '技能与规则' : dialogue()
    manage.hidden = busy() || managing || developing
    back.hidden = !managing && !developing
    for (const area of [input, mode, output, actions, meter]) area.hidden = managing || developing
    library.panel.hidden = !managing || developing
    capabilityDev.root.hidden = !developing
    const reviewing = state.phase === 'preview'
    const waiting = state.phase === 'planning'
    prompt.readOnly = busy()
    prompt.setAttribute('aria-invalid', String(state.phase === 'failed'))
    credit.textContent =
      channel.source === 'real_model'
        ? 'OpenAI 兼容模型 ' + channel.settings.model
        : channel.source === 'replay'
          ? '本机模拟回放 · 0 token'
          : '本地离线解析器 · 0 token'
    settings.hidden = busy() || ctx.portable || !plugins.models.get('openai-compat')
    undo.disabled = busy() || !owner.canUndo
    redo.disabled = busy() || !owner.canRedo
    plan.hidden = reviewing
    plan.textContent = waiting ? '正在规划…' : isTakeover(prompt.value) ? '暂停整理' : '预览计划'
    plan.disabled = waiting
    accept.hidden = !reviewing
    accept.lastChild!.textContent =
      state.phase === 'preview' && state.result.trigger ? '存为事件规则' : '采纳'
    cancel.hidden = !busy()
    panel.dataset.phase = state.phase
    panel.querySelector('.skill-editor')?.remove()
    output.replaceChildren()
    meter.replaceChildren()
    if (developing) return
    if (state.phase === 'skills') return library.draw(registry, label)
    if (state.phase === 'idle') {
      output.append(el('h3', '试着说'))
      if (running())
        output.append(
          button('等一下，先别收', () => {
            takeOver()
            close(true)
          }),
        )
      for (const text of [
        '以后晚上我翻开书，就用这只杯子把灯点亮',
        '看看桌上的杯子',
        '走近休闲椅，然后坐下',
        '让书本当桌灯遥控器',
        '天黑时用茶杯把桌灯关掉',
      ]) {
        output.append(
          button(text, () => {
            prompt.value = text
            plan.textContent = '预览计划'
            prompt.focus()
          }),
        )
      }
      const createNew = button('开发一个新能力', () => {
        capabilityDev.open(prompt.value, undefined, true)
      })
      createNew.id = 'cap-dev-new'
      output.append(createNew)
    } else if (state.phase === 'planning') {
      output.append(el('p', '正在查询现场与可用能力…'))
    } else if (state.phase === 'failed') {
      const { status, reason, candidates, approach, choices } = state.result
      output.append(el('h3', reasonNames[status]), el('p', reason))
      if (status === 'missing_capability') {
        const developBtn = button(
          '让' + readHabitat(owner.current).spec.character.name + '在后台开发这个新功能',
          () => {
            capabilityDev.open(
              prompt.value,
              state.phase === 'failed' ? state.result.targetId : undefined,
              true,
            )
          },
          undefined,
          'primary',
        )
        developBtn.id = 'cap-dev-open'
        output.append(developBtn)
      }
      for (const id of candidates ?? []) {
        output.append(button('预览 ' + label(id) + '　' + id, () => submit(id)))
      }
      for (const asset of choices ?? [])
        output.append(button('预览 ' + asset.title + '　' + asset.uri, () => submit(asset.uri)))
      if (approach)
        output.append(
          button('先走近' + label(approach), () => {
            prompt.value = '走近 ' + approach + '，然后' + prompt.value
            prompt.focus()
          }),
        )
    } else {
      const result = state.result
      output.append(
        el(
          'h3',
          {
            preview: '待采纳的计划',
            applied: '现场回读',
            undone: '已撤销',
            redone: '已重做',
          }[state.phase],
        ),
      )
      if (state.phase === 'preview') {
        const { before, readback, trigger } = state.result
        if (trigger) {
          output.querySelector('h3')!.textContent = triggerText(trigger, label) + '执行'
          if ('executor' in trigger && trigger.executor === 'aiCompanion')
            output.append(
              el('p', '伴侣会重新找原物件。物件不在、够不到或能力已撤销时，停下并说明原因。'),
            )
          const installs = result.steps.some((s) => s.op === 'attach_capability')
          output.append(
            el(
              'p',
              installs ? '保存时先添加能力，触发时再执行动作。' : '保存后等待触发，房间暂时保持原样。',
            ),
          )
        }
        // A deferred grant happens at installation, even if the planner encountered
        // the capability between two future actions. Show the actual execution order.
        const steps = trigger
          ? result.steps.toSorted(
              (a, b) => Number(b.op === 'attach_capability') - Number(a.op === 'attach_capability'),
            )
          : result.steps
        for (const step of steps) {
          const row = el('div', undefined, 'intent-change')
          const prior = before.find((e) => e.id === step.target)
          const after = readback.find((e) => e.id === step.target)!
          const name = after.labels.zh
          let effect = ''
          if (step.op === 'query') effect = '查看' + name + '，保留当前状态'
          if (step.op === 'assemble_asset') effect = '从' + sourceNames[step.source!] + '装入' + name
          if (step.op === 'attach_capability')
            effect = name + '新增「' + (registry.get(step.capability)?.title ?? step.capability) + '」'
          if (step.op === 'act') {
            effect = actionText(name, step.action, step.params, registry, label)
            if (prior && on(prior) !== on(after))
              effect = name + '从' + label(on(prior)!) + '移到' + label(on(after)!)
          }
          const code =
            step.op === 'assemble_asset'
              ? step.asset
              : step.op === 'act'
                ? step.action
                : step.op === 'attach_capability'
                  ? step.capability
                  : 'query'
          const when = trigger ? (step.op === 'attach_capability' ? '保存时　' : '触发时　') : ''
          row.append(el('strong', when + effect), el('span', step.target + ' / ' + code))
          output.append(row)
        }
      }
      if ('removed' in result && result.removed?.length)
        output.append(el('strong', '已移除' + result.removed.join('、')))
      for (const computation of result.computations ?? []) {
        const statuses: Record<string, string> = {
          infeasible: '无解',
          invalid_input: '输入无效',
          missing_data: '缺少数据',
          timeout: '计算超时',
        }
        const row = el(
          'p',
          computation.title +
            '　' +
            (computation.status === 'ok'
              ? computation.metric + ' ' + computation.cost
              : (statuses[computation.status] ?? computation.status)),
        )
        row.dataset.computeStatus = computation.status
        output.append(row)
      }
      const targets = new Set(result.steps.map((s) => s.target))
      for (const e of result.readback) {
        if (result.steps.length && !targets.has(e.id) && !('on' in e.state)) continue
        const line = el('div', undefined, 'intent-fact')
        line.append(el('strong', e.labels.zh + '　' + details(e, label)), el('span', e.id))
        output.append(line)
      }
      if (
        (state.phase === 'preview' || state.phase === 'applied') &&
        result.steps.length > 0 &&
        result.steps.every((s) => s.op === 'query')
      ) {
        const escapeToDev = button('这不是我要的 · 让林岚为它开发新能力', () => {
          capabilityDev.open(prompt.value, result.steps[0]?.target, true)
        })
        escapeToDev.id = 'cap-dev-from-query'
        output.append(escapeToDev)
      }
      output.append(
        el(
          'p',
          (state.phase === 'preview' && !state.result.trigger ? '预计站位　' : '当前站位　') +
            (places[result.stance] ?? result.stance),
        ),
      )
    }
    if (
      state.phase === 'applied' &&
      state.result.steps.some((s) => s.op === 'act' || s.op === 'query') &&
      !state.result.steps.some(
        (s) =>
          s.op === 'assemble_asset' || (s.op === 'act' && computeDefinition(registry.get(s.action))),
      )
    ) {
      actions.after(library.editor(state.result.steps, registry))
    }
    const t = 'result' in state && state.result.telemetry
    if (t && (state.phase === 'undone' || state.phase === 'redone')) {
      meter.append(el('span', '本地历史回放 · 0 token　' + t.elapsedMs.toFixed(1) + ' ms'))
    } else if (t) {
      const usage =
        t.inputTokens === null
          ? '用量未报告'
          : '输入 ' + t.inputTokens + ' / 输出 ' + t.outputTokens + ' token'
      meter.append(
        el('span', '局部 ' + t.sliceBytes + ' B　完整蓝图 ' + t.fullWorldIRBytes + ' B'),
        el('span', usage + '　' + t.calls + ' 次调用'),
        el('span', '规划 ' + t.elapsedMs.toFixed(1) + ' ms　失败 ' + t.failures + ' 次'),
      )
      if (t.source === 'replay') {
        const mock = t.simulatedUsage
        meter.append(
          el(
            'span',
            '回环请求 ' +
              t.requests +
              ' 次' +
              (mock ? '，模拟用量 ' + mock.input + ' / ' + mock.output : '，未报告模拟用量'),
          ),
        )
      }
    }
  }
  prompt.oninput = () => {
    if (components.enabled()) {
      if (!busy()) {
        components.discard()
        components.draw()
      }
      return
    }
    if (!busy()) plan.textContent = isTakeover(prompt.value) ? '暂停整理' : '预览计划'
    if (!busy() && state.phase !== 'idle') {
      state = { phase: 'idle' }
      draw()
    }
  }
  prompt.onkeydown = (event) => {
    if (!event.isComposing && event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (!busy()) void submit()
    }
  }
  const escape = (e: KeyboardEvent) => {
    if (owner && e.key === 'Escape' && !e.isComposing && !document.querySelector('dialog[open]')) {
      if (busy()) reset()
      else close(true)
    }
  }
  document.addEventListener('keydown', escape)
  return {
    clockChanged: components.changed,
    render(view: HabitatView | undefined, ready: boolean, other?: HabitatView) {
      const wasComponent = components.enabled()
      const registered = components.sync(other)
      if (wasComponent !== registered) {
        close(false)
        if (registered) byId('atelier').querySelector('.atelier-bar')!.append(launcher)
        else btn('world-query-open').before(launcher)
        panel.toggleAttribute('data-component', registered)
      }
      const name = (view ?? other)?.spec.character.name
      if (name && (companion !== name || wasComponent !== registered)) {
        companion = name
        panel.setAttribute('aria-label', dialogue())
        updateLauncher(registered ? undefined : capabilityDev.badge())
      }
      launcher.hidden = !view && !registered
      launcher.disabled = !ready || !ctx.stage()
      if ((!view && !registered) || owner !== ctx.current()) {
        if (!view) capabilityDev.clearForSessionChange()
        return close(false)
      }
      if ((!ready && !busy()) || !byId('inspector').hidden || room.hasAttribute('data-fitting'))
        return close(true)
      if (owner.revision !== revision && !registered) {
        if (state.phase !== 'skills') discard()
        revision = owner.revision
      }
      draw()
    },
    opened: () => !!owner,
    close,
    bill: () => ({ ...usage }),
    diagnostics() {
      if (!owner) return { capabilityDev: capabilityDev.diagnostics() }
      if (!('result' in state))
        return { phase: state.phase, capabilityDev: capabilityDev.diagnostics() }
      const { steps, telemetry } = state.result
      return {
        phase: state.phase,
        steps,
        ...(state.phase === 'preview' && { trigger: state.result.trigger }),
        telemetry,
        capabilityDev: capabilityDev.diagnostics(),
        ...(state.phase === 'failed'
          ? {
              status: state.result.status,
              reason: state.result.reason,
              candidates: state.result.candidates,
            }
          : { status: 'ok', readback: state.result.readback, stance: state.result.stance }),
      }
    },
    dispose() {
      close(false)
      capabilityDev.dispose()
      channel = { source: 'offline_rule' }
      document.removeEventListener('keydown', escape)
      panel.remove()
      launcher.remove()
    },
  }
}
