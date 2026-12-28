import { Copy, ExternalLink, Image as ImageIcon, Terminal } from 'lucide'
import { button, el, icon, message } from '../studio/controls'
import { canPreviewSimready } from './simready'
import { assets, previewImage, type AssetEntry } from './store'

/** A catalog selection is local. Only this explicit action contacts Hugging Face. */
export function simreadyDetail(entry: AssetEntry, signal: AbortSignal) {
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
  const actions = el('div', undefined, 'hub-actions hub-remote-actions')
  actions.append(
    button('复制 URI', copy(uri, ' URI'), Copy),
    button('复制拉取命令', copy(command, '拉取命令'), Terminal, 'primary'),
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
    details: [name, chips, uri, el('p', entry.description.zh), command, actions, note, credit],
  }
}
