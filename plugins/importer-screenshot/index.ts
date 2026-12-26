import { z } from 'zod'
import type { FormaPlugin, ImportReviewContext } from '../../src/plugins/types'
import type { HabitatSpec } from '../../src/composer/habitat'
import { plugins } from '../../src/plugins/runtime'
import manifest from './plugin.json'
import { sampleImages } from './sample-images'
import {
  analysePixels,
  draftSchema,
  empty,
  examples,
  requestVision,
  type Data,
  type ModelData,
  type Draft,
} from './analysis'
export { analysePixels, draftSchema, extraction, requestVision } from './analysis'

function shape(base: HabitatSpec, value: Draft): HabitatSpec {
  const d = draftSchema.parse(value),
    data = d.data
  if (!plugins.worlds.get(d.skin) || !plugins.lenses.get(d.camera))
    throw Error('选择的世界或镜头已停用，请重新选择')
  return {
    meta: {
      id: 'screenshot-project',
      title: data.title,
      skin: d.skin,
      camera: d.camera,
      budget: data.budget,
      measure: {
        unit: data.unit,
        amount: '计入总量',
        budget: '阈值',
        surplus: '余量',
        over: '超额',
        tasks: '待办',
      },
    },
    ledger: data.ledger.map((v, i) => ({ ...v, id: `item${i + 1}` })),
    tasks: data.tasks.map((v, i) => ({ ...v, id: `task${i + 1}` })),
    character: {
      ...base.character,
      role: '空间助手',
      greeting: data.ledger.length
        ? '已计入 {spent} {unit}，余量 {surplus} {unit}。'
        : '已完成 {completed} 项，还有 {pending} 项待办。',
      lines: [],
    },
    // Only the reviewed values enter the host. Expressions are authored
    // here, never assembled from text or arbitrary model instructions.
    envBindings: data.ledger.length
      ? [
          {
            id: 'balance',
            title: '总量与阈值',
            when: 'budget > 0',
            target: 'scaleTilt',
            value: '(spent / budget - 1) * 0.6',
            unit: 'rad',
          },
          { id: 'lamp', title: '超额亮灯', when: 'over > 0', target: 'lampGlow', value: '1' },
          { id: 'window', title: '阈值内放晴', when: 'spent <= budget', target: 'weather', value: '1' },
        ]
      : [
          {
            id: 'progress',
            title: '任务完成进度',
            when: 'totalTasks > 0',
            target: 'scaleTilt',
            value: '(pending / totalTasks - 0.5) * 0.56',
            unit: 'rad',
          },
          {
            id: 'tree',
            title: '完成任务结果',
            when: 'completed > 0',
            target: 'fruitCount',
            value: 'completed',
          },
          { id: 'window', title: '完成任务放晴', when: 'pending == 0', target: 'weather', value: '1' },
        ],
    portals: [],
  }
}
const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  )
function review(ctx: ImportReviewContext<Draft>) {
  const root = ctx.root
  let epoch = 0,
    controller: AbortController | undefined,
    image = '',
    selected: ModelData = structuredClone(empty),
    dead = false
  const clear = () => {
    epoch++
    if (controller) {
      controller.abort()
      const status = root.querySelector<HTMLElement>('[data-shot-status]')
      if (status) status.textContent = '已取消上一次提取。'
    }
    controller = undefined
    const send = root.querySelector<HTMLButtonElement>('[data-shot-vision]')
    if (send) send.disabled = ctx.offline
    ctx.preview(undefined)
  }
  root.innerHTML = `
    <div class="shot-review">
      <div class="shot-intro">
        <div><strong>从截图开始</strong><p>PNG、JPEG 或 WebP，最多 10 MB。</p></div>
        <label class="shot-upload">选择图片<input data-shot-file type="file" accept="image/png,image/jpeg,image/webp"></label>
      </div>
      <div class="shot-examples" aria-label="随包示例">
        <button type="button" data-shot-example="0"><img src="${sampleImages[0]}" alt="个人消费账单示例"><span>个人消费账单 <small>随包虚构示例</small></span></button>
        <button type="button" data-shot-example="1"><img src="${sampleImages[1]}" alt="团队任务看板示例"><span>团队任务看板 <small>随包虚构示例</small></span></button>
      </div>
      <div data-shot-work hidden>
        <div class="shot-analysis">
          <img data-shot-image alt="所选截图">
          <div><strong data-shot-source></strong><p data-shot-notice></p><p data-shot-mood></p></div>
        </div>
        <p class="shot-summary" data-shot-summary></p>
        <div class="shot-selects">
          <label>推荐世界皮肤<select data-shot-skin></select></label>
          <label>推荐镜头<select data-shot-camera></select></label>
        </div>
        <details class="shot-editor">
          <summary>核对与编辑内容</summary>
          <p>示例为随包参考结构；模型结果和手动内容请逐项核对。</p>
          <div class="shot-config">
            <label>空间名称<input data-shot-title maxlength="40"></label>
            <label>单位<input data-shot-unit maxlength="12"></label>
            <label>阈值<input data-shot-budget type="number" min="0.01" max="9999999" step="0.01" placeholder="请填写"></label>
          </div>
          <section><div class="shot-section-head"><strong>账目</strong><button type="button" data-shot-add="ledger">添加账目</button></div><div data-shot-ledger></div></section>
          <section><div class="shot-section-head"><strong>任务</strong><button type="button" data-shot-add="tasks">添加任务</button></div><div data-shot-tasks></div></section>
        </details>
        <details class="shot-vision"><summary>配置视觉模型并提取文字</summary>
          <p>仅点击发送时上传完整图片；密钥仅保存在本次页面内。服务商可能收费，金额由其决定。</p>
          <div class="shot-config">
            <label>API 地址<input data-shot-url placeholder="http://127.0.0.1:11434/v1"></label>
            <label>模型名称<input data-shot-model></label>
            <label>API 密钥（可选）<input data-shot-key type="password" autocomplete="off"></label>
            <label>超时（毫秒）<input data-shot-timeout type="number" value="30000" min="100" max="120000"></label>
          </div>
          <button type="button" data-shot-vision ${ctx.offline ? 'disabled' : ''}>发送图片并提取</button>
          <p data-shot-status>${ctx.offline ? '离线模式：网络提取已禁用。' : ''}</p>
          <p data-shot-usage>尚未发送；token 用量未知。</p>
        </details>
      </div>
    </div>`
  const el = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!
  const skin = el<HTMLSelectElement>('[data-shot-skin]'),
    camera = el<HTMLSelectElement>('[data-shot-camera]')
  function syncOptions() {
    for (const [select, entries] of [
      [skin, plugins.worlds.list()],
      [camera, plugins.lenses.list()],
    ] as const) {
      const old = select.value
      select.innerHTML = entries
        .map((x) => `<option value="${escape(x.id)}">${escape(x.title)}</option>`)
        .join('')
      if (entries.some((x) => x.id === old)) select.value = old
    }
  }
  function read(): Draft {
    return draftSchema.parse({
      skin: skin.value,
      camera: camera.value,
      data: {
        ...selected,
        title: el<HTMLInputElement>('[data-shot-title]').value,
        unit: el<HTMLInputElement>('[data-shot-unit]').value,
        budget: Number(el<HTMLInputElement>('[data-shot-budget]').value),
        ledger: [...root.querySelectorAll<HTMLElement>('[data-shot-row=ledger]')].map((row) => ({
          name: field(row, 'name').value,
          amount: field(row, 'amount').value.trim() ? Number(field(row, 'amount').value) : NaN,
          category: field(row, 'category').value,
          included: (field(row, 'included') as HTMLInputElement).checked,
        })),
        tasks: [...root.querySelectorAll<HTMLElement>('[data-shot-row=tasks]')].map((row) => ({
          name: field(row, 'name').value,
          done: (field(row, 'done') as HTMLInputElement).checked,
          urgency: Number(field(row, 'urgency').value),
          tags: field(row, 'tags')
            .value.split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        })),
      },
    })
  }
  function publish() {
    ctx.preview(undefined)
    try {
      const d = read()
      ctx.preview(d)
      const total =
        d.data.ledger.filter((x) => x.included).reduce((n, x) => n + Math.round(x.amount * 100), 0) /
        100
      const summary = [
        d.data.ledger.length ? `${d.data.ledger.length} 笔账目 · 计入 ${total} ${d.data.unit}` : '',
        d.data.tasks.length
          ? `${d.data.tasks.length} 项任务 · ${d.data.tasks.filter((x) => !x.done).length} 项待完成`
          : '',
        `阈值 ${d.data.budget} ${d.data.unit}`,
      ]
        .filter(Boolean)
        .join('　 /　 ')
      el<HTMLElement>('[data-shot-summary]').textContent = summary
      ctx.error('')
    } catch (e) {
      el<HTMLElement>('[data-shot-summary]').textContent = '请展开“核对与编辑内容”补全有效数据。'
      const issue = e instanceof z.ZodError ? e.issues[0] : undefined
      const key = issue?.path.at(-1)
      const names: Record<string, string> = {
        title: '空间名称',
        unit: '单位',
        budget: '阈值',
        name: '名称',
        amount: '金额',
        category: '分类',
        tags: '标签',
        skin: '世界皮肤',
        camera: '镜头',
      }
      ctx.error(
        issue?.path.length
          ? `请检查${names[String(key)] ?? '内容'}，填写有效值。`
          : (issue?.message ?? '请检查内容，填写有效值。'),
      )
    }
  }
  const field = (row: HTMLElement, name: string) =>
    row.querySelector<HTMLInputElement>(`[data-field="${name}"]`)!
  function row(kind: 'ledger' | 'tasks', data?: Data['ledger'][number] | Data['tasks'][number]) {
    const node = document.createElement('div')
    node.className = 'shot-row'
    node.dataset.shotRow = kind
    if (kind === 'ledger') {
      const v = data as Data['ledger'][number] | undefined
      node.innerHTML = `<label>名称<input data-field="name" maxlength="32" value="${escape(v?.name ?? '')}"></label><label>金额<input data-field="amount" type="number" min="0" max="9999999" step="0.01" value="${v?.amount ?? ''}"></label><label>分类<input data-field="category" maxlength="18" value="${escape(v?.category ?? '')}"></label><label class="shot-check"><input data-field="included" type="checkbox" ${v?.included !== false ? 'checked' : ''}>计入</label><button type="button" data-shot-remove>删除</button>`
    } else {
      const v = data as Data['tasks'][number] | undefined
      node.innerHTML = `<label>任务名称<input data-field="name" maxlength="32" value="${escape(v?.name ?? '')}"></label><label>紧急度<select data-field="urgency"><option value="1">低</option><option value="2">中</option><option value="3">高</option></select></label><label>标签（逗号分隔）<input data-field="tags" value="${escape(v?.tags.join(', ') ?? '')}"></label><label class="shot-check"><input data-field="done" type="checkbox" ${v?.done ? 'checked' : ''}>完成</label><button type="button" data-shot-remove>删除</button>`
      field(node, 'urgency').value = String(v?.urgency ?? 2)
    }
    el<HTMLElement>(`[data-shot-${kind}]`).append(node)
  }
  function fields(data: ModelData) {
    selected = data
    el<HTMLInputElement>('[data-shot-title]').value = data.title
    el<HTMLInputElement>('[data-shot-unit]').value = data.unit
    el<HTMLInputElement>('[data-shot-budget]').value = data.budget === null ? '' : String(data.budget)
    el<HTMLElement>('[data-shot-ledger]').replaceChildren()
    el<HTMLElement>('[data-shot-tasks]').replaceChildren()
    data.ledger.forEach((v) => row('ledger', v))
    data.tasks.forEach((v) => row('tasks', v))
  }
  async function load(dataUrl: string, name: string, reference?: Data) {
    clear()
    const token = epoch
    image = ''
    root.querySelector('.shot-review')?.classList.remove('has-image')
    el<HTMLElement>('[data-shot-work]').hidden = true
    ctx.error('')
    try {
      const img = new Image()
      img.src = dataUrl
      await img.decode()
      if (dead || token !== epoch) return
      const canvas = document.createElement('canvas')
      const scale = Math.min(1, 256 / Math.max(img.naturalWidth, img.naturalHeight))
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
      const c = canvas.getContext('2d')
      if (!c) throw Error('无法读取图片像素')
      c.drawImage(img, 0, 0, canvas.width, canvas.height)
      const a = analysePixels(c.getImageData(0, 0, canvas.width, canvas.height).data)
      image = dataUrl
      el<HTMLElement>('[data-shot-status]').textContent = ctx.offline
        ? '离线模式，网络提取已禁用。'
        : ''
      el<HTMLElement>('[data-shot-usage]').textContent = '当前图片尚未发送。'
      syncOptions()
      const worlds = plugins.worlds.list()
      const preferred =
        a.brightness < 100 && plugins.worlds.get('night-atelier')
          ? 'night-atelier'
          : a.temperature === '暖色'
            ? 'jiangnan-study'
            : 'modern-studio'
      if (worlds.some((x) => x.id === preferred)) skin.value = preferred
      camera.value = plugins.lenses.get(a.brightness < 100 ? 'cinema' : 'clean')
        ? a.brightness < 100
          ? 'cinema'
          : 'clean'
        : camera.value
      root.querySelector('.shot-review')?.classList.add('has-image')
      el<HTMLElement>('[data-shot-work]').hidden = false
      el<HTMLImageElement>('[data-shot-image]').src = dataUrl
      el<HTMLElement>('[data-shot-source]').textContent = name
      el<HTMLElement>('[data-shot-mood]').textContent =
        `主色 ${a.color} · ${a.temperature} · 平均亮度 ${Math.round(a.brightness)}/255 · 暗/中/亮 ${a.distribution.join(' / ')}%`
      el<HTMLElement>('[data-shot-notice]').textContent = reference
        ? '随包虚构示例：结构由示例作者提供，并非识别结果。'
        : '仅提取画面氛围，请补填或配置视觉模型抽取文字'
      fields(structuredClone(reference ?? empty))
      if (!reference) {
        el<HTMLInputElement>('[data-shot-budget]').value = ''
        el<HTMLDetailsElement>('.shot-editor').open = true
      } else el<HTMLDetailsElement>('.shot-editor').open = false
      publish()
    } catch (e) {
      if (!dead && token === epoch)
        ctx.error('读取图片失败：' + (e instanceof Error ? e.message : '未知错误'))
    }
  }
  function file(f: File) {
    clear()
    image = ''
    root.querySelector('.shot-review')?.classList.remove('has-image')
    el<HTMLElement>('[data-shot-work]').hidden = true
    if (f.size > 10_000_000 || !f.size) {
      ctx.error('请选择不超过 10 MB 的 PNG、JPEG 或 WebP 图片')
      return
    }
    const token = epoch
    const reader = new FileReader()
    reader.onload = () => {
      if (dead || token !== epoch || typeof reader.result !== 'string') return
      // A browser may leave File.type empty. Derive the network MIME from
      // the actual signature and still require a successful pixel decode.
      const base64 = reader.result.slice(reader.result.indexOf(',') + 1)
      const signature = atob(base64.slice(0, 16))
      const mime = signature.startsWith('\x89PNG\r\n\x1a\n')
        ? 'png'
        : signature.startsWith('\xff\xd8\xff')
          ? 'jpeg'
          : signature.startsWith('RIFF') && signature.slice(8, 12) === 'WEBP'
            ? 'webp'
            : undefined
      if (!mime) return ctx.error('读取图片失败，请检查 PNG、JPEG 或 WebP 文件。')
      void load('data:image/' + mime + ';base64,' + base64, f.name)
    }
    reader.onerror = () => {
      if (!dead && token === epoch) ctx.error('读取图片失败')
    }
    reader.readAsDataURL(f)
  }
  root.addEventListener('change', (event) => {
    const t = event.target as HTMLInputElement
    if (t.matches('[data-shot-file]') && t.files?.[0]) {
      file(t.files[0])
      t.value = ''
    } else if (t.matches('[data-shot-skin],[data-shot-camera]')) {
      clear()
      publish()
    }
  })
  root.addEventListener('input', (event) => {
    const t = event.target as HTMLElement
    if (t.matches('[data-shot-url],[data-shot-model],[data-shot-key],[data-shot-timeout]')) {
      if (controller) clear()
      return
    }
    if (t.matches('[data-shot-title],[data-shot-unit],[data-shot-budget],[data-field]')) {
      clear()
      publish()
    }
  })
  root.addEventListener('click', (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>(
      '[data-shot-example],[data-shot-vision],[data-shot-add],[data-shot-remove]',
    )
    if (!target) return
    if (target.dataset.shotAdd) {
      clear()
      row(target.dataset.shotAdd as 'ledger' | 'tasks')
      publish()
      return
    }
    if (target.hasAttribute('data-shot-remove')) {
      clear()
      target.closest('[data-shot-row]')?.remove()
      publish()
      return
    }
    if (target.dataset.shotExample !== undefined) {
      const i = Number(target.dataset.shotExample)
      void load(sampleImages[i], i ? '团队任务看板' : '个人消费账单', examples[i])
      return
    }
    if (dead || !image || ctx.offline || ctx.signal.aborted || controller) return
    clear()
    const token = epoch
    controller = new AbortController()
    el<HTMLButtonElement>('[data-shot-vision]').disabled = true
    const usage = el<HTMLElement>('[data-shot-usage]')
    usage.textContent = '请求中；token 用量未知。'
    let usageKnown = false
    const status = el<HTMLElement>('[data-shot-status]')
    status.textContent = '正在提取，请稍候…'
    const settings = {
      baseUrl: el<HTMLInputElement>('[data-shot-url]').value,
      model: el<HTMLInputElement>('[data-shot-model]').value,
      apiKey: el<HTMLInputElement>('[data-shot-key]').value,
      timeoutMs: Number(el<HTMLInputElement>('[data-shot-timeout]').value),
    }
    void requestVision(
      settings,
      image,
      AbortSignal.any([controller.signal, ctx.signal]),
      ctx.offline,
      (value) => {
        if (!dead && token === epoch) {
          usageKnown = !!value
          usage.textContent = value
            ? `本次输入 ${value.input} token，输出 ${value.output} token；费用以服务商为准。`
            : '服务未提供 token 用量；费用以服务商为准。'
        }
      },
    )
      .then((data) => {
        if (dead || token !== epoch) return
        controller = undefined
        el<HTMLButtonElement>('[data-shot-vision]').disabled = ctx.offline
        fields(data)
        el<HTMLElement>('[data-shot-notice]').textContent =
          '视觉模型提取结果，请逐项核对。氛围：' + data.atmosphere
        status.textContent = '提取完成，请检查和修订。'
        publish()
      })
      .catch((e) => {
        if (dead || token !== epoch) return
        controller = undefined
        el<HTMLButtonElement>('[data-shot-vision]').disabled = ctx.offline
        if (!usageKnown) usage.textContent = '本次 token 用量未知；如请求已到达服务商，可能产生费用。'
        const message =
          e instanceof Error && e.name === 'TimeoutError'
            ? '请求超时'
            : e instanceof TypeError
              ? '无法连接服务，请检查地址和网络'
              : e instanceof Error
                ? e.message
                : '网络错误'
        status.textContent = '提取失败：' + message
        ctx.error(status.textContent)
      })
  })
  const dispose = () => {
    if (dead) return
    dead = true
    image = ''
    clear()
    root.replaceChildren()
  }
  ctx.signal.addEventListener('abort', dispose, { once: true })
  return { dispose, file }
}
const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    const registration = host.importers.register<Draft>({
      id: 'screenshot',
      title: '截图',
      accept(input) {
        return (
          ['image/png', 'image/jpeg', 'image/webp'].includes(input.mime ?? '') ||
          /\.(png|jpe?g|webp)$/i.test(input.name ?? '')
        )
      },
      infer() {
        throw Error('截图需要先在导入界面分析并核对')
      },
      shape,
      review,
    })
    return () => registration.dispose()
  },
}
export { shape }
export default plugin
