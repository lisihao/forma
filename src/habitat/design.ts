import workspace from '../../examples/design/coastal.json'
import { plugins } from '../plugins/catalog'
import { Box, ImagePlus, Mail, Download } from 'lucide'
import {
  btn,
  button,
  byId,
  close,
  el,
  feedback,
  icon,
  message,
  report,
  sheet,
} from '../studio/controls'
import { photoSolidSchema } from '../../plugins/widget-photo-solid'
import { exportPhotoGLB } from '../../plugins/widget-photo-solid/export'
import { matchLocalAsset } from '../assets-hub/visual-match'
import { schema as forge } from '../../plugins/forge-sculta/artifact'
import { exportForgeGLB } from '../../plugins/forge-sculta/export'
import { habitatProject, type HabitatView } from '../composer/habitat'
import type { Approval, StudioSession } from '../composer/studio'
import {
  compilePhotoDesign,
  compileMatchedDesign,
  photoResult,
  type DisplayDesign,
  type PhotoResult,
} from '../world-ir/photo-design'
import type { WorldIR } from '../world-ir/ir'
import type { WorldResult } from '../world-ir/compiler'
import { reviseAssembly } from '../world-planner/assembly'

type Host = {
  frame(view: string): void
  current(): StudioSession
  source(): WorldIR | undefined
  refresh(): void
  adopt(owner: StudioSession, approval: Approval, result: WorldResult, previous: WorldIR): void
  prepare(): void
}
type Page =
  | { phase: 'select' }
  | { phase: 'busy'; abort: AbortController }
  | { phase: 'review'; approval: Approval; result: WorldResult; ready: boolean }
  | { phase: 'closed' }
type Status = { depth: boolean; apple: boolean; sample: boolean }
type Item = { id: string; subject: string; from: string; date: string }
type Attachment = { id: string; name: string; mime: string; size: number }
type ImageInput = { mime: string; data: string }
const local = () =>
  location.protocol === 'http:' &&
  import.meta.env?.DEV &&
  ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
function action(id: string, text: string, fn: () => unknown) {
  const b = button(text, fn)
  b.id = id
  return b
}
function label(t: string, c: HTMLElement) {
  const row = el('label', t)
  row.append(c)
  return row
}
function option(id: string, items: Record<string, string>, selected: string) {
  const field = el('select')
  field.id = id
  for (const [key, title] of Object.entries(items)) field.add(new Option(String(title), key))
  field.value = selected
  return field
}
function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((done, reject) => {
    signal.throwIfAborted()
    const timer = setTimeout(done, ms)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(Error('已取消'))
      },
      { once: true },
    )
  })
}

export function studioAsset(view: HabitatView) {
  const items = view.spec.widgets
  return view.spec.meta.id === workspace.world.id &&
    items?.length === 1 &&
    items[0].asset &&
    items[0].type === 'forge'
    ? items[0]
    : undefined
}
async function exportCurrent(view: HabitatView) {
  const item = studioAsset(view) ?? view.spec.widgets?.find((w) => w.type === 'photo-solid')
  if (!item) return
  let data: ArrayBuffer
  if (item.type === 'forge') data = await exportForgeGLB(forge.parse(item.config))
  else {
    const input = photoSolidSchema.parse(item.config)
    if (input.progress !== 3) throw Error('请先完成上色，再导出模型。')
    data = await exportPhotoGLB(input)
  }
  const a = el('a'),
    href = URL.createObjectURL(new Blob([data], { type: 'model/gltf-binary' }))
  a.href = href
  a.download = 'Forma-Design.glb'
  a.click()
  setTimeout(() => URL.revokeObjectURL(href), 15000)
}

export function designTools(host: Host) {
  const tools = byId('design-tools'),
    open = btn('design-open'),
    glb = btn('design-glb')
  open.prepend(icon(ImagePlus, 17))
  glb.prepend(icon(Download, 16))
  const views = option(
    'design-view',
    { desk: '围桌', front: '正面', right: '侧面', back: '背面', top: '俯看' },
    'desk',
  )
  views.setAttribute('aria-label', '检视角度')
  views.onchange = () => host.frame(views.value)
  tools.append(views)
  let activeWorld: StudioSession | undefined
  open.onclick = () => {
    const source = host.source()
    if (source && local()) {
      host.prepare()
      openBrief(host, source)
    }
  }
  let shown: HabitatView
  glb.onclick = async () => {
    if (glb.disabled) return
    glb.disabled = true
    try {
      await exportCurrent(shown)
    } catch (e) {
      report(e)
    } finally {
      glb.disabled = false
    }
  }
  return (view: HabitatView, ready: boolean) => {
    shown = view
    const matched = studioAsset(view)
    views.hidden = !matched
    byId('room').toggleAttribute('data-design-object', !!matched)
    if (!matched) activeWorld = undefined
    else if (ready && activeWorld !== host.current()) {
      activeWorld = host.current()
      views.value = 'desk'
      host.frame('desk')
    }
    const specimen = matched ?? view.spec.widgets?.find((w) => w.type === 'photo-solid')
    glb.hidden = !specimen
    open.hidden =
      !local() ||
      (!matched &&
        !view.spec.widgets?.some(
          (w) => plugins.widgets.get(w.type)?.assembly || plugins.widgets.get(w.type)?.programs?.length,
        )) ||
      !host.source()
    tools.hidden = !ready || (glb.hidden && open.hidden)
  }
}

function openBrief(host: Host, source: WorldIR) {
  const owner = host.current(),
    revision = owner.revision
  if (owner.status !== 'idle') return
  const modal = byId<HTMLDialogElement>('sheet')
  const flow = el('div', undefined, 'design-flow')
  const lifetime = new AbortController(),
    key = crypto.randomUUID()
  let page: Page = { phase: 'select' }
  let hasMail = false
  let selected: ImageInput | undefined
  let settings: Status | undefined
  const line = el('output')
  line.id = 'design-status'
  line.setAttribute('aria-live', 'polite')
  const request = async <T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T> => {
    const response = await fetch('/api/design', {
      method: 'POST',
      cache: 'no-store',
      credentials: 'omit',
      signal,
      headers: { 'Content-Type': 'application/json', 'X-Forma-Selection': key },
      body: JSON.stringify(body),
    })
    if (!response.headers.get('content-type')?.includes('application/json'))
      throw Error('请使用本机开发服务打开设计工作台。')
    const result = await response.json()
    if (!response.ok) throw Error(result.error || '本次请求未完成')
    return result
  }
  function forget() {
    if (hasMail) void request({ op: 'forget' }).catch(() => {})
    hasMail = false
  }
  function abandon() {
    if (page.phase === 'closed') return
    if (page.phase === 'busy') page.abort.abort()
    const rollback = page.phase === 'review' && owner.approval === page.approval
    page = { phase: 'closed' }
    lifetime.abort()
    forget()
    selected = undefined
    preview.removeAttribute('src')
    flow.replaceChildren()
    if (rollback) {
      owner.cancel()
      host.refresh()
    }
  }
  const live = () =>
    !lifetime.signal.aborted &&
    modal.open &&
    flow.isConnected &&
    host.current() === owner &&
    owner.revision === revision
  const file = el('input'),
    brief = el('textarea'),
    query = el('input')
  file.id = 'design-file'
  file.type = 'file'
  file.accept = 'image/jpeg,image/png,image/webp'
  file.hidden = true
  const choose = action('design-choose', '本机图片', () => file.click())
  choose.prepend(icon(ImagePlus, 17))
  const mail = action('design-mail', '从 Gmail 选择', () => {
    if (!mailbox.hidden) {
      forget()
      mailbox.hidden = true
      return
    }
    reset()
    mailbox.hidden = false
    query.focus()
  })
  mail.prepend(icon(Mail, 17))
  const sources = el('div', undefined, 'design-pair')
  sources.append(mail, choose, file)
  const mailbox = el('div', undefined, 'design-mailbox'),
    rows = el('div', undefined, 'design-rows')
  mailbox.hidden = true
  query.id = 'design-query'
  query.type = 'search'
  query.maxLength = 500
  query.placeholder = '输入主题或 Gmail 搜索条件'
  query.setAttribute('aria-label', 'Gmail 搜索条件')
  const search = action('design-search', '搜索', searchMail)
  query.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      search.click()
    }
  }
  const bar = el('div', undefined, 'design-line')
  bar.append(query, search)
  mailbox.append(bar, el('p', '只列出匹配的邮件。选中一封后查看附件清单。'), rows)
  const preview = el('img'),
    reference = el('div', undefined, 'design-reference')
  preview.alt = '仅在本机查看的参考样品'
  const remove = action('design-clear', '移除', reset)
  reference.append(preview, remove)
  reference.hidden = true
  const planner = option(
    'design-provider',
    {
      asset: '完整三维物件 · 匹配已有资产',
      apple: '单图浮雕 · Apple 本机设计',
      manual: '单图浮雕 · 手动设定',
    },
    'asset',
  )
  planner.setAttribute('aria-label', '本机设计方式')
  brief.id = 'design-brief'
  brief.rows = 2
  brief.maxLength = 600
  brief.placeholder = '例如，做成一件摆件，配深色椭圆底座'
  const job = label('设计要求（选填）', brief)
  const approve = el('input')
  approve.type = 'checkbox'
  approve.id = 'design-consent'
  approve.onchange = sync
  const grant = el('label', undefined, 'design-grant')
  const scope = el('span')
  grant.append(approve, scope)
  const submit = action('design-submit', '生成设计提案', design)
  submit.className = 'design-main'
  submit.prepend(icon(Box, 17))
  const inputs = el('fieldset')
  inputs.append(sources, mailbox, reference, job, planner, grant, submit)
  const exit = action('design-stop', '取消并清除', () => {
    abandon()
    close()
  })
  flow.append(inputs, line, exit)
  function chooseRoute() {
    const matching = planner.value === 'asset'
    job.hidden = planner.value !== 'apple'
    approve.checked = false
    submit.lastChild!.textContent = matching ? '查找三维原件' : '生成单图浮雕'
    scope.textContent = matching
      ? '允许在本机用图片匹配资产。未找到时停止，图片不会写进作品。'
      : '允许在本机生成单图浮雕。背面为估计曲面，导出文件包含照片纹理。'
    line.textContent = matching
      ? ''
      : !settings?.depth
        ? '请先配置本机估深模型。'
        : planner.value === 'apple' && !settings.apple
          ? '本机设计模型尚未就绪。'
          : ''
    sync()
  }
  planner.onchange = chooseRoute
  function sync() {
    inputs.disabled = page.phase === 'busy'
    submit.disabled =
      !selected ||
      !approve.checked ||
      (planner.value !== 'asset' &&
        (!settings?.depth || (planner.value === 'apple' && !settings.apple))) ||
      page.phase !== 'select'
    flow.setAttribute('aria-busy', String(inputs.disabled))
  }
  function reset() {
    selected = undefined
    forget()
    approve.checked = false
    reference.hidden = true
    preview.removeAttribute('src')
    file.value = ''
    rows.replaceChildren()
    line.textContent = ''
    sync()
  }
  function select(input: ImageInput) {
    reset()
    selected = input
    preview.src = 'data:' + input.mime + ';base64,' + input.data
    reference.hidden = false
    mailbox.hidden = true
    query.value = ''
    sync()
  }
  async function busy(note: string, task: (signal: AbortSignal) => Promise<void>) {
    if (page.phase !== 'select') return
    const op: Page = { phase: 'busy', abort: new AbortController() }
    page = op
    line.textContent = note
    sync()
    try {
      await task(op.abort.signal)
      if (page === op && line.textContent === note) line.textContent = ''
    } catch (error) {
      if (page === op) line.textContent = message(error)
    } finally {
      if (page === op) {
        page = { phase: 'select' }
        sync()
      }
    }
  }
  file.onchange = () => {
    const f = file.files?.[0]
    if (!f) return
    reset()
    mailbox.hidden = true
    void busy('正在读取图片…', async () => {
      if (
        !['image/jpeg', 'image/png', 'image/webp'].includes(f.type) ||
        f.size > 8 * 1024 * 1024 ||
        !f.size
      )
        throw Error('请选择 8 MiB 以内的 PNG、JPEG 或 WebP。')
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',')[1])
        reader.onerror = () => reject(Error('图片读取失败'))
        reader.readAsDataURL(f)
      })
      if (live()) select({ data, mime: f.type })
    })
  }
  function searchMail() {
    if (!query.value.trim()) {
      line.textContent = '请先输入邮件主题或搜索条件。'
      return
    }
    rows.replaceChildren()
    hasMail = true
    return busy('正在查找邮件…', async (signal) => {
      const list = await request<Item[]>({ op: 'search', query: query.value.trim() }, signal)
      if (!live()) return
      for (const m of list) {
        const b = button('', () => images(m))
        b.append(el('strong', m.subject || '无主题'), el('span', [m.from, m.date].join('　')))
        rows.append(b)
      }
      if (!list.length) line.textContent = '没有匹配的邮件。'
    })
  }
  function images(m: Item) {
    return busy('正在列出图片附件…', async (signal) => {
      const files = await request<Attachment[]>({ op: 'images', message: m.id }, signal)
      if (!live()) return
      rows.replaceChildren(el('strong', m.subject))
      for (const image of files)
        rows.append(
          button('读取 ' + image.name + '　' + Math.ceil(image.size / 1024) + ' KB', () =>
            busy('正在读取所选附件…', async (controller) => {
              const attachment = await request<ImageInput>(
                { op: 'attachment', message: m.id, image: image.id, approved: true },
                controller,
              )
              if (live()) select(attachment)
            }),
          ),
        )
      if (!files.length) line.textContent = '这封邮件没有可用的图片附件。'
    })
  }
  async function design() {
    const input = selected
    if (!input || !approve.checked) return
    if (planner.value === 'asset')
      return busy('正在匹配三维原件…', async (signal) => {
        const match = await matchLocalAsset(input, signal)
        if (!match) throw Error('没有找到可靠的三维匹配。请换张轮廓更清楚的照片，或明确选择单图浮雕。')
        const { result, parts } = await compileMatchedDesign(workspace, match.uri)
        if (!live() || owner.status !== 'idle') throw Error('工作台已变化，请重新选择。')
        const approval = owner.preview(owner.begin(), habitatProject(result.spec))
        const proposal: Page = { phase: 'review', approval, result, ready: true }
        page = proposal
        selected = undefined
        preview.removeAttribute('src')
        flow.classList.add('design-review')
        flow.removeAttribute('aria-busy')
        byId('dialogTitle').textContent = match.title
        const accept = action('design-accept', '放上工作台', () => {
          if (!live() || page !== proposal || owner.approval !== approval) return
          host.adopt(owner, approval, result, source)
          abandon()
          close()
        })
        accept.className = 'design-main'
        const footer = el('div', undefined, 'design-pair')
        footer.append(exit, accept)
        const angles = el('div', undefined, 'design-pair')
        for (const [key, name] of [
          ['front', '正面'],
          ['right', '侧面'],
          ['back', '背面'],
          ['top', '俯看'],
        ])
          angles.append(button(name, () => host.frame(key)))
        flow.replaceChildren(
          el('strong', '复用已核验的 Sculta 资产'),
          el('p', parts.length + ' 个独立部件。请核对侧面和背面，采纳后可拆件改材质。'),
          angles,
          el('p', '本地图片匹配，未调用生成模型。'),
          footer,
        )
        host.refresh()
        host.frame('desk')
      })
    if (!settings?.depth) return
    await busy('正在估算前后距离并设计展示方案…', async (signal) => {
      const data = await request<unknown>(
        {
          op: 'design',
          input: {
            image: input.data,
            brief: planner.value === 'apple' ? brief.value : '',
            planner: planner.value,
            approved: true,
          },
        },
        signal,
      )
      const result = photoResult.parse(data)
      if (!live() || owner.status !== 'idle') throw Error('工作台已变化，请重新生成。')
      await review(result)
    })
  }
  async function review(result: PhotoResult) {
    const p = result.plan
    const values: DisplayDesign = {
      height: 28,
      depthPercent: p.depthPercent,
      angle: p.angle,
      stand: p.stand,
      finish: p.finish,
      tone: p.tone,
    }
    const compiled = await compilePhotoDesign(workspace, result, values)
    if (!live() || owner.status !== 'idle') throw Error('工作台已变化，请重新生成。')
    const draft = structuredClone(compiled.spec)
    reviseAssembly(draft, 'workpiece', { progress: 1 })
    const approval = owner.preview(owner.begin(), habitatProject(draft))
    const review: Page = { phase: 'review', approval, result: compiled, ready: false }
    page = review
    selected = undefined
    preview.removeAttribute('src')
    brief.value = ''
    flow.classList.add('design-review')
    flow.removeAttribute('aria-busy')
    const notes = el('div', undefined, 'design-notes')
    notes.append(
      el('strong', p.title),
      el('p', p.observation),
      el('p', '背面为推断的素色曲面，尺寸与材质请按实物核对。'),
    )
    const usage = result.usage
    const details = el('details')
    details.id = 'design-bill'
    details.append(
      el('summary', '推理与尺寸依据'),
      el(
        'p',
        [
          result.proposer === 'manual'
            ? '手动展示设置'
            : result.vision
              ? 'Apple 本机图像理解'
              : '本机视觉分类与语言模型',
          result.proposer === 'manual'
            ? ''
            : (usage ? usage.input + ' 输入 / ' + usage.output + ' 输出 Token' : 'Token 未知') +
              '，' +
              Math.round(result.elapsedMs) +
              ' ms',
          'Depth Anything V2 推理 ' + Math.round(result.depth.inferenceMs) + ' ms',
          '高度初值为展示设定，单图背面采用推断的素色曲面。',
        ]
          .filter(Boolean)
          .join('。'),
      ),
    )
    const controls = el('div', undefined, 'design-fields')
    const accept = action('design-accept', '采纳设计', () => {
      if (!live() || page !== review || !review.ready || owner.approval !== review.approval) return
      host.adopt(owner, review.approval, review.result, source)
      abandon()
      close()
      feedback('已放上工作台。点「对话」改尺寸，或导出 GLB。')
    })
    accept.className = 'design-main'
    accept.disabled = true
    const amend = () => {
      if (!live() || page !== review || !review.ready) return
      const updated = structuredClone(compiled.spec)
      const item = updated.widgets![0]
      item.config = photoSolidSchema.parse({
        ...(item.config as object),
        height: values.height,
        depth: values.depthPercent,
        stand: values.stand,
        angle: values.angle,
        tone: values.tone,
        finish: values.finish,
      })
      review.approval = owner.amend(review.approval, habitatProject(updated))
      review.result = {
        ...compiled,
        spec: updated,
        ir: { ...compiled.ir, objects: [{ kind: 'widget', ...item }] },
      }
      host.refresh()
    }
    for (const [k, title, min, max, unit] of [
      ['height', '主体高度', 10, 50, 'cm'],
      ['depthPercent', '厚度比例', 8, 80, '%'],
      ['angle', '展示转角', -180, 180, '°'],
    ] as const) {
      const field = el('input'),
        value = el('output')
      field.type = 'range'
      field.id = 'design-' + k
      field.min = String(min)
      field.max = String(max)
      field.value = String(values[k])
      const show = () => {
        value.textContent = field.value + ' ' + unit
      }
      field.oninput = show
      field.onchange = () => {
        values[k] = field.valueAsNumber
        amend()
      }
      show()
      const row = label(title, field)
      row.append(value)
      controls.append(row)
    }
    const stand = option(
      'design-stand',
      { oval: '椭圆台', plinth: '方台', none: '无另加底座' },
      values.stand,
    )
    const tone = option(
      'design-tone',
      { ivory: '象牙白', charcoal: '炭灰', bronze: '古铜', pearl: '珍珠灰', wine: '酒红' },
      values.tone,
    )
    const finish = option(
      'design-finish',
      { stone: '石材', oak: '木质', metal: '金属', matte: '哑光' },
      values.finish,
    )
    const materials = el('div', undefined, 'design-materials')
    for (const [item, name] of [
      [stand, '承托'],
      [tone, '配色'],
      [finish, '材质'],
    ] as const) {
      item.setAttribute('aria-label', name)
      item.onchange = () => {
        values.stand = stand.value as DisplayDesign['stand']
        values.tone = tone.value as DisplayDesign['tone']
        values.finish = finish.value as DisplayDesign['finish']
        amend()
      }
      materials.append(item)
    }
    const footer = el('div', undefined, 'design-pair')
    footer.append(exit, accept)
    controls.hidden = materials.hidden = true
    flow.replaceChildren(notes, line, controls, materials, details, footer)
    byId('dialogTitle').textContent = '在桌上试样'
    modal.scrollTop = 0
    try {
      for (const progress of [1, 2, 3]) {
        if (progress > 1) {
          await pause(760, lifetime.signal)
          if (!live() || page !== review) return
          reviseAssembly(draft, 'workpiece', { progress })
          review.approval = owner.amend(review.approval, habitatProject(draft))
        }
        line.textContent = ['生成承托…', '构建主体…', '请核对侧面与厚度，再决定是否采纳。'][
          progress - 1
        ]
        host.refresh()
      }
      controls.hidden = materials.hidden = false
      review.ready = true
      accept.disabled = false
    } catch (e) {
      if (!lifetime.signal.aborted) {
        abandon()
        close()
        report(e)
      }
    }
  }
  modal.addEventListener('close', abandon, { once: true })
  window.addEventListener('pagehide', abandon, { signal: lifetime.signal })
  sheet('从样品照片开始', flow)
  chooseRoute()
  void request<Status>({ op: 'status' }, lifetime.signal)
    .then((info) => {
      if (!live()) return
      settings = info
      if (info.sample) mail.lastChild!.textContent = '合成邮件'
      sync()
    })
    .catch((e) => {
      if (live()) line.textContent = message(e)
    })
}
