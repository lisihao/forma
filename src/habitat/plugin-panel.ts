import {
  actorResourcePaths,
  supportsFurnishing,
  supportsWorldResource,
} from '../composer/world-resources'
import { defaultCamera } from '../spatial/camera-profile'
import type { ActorSource } from './splat-package'
import { plugins } from '../plugins/catalog'
import { btn, button, byId, el, message } from '../studio/controls'
import type { Instance, Port, WidgetSelection } from '../plugins/types'
import type { Mount } from '../plugins/registry'
import { measureOf, widgetConfig, type HabitatView } from '../composer/habitat'
import { editWidget } from '../composer/habitat-session'
import type { StudioSession } from '../composer/studio'

const names: Record<Port, string> = {
  affordances: '物件能力',
  worlds: '世界',
  physics: '物理引擎',
  navigation: '步行导航',
  widgets: '空间控件',
  importers: '数据导入',
  models: '规划模型',
  lenses: '镜头',
  actors: '常驻角色',
}
const scales: Record<string, string> = { desk: '桌面', room: '房间', world: '世界' }

export function pluginPanel(
  refresh: () => void,
  useWorld: (id: string) => void,
  useLens: (id: string) => void,
  addWidget: (type: string) => void,
  useActor: (id: string, source?: File | null) => Promise<void>,
  frame: (yaw: number, elevation: number, zoom: number) => void,
  current: () => StudioSession,
  focusWidget: (id: string) => void,
) {
  const tab = btn('plugins'),
    original = byId('inspect-data'),
    panel = byId('plugin-list'),
    drawer = byId('widget-editor'),
    shortcuts = byId('widget-editors')
  let editor:
    { type: string; owner: StudioSession; mount: Mount<Instance<WidgetSelection<unknown>>> } | undefined
  const tools = new Map<
    string,
    { root: HTMLElement; mount: { readonly active: boolean; dispose(): void } }
  >()
  function clearTools() {
    for (const { mount } of tools.values()) mount.dispose()
    tools.clear()
  }
  function show(page: 'declaration' | 'list' | 'editor') {
    if (page !== 'editor') {
      editor?.mount.dispose()
      editor = undefined
    }
    if (page !== 'list') clearTools()
    drawer.hidden = page !== 'editor'
    original.hidden = page !== 'declaration'
    panel.hidden = page !== 'list'
    tab.setAttribute('aria-pressed', String(!panel.hidden))
    tab.textContent = panel.hidden ? '插件' : '返回声明'
  }
  function clear() {
    if (editor) show('declaration')
    clearTools()
  }
  tab.onclick = () => {
    show(panel.hidden ? 'list' : 'declaration')
    refresh()
  }
  function openEditor(type: string) {
    if (editor?.type === type) {
      show('declaration')
      refresh()
      return
    }
    if (!plugins.widgets.get(type)?.editor || current().status !== 'idle') return
    clear()
    const root = el('div')
    const owner = current()
    const mount = plugins.widgets.mount(
      type,
      (widget, signal) => {
        const active = () =>
          !signal.aborted &&
          !drawer.inert &&
          editor?.owner === owner &&
          owner === current() &&
          owner.status === 'idle'
        return widget.editor!({
          root,
          signal,
          measure() {
            if (signal.aborted || owner !== current() || !latestView)
              throw Error('当前编辑已失效，请重新打开')
            return { ...measureOf(latestView.spec) }
          },
          commit(config) {
            if (!active()) throw Error('当前编辑已失效，请重新打开')
            editWidget(owner, type, config)
            refresh()
          },
          frame() {
            if (!active()) return
            const item = latestView?.spec.widgets?.find((w) => w.type === type)
            if (item) focusWidget(item.id)
          },
        })
      },
      () => root.remove(),
    )
    if (!mount) return
    editor = { type, owner, mount }
    drawer.replaceChildren(root)
    drawer.scrollTop = 0
    drawer.setAttribute('aria-label', plugins.widgets.get(type)!.title)
    show('editor')
    refresh()
  }
  let latestView: HabitatView | undefined
  function render(view: HabitatView, skin: string, ready: boolean, sourceFile?: ActorSource) {
    latestView = view
    if (editor && (!editor.mount.active || editor.owner !== current())) show('declaration')
    const editors = plugins.widgets.list().filter((w) => w.editor)
    const links = editors.map((w) => w.id)
    if (shortcuts.dataset.ids !== links.join(',')) {
      shortcuts.dataset.ids = links.join(',')
      shortcuts.hidden = !editors.length
      shortcuts.replaceChildren(
        ...editors.map((w) => {
          const link = button(w.title, () => openEditor(w.id))
          link.dataset.editor = w.id
          link.setAttribute('aria-controls', 'widget-editor')
          return link
        }),
      )
    }
    for (const link of shortcuts.querySelectorAll('button')) {
      link.disabled = !ready
      link.setAttribute('aria-pressed', String(link.dataset.editor === editor?.type))
    }
    if (editor) {
      const w = view.spec.widgets?.find((w) => w.type === editor?.type)
      drawer.inert = !ready
      editor.mount.call('editor', (tool) =>
        tool.update(w ? { id: w.id, config: widgetConfig(w, view.spec.widgets) } : undefined),
      )
      if (editor.mount.active) return
      show('list')
    }
    if (panel.hidden) return
    // A timer or transaction can refresh the inventory while the user is
    // editing. Reuse live tool mounts and preserve their uncommitted inputs.
    for (const [id, tool] of tools) if (!tool.mount.active) tools.delete(id)
    const active = document.activeElement
    const focus =
      active instanceof HTMLButtonElement && panel.contains(active) ? active.dataset.toggle : undefined
    const offline = !!document.getElementById('portable')
    const inventory = plugins.list()
    const rows: HTMLElement[] = []
    const actorId = view.spec.character.actor ?? 'lin'
    const actors = plugins.actors.list()
    if (actors.length > 1 || !plugins.actors.get(actorId)) {
      const picker = el('section', undefined, 'actor-picker')
      picker.setAttribute('aria-label', '选择常驻角色')
      picker.append(el('h3', '常驻角色'))
      const buttons = el('div', undefined, 'actor-choices')
      picker.append(buttons)
      for (const actor of actors) {
        const current = actor.id === actorId
        const select = button(actor.title, () => useActor(actor.id))
        select.dataset.use = actor.id
        select.disabled =
          !ready || (offline && !actorResourcePaths(actor.id).every(supportsWorldResource))
        select.setAttribute('aria-pressed', String(current))
        buttons.append(select)
        const source = actor.file
        if (!source) continue
        const file = el('input')
        file.type = 'file'
        file.hidden = true
        file.accept = source.accept
        file.dataset.actorFile = actor.id
        const label = el('p', '文件只在本机读取。导出该角色时会包含模型，请确认有权分享。')
        label.setAttribute('role', 'status')
        const load = button('载入本地 ' + source.accept, () => file.click())
        load.disabled = !ready
        load.dataset.loadActor = actor.id
        file.onchange = async () => {
          const next = file.files?.[0]
          file.value = ''
          if (!next || !file.isConnected) return
          label.textContent = '正在检查 ' + next.name + '…'
          load.disabled = true
          try {
            await useActor(actor.id, next)
          } catch (e) {
            label.textContent = message(e)
            label.className = 'hot'
          } finally {
            load.disabled = !ready
          }
        }
        const tools = el('div', undefined, 'actor-tools')
        tools.append(load, file)
        if (current && sourceFile) {
          const reset = button('恢复随包模型', () => useActor(actor.id, null))
          reset.disabled = !ready
          reset.dataset.resetActor = actor.id
          tools.append(reset)
          label.textContent = sourceFile.remote
            ? '远程引用，导出仅保存链接。可在「伴侣」中查看来源。'
            : '导出将包含 ' + sourceFile.file.name + '，请确认有权分享。'
        }
        if (document.body.hasAttribute('data-home'))
          label.textContent = '分享房间使用内置形象，不携带你的模型或远程链接。'
        picker.append(tools, label)
      }
      rows.push(picker)
    }
    for (const builtin of [false, true]) {
      const items = inventory.filter((item) => item.builtin === builtin)
      if (!items.length) continue
      const heading = el('div', undefined, 'plugin-heading')
      heading.append(
        el('h3', builtin ? '内置插件' : '可选插件'),
        el('span', items.filter((x) => x.enabled).length + ' / ' + items.length + ' 已启用'),
      )
      rows.push(heading)
      for (const plugin of items) {
        const row = el('div', undefined, 'plugin-row')
        row.dataset.plugin = plugin.id
        const label = el('div')
        const description = plugin.extensions
          .map((f) => names[f.port] + (f.scale ? ' / ' + scales[f.scale] : ''))
          .join('、')
        label.append(el('strong', plugin.title), el('span', description + '　v' + plugin.version))
        row.title = plugin.description
        row.append(label)
        const feature = plugin.extensions[0]
        const unavailable =
          offline && feature?.port === 'models' && plugins.models.get(feature.id)?.mode !== 'offline'
        if (!builtin) {
          const toggle = button(plugin.enabled ? '已启用' : '已停用', () => {
            const changed = plugin.enabled ? plugins.disable(plugin.id) : plugins.enable(plugin.id)
            if (!changed) throw Error(plugins.errors.at(-1)?.message ?? '插件状态没有改变')
            refresh()
          })
          toggle.dataset.toggle = plugin.id
          toggle.disabled = !ready
          toggle.setAttribute('aria-label', plugin.title)
          toggle.setAttribute('role', 'switch')
          toggle.setAttribute('aria-checked', String(plugin.enabled))
          row.append(toggle)
        }
        let action: HTMLButtonElement | undefined
        if (
          plugin.enabled &&
          feature?.port === 'worlds' &&
          skin !== feature.id &&
          supportsFurnishing(feature.id)
        )
          action = button('换世', () => useWorld(feature.id))
        if (
          plugin.enabled &&
          feature?.port === 'lenses' &&
          (view.spec.meta.camera ?? defaultCamera) !== feature.id
        )
          action = button('使用', () => useLens(feature.id))
        const editable = feature?.port === 'widgets' && plugins.widgets.get(feature.id)?.editor
        if (editable) action = button('打开', () => openEditor(feature.id))
        else if (
          !builtin &&
          plugin.enabled &&
          feature?.port === 'widgets' &&
          plugins.widgetCodec(feature.id)?.schema.safeParse({}).success &&
          !view.spec.widgets?.some((w) => w.type === feature.id)
        )
          action = button('添加', () => addWidget(feature.id))
        if (action) {
          if (feature.port === 'widgets') {
            action.title = (editable ? '打开' : '添加') + feature.title
            action.setAttribute('aria-label', action.title)
          }
          action.dataset.use = feature.id
          action.disabled = !ready
          row.insertBefore(action, row.querySelector('[role=switch]'))
        } else if (builtin)
          row.append(
            el(
              'span',
              unavailable
                ? '需本机服务'
                : feature?.id === skin || feature?.id === (view.spec.meta.camera ?? defaultCamera)
                  ? '使用中'
                  : '已启用',
            ),
          )
        if (unavailable && !builtin) label.append(el('span', '离线包不调用外部服务'))
        rows.push(row)
        for (const { port, id } of plugin.extensions) {
          if (port !== 'widgets' || !plugins.widgets.get(id)?.inspector) continue
          let tool = tools.get(id)
          if (!tool) {
            const root = el('div')
            const mount = plugins.widgets.mount(
              id,
              (widget, signal) =>
                widget.inspector!({
                  root,
                  signal,
                  frame(yaw, elevation, zoom) {
                    if (signal.aborted || root.inert) return
                    if (![yaw, elevation, zoom].every(Number.isFinite)) throw Error('无效的镜头参数')
                    frame(yaw, elevation, zoom)
                  },
                }),
              () => root.remove(),
            )
            if (!mount) continue
            tool = { root, mount }
            tools.set(id, tool)
          }
          tool.root.inert = !ready
          rows.push(tool.root)
        }
      }
    }
    const last = plugins.errors.at(-1)
    if (last)
      rows.push(
        el('p', '最近的插件错误　' + last.pluginId + ' / ' + last.phase + '　' + last.message, 'hot'),
      )
    // Moving a focused input through a DocumentFragment fires change in
    // Chrome. Leave retained roots attached and insert fresh rows around them.
    const keep = new Set<Element>(rows)
    for (const child of Array.from(panel.children)) if (!keep.has(child)) child.remove()
    let cursor = panel.firstElementChild
    for (const row of rows) {
      if (row === cursor) cursor = cursor.nextElementSibling
      else panel.insertBefore(row, cursor)
    }
    if (focus)
      panel
        .querySelector<HTMLButtonElement>('[data-toggle="' + focus + '"]')
        ?.focus({ preventScroll: true })
  }
  return { render, clear, openEditor }
}
