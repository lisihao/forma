import { hasLocalBackend } from '../site-url'
import sampleHtml from '../../examples/products.html?raw'
import { catalogueWorld, prepareCatalogue, type CatalogueChoice } from '../composer/catalogue-world'
import { maxWorldItems } from '../composer/world-plan'
import { meshes, supportsWorldResource } from '../composer/world-resources'
import { byId, button, close, el, message, sheet } from './controls'

type Loader = typeof import('../spatial/furniture-source')
type Catalogue = Awaited<ReturnType<Loader['loadFurniture']>>
type Stage =
  | { kind: 'input' }
  | { kind: 'loading'; controller: AbortController }
  | { kind: 'ready'; catalogue: Catalogue; selected: Set<string> }
type Panel = { stop: () => void }
let current: Panel | undefined

/** Read merchandise and build a preview. The parent owns adoption and undo. */
export function openCataloguePanel(
  onReady: (
    result: ReturnType<typeof catalogueWorld>,
    source: { pages: number; requests: number; elapsedMs: number },
  ) => void,
): void {
  current?.stop()
  const dialog = byId<HTMLDialogElement>('sheet'),
    panel = byId('panel'),
    root = el('section', undefined, 'cataloguePanel')
  root.id = 'cataloguePanel'
  const introduction = el(
    'p',
    '直接读取支持宜家中国公开商品与分类页。其他网站可粘贴页面 HTML。核对尺寸与价格后，选择想试摆的沙发。',
    'note',
  )
  const address = el('input')
  address.type = 'url'
  address.setAttribute('autocomplete', 'url')
  address.placeholder = 'https://…'
  address.maxLength = 4096
  address.id = 'catalogueUrl'
  const addressLabel = el('label', '商品页面网址', 'catalogueField')
  addressLabel.append(address)
  const htmlInput = el('textarea')
  htmlInput.id = 'catalogueHtml'
  htmlInput.rows = 4
  htmlInput.maxLength = 4_000_000
  htmlInput.placeholder = '粘贴网页源代码'
  const pasteLabel = el('label', '页面 HTML', 'catalogueField')
  pasteLabel.append(htmlInput)
  const paste = el('details', undefined, 'cataloguePaste')
  paste.append(
    el('summary', '粘贴页面 HTML（可选）'),
    el('p', '粘贴后只解析这份内容，不会继续请求商品详情。网址用于识别来源。', 'note'),
    pasteLabel,
  )
  const settings = el('div', undefined, 'catalogueSettings')
  function numeric(label: string, id: string, value: number, min: number, max: number, step: string) {
    const wrap = el('label', label, 'catalogueField')
    const input = el('input')
    input.id = id
    input.type = 'number'
    input.inputMode = 'decimal'
    input.required = true
    input.value = String(value)
    input.min = String(min)
    input.max = String(max)
    input.step = step
    wrap.append(input)
    return { wrap, input }
  }
  const width = numeric('房间宽度（米）', 'catalogueWidth', 5.6, 2.5, 18, 'any')
  const depth = numeric('房间进深（米）', 'catalogueDepth', 3.8, 2.5, 14, 'any')
  const budget = numeric('购物篮预算（元）', 'catalogueBudget', 20000, 0, 1e7, '0.01')
  const guideLabel = el('label', '导购姓名（可留空）', 'catalogueField')
  const guide = el('input')
  const fit = supportsWorldResource(meshes.sofa)
  if (!supportsWorldResource('/guide/lin.fgm')) guideLabel.hidden = true
  guide.id = 'catalogueGuide'
  guide.maxLength = 48
  guide.placeholder = '例如 林岚'
  guideLabel.append(guide)
  settings.append(width.wrap, depth.wrap, budget.wrap, guideLabel)

  const notice = el('p', '', 'catalogueNotice')
  notice.id = 'catalogueNotice'
  notice.setAttribute('role', 'status')
  const error = el('p', '', 'hot catalogueError')
  error.id = 'catalogueError'
  error.setAttribute('role', 'alert')
  error.hidden = true
  const groups = el('div', undefined, 'catalogueGroups')
  groups.id = 'catalogueGroups'
  const summary = el('p', '', 'catalogueSummary')
  summary.id = 'catalogueSummary'
  summary.setAttribute('aria-live', 'polite')
  const warning = el(
    'p',
    (fit ? '使用本地织物模型适配页面尺寸。' : '使用几何模型估计外形。') +
      '靠垫、材质和背面仅供试摆，价格以商家为准。预算填 0 表示不设上限。',
    'note catalogueWarning',
  )
  const actions = el('div', undefined, 'catalogueActions')
  let stage: Stage = { kind: 'input' }
  let disposed = false
  let observer: MutationObserver | undefined
  const owner: Panel = { stop }
  current = owner
  function live() {
    return !disposed && current === owner && dialog.open && panel.contains(root)
  }
  function stop() {
    if (disposed) return
    disposed = true
    if (stage.kind === 'loading') stage.controller.abort()
    observer?.disconnect()
    dialog.removeEventListener('close', onClose)
    if (current === owner) current = undefined
  }
  function onClose() {
    // A close event can be delivered after a new modal has already opened.
    // Only the panel that actually lost its dialog should be disposed.
    if (!dialog.open || !panel.contains(root)) stop()
  }
  function transition(next: Stage) {
    if (stage.kind === 'loading' && stage !== next) stage.controller.abort()
    stage = next
  }
  function complain(value: unknown) {
    error.textContent = message(value)
    error.hidden = false
  }
  function clearError() {
    error.textContent = ''
    error.hidden = true
  }
  function readNumber(input: HTMLInputElement, label: string) {
    if (!input.checkValidity() || !Number.isFinite(input.valueAsNumber))
      throw Error('请填写有效的' + label)
    return input.valueAsNumber
  }
  function currentBudget() {
    return readNumber(budget.input, '购物篮预算')
  }
  function status(choice: CatalogueChoice) {
    const price =
      choice.priceFen === undefined
        ? '价格待核实'
        : '¥' +
          (choice.priceFen / 100).toLocaleString('zh-CN', {
            minimumFractionDigits: choice.priceFen % 100 ? 2 : 0,
            maximumFractionDigits: 2,
          })
    const dimensions =
      choice.width === undefined || choice.depth === undefined
        ? '尺寸待测量'
        : choice.width +
          ' × ' +
          choice.depth +
          (choice.height === undefined ? ' 米 · 高度估计 0.83 米' : ' × ' + choice.height + ' 米')
    return [price, dimensions, ...(choice.overBudget ? ['超出单件预算'] : [])].join(' · ')
  }
  function refresh() {
    groups.replaceChildren()
    if (stage.kind !== 'ready') {
      summary.textContent = ''
      preview.disabled = true
      return
    }
    let prepared: ReturnType<typeof prepareCatalogue>
    try {
      prepared = prepareCatalogue(stage.catalogue.items, currentBudget())
    } catch (e) {
      summary.textContent = ''
      preview.disabled = true
      complain(e)
      return
    }
    clearError()
    const ready = stage,
      count = ready.selected.size
    summary.textContent =
      '已选 ' +
      count +
      ' / ' +
      maxWorldItems +
      ' 件 · 预算内 ' +
      prepared.ready +
      ' · 超预算 ' +
      prepared.overBudget +
      ' · 待核对 ' +
      prepared.incomplete
    preview.disabled = count === 0 || count > maxWorldItems
    const lists: [string, CatalogueChoice[]][] = [
      ['可试摆与待核价', prepared.items.filter((item) => !item.overBudget)],
      ['超预算', prepared.items.filter((item) => item.overBudget)],
    ]
    for (const [title, items] of lists) {
      if (!items.length) continue
      const list = el('fieldset', undefined, 'catalogueList')
      list.append(el('legend', title))
      for (const item of items) {
        const row = el('label', undefined, 'catalogueItem')
        const select = el('input')
        select.type = 'checkbox'
        select.value = item.id
        select.checked = ready.selected.has(item.id)
        select.disabled = !item.selectable || (!select.checked && count >= maxWorldItems)
        select.onchange = () => {
          if (stage !== ready) return
          if (select.checked) ready.selected.add(item.id)
          else ready.selected.delete(item.id)
          // Keep keyboard focus on the same checkbox after the count changes.
          refresh()
          const next = [...groups.querySelectorAll<HTMLInputElement>('input[type=checkbox]')].find(
            (node) => node.value === item.id,
          )
          next?.focus()
        }
        const body = el('span', undefined, 'catalogueItemBody')
        body.append(el('strong', item.name), el('span', status(item), 'catalogueItemDetail'))
        if (item.issues.length) body.append(el('span', item.issues.join('；'), 'catalogueItemIssue'))
        row.append(select, body)
        list.append(row)
      }
      groups.append(list)
    }
  }
  function resetSource() {
    if (stage.kind === 'input') return
    transition({ kind: 'input' })
    notice.textContent = '页面内容已改变，请重新读取。'
    clearError()
    refresh()
  }
  address.addEventListener('input', resetSource)
  htmlInput.addEventListener('input', resetSource)
  budget.input.addEventListener('input', refresh)
  async function load(url: string, html?: string) {
    if (!live()) return
    if (!hasLocalBackend() && html === undefined) {
      complain('当前页面不能读取外部网页。请粘贴页面 HTML，或使用示例商品。')
      return
    }
    const loading: Stage = { kind: 'loading', controller: new AbortController() }
    transition(loading)
    clearError()
    notice.textContent = '正在读取商品…'
    refresh()
    try {
      const { loadFurniture } = await import('../spatial/furniture-source')
      if (!live() || stage !== loading) return
      const result = await loadFurniture(
        { url, ...(html !== undefined ? { html } : {}) },
        loading.controller.signal,
        (done, total) => {
          if (live() && stage === loading && total)
            notice.textContent = '正在读取详情 ' + done + ' / ' + total
        },
      )
      if (!live() || stage !== loading) return
      const prepared = prepareCatalogue(result.items, currentBudget())
      const selected = new Set(
        prepared.items
          .filter((item) => item.selectable && !item.overBudget)
          .slice(0, maxWorldItems)
          .map((item) => item.id),
      )
      transition({ kind: 'ready', catalogue: result, selected })
      notice.textContent =
        '已读取 ' +
        result.items.length +
        ' 件 · ' +
        result.stats.pages +
        ' 页' +
        (result.failed ? ' · ' + result.failed + ' 页失败' : '') +
        (result.skipped ? ' · ' + result.skipped + ' 项未读取详情' : '')
      refresh()
    } catch (e) {
      if (!live() || stage !== loading) return
      transition({ kind: 'input' })
      notice.textContent = '未读取商品，原来的空间保持不变。'
      complain(e)
      refresh()
    }
  }
  const read = button('读取商品', () => {
    const url = address.value.trim(),
      html = htmlInput.value.trim()
    if (!url) {
      complain('请填写商品页面网址。')
      return
    }
    return load(url, html ? htmlInput.value : undefined)
  })
  read.id = 'catalogueRead'
  const sample = button('试用示例商品', () => {
    address.value = 'https://catalog.example.org/catalog'
    htmlInput.value = ''
    paste.open = false
    return load(address.value, sampleHtml)
  })
  sample.id = 'catalogueSample'
  const preview = button(
    '生成预览',
    () => {
      if (!live() || stage.kind !== 'ready') return
      const ready = stage
      try {
        const result = catalogueWorld({
          display: fit ? 'fit' : 'geometry',
          items: ready.catalogue.items,
          selectedIds: [...ready.selected],
          widthM: readNumber(width.input, '房间宽度'),
          depthM: readNumber(depth.input, '房间进深'),
          budgetYuan: currentBudget(),
          ...(guide.value.trim() ? { guideName: guide.value.trim() } : {}),
        })
        if (!live() || stage !== ready) return
        onReady(result, {
          pages: ready.catalogue.stats.pages,
          requests: ready.catalogue.stats.requests,
          elapsedMs: ready.catalogue.stats.elapsedMs,
        })
        if (live() && stage === ready) {
          stop()
          close()
        }
      } catch (e) {
        if (live() && stage === ready) complain(e)
      }
    },
    undefined,
    'primary',
  )
  preview.id = 'cataloguePreview'
  preview.disabled = true
  const cancel = button('取消', () => {
    if (!live()) return
    stop()
    close()
  })
  cancel.id = 'catalogueCancel'
  const readActions = el('div', undefined, 'catalogueReadActions')
  readActions.append(read, sample)
  actions.append(cancel, preview)
  root.append(
    introduction,
    addressLabel,
    paste,
    readActions,
    settings,
    notice,
    error,
    summary,
    groups,
    warning,
    actions,
  )
  sheet('从网页布置房间', root)
  dialog.addEventListener('close', onClose)
  observer = new MutationObserver(() => {
    if (!panel.contains(root)) stop()
  })
  observer.observe(panel, { childList: true })
  address.focus()
}
