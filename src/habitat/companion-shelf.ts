import { Check, Cloud, ChevronDown, Plus, Trash2 } from 'lucide'
import { button, el, icon, message } from '../studio/controls'
import { plugins } from '../plugins/catalog'
import type { CompanionInfo } from './companion-store'
import type { CompanionLibrary } from './companion-library'
import type { ActorSource } from './splat-package'

export type LibraryActions = {
  library: CompanionLibrary
  choose: (key: string, signal: AbortSignal, progress: (text: string) => void) => Promise<void>
  remove: (key: string) => Promise<void>
  importFiles: (files: File[], signal: AbortSignal, high?: boolean) => Promise<void>
}

function description(item: CompanionInfo) {
  const bytes = item.bytes
  const size =
    bytes < 1024
      ? bytes + ' B'
      : bytes < 1048576
        ? (bytes / 1024).toFixed(1) + ' KB'
        : (bytes / 1048576).toFixed(2) + ' MB'
  return [
    item.format === 'rigged-glb' ? '绑骨 GLB · 本机私有' : item.format.toUpperCase(),
    item.points && item.points.toLocaleString('zh-CN') + ' 点',
    (item.remote ? '下载 ' : '') + size,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Refresh only the shelf while a write completes. Rebuilding the whole
 * fitting panel would cancel an unrelated import or clear a URL being typed. */
export function companionShelf(actions: LibraryActions) {
  const { library } = actions
  const host = el('div', undefined, 'companion-shelf')
  const details = el('details')
  details.id = 'companion-library'
  const heading = el('summary')
  const title = el('strong')
  heading.append(title, icon(ChevronDown, 16))
  const list = el('ul')
  const status = el('p', undefined, 'companion-note')
  status.id = 'companion-library-status'
  status.setAttribute('role', 'status')
  const result = el('p', undefined, 'companion-note')
  result.setAttribute('role', 'status')
  details.append(heading, list)
  const input = el('input')
  input.type = 'file'
  input.id = 'companion-files'
  input.multiple = true
  input.hidden = true
  const add = button('添加', () => input.click(), Plus)
  add.id = 'companion-add'
  add.setAttribute('aria-label', '添加本机伴侣，可多选')
  input.onchange = async () => {
    const files = Array.from(input.files ?? [])
    input.value = ''
    if (!files.length) return
    const request = start()
    result.textContent = '正在校验所选模型…'
    try {
      await actions.importFiles(files, request.signal)
    } catch (error) {
      if (!request.signal.aborted) result.textContent = message(error)
    }
  }
  host.append(details, add, input, status, result)
  let active: ActorSource | undefined
  let start: () => AbortController
  let stamp = ''
  let count = 0
  heading.onclick = (event) => {
    if (count) return
    event.preventDefault()
    input.click()
  }
  function draw() {
    const state = library.state
    status.dataset.state = state
    status.textContent =
      state === 'saving'
        ? '正在保存到此浏览器…'
        : library.warning ||
          (state === 'memory'
            ? '未能保存，仅本次会话可用。'
            : library.items.size
              ? '保存在此浏览器。导出前可查看分享范围。'
              : plugins.actors.get('splat-gnm')
                ? '可多选 SPZ 和 VRM，骨骼用同名 .splat-rig.json。'
                : '可多选本机 VRM，保存在此浏览器。')
    const rows = [...library.items.values()].reverse()
    const key = library.key(active)
    const next = JSON.stringify([key, !!active?.file, rows])
    if (stamp === next) return
    stamp = next
    if (!count || rows.length > count) details.open = rows.length > 0
    count = rows.length
    title.textContent = count ? '我的伴侣 · ' + count : '我的伴侣'
    const focus = document.activeElement
    const oldKey = focus?.closest<HTMLElement>('[data-companion-key]')?.dataset.companionKey
    const scroll = list.scrollTop
    list.replaceChildren()
    for (const item of rows) {
      const row = el('li')
      row.dataset.companionKey = item.key
      const current = key === item.key
      const use = button('', async () => {
        if (current && active?.file) return
        const request = start()
        const show = (s: string) => {
          if (!request.signal.aborted) result.textContent = s
        }
        show('正在载入 ' + item.name + '…')
        try {
          await actions.choose(item.key, request.signal, show)
        } catch (error) {
          show(message(error))
        }
      })
      use.dataset.companionUse = item.key
      use.setAttribute('aria-pressed', String(current))
      const name = el('strong', item.name)
      name.title = item.name
      const text = el('span')
      const grip =
        item.grip === undefined
          ? '待确认抓握能力'
          : item.grip
            ? '支持亲手操作'
            : item.actor === 'vrm'
              ? '不支持亲手操作'
              : '仅整体姿态'
      text.append(
        name,
        el('span', description(item)),
        el('span', (item.remote ? '远程引用 · ' : '') + grip),
      )
      use.append(text)
      if (current) use.append(icon(Check, 16))
      else if (item.remote) use.append(icon(Cloud, 16))
      const drop = button(
        '',
        async () => {
          const request = start()
          drop.disabled = true
          try {
            await actions.remove(item.key)
            if (!request.signal.aborted) result.textContent = '已从本机移除 ' + item.name + '。'
          } catch (error) {
            if (!request.signal.aborted) result.textContent = '移除失败。' + message(error)
          } finally {
            drop.disabled = false
          }
        },
        Trash2,
      )
      drop.dataset.companionDelete = item.key
      drop.title = '从伴侣库删除 ' + item.name
      drop.setAttribute('aria-label', drop.title)
      row.append(use, drop)
      list.append(row)
      if (oldKey === item.key)
        (focus?.hasAttribute('data-companion-delete') ? drop : use).focus({ preventScroll: true })
    }
    list.scrollTop = scroll
  }
  library.changed = () => {
    if (host.isConnected) draw()
  }
  return (asset: ActorSource | undefined, begin: () => AbortController) => {
    input.accept = plugins.actors.get('splat-gnm') ? '.vrm,.glb,.spz,.json' : '.vrm,.glb'
    start = begin
    active = asset
    result.textContent = ''
    draw()
    return host
  }
}
