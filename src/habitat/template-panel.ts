import './template-panel.css'
import { assets, httpStore } from '../assets-hub/store'
import { siteResource } from '../site-url'
import { assetIdentity } from '../assets-hub/uri'
import { offlinePlayer } from '../assets-hub/simready'
import {
  describeTemplate,
  publicTemplatePath,
  type InstalledTemplate,
  type TemplateDescriptor,
  type TemplateFilter,
  type TemplateStore,
} from '../assets-hub/template-store'
import { assemblySchema } from '../composer/assembly'
import { changedPackage, projection, revisedTemplate } from '../world-ir/design-change'
import { assemblyTarget, parseAssemblyRequest, reviseAssembly } from '../world-planner/assembly'
import { habitatProject, readHabitat } from '../composer/habitat'
import type { Approval } from '../composer/studio'
import { button, byId, close, download, el, message, sheet } from '../studio/controls'
import { authorVariation, originalPackage } from '../world-ir/template-author'
import { facadeTemplate } from '../world-ir/design-inference'
import {
  packTemplate,
  templateByteLimit,
  verifyTemplatePackage,
  templateHash,
} from '../world-ir/design-template'
import { placeTemplate, revisePlacement } from '../world-ir/template-placement'
import type { Host } from './design-dialog'

const credits = { builtin_rule: '内置规则', ai_generated: 'AI 生成', author_supplied: '作者编写' }
function input(id: string, initial = '', limit = 40) {
  const field = el('input')
  field.id = 'template-' + id
  field.value = initial
  field.maxLength = limit
  return field
}
function select(id: string, entries: Record<string, string>) {
  const field = el('select')
  field.id = 'template-' + id
  for (const [k, label] of Object.entries(entries)) field.add(new Option(label, k))
  return field
}
function row(label: string, control: HTMLElement) {
  const wrap = el('label', label)
  wrap.append(control)
  return wrap
}
function action(id: string, title: string, fn: () => unknown, primary = false) {
  const item = button(title, fn)
  item.id = 'template-' + id
  if (primary) item.className = 'design-main'
  return item
}
function caption(entry: TemplateDescriptor) {
  return credits[entry.source] + ' / ' + entry.category + ' / ' + entry.style
}
// A rule example uses the same author as a photo review. Only the declarative
// result is visible to the loader, and its SHA-256 can be inspected or shared.
async function builtIn() {
  const template = facadeTemplate(
    {
      description: '带门廊和露台的两层住宅',
      roof: 'hip',
      storeys: 2,
      windows: 8,
      doors: 2,
      widthRatio: 2,
      wallColour: 'white',
      wallMaterial: 'plaster',
      roofTone: 'red',
      porch: 'present',
      terrace: 'present',
      uncertainty: '概念示例，实际尺度未知',
    },
    { width: 12, depth: 8.65 },
  )
  return packTemplate({
    ...template,
    title: '双层露台住宅',
    uri: 'asset://forma/terrace-house@1',
    style: '度假',
    tags: ['四坡顶', '露台', '门廊'],
  })
}

async function photo(file?: File) {
  if (!file) return
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024)
    throw Error('请选用不超过 8 MiB 的 PNG、JPEG 或 WebP')
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).split(',')[1])
    r.onerror = () => reject(Error('本机图片读取失败'))
    r.readAsDataURL(file)
  })
}

type Draft = Awaited<ReturnType<typeof placeTemplate>>
type Phase =
  | { kind: 'browse' }
  | { kind: 'loading'; job: AbortController }
  | { kind: 'preview'; approval: Approval; draft: Draft }
  | { kind: 'closed' }
export type TemplateStart = {
  mode?: 'library' | 'create' | 'save' | 'change'
  catalog?: boolean
  request?: string
  target?: string
  build?: boolean
  reference?: { mime: string; data: string }
}
export function openTemplates(host: Host, allowModel: boolean, start: TemplateStart = {}) {
  const session = host.current(),
    revision = session.revision
  const source = host.source()
  if (!source) throw Error('需要包含 World IR 的作者版蓝图')
  if (session.status !== 'idle' || session.readOnly) return
  const spec = readHabitat(session.current).spec
  const targets = spec.widgets?.filter((w) => w.type === 'assembly' && !w.asset && !w.shared) ?? []
  if (!targets.length) throw Error('当前世界没有独立装配物件')
  const local = assets.stores.find((s) => s.id === 'local')!.templates!
  const offline = offlinePlayer()
  const dialog = byId<HTMLDialogElement>('sheet')
  const root = el('div', undefined, 'design-flow template-workbench')
  const line = el('output')
  line.id = 'template-status'
  line.setAttribute('role', 'status')
  const zone = el('fieldset'),
    body = el('div', undefined, 'template-body')
  const target = select('target', Object.fromEntries(targets.map((w) => [w.id, w.title ?? w.id])))
  if (start.target && targets.some((w) => w.id === start.target)) target.value = start.target
  const current = () => targets.find((w) => w.id === target.value)!
  let phase: Phase = { kind: 'browse' }
  const motion = crypto.randomUUID()
  const signalMotion = (status: 'cancelled' | 'working' | 'completed', partName?: string) =>
    host.workTask?.({ id: motion, targetId: target.value, phase: status, partName })
  const anchored = () =>
    dialog.open && root.isConnected && session === host.current() && session.revision === revision
  function abandoned() {
    const prior = phase
    phase = { kind: 'closed' }
    if (prior.kind === 'closed') return
    if (prior.kind === 'loading') prior.job.abort()
    signalMotion('cancelled')
    if (prior.kind === 'preview' && session.approval === prior.approval) {
      session.cancel()
      if (session === host.current()) {
        host.refresh()
        host.frame('desk')
      }
    }
  }
  dialog.addEventListener('close', abandoned, { once: true })
  function live(job: AbortController) {
    job.signal.throwIfAborted()
    if (phase.kind !== 'loading' || phase.job !== job || !anchored() || session.status !== 'idle')
      throw Error('工作台已变化，请重新打开')
  }
  async function run(status: string, fn: (job: AbortController) => Promise<void>) {
    if (phase.kind !== 'browse' || !anchored() || session.status !== 'idle') return
    const job = new AbortController()
    phase = { kind: 'loading', job }
    line.textContent = status
    zone.disabled = true
    try {
      await fn(job)
    } catch (e) {
      if (anchored() && !job.signal.aborted) line.textContent = message(e)
    } finally {
      if (phase.kind === 'loading' && phase.job === job) phase = { kind: 'browse' }
      zone.disabled = false
    }
  }
  const done = action('close', '关闭', () => {
    abandoned()
    close()
  })
  const nav = el('div', undefined, 'template-tabs')
  const pick = action('library', '浏览模板', () => show('library'))
  const create = action('create', 'AI 设计', () => show('create'))
  const save = action('save', '另存', () => show('save'))
  const change = action('change', '改设计', () => show('change'))
  nav.append(pick)
  if (allowModel && !offline) nav.append(create)
  nav.append(change, save)
  zone.append(nav)
  if (targets.length > 1) zone.append(row('替换物件', target))
  zone.append(body)
  root.append(zone, line, done)
  sheet('设计模板', root)
  const endpoint = input('endpoint', '', 512)
  endpoint.type = 'url'
  endpoint.placeholder = 'https://…'
  const store = select('store', {
    builtin: '内置规则',
    local: '本机库',
    ...(offline ? {} : { forma: 'Forma 公共库', remote: '连接商城' }),
  })
  const keyword = input('query', '', 120)
  keyword.type = 'search'
  keyword.placeholder = '名称、标签或作者'
  const category = input('category'),
    style = input('style')
  const origin = select('origin', { '': '全部来源', ...credits })
  const results = el('div', undefined, 'template-results')
  if (start.catalog && !offline) store.value = 'forma'
  function show(mode: 'library' | 'create' | 'save' | 'change') {
    if (phase.kind !== 'browse') return
    body.replaceChildren()
    line.textContent = ''
    for (const tab of [pick, create, change, save])
      tab.setAttribute('aria-pressed', String(tab.id === 'template-' + mode))
    target.onchange = () => show(mode)
    if (mode === 'create') return authorAI()
    if (mode === 'change') return revise()
    if (mode === 'save') return authorOwn()
    const form = el('form', undefined, 'template-body')
    const filters = el('details')
    const fields = el('div', undefined, 'template-pair')
    fields.append(row('类别', category), row('风格', style))
    filters.append(el('summary', '筛选类别、风格和来源'), fields, row('创作来源', origin))
    const search = el('button', '查询')
    search.type = 'submit'
    search.id = 'template-search'
    const bar = el('div', undefined, 'template-search')
    bar.append(keyword, search)
    keyword.setAttribute('aria-label', '搜索设计模板')
    const connect = row('商城地址', endpoint)
    const localFile = input('file')
    localFile.type = 'file'
    localFile.accept = '.json,application/json'
    localFile.onchange = () =>
      run('正在校验模板包…', async (job) => {
        const file = localFile.files?.[0]
        localFile.value = ''
        if (!file || file.size > templateByteLimit) throw Error('请选用不超过 1 MB 的模板包')
        const { pkg } = await verifyTemplatePackage(JSON.parse(await file.text()))
        await review(job, { pkg, via: 'file_imported' }, true)
      })
    form.append(row('模板库', store), connect, bar, filters)
    body.append(form, results, row('导入模板包并存到本机', localFile))
    const choose = () => {
      connect.hidden = store.value !== 'remote'
      results.replaceChildren()
      line.textContent = ''
      if (store.value === 'remote' || store.value === 'forma') {
        line.textContent = '点击查询时只提交搜索条件。下载后保存在本机。'
        return
      }
      void browse()
    }
    form.onsubmit = (e) => {
      e.preventDefault()
      void browse()
    }
    store.onchange = choose
    endpoint.oninput = () => results.replaceChildren()
    choose()
    if (store.value === 'forma' && start.catalog) void browse()
  }
  function browse() {
    return run('正在读取目录…', async (job) => {
      results.replaceChildren()
      const filter: TemplateFilter = {
        q: keyword.value.trim(),
        category: category.value.trim(),
        style: style.value.trim(),
        ...(origin.value ? { source: origin.value as TemplateFilter['source'] } : {}),
      }
      let provider: TemplateStore
      const route = store.value
      if (route === 'builtin') {
        const { templateStore } = await import('../assets-hub/template-store')
        const pkg = await builtIn()
        provider = templateStore(
          async () => [describeTemplate(pkg)],
          async () => pkg,
        )
      } else if (route === 'remote') {
        if (!endpoint.value.trim()) throw Error('请先填写商城地址')
        provider = httpStore('selected', '所选商城', endpoint.value.trim()).templates!
      } else provider = assets.stores.find((s) => s.id === route)!.templates!
      const rows = await provider.search(filter, job.signal)
      live(job)
      line.textContent = rows.length
        ? ''
        : route === 'local'
          ? '本机库没有匹配的模板。可导入文件，或从当前物件另存。'
          : '没有匹配的模板，请调整筛选条件。'
      results.classList.toggle('template-gallery', route === 'forma')
      if (route === 'forma' && start.catalog)
        rows.sort((a, b) => Number(b.source === 'ai_generated') - Number(a.source === 'ai_generated'))
      for (const entry of rows) {
        const item = el('article')
        const label = el('div')
        const get = button(route === 'remote' || route === 'forma' ? '下载并试用' : '试用', () =>
          run('正在核验声明与几何…', async (transfer) => {
            const selected = await provider.fetch(entry, transfer.signal)
            if (route === 'builtin') selected.via = 'builtin_rule'
            await review(transfer, selected, route === 'remote' || route === 'forma')
          }),
        )
        get.dataset.template = entry.uri
        label.append(
          el('strong', entry.title),
          el('p', caption(entry)),
          el('p', entry.attribution + ' / v' + assetIdentity(entry.uri).version),
        )
        if (route === 'forma') {
          const cover = el('img')
          cover.alt = entry.title + ' · Forma 实机渲染'
          cover.onerror = () => cover.remove()
          cover.src = siteResource(publicTemplatePath(entry.uri).replace(/\.json$/, '.jpg'))
          get.textContent = '放到桌上'
          const preview = button('', () => get.click())
          preview.className = 'template-cover'
          preview.append(cover)
          item.append(preview)
        }
        item.append(label, get)
        if (route === 'local') {
          const remove = button('卸载', () => {
            if (phase.kind !== 'browse' || !anchored()) return
            try {
              local.remove!(entry)
              item.remove()
              line.textContent = '已从本机库卸载。世界中的实例保留。'
            } catch (e) {
              line.textContent = message(e)
            }
          })
          remove.dataset.remove = entry.uri
          item.append(remove)
        }
        results.append(item)
      }
    })
  }
  async function review(
    job: AbortController,
    item: InstalledTemplate,
    cache: boolean,
    created = false,
    note?: string,
  ) {
    live(job)
    const draft = await placeTemplate(source!, spec, target.value, item)
    live(job)
    if (cache) await local.register!(item, job.signal)
    live(job)
    const assemble = start.build && !note && draft.geometry.steps > 1
    const subject = assemblyTarget(draft.spec, target.value)!
    const atStep = (n: number) => {
      const staged = structuredClone(draft.spec)
      reviseAssembly(staged, target.value, { progress: n })
      return habitatProject(staged)
    }
    const approval = session.preview(session.begin(), assemble ? atStep(1) : habitatProject(draft.spec))
    phase = { kind: 'preview', approval, draft }
    const title = item.pkg.template.title
    const entry = describeTemplate(item.pkg)
    byId('dialogTitle').textContent = title
    root.classList.add('design-review', 'design-study')
    zone.replaceChildren()
    const context = el('div', undefined, 'template-context')
    if (note) context.append(el('strong', note))
    context.append(el('p', caption(entry)), el('p', entry.attribution + ' / ' + entry.license))
    const imported = item.via === 'store_imported' || item.via === 'file_imported'
    if (entry.generation) {
      const g = entry.generation
      context.append(
        el(
          'p',
          (created ? '本次生成' : imported ? '原作者声明的生成记录' : '原始生成记录') +
            '　' +
            g.model +
            '　' +
            g.calls +
            ' 次调用，输入 ' +
            g.usage.input +
            '，输出 ' +
            g.usage.output +
            ' tokens，' +
            (g.elapsedMs / 1000).toFixed(2) +
            ' 秒',
        ),
      )
    }
    if (entry.basedOn)
      context.append(
        el('p', '改自 ' + entry.basedOn.attribution + ' 的' + credits[entry.basedOn.source] + '模板'),
      )
    if (!created)
      context.append(el('p', (imported ? '导入复用' : '本地复用') + '，本次 0 模型调用、0 token'))
    const totals = (v: typeof draft) => v.geometry.steps + ' 个步骤，' + v.geometry.pieces + ' 个构件'
    const summary = el('p', totals(draft))
    context.append(summary)
    const actions = el('div', undefined, 'template-pair')
    const back = action('discard', '取消预览', () => {
      abandoned()
      close()
    })
    const accept = action(
      'accept',
      '采纳到工作台',
      () => {
        if (phase.kind !== 'preview' || session.approval !== phase.approval || !anchored())
          throw Error('草案已失效')
        signalMotion('completed')
        host.adopt(session, phase.approval, phase.draft, source!)
        phase = { kind: 'closed' }
        close()
        host.frame('desk')
      },
      true,
    )
    actions.append(back, accept)
    const fields = el('div', undefined, 'template-pair')
    for (const param of item.pkg.template.assembly.design.parameters) {
      const value = input('value-' + param.key, String(param.initial))
      value.type = 'number'
      value.required = true
      value.min = String(param.min)
      value.max = String(param.max)
      value.step = String(param.step)
      let pending = false
      value.oninput = () => {
        pending = true
        accept.disabled = true
        line.textContent = '按回车或离开输入框更新模型。'
      }
      value.onblur = () => {
        if (!pending) return
        pending = false
        if (phase.kind !== 'preview' || !anchored() || session.approval !== phase.approval) return
        try {
          if (!value.checkValidity()) throw Error('请按范围和步长设置参数')
          const next = revisePlacement(phase.draft, target.value, { [param.key]: value.valueAsNumber })
          const revised = session.amend(phase.approval, habitatProject(next.spec))
          phase = { kind: 'preview', approval: revised, draft: next }
          summary.textContent = totals(next)
          value.removeAttribute('aria-invalid')
          accept.disabled = !!fields.querySelector('[aria-invalid=true]')
          host.refresh()
          host.frame('desk')
          line.textContent = '已在桌上更新。采纳后可一步撤销。'
        } catch (e) {
          value.setAttribute('aria-invalid', 'true')
          accept.disabled = true
          line.textContent = message(e)
        }
      }
      value.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          value.blur()
        }
      }
      const label = row(param.label + (param.unit ? ' (' + param.unit + ')' : ''), value)
      label.append(el('small', param.min + ' – ' + param.max + '，步长 ' + param.step))
      fields.append(label)
    }
    const exportBase = action('download', '下载原模板', () =>
      download(title + '.forma-template', item.pkg),
    )
    line.textContent = cache
      ? '模板已存入本机。采纳前可试改参数。'
      : '试改不影响原作，采纳后可另存你的版本。'
    const compare = action('compare', '看修改前', () => {
      if (phase.kind !== 'preview' || !anchored() || session.approval !== phase.approval) return
      const previous = compare.getAttribute('aria-pressed') !== 'true'
      const before = phase
      const next = session.amend(before.approval, habitatProject(previous ? spec : before.draft.spec))
      phase = { ...before, approval: next }
      compare.setAttribute('aria-pressed', String(previous))
      compare.textContent = previous ? '回到修改后' : '看修改前'
      accept.disabled = previous || !!fields.querySelector('[aria-invalid=true]')
      for (const input of fields.querySelectorAll('input')) input.disabled = previous
      host.refresh()
    })
    if (note) context.prepend(compare)
    zone.append(actions, context, fields, exportBase)
    done.hidden = true
    dialog.scrollTop = 0
    host.refresh()
    host.frame('desk')
    const before = assemblySchema.safeParse(current().config)
    const after = assemblySchema.parse(draft.spec.widgets!.find((w) => w.id === target.value)!.config)
    const changedStep = subject.steps.find((s) => {
      if (!before.success) return true
      const step = before.data.design.steps.find((r) => r.id === s.id)
      return (
        !step || JSON.stringify(step) !== JSON.stringify(after.design.steps.find((d) => d.id === s.id))
      )
    })
    if (!assemble) {
      signalMotion('working', changedStep?.id ?? subject.steps.at(-1)?.id)
      return
    }
    const doneText = line.textContent
    zone.disabled = false
    accept.disabled = true
    fields.hidden = context.hidden = exportBase.hidden = true
    const meter = el('progress')
    meter.max = subject.steps.length
    zone.prepend(meter)
    for (const [i, step] of subject.steps.entries()) {
      if (i > 0) await new Promise((resolve) => setTimeout(resolve, 475))
      if (phase.kind !== 'preview' || session.approval !== phase.approval || !anchored()) return
      if (i > 0) {
        phase.approval = session.amend(
          phase.approval,
          i === subject.steps.length - 1 ? habitatProject(draft.spec) : atStep(i + 1),
        )
        host.refresh()
      }
      signalMotion('working', step.id)
      meter.value = i + 1
      line.textContent = i + 1 + ' / ' + meter.max + '　' + step.title
    }
    meter.remove()
    accept.disabled = fields.hidden = context.hidden = exportBase.hidden = false
    line.textContent = doneText
    host.frame('desk')
  }
  function authorAI() {
    const brief = el('textarea')
    brief.id = 'template-brief'
    brief.required = true
    brief.maxLength = 600
    brief.rows = 4
    brief.placeholder = '描述物件、结构、材质和想调整的尺寸'
    const provider = select('provider', {
      apple: 'Apple 本机 · 快速草稿',
      configured: '强模型造物 · 按算力配置',
    })
    const style = input('ai-style', '自定义'),
      author = input('ai-author', '本机作者', 160)
    const file = input('ai-image')
    file.type = 'file'
    file.accept = 'image/jpeg,image/webp,image/png'
    const consent = input('consent')
    consent.type = 'checkbox'
    const grant = el('label', undefined, 'design-grant')
    const disclosure = el('span')
    grant.append(consent, disclosure)
    const submit = action(
      'generate',
      '生成并试用',
      () =>
        run(
          provider.value === 'configured'
            ? '正在按算力配置设计结构，可能需要几分钟。'
            : '正在本机设计部件和参数…',
          async (job) => {
            if (!consent.checked || !brief.value.trim()) throw Error('请填写要求并确认处理范围。')
            const remote = provider.value === 'configured'
            const image = remote ? undefined : ((await photo(file.files?.[0])) ?? start.reference?.data)
            live(job)
            const raw = await request(
              job,
              remote
                ? {
                    op: 'create-template',
                    input: { provider: 'configured', approved: true, publicBrief: brief.value },
                    attribution: author.value,
                  }
                : {
                    op: 'template',
                    input: { approved: true, brief: brief.value, image },
                    style: style.value,
                    attribution: author.value,
                  },
            )
            const { pkg } = await verifyTemplatePackage(raw)
            if (pkg.template.source !== 'ai_generated') throw Error('缺少真实模型回执')
            await review(job, { pkg, via: 'ai_generated' }, true, true)
          },
        ),
      true,
    )
    submit.disabled = true
    consent.onchange = () => {
      submit.disabled = !consent.checked
    }
    const reference = row(start.reference ? '使用委托附件，也可另选' : '参考图片（可选）', file),
      styleField = row('风格标签', style)
    const reset = () => {
      const remote = provider.value === 'configured'
      reference.hidden = styleField.hidden = remote
      consent.checked = false
      file.value = ''
      submit.disabled = true
      disclosure.textContent = remote
        ? '仅发送上述公开文字要求和声明格式给所选模型，可能消耗账号额度。不会发送图片、署名或仓库文件。'
        : '允许 Apple 本机模型读取本次要求和所选图片。通过验证后存入本机库。'
    }
    provider.onchange = reset
    brief.oninput = () => {
      consent.checked = false
      submit.disabled = true
    }
    reset()
    body.append(
      row('设计方式', provider),
      row('设计要求', brief),
      reference,
      styleField,
      row('署名', author),
      grant,
      submit,
    )
  }
  async function request(job: AbortController, body: unknown) {
    live(job)
    const op = body as { op: string; input: unknown }
    if (op.op === 'create-template' || op.op === 'change-template') {
      const { authorize, settings } = await import('../compute/client')
      const ticket = await authorize(
        await settings(undefined, job.signal),
        'design',
        op.input,
        job.signal,
        '本次仅发送公开设计要求、适用工具和所需的几何描述，不含照片与邮件。',
      )
      body = { ...op, ticket }
    }
    const response = await fetch('/api/design', {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      signal: job.signal,
      headers: { 'Content-Type': 'application/json', 'X-Forma-Selection': crypto.randomUUID() },
      body: JSON.stringify(body),
    })
    const raw = await response.json()
    if (!response.ok) throw Error(raw.error ?? '设计没有完成，当前世界已保留。')
    live(job)
    return raw
  }

  function revise() {
    const w = current(),
      original = assemblySchema.parse(w.config)
    const model = assemblyTarget(spec, w.id)!
    const first = model.parameters[0]
    const brief = el('textarea')
    brief.id = 'template-revise-brief'
    brief.value = start.request ?? ''
    brief.rows = 3
    brief.maxLength = 1200
    brief.placeholder = first
      ? '例如，把' +
        first.label +
        '改为 ' +
        (model.values[first.key] === first.max ? first.min : first.max) +
        ' ' +
        first.unit
      : '描述想添加、拆除或替换的部件'
    const locally = async (job: AbortController, config: typeof original, caption: string) => {
      const pkg = await packTemplate(
        revisedTemplate(config, model.title, { source: 'author_supplied', attribution: '本机作者' }),
      )
      await review(job, { pkg, via: 'author_supplied' }, false, false, caption)
    }
    const runLocal = action('revise-run', '预览参数修改', () =>
      run('正在试算…', async (job) => {
        const draft = structuredClone(spec)
        const edit = parseAssemblyRequest(model, brief.value)
        if (edit.progress !== undefined) throw Error('请使用桌面的装配进度条切换步骤。')
        reviseAssembly(draft, w.id, edit)
        await locally(
          job,
          assemblySchema.parse(draft.widgets!.find((o) => o.id === w.id)!.config),
          '本地参数修改',
        )
      }),
    )
    const hints = el('div', undefined, 'template-chips')
    for (const f of model.parameters) {
      const chip = button(f.label + ' ' + model.values[f.key] + f.unit, () => {
        brief.value = '把' + f.label + '改为 ' + model.values[f.key] + ' ' + f.unit
        brief.dispatchEvent(new Event('input'))
        brief.focus()
        const i = brief.value.indexOf(String(model.values[f.key]), brief.value.indexOf('改为') + 2)
        brief.setSelectionRange(i, i + String(model.values[f.key]).length)
      })
      hints.append(chip)
    }
    body.append(row('说说你想怎么改', brief), hints, runLocal)
    // Offer a published edit only for its verified geometry. Never infer a
    // match from words in the brief or treat reuse as live generation.
    const variants = el('div', undefined, 'studio-variations')
    body.prepend(variants)
    if (original.template)
      void Promise.all([
        templateHash(projection(original)),
        import('../../examples/design/changes/catalog.json'),
      ])
        .then(([hash, library]) => {
          if (!variants.isConnected) return
          for (const entry of library.default) {
            if (entry.base !== hash || (entry.original && original.template?.uri !== entry.original))
              continue
            const load = button('对照作者改稿', () =>
              run('正在本机复验改稿…', async (job) => {
                const { pkg, change } = await changedPackage(original, model.title, entry)
                await review(job, { pkg, via: 'store_imported' }, false, false, change.summary)
              }),
            )
            load.dataset.sharedChange = entry.base
            variants.append(
              el('small', '已发布的 AI 改稿 · 本地复用'),
              el('p', entry.patch.summary),
              load,
            )
          }
        })
        .catch(() => {
          variants.remove()
        })
    if (allowModel && !offline) {
      const consent = input('revise-consent')
      consent.type = 'checkbox'
      const grant = el('label', undefined, 'design-grant')
      grant.append(
        consent,
        el(
          'span',
          '仅将可公开的修改要求、当前几何与参数发给所选模型，可能消耗账号额度。照片和邮件留在本机。',
        ),
      )
      const shape = projection(original)
      const details = el('details'),
        data = el('pre', JSON.stringify(shape, null, 2))
      details.append(el('summary', '核对将发送的几何数据'), data)
      const submit = action(
        'revise-ai',
        '让 AI 改结构',
        () =>
          run('正在设计局部改动。可以随时取消。', async (job) => {
            if (!consent.checked || !brief.value.trim()) throw Error('请填写修改要求并确认发送范围。')
            const delta = await request(job, {
              op: 'change-template',
              input: {
                provider: 'configured',
                approved: true,
                publicBrief: brief.value,
                blueprint: shape,
              },
            })
            const { pkg, change } = await changedPackage(original, model.title, delta)
            await review(job, { pkg, via: 'ai_generated' }, false, true, change.summary)
          }),
        true,
      )
      submit.disabled = true
      consent.onchange = () => {
        submit.disabled = !consent.checked
      }
      brief.oninput = () => {
        consent.checked = false
        submit.disabled = true
      }
      body.append(grant, submit, details)
    }
    const surface = el('details')
    const palette = {
      oak: '原木',
      stone: '石材',
      plaster: '灰泥',
      metal: '金属',
      brick: '红砖',
      slate: '瓦面',
      matte: '哑光',
      glass: '玻璃',
    }
    const eligible = original.design.steps.filter((s) =>
      s.pieces.some((p) => Object.hasOwn(palette, p.finish)),
    )
    if (!eligible.length) return
    const step = select('finish-step', Object.fromEntries(eligible.map((s) => [s.id, s.title])))
    const from = select('finish-from', {}),
      to = select('finish-to', palette)
    const sync = () => {
      from.replaceChildren()
      const row = eligible.find((s) => s.id === step.value)!
      for (const key of new Set(row.pieces.map((p) => p.finish)))
        if (Object.hasOwn(palette, key)) from.add(new Option(palette[key as keyof typeof palette], key))
      to.value = from.value === 'oak' ? 'stone' : 'oak'
    }
    step.onchange = sync
    sync()
    const material = action('finish-apply', '预览换材', () =>
      run('正在更新材质…', async (job) => {
        if (from.value === to.value) throw Error('请选择另一种材质。')
        const revised = structuredClone(original)
        for (const p of revised.design.steps.find((s) => s.id === step.value)!.pieces)
          if (p.finish === from.value) {
            p.finish = to.value as keyof typeof palette
            delete p.tint
          }
        await locally(job, revised, '本地材质修改')
      }),
    )
    const pair = el('div', undefined, 'template-pair')
    pair.append(row('原材质', from), row('换成', to))
    surface.append(el('summary', '给部件换材质'), row('构件组', step), pair, material)
    body.append(surface)
  }

  function authorOwn() {
    const selected = current()
    const { template } = assemblySchema.parse(selected.config)
    const name = input('name', selected.title ?? '我的设计', 48),
      attribution = input('author', '本机作者', 160)
    const category = input('family', template?.category ?? '物件'),
      style = input('look', template?.style ?? '自定义')
    const license = input('license', template?.license ?? '未指定授权', 100)
    const save = action(
      'publish',
      '保存并下载新版本',
      () =>
        run('正在核验改作…', async (job) => {
          const variation = authorVariation(selected.config, {
            title: name.value,
            category: category.value,
            style: style.value,
            tags: template?.tags ?? [],
            attribution: attribution.value,
            license: license.value,
          })
          const pkg = await packTemplate(variation)
          live(job)
          await local.register!({ pkg, via: 'author_supplied' }, job.signal)
          live(job)
          download(variation.title + '.forma-template', pkg)
          line.textContent = '已保存为独立模板，当前世界不变。'
        }),
      true,
    )
    const pair = el('div', undefined, 'template-pair')
    pair.append(row('类别', category), row('风格', style))
    body.append(
      row('模板名称', name),
      pair,
      row('署名', attribution),
      row('授权说明', license),
      el('p', '以当前参数另存，不包含工作台上的其他物件、图片或邮件。'),
      save,
    )
    if (template?.sha256)
      body.append(
        action('original', '下载原模板', () =>
          run('正在核验原模板…', async (job) => {
            const original = await originalPackage(selected.config)
            live(job)
            if (!original) throw Error('没有原模板记录')
            download(original.template.title + '.forma-template', original)
            line.textContent = '原模板已下载，未包含当前改动。'
          }),
        ),
      )
  }
  show(start.mode ?? 'library')
}
