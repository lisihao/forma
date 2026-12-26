import type { WidgetEditorContext, WidgetSelection } from '../../src/plugins/types'
import { hasLocalBackend } from '../../src/site-url'
import {
  displayName,
  names,
  samples,
  readBounded,
  schema,
  type Config,
  type Library,
  type Review,
} from './artifact'
import { finishFor } from './finish'
import { copySetup } from './setup'

type Draft =
  | { phase: 'editing' }
  | { phase: 'checking'; owner: AbortController }
  | { phase: 'review'; value: Review }
  | { phase: 'error'; message: string }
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
    <div class="forge-title"><h3>Sculta 造物台</h3><span data-forge="engine">检查本机能力…</span></div>
    <div class="forge-designs" role="group" aria-label="示范作品"></div>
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
    <output role="status" aria-live="polite" data-forge="status"></output>
    <div class="forge-actions">
      <button type="button" class="primary" data-forge="place" disabled>确认放置</button>
      <button type="button" data-forge="frame">特写</button>
      <button type="button" data-forge="remove">移走</button>
    </div>
    <div class="forge-install" hidden>
      <p>本页可换用成品。在自己的电脑上装配 Sculta 即可改写源码。</p>
      <button type="button" data-forge="copy">复制给 AI 的装配指令</button>
      <textarea readonly hidden aria-label="给 AI 的装配指令"></textarea>
    </div>
    <div class="forge-source">
      <label for="forge-code">Sculta-Pipe</label>
      <button type="button" data-forge="compile" hidden title="Ctrl / ⌘ + Enter">编译预览</button>
      <button type="button" data-forge="reset">还原</button>
    </div>
    <textarea id="forge-code" spellcheck="false" autocapitalize="off" autocomplete="off" wrap="off" maxlength="65536" readonly></textarea>
    <details data-forge="parts">
      <summary>部件与材质</summary>
      <p data-forge="bounds"></p>
      <ol></ol>
    </details>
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
  let base: string | undefined
  let state: Draft = { phase: 'editing' }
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
    const installed = !!selected && value?.design === selected.config.design
    root.dataset.phase = state.phase
    root.dataset.installed = String(installed)
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.sample === base))
    area.readOnly = !enabled || (state.phase === 'checking' && !area.value)
    compileButton.disabled = state.phase === 'checking'
    button('quad').disabled = button('enlarge').disabled = !value
    preview.hidden = !value
    if (!value) preview.removeAttribute('src')
    else if (preview.getAttribute('src') !== value.image) preview.src = value.image
    find('name').textContent = value ? displayName(value.design) : '待核对'
    find('topology').textContent = record ? record.parts.length + ' 个部件水密' : '未通过检查'
    find('lint').textContent = record?.lint.clean ? '通过' : '—'
    find('triangles').textContent = record ? record.triangles.toLocaleString('en-US') : '—'
    find('time').textContent = record ? record.compileMs.toFixed(1) + ' ms' : '—'
    place.textContent = installed ? '已在桌上' : selected ? '确认替换' : '确认放置'
    place.disabled = installed || !value
    button('frame').disabled = button('remove').disabled = !selected
    status.textContent =
      state.phase === 'error'
        ? state.message
        : state.phase === 'checking'
          ? '正在核对几何与四视图…'
          : state.phase === 'editing'
            ? '源码已修改，等待重新编译。'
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
      find('parts').querySelector('summary')!.textContent = record.parts.length + ' 个部件与材质'
      dialog.querySelector('p')!.textContent = audit
      if (list.dataset.digest !== record.sha256.glb) {
        list.dataset.digest = record.sha256.glb
        list.replaceChildren(
          ...record.parts.map((name) => {
            const item = document.createElement('li')
            const code = document.createElement('code')
            code.textContent = name
            const material = document.createElement('span')
            material.textContent = finishFor(name).label
            item.append(code, material)
            return item
          }),
        )
      }
    }
  }
  async function check(job: (signal: AbortSignal) => Promise<Review>, replaceText: boolean) {
    const request = { phase: 'checking', owner: new AbortController() } as const
    change(request)
    try {
      const value = await job(request.owner.signal)
      if (state !== request || signal.aborted) return
      // A syntactically valid PNG is not a visible preview until the browser
      // has decoded it. Nothing can be adopted prior to this boundary.
      const image = new Image()
      image.src = value.image
      await image.decode()
      if (state !== request || signal.aborted) return
      if (replaceText) area.value = value.receipt.source
      if (area.value !== value.receipt.source) throw Error('源码已修改，请重新编译。')
      if (selected?.config.design === value.design) library.reviewed(value)
      change({ phase: 'review', value })
    } catch (error) {
      if (state === request && !signal.aborted) change({ phase: 'error', message: failure(error) })
    }
  }
  function select(design: string) {
    base = design
    area.value = ''
    void check(() => library.inspect(design), true)
  }
  function recompile() {
    if (signal.aborted || !enabled || area.readOnly) return
    const source = area.value
    void check((signal) => compile(source, signal, library), false)
  }
  let enabled = false
  void local(signal).then((available) => {
    if (signal.aborted) return
    enabled = available
    find('engine').textContent = available ? '本机 0.5.1' : '成品回放'
    install.hidden = available
    compileButton.hidden = !available
    button('reset').hidden = !available
    render()
  })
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
  button('reset').onclick = () => select(base ?? 'espresso-pot')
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
    if (state.value.design === selected?.config.design) return
    const value = state.value
    try {
      const config = selected?.config ?? schema.parse({})
      library.retain(value)
      const first = !selected
      ctx.commit({ ...config, design: value.design })
      if (first) ctx.frame()
    } catch (error) {
      status.textContent = failure(error)
    }
  }
  return {
    update(item: WidgetSelection<Config>) {
      const changed = selected?.config.design !== item?.config.design
      selected = item
      if (
        !base ||
        (changed && item && !(state.phase === 'review' && state.value.design === item.config.design))
      )
        select(item?.config.design ?? 'espresso-pot')
      else render()
    },
    dispose() {
      clearTimeout(timer)
      if (state.phase === 'checking') state.owner.abort()
      if (dialog.open) dialog.close()
      root.replaceChildren()
    },
  }
}
