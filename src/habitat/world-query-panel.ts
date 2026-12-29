import { Armchair, BookOpen, Box, Coffee, Disc3, Gamepad2, LampDesk, Leaf, Search, X } from 'lucide'
import type { HabitatView } from '../composer/habitat'
import type { StudioSession } from '../composer/studio'
import { btn, button, byId, el, icon, message } from '../studio/controls'
import {
  distance,
  queryWorld,
  verifyAction,
  type QueryFilter,
  type WorldSnapshot,
} from '../world-query'
import { bindLampRemote, roomRegistry, runHomeAction } from './home-runtime'
import type { HabitatStage } from './stage'

type Context = { current(): StudioSession; stage(): HabitatStage | undefined; refresh(): void }
type Row = ReturnType<typeof queryWorld>[number]
const symbols: Record<string, typeof Box> = {
  book: BookOpen,
  cup: Coffee,
  light: LampDesk,
  plant: Leaf,
  seat: Armchair,
  console: Gamepad2,
  record_player: Disc3,
}
function description(e: Row, world: WorldSnapshot) {
  const owner = e.relations.find((r) => r.kind === 'on' || r.kind === 'hangingAt')
  const support = world.entities.find((other) => other.id === owner?.targetId)?.labels.zh
  const state = e.state
  const text = []
  if ('open' in state) text.push(state.open ? '已翻开' : '已合上')
  if ('on' in state) text.push(state.on ? '亮着' : '已关灯')
  if ('playing' in state) text.push(state.playing ? '已启动' : '已停机')
  if ('glowing' in state) text.push(state.glowing ? '发光中' : '已熄灭')
  if ('occupied' in state)
    text.push(state.occupied ? (e.kind === 'seat' ? '已坐下' : '挂有纪念物') : '空闲')
  if ('cartridges' in state) text.push(state.cartridges + ' 张卡带')
  if (e.capabilities.includes('lamp_remote')) text.push('可遥控')
  if (support) text.push(support + '上')
  if (e.kind === 'surface') {
    const count = world.entities.filter((other) =>
      other.relations.some((r) => r.kind === 'on' && r.targetId === e.id),
    ).length
    text.push(count + ' 件物品')
  }
  return text.join('，') || e.labels.en
}

// Presentation follows an instance, including after undo. The camera never supplies a reach origin.
export function frameEntity(stage: HabitatStage, row: Row) {
  const [x, y, z] = row.position
  const atShelf = row.relations.some((r) => r.kind === 'on' && r.targetId === 'window_shelf')
  if (row.kind === 'seat' && row.state.occupied)
    return stage.frameAt([3.98, 1.14, 1.58], -1.59, 0.069, 0.85)
  if (row.kind === 'surface')
    return stage.frameAt([x, y, z], -0.32, 0.37, row.id === 'study_desk' ? 0.96 : 1.7)
  if (row.kind === 'seat' || row.kind === 'plant') return stage.frameAt([x, y, z], 0.22, 0.23, 1.47)
  if (row.kind === 'console') return stage.frameAt([x, y, z], 0.2, 0.19, 1.81)
  if (row.kind === 'light') return stage.frameAt([x - 0.2, y - 0.1, z], 0.24, 0.25, 2.06)
  if (row.kind === 'hook' || row.kind === 'keepsake')
    return stage.frameAt([x, y - 0.14, z], 0.08, 0.1, 2.2)
  stage.frameAt(
    [x, y + 0.09, z],
    atShelf ? -0.31 : 0.18,
    row.kind === 'record_player' ? 0.78 : atShelf ? 0.52 : 0.68,
    3.32,
  )
}

export function worldQueryPanel(ctx: Context, reframe: () => void) {
  const room = byId('room')
  const panel = el('section')
  panel.id = 'world-query-panel'
  panel.setAttribute('aria-label', '实体与查询')
  panel.hidden = true
  room.append(panel)
  const launcher = button('实体与查询', () => open(), Search)
  launcher.id = 'world-query-open'
  launcher.hidden = true
  launcher.setAttribute('aria-controls', panel.id)
  launcher.setAttribute('aria-expanded', 'false')
  btn('companion').before(launcher)
  const header = el('div', undefined, 'wq-heading')
  const dismiss = button('', () => close(true), X)
  dismiss.setAttribute('aria-label', '关闭实体与查询')
  dismiss.id = 'world-query-close'
  header.append(el('h2', '实体与查询'), dismiss)
  const search = el('input')
  search.id = 'world-query-search'
  search.type = 'search'
  search.maxLength = 80
  search.autocomplete = 'off'
  search.placeholder = '名称、别名或 ID'
  search.setAttribute('aria-label', '查找物件')
  const filter = el('select')
  filter.id = 'world-query-filter'
  filter.setAttribute('aria-label', '按位置或能力筛选')
  const controls = el('div', undefined, 'wq-controls')
  const field = el('label')
  field.append(icon(Search, 16), search)
  controls.append(field, filter)
  const summary = el('p', undefined, 'wq-summary')
  const list = el('div', undefined, 'wq-list')
  list.setAttribute('role', 'group')
  list.setAttribute('aria-label', '查询结果')
  const detail = el('div', undefined, 'wq-detail')
  const status = el('p', undefined, 'wq-status')
  status.setAttribute('role', 'status')
  const history = el('div', undefined, 'wq-history')
  const undo = button('撤销', () => btn('undo').click())
  const redo = button('重做', () => btn('redo').click())
  undo.id = 'world-query-undo'
  redo.id = 'world-query-redo'
  history.append(status, undo, redo)
  panel.append(header, controls, summary, list, detail, history)

  let owner: StudioSession | undefined
  let current: HabitatView | undefined
  let selected = 'desk_cup'
  let results: Row[] = []
  let focused = ''
  const active = () => owner && owner === ctx.current() && owner.status === 'idle'
  function tell(text: string, issue = false) {
    status.textContent = text
    status.classList.toggle('hot', issue)
  }
  function close(restore: boolean) {
    if (!owner) return
    owner = undefined
    results = []
    panel.hidden = true
    delete room.dataset.querying
    launcher.setAttribute('aria-expanded', 'false')
    if (restore) {
      reframe()
      launcher.focus({ preventScroll: true })
    }
  }
  function open(id = 'desk_cup') {
    if (!current || launcher.disabled || launcher.hidden) return
    if (!byId('inspector').hidden) btn('hide').click()
    owner = ctx.current()
    selected = id
    search.value = filter.value = focused = ''
    tell('')
    room.dataset.querying = ''
    panel.hidden = false
    launcher.setAttribute('aria-expanded', 'true')
    draw()
    dismiss.focus({ preventScroll: true })
  }
  function action(id: string, name: string, params?: { surfaceId: string }) {
    if (!active()) return
    try {
      const result = runHomeAction(ctx.current(), { target: id, action: name, params })
      if (result.status !== 'ok') return tell(result.reason, true)
      selected = result.entity.id
      if (name === 'inspect') {
        tell('已定位' + result.entity.labels.zh)
        return frameEntity(ctx.stage()!, result.entity)
      }
      const lamp = result.changed.find((e) => e.kind === 'light')
      ctx.refresh()
      const label = result.entity.labels.zh
      if (lamp) tell('桌灯已' + (lamp.state.on ? '开启' : '关闭'))
      else if (name === 'approach') tell('已走近' + label)
      else if (params) {
        const location = result.entity.relations.find((r) => r.kind === 'on')
        const surface = roomRegistry(current!)
          .snapshot()
          .entities.find((e) => e.id === location?.targetId)
        tell(label + '已移到' + surface!.labels.zh)
      } else tell('已更新' + label)
    } catch (error) {
      tell(message(error), true)
    }
  }
  function attach(id: string) {
    if (!active()) return
    try {
      const bound = bindLampRemote(ctx.current(), id)
      ctx.refresh()
      tell(bound.labels.zh + '可遥控桌灯')
    } catch (error) {
      tell(message(error), true)
    }
  }
  function draw() {
    if (!current || !active()) return
    const registry = roomRegistry(current)
    const world = registry.snapshot()
    const previous = filter.value
    filter.replaceChildren(new Option('全部物件', ''), new Option('够得到', 'reach'))
    for (const e of world.entities.filter((e) => e.kind === 'surface'))
      filter.add(new Option(e.labels.zh + '上', 'on/' + e.id))
    for (const name of new Set(world.entities.flatMap((e) => e.capabilities))) {
      if (name === 'inspect' || name === 'approach') continue
      filter.add(new Option(registry.get(name)!.title, 'can/' + name))
    }
    filter.value = previous
    if (filter.selectedIndex === -1) filter.value = ''
    const [scope, value] = filter.value.split('/')
    const query: QueryFilter = { limit: 32 }
    // Pasted table cells can contain tabs, which are not valid inside a query name.
    const text = search.value.replace(/[\s\p{Cc}]+/gu, ' ').trim()
    if (text) query.text = text
    if (scope === 'reach') query.near = { position: world.actor.origin, radius: world.actor.reach }
    if (scope === 'on') query.relation = { kind: 'on', targetId: value }
    if (scope === 'can') query.capability = value
    results = queryWorld(world, query)
    if (results.length && !results.some((e) => e.id === selected)) selected = results[0].id
    summary.replaceChildren(
      el('span', results.length + ' 件物品'),
      el('span', '可达 ' + world.actor.reach.toFixed(2) + ' 米'),
    )
    const focus = panel.contains(document.activeElement) ? document.activeElement?.id : undefined
    undo.disabled = !ctx.current().canUndo
    redo.disabled = !ctx.current().canRedo
    list.replaceChildren()
    detail.replaceChildren()
    for (const e of results) {
      const row = button(
        '',
        () => {
          selected = e.id
          tell('')
          draw()
        },
        symbols[e.kind] ?? Box,
      )
      row.append(el('span', e.labels.zh), el('span', description(e, world)))
      row.id = 'wq-row-' + e.id
      row.dataset.entity = e.id
      row.setAttribute('aria-pressed', String(e.id === selected))
      list.append(row)
    }
    delete detail.dataset.selected
    if (!results.length) {
      list.append(
        el('p', '没有符合条件的物件。'),
        button('清除筛选', () => {
          search.value = filter.value = ''
          draw()
          search.focus()
        }),
      )
      focused = ''
      return
    }
    const e = results.find((r) => r.id === selected)!
    const key = JSON.stringify([e.id, e.position, e.kind === 'seat' && e.state.occupied])
    if (key !== focused && ctx.stage()) {
      focused = key
      frameEntity(ctx.stage()!, e)
    }
    const d = distance(world.actor.origin, e.position)
    const heading = el('div', undefined, 'wq-heading')
    heading.append(el('h3', e.labels.zh), el('span', e.id))
    const facts = el('p', description(e, world) + '　相距 ' + d.toFixed(2) + ' 米')
    const location = el(
      'p',
      '位置　' + e.position.map((v) => v.toFixed(2)).join(' / ') + ' 米',
      'wq-location',
    )
    const actions = el('div', undefined, 'wq-actions')
    detail.dataset.selected = e.id
    detail.append(heading, facts, location, actions)
    const seated = world.actor.at === 'seated'
    const far = d > world.actor.reach
    if (seated && e.kind !== 'seat')
      actions.append(button('从椅子起身', () => action('reading_chair', 'stand'), undefined, 'primary'))
    for (const name of e.capabilities) {
      const def = registry.get(name)!
      if (name === 'approach' && (!far || seated)) continue
      const dest =
        name === 'move_to_surface'
          ? world.entities.find(
              (item) =>
                item.kind === 'surface' &&
                !e.relations.some((r) => r.kind === 'on' && r.targetId === item.id),
            )
          : undefined
      const params = dest && { surfaceId: dest.id }
      const verdict = verifyAction(registry, { target: e.id, action: name, params })
      if (
        verdict.status === 'precondition_failed' &&
        ['sit', 'stand', 'open_book', 'close_book'].includes(name)
      )
        continue
      const label = dest ? '移到' + dest.labels.zh : def.title
      const cmd = button(label, () => action(e.id, name, params))
      cmd.id = 'wq-' + name
      cmd.dataset.action = name
      if (verdict.status !== 'ok') {
        cmd.disabled = true
        cmd.title = verdict.reason
        if (verdict.status !== 'unreachable') detail.append(el('p', verdict.reason, 'wq-note'))
      } else if (name !== 'inspect' && !actions.querySelector('.primary')) cmd.className = 'primary'
      if (name === 'inspect') cmd.textContent = '定位'
      if (name === 'toggle_light') cmd.textContent = e.state.on ? '关灯' : '开灯'
      if (name === 'toggle_turntable') cmd.textContent = e.state.playing ? '停止唱机' : '启动唱机'
      actions.append(cmd)
    }
    if (e.capabilities.includes('move_to_surface') && !e.capabilities.includes('lamp_remote')) {
      const bind = button('用作桌灯遥控器', () => attach(e.id))
      bind.id = 'wq-attach'
      actions.append(bind)
    }
    if (far)
      detail.append(el('p', seated ? '先起身，再走近物件。' : '超出可达范围，请先走近。', 'wq-note'))
    if (e.kind === 'record_player')
      detail.append(el('p', '唱臂和指示灯会联动，未接入音源。', 'wq-note'))
    const factsRow = world.entities.find((row) => row.id === e.id)!
    const properties = el('details', undefined, 'wq-properties')
    const neighbors = e.relations
      .filter((r) => r.kind === 'near')
      .map((r) => world.entities.find((other) => other.id === r.targetId)!.labels.zh)
    properties.append(
      el('summary', '物件信息'),
      el('p', '别名　' + [...factsRow.aliases.zh, ...factsRow.aliases.en].join('、')),
      el('p', '尺寸　' + factsRow.bounds.join(' × ') + ' 米'),
      el('p', '附近　' + (neighbors.join('、') || '0.75 米内没有其他物件')),
      el('p', '定义　' + e.instanceOf),
    )
    detail.append(properties)
    if (focus) {
      const next =
        document.getElementById(focus) ?? actions.querySelector<HTMLButtonElement>('button.primary')
      next?.focus({ preventScroll: true })
    }
    const row = list.querySelector<HTMLButtonElement>('[aria-pressed=true]')!
    const bounds = list.getBoundingClientRect()
    const rect = row.getBoundingClientRect()
    if (rect.top < bounds.top) list.scrollTop -= bounds.top - rect.top
    else if (rect.bottom > bounds.bottom) list.scrollTop += rect.bottom - bounds.bottom
  }
  search.oninput = filter.onchange = () => {
    tell('')
    draw()
  }
  const escape = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.isComposing && !document.querySelector('dialog[open]')) close(true)
  }
  document.addEventListener('keydown', escape)
  return {
    render(view: HabitatView | undefined, ready: boolean) {
      current = view
      launcher.hidden = !view
      launcher.disabled = !ready || !ctx.stage()
      if (!view || owner !== ctx.current()) return close(false)
      if (!ready || !byId('inspector').hidden || room.hasAttribute('data-fitting')) return close(true)
      tell('')
      draw()
    },
    player() {
      if (!current) return false
      if (launcher.disabled) return true
      if (!owner || selected !== 'turntable_player') open('turntable_player')
      action('turntable_player', 'toggle_turntable')
      return true
    },
    diagnostics: () => (owner ? { selected, results } : undefined),
    close,
    dispose() {
      close(false)
      document.removeEventListener('keydown', escape)
      panel.remove()
      launcher.remove()
    },
  }
}
