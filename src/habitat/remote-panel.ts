import { CloudDownload } from 'lucide'
import { button, el, icon, message } from '../studio/controls'
import { discoverRemoteAssets, type RemoteEntry } from './remote-assets'
import { companionLinks, downloadCompanion, type RemoteReference } from './remote-companion'
import type { ActorSource, SelectActor } from './splat-package'

/** A shared reference is pinned. Public browsing requires the online app
 * or a full player whose author explicitly enabled it during export. */
export function remotePanel(
  host: HTMLElement,
  asset: ActorSource | undefined,
  select: SelectActor,
  signal: AbortSignal,
  begin: () => AbortController,
  expand: boolean,
  pinned: boolean,
) {
  const remote = asset?.remote
  if (pinned && !remote) return
  const area = el('details')
  area.id = 'remote-companion'
  area.open = expand || !!remote
  const title = el('summary', pinned ? '伴侣远程引用' : '远程链接 / 仓库 URL')
  const url = el('input'),
    rig = el('input')
  url.id = 'remote-url'
  rig.id = 'remote-rig-url'
  for (const input of [url, rig]) {
    input.type = 'url'
    input.autocomplete = 'off'
    input.autocapitalize = 'none'
    input.spellcheck = false
    input.maxLength = 4096
    input.readOnly = pinned
  }
  url.value = remote?.url ?? ''
  rig.value = remote?.rigUrl ?? ''
  url.placeholder = '公开直链、GitHub 或 Hugging Face'
  url.setAttribute('aria-label', '远程链接 / 仓库 URL')
  rig.placeholder = 'splat-rig.json 直链（可选）'
  rig.setAttribute('aria-label', '配套 splat-rig.json 地址')
  const load = button(
    pinned ? (asset?.file ? '重新加载' : '联网加载') : '加载',
    () => run(),
    undefined,
    'primary',
  )
  load.id = 'remote-load'
  const line = el('div', undefined, 'remote-line')
  line.append(url, load)
  const info = el('p', undefined, 'companion-note')
  info.id = 'remote-source'
  const cancel = el('button', '取消')
  cancel.type = 'button'
  cancel.id = 'remote-cancel'
  cancel.hidden = true
  line.append(cancel)
  const status = el('p', undefined, 'companion-note')
  status.id = 'remote-status'
  status.setAttribute('role', 'status')
  if (remote) {
    const sources = [remote.url, ...(remote.rigUrl ? [remote.rigUrl] : []), ...(remote.via ?? [])]
    const domains = [...new Set(sources.map((value) => new URL(value).host))].join('、')
    info.textContent =
      '远程引用 · ' + domains + (asset.file ? '。导出仅保存链接。' : '。尚未联网，文件中仅有链接。')
    if (!asset.file) {
      const empty = el('div')
      empty.id = 'remote-waiting'
      empty.append(
        icon(CloudDownload, 36),
        el('h3', '远程伴侣尚未载入'),
        el('p', '来源为 ' + domains),
        load,
        cancel,
        status,
      )
      host.closest('#room')?.append(empty)
      signal.addEventListener('abort', () => empty.remove(), { once: true })
    }
  } else info.textContent = '仅加载有权使用的公开资产。导出只保留链接。'
  if (document.body.hasAttribute('data-home'))
    info.textContent = '仅加载有权使用的公开资产。分享房间不含个人模型和远程链接。'
  const list = el('div')
  list.id = 'remote-results'
  const updateRig = () => {
    rig.hidden = !/\.spz(?:[?#].*)?$/i.test(url.value.trim()) || (pinned && !remote?.rigUrl)
  }
  url.oninput = () => {
    list.replaceChildren()
    status.textContent = ''
    if (url.value.trim() !== remote?.url) rig.value = ''
    updateRig()
  }
  updateRig()
  for (const input of [url, rig])
    input.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault()
        load.click()
      }
    }
  function showFiles(files: RemoteEntry[]) {
    status.textContent =
      '发现 ' + files.length + ' 个文件，点击从 ' + new URL(files[0].url).hostname + ' 加载。'
    list.replaceChildren()
    let index = 0
    function more() {
      const end = Math.min(index + 40, files.length)
      for (; index < end; index++) {
        const file = files[index]
        const link = button(file.path, () => run(file, files))
        link.append(icon(CloudDownload, 16))
        link.title = file.url
        link.dataset.kind = file.kind
        list.append(link)
      }
      if (index < files.length) {
        const next = button('显示更多', () => {
          next.remove()
          more()
        })
        list.append(next)
      }
    }
    more()
  }
  function progress(text: string) {
    if (!signal.aborted) status.textContent = text
  }
  async function run(choice?: RemoteEntry, files?: RemoteEntry[]) {
    if (signal.aborted || load.disabled) return
    if (!navigator.onLine) return progress('当前离线，请联网后加载，或直接从本机导入模型。')
    if (!choice && !url.value.trim()) return progress('请粘贴公开的 HTTP 或 HTTPS 地址。')
    const job = begin()
    const active = AbortSignal.any([signal, job.signal, AbortSignal.timeout(120000)])
    load.disabled = url.disabled = rig.disabled = list.inert = true
    cancel.hidden = false
    load.hidden = true
    cancel.onclick = () => job.abort()
    try {
      let links: RemoteReference
      if (pinned && remote) links = remote
      else {
        if (!choice) {
          list.replaceChildren()
          progress('正在识别地址并查询公开目录…')
          const result = await discoverRemoteAssets(url.value, active)
          active.throwIfAborted()
          if (result.repository) return showFiles(result.files)
          choice = result.files[0]
        }
        links = companionLinks(choice, files, rig.hidden ? undefined : rig.value.trim(), remote)
      }
      const result = await downloadCompanion(links, active, progress)
      active.throwIfAborted()
      progress('正在校验模型…')
      const high =
        !!host.closest('#companion-panel')?.querySelector<HTMLInputElement>('#splat-high')?.checked &&
        matchMedia('(pointer: fine) and (min-width: 900px)').matches
      await select(result.id, result.file, {
        remote: result.remote,
        rig: result.rig,
        signal: active,
        high,
      })
    } catch (e) {
      if (signal.aborted) return
      progress(
        job.signal.aborted
          ? '已取消加载。'
          : active.aborted
            ? '下载超时，请检查链接或改用本地文件。'
            : message(e),
      )
    } finally {
      load.hidden = load.disabled = url.disabled = rig.disabled = list.inert = false
      cancel.hidden = true
    }
  }
  area.append(title, line, rig, info)
  if (!status.parentElement) area.append(status)
  area.append(list)
  host.append(area)
}
