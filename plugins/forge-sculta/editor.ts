import type { WidgetEditorContext, WidgetSelection } from '../../src/plugins/types'
import { hasLocalBackend } from '../../src/site-url'
import {
  carryApp,
  displayName,
  names,
  samples,
  readBounded,
  schema,
  withApp,
  type Config,
  type Library,
  type Review,
} from './artifact'
import { finishFor } from './finish'
import { copySetup } from './setup'
import { aiPanel, composer, showBill, showVerification } from './ai-panel'
import { createPreview } from './preview'
import type { ForgeApp, ForgeReceipt } from './proposal'

type Origin = Pick<Config, 'design' | 'app'> | Review
type Draft =
  | { phase: 'editing' }
  | { phase: 'checking'; owner: AbortController; action: Action; origin?: Origin }
  | { phase: 'review'; value: Review; action: Action; previous?: Review }
  | { phase: 'error'; message: string; receipt?: ForgeReceipt; origin?: Origin }
type Action = 'generate' | 'refine' | 'replay' | 'select' | 'compile'
const same = (a?: Pick<Config, 'design' | 'app'>, b?: Pick<Config, 'design' | 'app'>) =>
  a?.design === b?.design && JSON.stringify(a?.app) === JSON.stringify(b?.app)
const endpoint = '/__forma/sculta'
const failure = (error: unknown) => (error instanceof Error ? error.message : '无法载入作品')

// Never issue a probe from Pages, from an embedded player (even over HTTP),
// or from a non-loopback website. All previews there use declared resources.
async function local(signal: AbortSignal) {
  if (
    !hasLocalBackend() ||
    document.getElementById('portable') ||
    !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
  )
    return false
  try {
    const response = await fetch(endpoint, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(5500)]),
      redirect: 'error',
      cache: 'no-store',
    })
    const result = await response.json()
    return response.ok && result.status === 'available' && result.version === '0.5.1'
  } catch {
    return false
  }
}
async function compile(source: string, signal: AbortSignal, library: Library) {
  if (!source.trim() || new TextEncoder().encode(source).length > 65536)
    throw Error('请输入 1 到 65,536 字节的源码。')
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    redirect: 'error',
  })
  const text = new TextDecoder('utf-8', { fatal: true }).decode(
    await readBounded(response.body, 30_000_000),
  )
  const result = JSON.parse(text)
  if (!response.ok)
    throw Error(typeof result.error === 'string' ? result.error : '本机编译失败，请检查 Sculta 安装。')
  signal.throwIfAborted()
  return library.compile(source, result)
}

export function edit(ctx: WidgetEditorContext<Config>, library: Library) {
  const { root, signal } = ctx
  root.className = 'forge'
  root.innerHTML = `
    ${composer}
    <div class="forge-review">
      <button type="button" data-forge="quad" aria-label="放大四视图" title="放大四视图" disabled><img alt="正面、右侧、俯视、轴测图" hidden></button>
      <div class="forge-measures">
        <strong data-forge="name"></strong>
        <span data-forge="topology"></span>
        <dl>
          <div><dt>几何 lint</dt><dd data-forge="lint"></dd></div>
          <div><dt>三角面</dt><dd data-forge="triangles"></dd></div>
          <div><dt>编译</dt><dd data-forge="time"></dd></div>
        </dl>
        <button type="button" data-forge="enlarge">核对四视图</button>
      </div>
    </div>
    <button type="button" data-forge="trial" hidden>
      <canvas aria-hidden="true"></canvas><span></span>
    </button>
    <section data-forge="rule" aria-label="四维核验" hidden></section>
    <output role="status" aria-live="polite" data-forge="status"></output>
    <div class="forge-actions">
      <button type="button" class="primary" data-forge="place" disabled>确认放置</button>
      <button type="button" data-forge="frame">特写</button>
      <button type="button" data-forge="remove">移走</button>
    </div>
    <section data-forge="bill" hidden></section>
    <details data-forge="parts">
      <summary>部件与材质</summary>
      <p data-forge="bounds"></p>
      <ol></ol>
    </details>
    <div class="forge-install" hidden>
      <strong>连接本机模型 + Sculta 现场造物</strong>
      <p>本页只回放已记录的作品。用完整项目运行 npm run dev，装配 Sculta 0.5.1，推荐使用 Qwen4-35B 及以上的 OpenAI 兼容端点。</p>
      <button type="button" data-forge="copy">复制给 AI 的装配指令</button>
      <textarea readonly hidden aria-label="给 AI 的装配指令"></textarea>
    </div>
    <div class="forge-source">
      <label for="forge-code">Sculta-Pipe</label>
      <button type="button" data-forge="compile" hidden title="Ctrl / ⌘ + Enter">编译预览</button>
      <button type="button" data-forge="reset">还原</button>
    </div>
    <textarea id="forge-code" spellcheck="false" autocapitalize="off" autocomplete="off" wrap="off" maxlength="65536" readonly></textarea>
    <dialog class="forge-lightbox" aria-label="四视图核对">
      <div class="forge-title"><h3>四视图核对</h3><button type="button" data-forge="close">关闭</button></div>
      <img alt="正面、右侧、俯视与轴测图">
      <p></p>
    </dialog>`
  const find = <T extends HTMLElement = HTMLElement>(key: string) =>
    root.querySelector<T>('[data-forge="' + key + '"]')!
  const button = (key: string) => find<HTMLButtonElement>(key)
  const area = root.querySelector<HTMLTextAreaElement>('#forge-code')!
  const preview = button('quad').querySelector('img')!
  const status = find('status')
  const dialog = root.querySelector('dialog')!
  const list = root.querySelector('ol')!
  const install = root.querySelector<HTMLElement>('.forge-install')!
  const place = button('place')
  const compileButton = button('compile')
  const ai = aiPanel(ctx, library)
  const trial = createPreview(button('trial'), signal)
  const tabs = samples.map((id) => {
    const tab = document.createElement('button')
    tab.type = 'button'
    tab.textContent = names[id]
    tab.dataset.sample = id
    tab.onclick = () => select(id)
    root.querySelector('.forge-designs')!.append(tab)
    return tab
  })
  copySetup(button('copy'), install.querySelector('textarea')!)
  let selected: WidgetSelection<Config>
  let base: Pick<Config, 'design' | 'app'> | undefined
  let state: Draft = { phase: 'editing' }
  let mode: 'refine' | 'generate' = 'generate'
  function subject() {
    if (state.phase === 'review' && state.value.app) return state.value
    if ((state.phase === 'checking' || state.phase === 'error') && state.origin?.app)
      return state.origin
    return selected?.config.app ? selected.config : undefined
  }
  let timer = 0
  function change(next: Draft) {
    clearTimeout(timer)
    if (state.phase === 'checking' && state !== next) state.owner.abort()
    state = next
    render()
  }
  function render() {
    const value = state.phase === 'review' ? state.value : undefined
    const record = value?.receipt
    const installed = !!selected && same(value, selected.config)
    const generating =
      state.phase === 'checking' && (state.action === 'generate' || state.action === 'refine')
    const target = subject()
    ai.update(enabled, generating, target?.app?.title, !!target && mode === 'refine')
    const app = value?.app
    const problem = state.phase === 'error' ? state.receipt : undefined
    root.dataset.ai = String(!!app)
    trial.show(app ? value : undefined, state.phase === 'review' ? state.previous : undefined)
    showVerification(
      find('rule'),
      value,
      app ? ctx.measure?.() : undefined,
      trial.trigger,
      installed,
      problem,
    )
    showBill(find('bill'), app?.receipt.mode === 'world' ? undefined : (app?.receipt ?? problem))
    root.dataset.phase = state.phase
    root.dataset.installed = String(installed)
    for (const tab of tabs)
      tab.setAttribute('aria-pressed', String(tab.dataset.sample === value?.design))
    button('replay').setAttribute(
      'aria-pressed',
      String(state.phase === 'review' && state.action === 'replay'),
    )
    area.readOnly = !enabled || generating || (state.phase === 'checking' && !area.value)
    compileButton.disabled = state.phase === 'checking'
    button('quad').disabled = button('enlarge').disabled = !value
    preview.hidden = !value
    if (!value) preview.removeAttribute('src')
    else if (preview.getAttribute('src') !== value.image) preview.src = value.image
    root.querySelector<HTMLElement>('.forge-review')!.hidden = !value
    find('name').textContent = value ? (app?.title ?? displayName(value.design)) : '待核对'
    find('topology').textContent = record ? record.parts.length + ' 个部件水密' : '未通过检查'
    find('lint').textContent = record?.lint.clean ? '通过' : '—'
    find('triangles').textContent = record ? record.triangles.toLocaleString('en-US') : '—'
    find('time').textContent =
      record?.compileMs !== undefined ? record.compileMs.toFixed(1) + ' ms' : '—'
    place.textContent = installed
      ? '已在桌上'
      : selected && state.phase === 'review' && state.action === 'refine'
        ? '确认替换'
        : app
          ? '确认放上桌'
          : selected
            ? '确认替换'
            : '确认放置'
    place.disabled = installed || !value || (enabled && !!ai.prompt.value.trim())
    button('frame').disabled = button('remove').disabled = !selected
    status.textContent =
      state.phase === 'error'
        ? state.message
        : state.phase === 'checking'
          ? generating
            ? '模型正在设计并验算，遇到错误最多自动修复两次。'
            : '正在核对几何与四视图…'
          : state.phase === 'editing'
            ? '源码已修改，等待重新编译。'
            : app
              ? (state.phase === 'review' && state.action === 'replay'
                  ? 'Apple 真机实录回放，未请求模型。'
                  : '') + (installed ? '已放上桌，可随时撤销。' : '请对照原话核对造型和交互。')
              : installed
                ? '点击桌上作品，每次转动 45°。'
                : '请核对四视图，确认后再放上桌。'
    find('parts').hidden = !record
    if (record) {
      const { min, max } = record.bounds
      const size = max.map((v, i) => +(v - min[i]).toFixed(3)).join(' × ') + ' ' + record.unit
      const audit =
        '原始尺寸 ' +
        size +
        '。' +
        record.lint.findings +
        ' 条几何诊断，' +
        record.lint.contacts +
        ' 对装配接触。'
      find('bounds').textContent = audit
      find('parts').querySelector('summary')!.textContent =
        record.parts.length + ' 个部件与 Matsynth 材质'
      dialog.querySelector('p')!.textContent = audit
      const key = record.sha256.glb + JSON.stringify(app?.materials)
      if (list.dataset.digest !== key) {
        list.dataset.digest = key
        find<HTMLDetailsElement>('parts').open = !!app
        list.replaceChildren(
          ...record.parts.map((name) => {
            const item = document.createElement('li')
            const code = document.createElement('code')
            code.textContent = name
            const material = document.createElement('span')
            const binding = app?.materials.find((b) => b.part === name)
            material.textContent = binding
              ? binding.matter + ' / ' + binding.tint + (binding.emitter ? '　发光' : '')
              : finishFor(name).label
            item.append(code, material)
            return item
          }),
        )
      }
    }
  }
  async function check(
    job: (signal: AbortSignal, previous?: Review) => Promise<Review>,
    action: Action,
    origin?: Origin,
  ) {
    const request = { phase: 'checking', owner: new AbortController(), action, origin } as const
    change(request)
    try {
      // Resolve a placed work from its own archive, never from the editable textarea.
      const previous =
        action === 'refine' && origin
          ? 'asset' in origin
            ? origin
            : withApp(await library.inspect(origin.design), origin.app)
          : undefined
      if (state !== request || signal.aborted) return
      const value = await job(request.owner.signal, previous)
      if (state !== request || signal.aborted) return
      // A syntactically valid PNG is not a visible preview until the browser
      // has decoded it. Nothing can be adopted prior to this boundary.
      const image = new Image()
      image.src = value.image
      await image.decode()
      if (state !== request || signal.aborted) return
      if (action !== 'compile') area.value = value.receipt.source
      if (area.value !== value.receipt.source) throw Error('源码已修改，请重新编译。')
      if (selected?.config.design === value.design) library.reviewed(value)
      ai.prompt.value =
        !enabled && value.app && value.app.receipt.mode !== 'world' ? value.app.receipt.prompt : ''
      mode = value.app || selected?.config.app ? 'refine' : 'generate'
      if (value.app && action !== 'compile') base = { design: value.design, app: value.app }
      change({ phase: 'review', value, action, previous })
    } catch (error) {
      if (state === request && !signal.aborted)
        change({
          phase: 'error',
          origin,
          message: failure(error),
          receipt:
            error instanceof Error && 'receipt' in error ? (error.receipt as ForgeReceipt) : undefined,
        })
    }
  }
  function select(design: string, app?: ForgeApp) {
    base = { design, app }
    area.value = ''
    void check(async () => withApp(await library.inspect(design), app), 'select')
  }
  function recompile() {
    if (signal.aborted || !enabled || area.readOnly) return
    const source = area.value
    const activeApp =
      (state.phase === 'review' ? state.value.app : undefined) ?? base?.app ?? selected?.config.app
    void check(async (signal) => carryApp(await compile(source, signal, library), activeApp), 'compile')
  }
  let enabled = false
  void local(signal).then((available) => {
    if (signal.aborted) return
    enabled = available
    if (available && state.phase === 'review' && state.value.app) ai.prompt.value = ''
    find('engine').textContent = available ? '本机实时 / Sculta 0.5.1' : '仅回放，不调用模型'
    if (!available) ai.prompt.placeholder = '选择 Apple 真机实录，查看当时的需求、作品和验算结果。'
    install.hidden = available
    compileButton.hidden = !available
    button('reset').hidden = !available
    render()
  })
  ai.refine.onclick = () => {
    mode = 'refine'
    render()
    ai.prompt.focus()
  }
  ai.fresh.onclick = () => {
    mode = 'generate'
    render()
    ai.prompt.focus()
  }
  ai.prompt.oninput = () => {
    if (!enabled || ai.prompt.readOnly) return
    ai.submit.disabled = !ai.prompt.value.trim()
    place.disabled =
      !!ai.prompt.value.trim() || state.phase !== 'review' || same(state.value, selected?.config)
  }
  ai.submit.onclick = () => {
    if (!enabled || state.phase === 'checking' || signal.aborted) return
    const origin = subject()
    void check(ai.generate, mode === 'refine' && origin ? 'refine' : 'generate', origin)
  }
  ai.cancel.onclick = () =>
    change({
      phase: 'error',
      origin: subject(),
      message: '已停止等待。已发出的请求可能产生用量，不会自动重发。',
    })
  button('replay').onclick = () => {
    area.value = ''
    void check(ai.replay, 'replay')
  }
  area.oninput = () => {
    change({ phase: 'editing' })
    if (enabled) timer = window.setTimeout(recompile, 180)
  }
  area.onkeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault()
      recompile()
    }
  }
  compileButton.onclick = recompile
  button('reset').onclick = () => select(base?.design ?? 'espresso-pot', base?.app)
  button('frame').onclick = ctx.frame
  button('remove').onclick = () => {
    try {
      ctx.commit(null)
    } catch (error) {
      status.textContent = failure(error)
    }
  }
  button('enlarge').onclick = button('quad').onclick = () => {
    if (state.phase !== 'review') return
    dialog.querySelector('img')!.src = state.value.image
    dialog.showModal()
  }
  dialog.onkeydown = (event) => event.stopPropagation()
  button('close').onclick = () => dialog.close()
  place.onclick = () => {
    if (state.phase !== 'review' || signal.aborted || state.value.receipt.source !== area.value) return
    if (same(state.value, selected?.config)) return
    const value = state.value
    try {
      const config = selected?.config ?? schema.parse({})
      library.retain(value)
      const first = !selected
      ctx.commit({
        position: config.position,
        turn: state.action === 'refine' ? config.turn : value.app || config.app ? 0 : config.turn,
        design: value.design,
        ...(value.app ? { app: value.app } : {}),
      })
      if (first) ctx.frame()
    } catch (error) {
      status.textContent = failure(error)
    }
  }
  return {
    update(item: WidgetSelection<Config>) {
      const changed = !same(selected?.config, item?.config)
      selected = item
      if (!base || (changed && item && !(state.phase === 'review' && same(state.value, item.config))))
        select(item?.config.design ?? 'espresso-pot', item?.config.app)
      else if (changed && !item && state.phase === 'checking') select('espresso-pot')
      else render()
    },
    dispose() {
      ai.dispose()
      trial.dispose()
      clearTimeout(timer)
      if (state.phase === 'checking') state.owner.abort()
      if (dialog.open) dialog.close()
      root.replaceChildren()
    },
  }
}
