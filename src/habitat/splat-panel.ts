import { Upload } from 'lucide'
import { supportsSplatGrip } from '../../plugins/actor-splat-gnm/protocol'
import { button, el, message } from '../studio/controls'
import { readSplatFiles, splatId, type ActorSource, type SelectActor } from './splat-package'

export const desktopBudget = () => matchMedia('(pointer: fine) and (min-width: 900px)').matches

/** Mounted only for the selected actor. The service controls belong to this
 * one open panel, never to the world, saved template or a preferences store. */
export function splatPanel(
  panel: HTMLElement,
  asset: ActorSource | undefined,
  select: SelectActor,
  signal: AbortSignal,
  begin: () => AbortController,
  importFiles: (files: File[], signal: AbortSignal, high?: boolean) => Promise<void>,
) {
  const area = el('div', undefined, 'splat-tools')
  const current = asset?.splat
  const note = el('p', undefined, 'companion-note')
  note.id = 'splat-source'
  note.setAttribute('role', 'status')
  if (!asset?.remote || asset.file) {
    const capable = supportsSplatGrip(current?.rig)
    const label = capable
      ? '支持亲手操作'
      : current?.rig?.bones.length
        ? '右臂或掌心数据不完整'
        : '仅整体姿态'
    note.append(el('strong', label))
    if (!capable)
      note.append(
        current?.rig?.bones.length
          ? '，请换用包含抓握数据的配套骨骼文件'
          : '，需同时导入 splat-rig.json 才可亲手操作',
      )
    note.append('。')
    if (current && asset?.file) {
      const details = [asset.file.name, current.count.toLocaleString('zh-CN') + ' 点']
      if (current.rig?.bones.length) details.push(current.rig.bones.length + ' 个骨骼分区')
      if (document.body.hasAttribute('data-home')) details.push('分享房间不含本机模型')
      else if (!asset.remote)
        details.push('离线文件约增加 ' + (asset.sizeDelta / 1e6).toFixed(2) + ' MB')
      note.append(details.join('，') + '。')
    } else {
      note.append(
        '当前为 3DGS 渲染自检占位体，请通过 Colab / 本地 NVIDIA GPU 工坊生成您的真人 .spz 伴侣导入。',
      )
    }
  }
  const entry = el('input')
  entry.type = 'file'
  entry.hidden = true
  entry.multiple = true
  entry.accept = '.spz,.json'
  entry.dataset.importActor = splatId
  const drop = button('选择或拖入 .spz', () => entry.click(), Upload, 'primary')
  drop.id = 'splat-import'
  const guide = el(
    'p',
    '骨骼文件也可命名为「模型名.splat-rig.json」。仅导入有权分享的模型。',
    'companion-note',
  )
  const status = el('p', undefined, 'companion-note')
  status.id = 'splat-status'
  status.setAttribute('role', 'status')
  const high = el('input')
  high.type = 'checkbox'
  high.id = 'splat-high'
  high.checked = (current?.count ?? 0) > 250_000
  const budget = el('label', undefined, 'splat-budget')
  if (desktopBudget()) {
    budget.append(high, el('span', '桌面放宽至 100 万点，会增加显存占用和加载时间。'))
  } else budget.append(el('span', '本设备最多载入 25 万点。'))
  const gpu = el('details')
  gpu.id = 'splat-gpu'
  const title = el('summary', '用一张照片生成')
  const open = el('div', undefined, 'splat-tools')
  gpu.append(title, open)
  gpu.ontoggle = () => {
    if (gpu.open && gpu.isConnected) gpu.scrollIntoView({ block: 'nearest' })
  }
  const remote = !document.getElementById('portable')
  const generate = button('上传照片并生成', run, undefined, 'primary')
  generate.id = 'splat-generate'
  const photo = el('input')
  photo.type = 'file'
  photo.id = 'splat-photo'
  photo.accept = 'image/jpeg,image/png,image/webp'
  const url = el('input'),
    token = el('input')
  url.id = 'splat-url'
  url.type = 'url'
  url.placeholder = 'https://gpu.example.org'
  token.id = 'splat-token'
  token.type = 'password'
  token.placeholder = 'Bearer Token'
  for (const input of [url, token]) {
    input.autocomplete = 'off'
    input.spellcheck = false
    input.autocapitalize = 'none'
  }
  const label = (text: string, input: HTMLInputElement) => {
    const row = el('label', text)
    row.append(input)
    return row
  }
  const clear = () => {
    token.value = url.value = photo.value = ''
  }
  signal.addEventListener('abort', clear, { once: true })
  if (remote)
    open.append(
      label('云端或本地 GPU 服务 URL', url),
      label('服务令牌', token),
      label('已获授权的全身照，最大 12 MiB', photo),
      el('p', '照片传至指定服务。令牌仅用于本次请求。', 'companion-note'),
      generate,
    )
  else
    open.append(
      el('p', '离线播放器不连接生成服务。请在联网版生成，或在这里导入本地文件。', 'companion-note'),
    )
  let busy: AbortController | undefined
  const cancel = button('取消等待', () => busy?.abort())
  cancel.hidden = true
  async function load(files?: File[]) {
    if (busy || signal.aborted) return
    const job = (busy = begin())
    const active = AbortSignal.any([signal, job.signal, AbortSignal.timeout(620_000)])
    status.textContent = files ? '正在校验本地文件…' : '等待 GPU 生成，完成后将自动载入。'
    generate.disabled = drop.disabled = high.disabled = true
    cancel.hidden = !!files
    try {
      if (files && files.filter((file) => /\.(spz|vrm)$/i.test(file.name)).length > 1) {
        await importFiles(files, active, high.checked && desktopBudget())
        return
      }
      const result = files
        ? await readSplatFiles(files)
        : await (
            await import('./splat-client')
          ).generateSplatCompanion({
            url: url.value.trim(),
            token: token.value,
            photo: photo.files![0],
            signal: active,
          })
      active.throwIfAborted()
      await select(splatId, result.file, {
        rig: result.rig,
        high: high.checked && desktopBudget(),
        signal: active,
      })
      active.throwIfAborted()
    } catch (error) {
      if (!signal.aborted)
        status.textContent = active.aborted
          ? '已停止等待。服务端可能仍在生成，请先核对任务状态。'
          : message(error)
    } finally {
      if (!files) clear()
      generate.disabled = drop.disabled = high.disabled = false
      cancel.hidden = true
      busy = undefined
    }
  }
  function run() {
    if (!remote) return
    if (!url.value.trim() || !token.value || !photo.files?.length) {
      status.textContent = '请填写服务 URL、令牌，并选择一张全身照。'
      return
    }
    return load()
  }
  entry.onchange = () => {
    const files = Array.from(entry.files ?? [])
    entry.value = ''
    if (files.length) void load(files)
  }
  // Consume file drops throughout the fitting room so the global tabular
  // importer cannot also read the model bytes as a spreadsheet.
  const zone = panel.closest<HTMLElement>('#room') ?? panel
  zone.addEventListener(
    'dragover',
    (e) => {
      e.preventDefault()
      e.stopPropagation()
      drop.dataset.over = 'true'
    },
    { signal },
  )
  zone.addEventListener(
    'dragleave',
    () => {
      delete drop.dataset.over
    },
    { signal },
  )
  zone.addEventListener(
    'drop',
    (e) => {
      e.preventDefault()
      e.stopPropagation()
      delete drop.dataset.over
      const files = Array.from(e.dataTransfer?.files ?? [])
      if (files.length) void load(files)
    },
    { signal },
  )
  if (note.textContent) area.append(note)
  area.append(entry, drop, guide)
  if (asset) {
    if (current?.rig) {
      const { author, license } = current.rig.attribution
      area.append(el('p', author + ' / ' + license, 'companion-note'))
    }
    const reset = button('恢复管线自检体', () => select(splatId, null))
    reset.id = 'splat-reset'
    area.append(reset)
  }
  area.append(budget, gpu, status, cancel)
  panel.append(area)
}
