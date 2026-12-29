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
  capability,
  cancelComputations,
  installCapability,
  listenForBook,
  removeCapability,
  runCapability,
  type CapabilityId,
  type ComputeResult,
  type InstanceState,
} from '../world-capabilities'

const errors = {
  infeasible: '无解，请调整容量或预留位置。',
  invalid_input: '输入无效，请核对整数和范围。',
  missing_data: '缺少数据，请补全各行。',
  timeout: '计算超时，已停止。可缩小数据再试。',
}
const names = { 'scheduler-wasm': '排程本', 'shelf-fit-wasm': '书架选位' }
const metric = (id: CapabilityId) => (id === 'scheduler-wasm' ? '加权等待' : '加权移动')
function describe(id: CapabilityId, result: ComputeResult) {
  return result.status === 'ok' ? metric(id) + ' ' + result.data.values[0] : errors[result.status]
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

  function row(id: CapabilityId) {
    const item = el('article')
    item.dataset.capability = id
    const head = el('div', undefined, 'compute-heading')
    const title = names[id]
    const schedule = id === 'scheduler-wasm'
    const live = capability(shown, id)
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
    head.append(el('h3', title), action)
    item.append(head)
    const hint = schedule ? '翻开书时按已确认的队列重算。' : '在窗边矮柜按书序选位，避开预留格。'
    if (!live || live.reason) {
      item.append(el('p', live?.reason ?? (action.disabled ? '请先启用本地计算插件。' : hint)))
      return item
    }

    const { definition } = live.item
    const { parameters: saved, lastResult } = live.instanceState
    const line = el('div', undefined, 'compute-line')
    const select = el('select')
    select.setAttribute('aria-label', title + '数据集')
    for (const sample of definition.samples) select.add(new Option(sample.label, sample.key))
    select.add(new Option('本地数据', 'local'))
    select.value = saved.dataset
    const local = el(
      'label',
      schedule
        ? '任务数、时段数、卡数，接每项的最早时段、时长、卡数、权重。时段从 0 开始。'
        : '书本数、格数、预留位掩码，接每本的原位置和权重。位置从 0 开始。',
    )
    const input = el('textarea')
    input.setAttribute('aria-label', title + '本地整数数组')
    input.placeholder = JSON.stringify(definition.samples[0].values)
    input.spellcheck = false
    input.maxLength = 3072
    input.rows = 2
    if (saved.dataset === 'local' && saved.rows) input.value = JSON.stringify(saved.rows)
    local.append(input)
    local.hidden = saved.dataset !== 'local'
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
      display('ok', '上次' + metric(id) + ' ' + result.cost, result.cost)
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
        const choice = select.value === 'local' ? { dataset: 'local', rows } : { dataset: select.value }
        focusTarget(live.item.binding.targetId)
        run.disabled = select.disabled = input.disabled = true
        display('running', '正在本机计算…')
        try {
          const result = await runCapability(session, id, choice)
          if (session !== current()) return
          refresh()
          const latest = panel.querySelector<HTMLOutputElement>('[data-capability="' + id + '"] output')
          if (latest && result.status === 'ok') {
            const starts = result.data.values.filter((_, i) => i % 3 === 1)
            latest.textContent =
              describe(id, result) +
              '　' +
              (schedule ? '起始时段 ' : '格位 ') +
              starts.map((x) => x + 1).join('、') +
              '（从 1 计）'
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
    panel.replaceChildren(...capabilityIds.map(row), history)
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
        unlisten = listenForBook(owner, (result) => {
          if (session !== current()) return
          refresh()
          feedback(
            result instanceof Error ? result.message : '排程本　' + describe('scheduler-wasm', result),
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
      if (owner) cancelComputations(owner)
      unlisten?.()
      panel.remove()
      toggle.remove()
    },
  }
}
