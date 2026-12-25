import { defaultCamera } from '../spatial/camera-profile'
import { plugins } from '../plugins/catalog'
import { btn, button, byId, el } from '../studio/controls'
import type { Port } from '../plugins/types'
import type { HabitatView } from '../composer/habitat'

const names: Record<Port, string> = {
  worlds: '世界',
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
) {
  const tab = btn('plugins'),
    original = byId('inspect-data'),
    panel = byId('plugin-list')
  tab.onclick = () => {
    panel.hidden = !panel.hidden
    original.hidden = !panel.hidden
    tab.setAttribute('aria-pressed', String(!panel.hidden))
    tab.textContent = panel.hidden ? '插件' : '返回声明'
    refresh()
  }
  function render(view: HabitatView, skin: string, ready: boolean) {
    if (panel.hidden) return
    const active = document.activeElement
    const focus =
      active instanceof HTMLButtonElement && panel.contains(active) ? active.dataset.toggle : undefined
    const offline = !!document.getElementById('portable')
    const inventory = plugins.list()
    const fragment = document.createDocumentFragment()
    for (const builtin of [false, true]) {
      const items = inventory.filter((item) => item.builtin === builtin)
      if (!items.length) continue
      const heading = el('div', undefined, 'plugin-heading')
      heading.append(
        el('h3', builtin ? '内置插件' : '可选插件'),
        el('span', items.filter((x) => x.enabled).length + ' / ' + items.length + ' 已启用'),
      )
      fragment.append(heading)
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
        if (plugin.enabled && feature?.port === 'worlds' && skin !== feature.id)
          action = button('换世', () => useWorld(feature.id))
        if (
          plugin.enabled &&
          feature?.port === 'lenses' &&
          (view.spec.meta.camera ?? defaultCamera) !== feature.id
        )
          action = button('使用', () => useLens(feature.id))
        if (
          !builtin &&
          plugin.enabled &&
          feature?.port === 'widgets' &&
          !view.spec.widgets?.some((w) => w.type === feature.id)
        )
          action = button('添加', () => addWidget(feature.id))
        if (action) {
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
        fragment.append(row)
      }
    }
    const last = plugins.errors.at(-1)
    if (last)
      fragment.append(
        el('p', '最近的插件错误　' + last.pluginId + ' / ' + last.phase + '　' + last.message, 'hot'),
      )
    panel.replaceChildren(fragment)
    if (focus)
      panel
        .querySelector<HTMLButtonElement>('[data-toggle="' + focus + '"]')
        ?.focus({ preventScroll: true })
  }
  return { render }
}
