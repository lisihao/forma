import { homeConfig } from '../../plugins/world-co-built-home/config'
import type { HabitatView } from '../composer/habitat'
import type { StudioSession } from '../composer/studio'
import { plugins } from '../plugins/catalog'
import { frameEntity } from './world-query-panel'
import type { HabitatStage } from './stage'
import { roomRegistry } from './home-room'
import { btn, button, byId, el, feedback, message } from '../studio/controls'
import {
  capabilityIds,
  capabilitiesFor,
  capability,
  cancelComputations,
  compatibleTargets,
  definition as builtinDefinition,
  installCapability,
  installCapabilityPackage,
  listenForBook,
  removeCapability,
  runCapability,
  verifyCapabilityPackage,
  type CapabilityDefinition,
  type CapabilityId,
  type CapabilityPackage,
  type ComputeResult,
  type InstanceState,
} from '../world-capabilities'

const errors = {
  infeasible: '无解，请调整输入条件。',
  invalid_input: '输入无效，请核对整数和范围。',
  missing_data: '缺少数据，请补全各行。',
  timeout: '计算超时，已停止。可缩小数据再试。',
}
function describe(def: CapabilityDefinition, result: ComputeResult) {
  return result.status === 'ok'
    ? def.io.metricLabel.zh + ' ' + result.data.values[0]
    : errors[result.status]
}

// Reuse the query drawer's focus, close button, camera and mobile split view.
export function capabilitiesPanel(
  current: () => StudioSession,
  refresh: () => void,
  stage: () => HabitatStage | undefined,
) {
  const drawer = byId('world-query-panel')
  const heading = drawer.querySelector('h2')!
  const originalTitle = heading.textContent
  function focusTarget(id?: string) {
    if (!id) return
    const camera = stage()
    const entity = roomRegistry(shown)
      .snapshot()
      .entities.find((e) => e.id === id)
    if (camera && entity) frameEntity(camera, entity)
  }
  const panel = el('section')
  panel.id = 'capabilities-panel'
  panel.setAttribute('aria-label', '本地计算')
  panel.hidden = true
  drawer.append(panel)
  const toggle = button('本地计算', () => {
    if (!panel.hidden) {
      hide()
      focusTarget(drawer.querySelector<HTMLElement>('.wq-detail')?.dataset.selected)
      return
    }
    heading.textContent = '本地计算'
    focusTarget('desk_book')
    panel.hidden = false
    toggle.textContent = '返回查询'
    toggle.setAttribute('aria-expanded', 'true')
    draw()
    drawer.scrollTop = 0
  })
  toggle.id = 'capabilities-open'
  toggle.setAttribute('aria-controls', panel.id)
  toggle.setAttribute('aria-expanded', 'false')
  btn('world-query-close').before(toggle)
  function hide() {
    if (panel.hidden) return
    cancelImport()
    heading.textContent = originalTitle
    panel.hidden = true
    toggle.textContent = '本地计算'
    toggle.setAttribute('aria-expanded', 'false')
    panel.replaceChildren()
  }
  btn('world-query-close').addEventListener('click', hide)
  btn('world-query-open').addEventListener('click', hide)
  let owner: StudioSession | undefined
  let unlisten: (() => void) | undefined
  let shown: HabitatView
  type ImportState =
    | { phase: 'idle' }
    | { phase: 'reading' | 'verifying' | 'installing'; controller: AbortController }
    | { phase: 'ready'; pkg: CapabilityPackage; targetId: string }
    | { phase: 'error'; text: string }
  let importing: ImportState = { phase: 'idle' }

  function cancelImport() {
    if ('controller' in importing) importing.controller.abort()
    importing = { phase: 'idle' }
  }

  async function readPackage(file: File, session: StudioSession) {
    cancelImport()
    const controller = new AbortController()
    importing = { phase: 'reading', controller }
    draw()
    const active = () =>
      !controller.signal.aborted && owner === session && current() === session && !panel.hidden
    try {
      const raw: unknown = JSON.parse(await file.text())
      if (!active()) return
      importing = { phase: 'verifying', controller }
      draw()
      const pkg = await verifyCapabilityPackage(raw, controller.signal)
      if (!active()) return
      const targets = compatibleTargets(shown, pkg.definition)
      importing = { phase: 'ready', pkg, targetId: targets[0]?.id ?? '' }
    } catch (error) {
      if (!active()) return
      importing = { phase: 'error', text: message(error) }
    }
    draw()
  }

  function importForm() {
    const section = el('section', undefined, 'compute-import')
    section.append(el('h3', '导入能力包'))
    const fileLabel = el('label')
    const file = el('input')
    file.id = 'capability-file'
    file.type = 'file'
    file.setAttribute('aria-label', '选择 JSON 能力包')
    file.accept = '.json,application/json'
    file.setAttribute('aria-describedby', 'capability-verification')
    file.onchange = () => {
      const selected = file.files?.[0]
      if (selected) void readPackage(selected, current())
    }
    fileLabel.hidden = importing.phase !== 'idle' && importing.phase !== 'error'
    fileLabel.append(file)
    const status = el('p')
    status.id = 'capability-verification'
    status.setAttribute('role', 'status')
    section.append(fileLabel, status)
    if (importing.phase === 'idle') status.textContent = '选择 JSON 文件，在本机复验后绑定物件。'
    if (importing.phase === 'reading') status.textContent = '正在读取能力包…'
    if (importing.phase === 'verifying') status.textContent = '正在隔离计算环境中复验程序和算例…'
    if (importing.phase === 'installing') status.textContent = '正在检查绑定并安装…'
    if (importing.phase === 'error') status.textContent = '复验或安装失败。' + importing.text
    if (importing.phase === 'ready') {
      const { pkg, targetId } = importing
      const targets = compatibleTargets(shown, pkg.definition)
      status.textContent = '宿主复验通过。' + pkg.definition.title.zh + ' ' + pkg.definition.version
      const trigger = {
        manual: '手动计算',
        'book-open': '翻开书时重算',
        'entity-state-changed': '物件状态变化时重算',
      }[pkg.definition.triggers[0]]
      section.append(
        el('p', pkg.definition.summary),
        el('p', trigger + '，只显示摘要。已核对 ' + pkg.verification.cases.length + ' 个算例。'),
        el('p', '分享时携带程序和公开算例。本地输入留在本机。'),
      )
      const targetLabel = el('label', '绑定到')
      const target = el('select')
      target.id = 'capability-target'
      target.setAttribute('aria-label', '选择兼容物件')
      for (const entity of targets)
        target.add(new Option(entity.labels.zh + ' / ' + entity.id, entity.id))
      target.value = targets.some((e) => e.id === targetId) ? targetId : (targets[0]?.id ?? '')
      if (!targets.length) target.add(new Option('没有兼容的物件', ''))
      target.onchange = () => {
        if (importing.phase === 'ready') importing.targetId = target.value
      }
      targetLabel.append(target)
      const install = button(
        '安装并绑定',
        async () => {
          const session = current()
          if (importing.phase !== 'ready' || !target.value) return
          const selected = importing.pkg
          const controller = new AbortController()
          importing = { phase: 'installing', controller }
          draw()
          try {
            await installCapabilityPackage(session, selected, target.value, controller.signal)
            if (controller.signal.aborted || current() !== session || owner !== session) return
            importing = { phase: 'idle' }
            refresh()
          } catch (error) {
            if (controller.signal.aborted || current() !== session || owner !== session) return
            importing = { phase: 'error', text: message(error) }
            draw()
          }
        },
        undefined,
        'primary',
      )
      install.id = 'capability-install'
      const duplicate = homeConfig(shown.spec)?.capabilities?.items.some(
        (item) => item.definition.id === pkg.definition.id,
      )
      install.disabled = !!duplicate || !targets.length || !plugins.compute.get('wasm-local')
      if (duplicate) section.append(el('p', '此能力已安装。若要更换绑定，请先卸载。'))
      section.append(targetLabel, install)
    }
    if (importing.phase !== 'idle') {
      const cancel = button('取消导入', () => {
        cancelImport()
        draw()
      })
      cancel.id = 'capability-import-cancel'
      section.append(cancel)
    }
    return section
  }

  function row(id: CapabilityId, live: ReturnType<typeof capability>) {
    const item = el('article')
    item.dataset.capability = id
    const head = el('div', undefined, 'compute-heading')
    const def = live?.item.definition ?? builtinDefinition(id)
    const title = def.title.zh
    const schedule = id === 'scheduler-wasm'
    const session = current()
    const action = button(live ? '卸载' : '安装', () => {
      if (session !== current()) return
      if (live) removeCapability(session, id)
      else installCapability(session, id)
      refresh()
    })
    action.setAttribute('aria-label', action.textContent + title)
    action.dataset.op = live ? 'remove' : 'install'
    action.disabled = !live && !plugins.compute.get('wasm-local')
    head.append(el('h3', title))
    if (live) head.append(el('span', live.targetLabel, 'compute-target'))
    head.append(action)
    item.append(head)
    const hint = def.summary
    if (!live || live.reason) {
      item.append(el('p', live?.reason ?? (action.disabled ? '请先启用本地计算插件。' : hint)))
      return item
    }

    const { definition } = live.item
    const { parameters: saved, lastResult } = live.instanceState
    const line = el('div', undefined, 'compute-line')
    const select = el('select')
    select.setAttribute('aria-label', title + '数据集')
    for (const sample of definition.samples)
      select.add(new Option(sample.label, sample.key === 'local' ? '#sample-local' : sample.key))
    select.add(new Option('本地数据', 'local'))
    select.value = saved.dataset === 'local' && !('rows' in saved) ? '#sample-local' : saved.dataset
    const local = el(
      'label',
      schedule
        ? '任务数、时段数、卡数，接每项的最早时段、时长、卡数、权重。时段从 0 开始。'
        : id === 'shelf-fit-wasm'
          ? '书本数、格数、预留位掩码，接每本的原位置和权重。位置从 0 开始。'
          : definition.io.inputFormat,
    )
    const input = el('textarea')
    input.setAttribute('aria-label', title + '本地整数数组')
    input.placeholder = JSON.stringify(definition.samples[0].values)
    input.spellcheck = false
    input.maxLength = 4096
    input.rows = 2
    if ('rows' in saved && saved.rows) input.value = JSON.stringify(saved.rows)
    local.append(input)
    local.hidden = !('rows' in saved)
    const output = el('output')
    output.id = id + '-result'
    output.setAttribute('aria-live', 'polite')
    input.setAttribute('aria-describedby', output.id)
    function display(status: string, text: string, cost?: number) {
      input.setAttribute(
        'aria-invalid',
        String(status === 'invalid_input' || status === 'missing_data'),
      )
      output.dataset.status = status
      output.textContent = text
      if (cost === undefined) delete output.dataset.cost
      else output.dataset.cost = String(cost)
    }
    function restored(result: InstanceState['lastResult']) {
      if (!result) return display('idle', hint)
      if (result.status !== 'ok') return display(result.status, errors[result.status])
      display('ok', '上次' + definition.io.metricLabel.zh + ' ' + result.cost, result.cost)
    }
    restored(lastResult)
    const reset = () => {
      local.hidden = select.value !== 'local'
      display('idle', '数据已更改，计算后在本机保存。')
    }
    select.onchange = input.oninput = reset
    const run = button(
      '计算',
      async () => {
        if (session !== current()) return
        let rows: unknown = null
        if (select.value === 'local' && input.value.trim()) {
          try {
            rows = JSON.parse(input.value)
          } catch {
            rows = undefined
          }
        }
        const choice =
          select.value === 'local'
            ? { dataset: 'local', rows }
            : { dataset: select.value === '#sample-local' ? 'local' : select.value }
        focusTarget(live.item.binding.targetId)
        run.disabled = select.disabled = input.disabled = true
        display('running', '正在本机计算…')
        try {
          const result = await runCapability(session, id, choice)
          if (session !== current()) return
          refresh()
          const latest = panel.querySelector<HTMLOutputElement>('[data-capability="' + id + '"] output')
          if (latest && result.status === 'ok') {
            latest.textContent = describe(definition, result)
            if (capabilityIds.includes(id)) {
              const starts = result.data.values.filter((_, i) => i % 3 === 1)
              latest.textContent +=
                '　' +
                (schedule ? '起始时段 ' : '格位 ') +
                starts.map((x) => x + 1).join('、') +
                '（从 1 计）'
            }
          }
        } catch (error) {
          if (output.isConnected) display('refused', message(error))
        } finally {
          run.disabled = select.disabled = input.disabled = false
        }
      },
      undefined,
      'primary',
    )
    run.dataset.op = 'run'
    run.setAttribute('aria-label', '计算' + title)
    line.append(select, run)
    item.append(line, local, output)
    return item
  }

  function draw() {
    if (panel.hidden) return
    const focus = document.activeElement
    const id = focus?.closest<HTMLElement>('[data-capability]')?.dataset.capability
    const op = focus?.getAttribute('data-op')
    const history = el('div', undefined, 'compute-history')
    const undo = button('撤销', () => btn('undo').click())
    undo.id = 'capabilities-undo'
    undo.disabled = !current().canUndo
    const redo = button('重做', () => btn('redo').click())
    redo.id = 'capabilities-redo'
    redo.disabled = !current().canRedo
    history.append(el('span', '本地数据不随分享导出'), undo, redo)
    const installed = new Map(capabilitiesFor(shown).map((live) => [live.item.definition.id, live]))
    const ids = [...new Set([...capabilityIds, ...installed.keys()])]
    panel.replaceChildren(...ids.map((key) => row(key, installed.get(key))), importForm(), history)
    const block = id && panel.querySelector('[data-capability="' + id + '"]')
    const next = block
      ? (block.querySelector<HTMLElement>('[data-op="' + op + '"]') ?? block.querySelector('button'))
      : focus?.id && document.getElementById(focus.id)
    if (next) next.focus({ preventScroll: true })
  }
  return {
    render(view: HabitatView) {
      const session = current()
      if (owner !== session) {
        if (owner) cancelComputations(owner)
        unlisten?.()
        hide()
        owner = session
        unlisten = listenForBook(owner, (result, id) => {
          if (session !== current()) return
          refresh()
          const live = capability(shown, id)
          feedback(
            result instanceof Error
              ? result.message
              : (live?.item.definition.title.zh ?? id) +
                  '　' +
                  (live ? describe(live.item.definition, result) : ''),
            result instanceof Error || result.status !== 'ok',
          )
        })
      }
      shown = view
      toggle.hidden = !homeConfig(view.spec)
      if (drawer.hidden || toggle.hidden) hide()
      else draw()
    },
    dispose() {
      cancelImport()
      if (owner) cancelComputations(owner)
      unlisten?.()
      panel.remove()
      toggle.remove()
    },
  }
}
