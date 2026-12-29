import { Copy, ExternalLink, Image as ImageIcon, Plus, Terminal } from 'lucide'
import { button, el, icon, message } from '../studio/controls'
import { canPreviewSimready, offlinePlayer, simreadyEntry } from './simready'
import { assets, previewImage, type AssetEntry } from './store'
import { glbConfig, SIMREADY_WIDGET } from './simready-glb'
import { SIMREADY_ATTRIBUTION } from './simready-index'
import type { HabitatSpec } from '../composer/habitat'

/** A catalog selection is local. Only this explicit action contacts Hugging Face. */
export function simreadyDetail(entry: AssetEntry, signal: AbortSignal, install: () => Promise<void>) {
  const source = entry.simready!
  const media = el('div', undefined, 'hub-media hub-external-media')
  const status = el('span', undefined, 'hub-preview-status')
  status.setAttribute('role', 'status')
  const preview = button(
    '联网预览',
    async () => {
      preview.disabled = true
      status.textContent = '正在核对 Hugging Face 元数据…'
      try {
        const verified = await assets.fetch(entry.uri, signal)
        if (signal.aborted) return
        const url = previewImage(verified)
        if (!url) throw Error('当前无法联网预览')
        status.textContent = '正在读取缩略图…'
        const image = el('img')
        image.alt = entry.title.zh
        image.referrerPolicy = 'no-referrer'
        image.crossOrigin = 'anonymous'
        signal.addEventListener('abort', () => image.removeAttribute('src'), { once: true })
        image.src = url
        await image.decode()
        if (!signal.aborted) media.replaceChildren(image)
      } catch (error) {
        if (signal.aborted) return
        status.textContent = '预览失败，' + message(error)
        preview.disabled = false
      }
    },
    ImageIcon,
  )
  const online = canPreviewSimready()
  if (online) media.append(preview)
  status.textContent = online ? '仅从 Hugging Face 读取元数据和一张缩略图' : '离线索引，联网预览已关闭'
  media.append(status)

  const name = el('h3', entry.title.zh)
  const chips = el('div', undefined, 'hub-chips')
  chips.append(el('span', source.categoryZh), el('span', 'OpenUSD'), el('span', 'CC BY 4.0'))
  const uri = el('code')
  const command = el('code', 'node tools/habitat.mjs assets fetch ', 'hub-command')
  const slash = entry.uri.lastIndexOf('/') + 1
  for (const text of [uri, command])
    text.append(entry.uri.slice(0, slash), el('wbr'), entry.uri.slice(slash))
  const note = el('div', undefined, 'hub-note')
  note.setAttribute('role', 'status')
  function copy(node: HTMLElement, what: string) {
    return async () => {
      try {
        await navigator.clipboard.writeText(node.textContent!)
        note.textContent = '已复制' + what
      } catch {
        if (signal.aborted) return
        const range = document.createRange()
        range.selectNodeContents(node)
        const selected = window.getSelection()
        selected?.removeAllRanges()
        selected?.addRange(range)
        note.textContent = '浏览器不允许写入剪贴板，请手动复制' + what + '。'
      }
    }
  }
  const add = button(
    '从本机装入',
    async () => {
      add.disabled = true
      note.textContent = '正在核对本机 GLB…'
      try {
        await install()
      } catch (error) {
        if (signal.aborted) return
        note.textContent = message(error)
        add.disabled = false
      }
    },
    Plus,
    'primary',
  )
  add.id = 'simready-install'
  const actions = el('div', undefined, 'hub-actions hub-remote-actions')
  actions.append(
    button('复制 URI', copy(uri, ' URI'), Copy),
    button('复制拉取命令', copy(command, '拉取命令'), Terminal),
  )
  if (online) {
    const link = el('a', '在 Hugging Face 查看', 'hub-link')
    link.href = source.pageUrl
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.append(icon(ExternalLink, 14))
    actions.append(link)
  }
  const credit = el('div', entry.attribution, 'hub-license')
  return {
    media,
    details: [
      name,
      chips,
      uri,
      el(
        'p',
        offlinePlayer()
          ? '可装入此作品内嵌或此浏览器已缓存的 GLB。'
          : '从本机缓存装入已转换的 GLB。首次使用请在项目目录运行下方命令。',
      ),
      add,
      note,
      command,
      actions,
      credit,
    ],
  }
}

function sourceLink(title: string, url: string) {
  const link = el('a', title)
  link.href = url
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  return link
}

/** Attribution stays with the live objects on undo, reload and file playback. */
export function showSimreadyCredits(root: HTMLElement, spec: HabitatSpec, focus: (id: string) => void) {
  const items = spec.widgets?.filter((w) => w.type === SIMREADY_WIDGET) ?? []
  root.hidden = !items.length
  root.replaceChildren()
  if (!items.length) return
  root.append(
    sourceLink(SIMREADY_ATTRIBUTION, 'https://creativecommons.org/licenses/by/4.0/'),
    el('span', '已转为 GLB'),
  )
  for (const item of items) {
    const { source } = glbConfig.parse(item.config)
    const entry = simreadyEntry(source)!.simready!
    const slug = entry.id.toLowerCase()
    const size = item.size?.map((v) => +(v * 100).toFixed(1)).join(' × ')
    const line = el('div')
    const inspect = button('检视', () => focus(item.id))
    inspect.setAttribute('aria-label', '检视 ' + (item.title ?? slug))
    line.append(inspect, sourceLink(slug, entry.pageUrl), el('span', size ? size + ' cm' : '原始尺寸'))
    root.append(line)
  }
}
