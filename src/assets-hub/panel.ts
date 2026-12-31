import { Check, ChevronLeft, ChevronRight, Download, Plus, Search } from 'lucide'
import { schema as forgeWidget } from '../../plugins/forge-sculta/artifact'
import { createPreview } from '../../plugins/forge-sculta/preview'
import {
  businessMetrics,
  comparisonFields,
  objectRule,
  verifyRule,
  type ObjectRule,
} from '../composer/behavior'
import { readHabitat, ruleDomains, type HabitatView } from '../composer/habitat'
import { editHabitat } from '../composer/habitat-session'
import type { StudioSession } from '../composer/studio'
import { plugins } from '../plugins/catalog'
import { button, byId, close, download, el, feedback, icon, message, sheet } from '../studio/controls'
import { offlinePlayer, preloadSimreadyIndex, simready, simreadyIndexReady } from './simready'
import { simreadyDetail } from './simready-panel'
import {
  assetLoader,
  assetWidget,
  inspectAsset,
  localEntry,
  placeAsset,
  type LoadedAsset,
} from './objects'
import { assetPackage, assets, embeddedAsset, previewImage, type AssetEntry } from './store'

const types = { all: '全部', object: '物件', world: '世界', actor: '角色', material: '材质' }
const effects = { glow: '亮灯', lift: '升起', tilt: '倾斜', spin: '转向' }
const actions: Record<string, string> = {
  ...effects,
  turn: '旋转',
  cycle: '切换时长',
  toggle: '开始 / 暂停',
  finish: '完成计时',
  next: '切换材质',
  pour: '斟茶',
  deliver: '传递',
}
const facts: Record<string, string> = {
  spent: '支出',
  surplus: '结余',
  over: '超支',
  pending: '待办',
  completed: '完成',
  turn: '转角',
  custom: '自定义造物',
  minutes: '分钟',
  running: '计时中',
  level: '水位',
}

function labeled(text: string, input: HTMLElement) {
  const label = el('label', text)
  label.append(input)
  return label
}
function thumbnail(entry: AssetEntry) {
  const url = previewImage(entry)
  if (!url) return el('span', types[entry.type], 'hub-placeholder')
  const image = el('img')
  image.src = url
  image.alt = entry.title.zh
  return image
}

// Quick choices come from the actual room. A typed comparison goes through
// the same compiler and counterexamples as a World IR declaration.
function binding(view: HabitatView, entry: AssetEntry, install: HTMLButtonElement) {
  const root = el('div', undefined, 'hub-binding')
  const base = entry.capabilities.rule
  if (!base) return { root, read: () => undefined }
  const domains = ruleDomains(view.spec)
  const choice = el('select'),
    action = el('select'),
    custom = el('input')
  choice.id = 'asset-condition'
  action.id = 'asset-action'
  custom.id = 'asset-when'
  custom.hidden = true
  custom.setAttribute('aria-label', '自定义触发条件')
  custom.value = base.when
  const presets = new Map<string, string>([[base.when, '原规则']])
  for (const [name, domain] of Object.entries(domains)) {
    const key = name.split('_').at(-1)!
    if (key === 'custom') continue
    const boundary = 'max' in domain ? (key === 'level' ? domain.max : 1) : domain[1]
    const value = name + ' >= ' + boundary
    if (!presets.has(value)) presets.set(value, key === 'level' ? '斟满' : (facts[key] ?? key))
  }
  for (const metric of businessMetrics) {
    const when = metric + ' >= 1'
    if (!presets.has(when)) presets.set(when, facts[metric])
  }
  for (const [when, label] of presets) choice.add(new Option(when + '　' + label, when))
  choice.add(new Option('自定义比较式…', ''))
  if (base.actions.length > 1)
    action.add(new Option(base.actions.map((key) => effects[key]).join('、'), ''))
  for (const [key, label] of Object.entries(effects)) action.add(new Option(label, key))
  if (base.actions.length === 1) action.value = base.actions[0]
  function read(): ObjectRule {
    const when = (choice.value || custom.value).trim()
    const fields = comparisonFields(when)
    if (!fields) throw Error('请用一个状态和数值比较，例如 cup5_level >= 1')
    const changed =
      when !== base!.when || action.value !== (base!.actions.length === 1 ? base!.actions[0] : '')
    return objectRule.parse({
      ...base,
      ...fields,
      when,
      actions: action.value ? [action.value] : base!.actions,
      message: changed ? '' : base!.message,
    })
  }
  const result = el('div', undefined, 'hub-verdict')
  result.setAttribute('role', 'status')
  const render = () => {
    custom.hidden = !!choice.value
    try {
      const rule = read()
      const { checks, active } = verifyRule(rule, domains)
      const status = active(view.facts) ? '已触发' : '未触发'
      result.classList.remove('hot')
      result.replaceChildren(
        icon(Check, 15),
        el('span', checks.length + ' 组验算通过　当前值 ' + view.facts[rule.metric] + '，' + status),
      )
      install.disabled = false
    } catch (error) {
      result.classList.add('hot')
      result.textContent = message(error)
      install.disabled = true
    }
  }
  choice.onchange = action.onchange = custom.oninput = render
  root.append(labeled('触发条件', choice), labeled('动作', action), custom, result)
  render()
  return { root, read }
}

export function openAssetHub(
  current: () => StudioSession,
  installed: (entry: AssetEntry) => void,
  replaceLoading = false,
  templates?: () => void,
) {
  const dialog = byId<HTMLDialogElement>('sheet')
  const owner = current(),
    revision = owner.revision
  if ((dialog.open && !replaceLoading) || owner.status !== 'idle') return
  if (!simreadyIndexReady()) {
    const loading = el('div', undefined, 'asset-hub')
    loading.append(el('p', '正在载入资产目录…'))
    const cancel = button('取消', close)
    loading.append(cancel)
    let cancelled = false
    const onClose = () => {
      cancelled = true
    }
    dialog.addEventListener('close', onClose, { once: true })
    sheet('资产库', loading)
    void preloadSimreadyIndex()
      .then(() => {
        if (
          cancelled ||
          !dialog.open ||
          !loading.isConnected ||
          current() !== owner ||
          owner.revision !== revision ||
          owner.status !== 'idle'
        )
          return
        dialog.removeEventListener('close', onClose)
        // Keep the same dialog open. close() dispatches its close event later,
        // which would otherwise dispose the newly mounted hub.
        openAssetHub(current, installed, true, templates)
      })
      .catch((error: unknown) => {
        if (!cancelled && dialog.open && loading.isConnected) {
          loading.firstElementChild!.textContent = '无法载入资产目录：' + message(error)
        }
      })
    return
  }
  const view = readHabitat(owner.current)
  const offline = offlinePlayer()
  const stores = assets.stores.filter((s) => !offline || s.id === 'local' || s === simready)
  const local = stores.find((s) => s.id === 'local')
  const load = assetLoader(assets)
  const root = el('div', undefined, 'asset-hub'),
    bar = el('div', undefined, 'hub-bar')
  const input = el('input'),
    source = el('select')
  input.type = 'search'
  input.id = 'asset-search'
  input.maxLength = 280
  input.placeholder = '搜索资产'
  input.setAttribute('aria-label', '搜索资产')
  source.id = 'asset-source'
  source.setAttribute('aria-label', '资产来源')
  source.add(new Option('全部', ''))
  for (const store of stores) source.add(new Option(store.title, store.id))
  const search = el('label', undefined, 'hub-search')
  search.append(icon(Search), input)
  bar.append(search, source)
  const heading = el('div', undefined, 'hub-filters'),
    filters = el('div', undefined, 'hub-types')
  const category = el('select')
  category.id = 'asset-category'
  category.setAttribute('aria-label', 'SimReady 分类')
  category.add(new Option('全部分类', ''))
  for (const group of simready.categories().sort((a, b) => b.count - a.count))
    category.add(new Option(group.categoryZh + ' (' + group.count + ')', group.category))
  const pageSize = 24
  const range = el('span', undefined, 'hub-connections')
  range.setAttribute('role', 'status')
  const paging = el('div', undefined, 'hub-paging')
  const previousPage = button('', () => browse(undefined, offset - pageSize), ChevronLeft)
  const nextPage = button('', () => browse(undefined, offset + pageSize), ChevronRight)
  previousPage.setAttribute('aria-label', '上一页')
  nextPage.setAttribute('aria-label', '下一页')
  paging.append(range, previousPage, nextPage)
  let offset = 0
  const body = el('div', undefined, 'hub-body'),
    list = el('div', undefined, 'hub-list'),
    detail = el('section', undefined, 'hub-detail')
  const note = el('div', undefined, 'hub-note')
  note.setAttribute('role', 'status')
  const previewButton = el('button', undefined, 'hub-preview')
  previewButton.type = 'button'
  previewButton.append(el('canvas'), el('span'))
  const lifetime = new AbortController()
  const preview = createPreview(previewButton, lifetime.signal)
  const active = () => dialog.open && root.isConnected && !lifetime.signal.aborted
  function checkBase() {
    if (!active() || owner !== current() || owner.status !== 'idle' || owner.revision !== revision)
      throw Error('当前世界已变化，请重新打开资产库。')
  }
  // A single owner for a search, selection or registration. Neither an old
  // fetch nor a closed sheet may publish into a later selection.
  let job = new AbortController()
  function begin() {
    job.abort()
    job = new AbortController()
    note.textContent = ''
    preview.show()
    return job.signal
  }
  let type = 'all'
  function show(loaded: LoadedAsset, card: HTMLButtonElement) {
    const { entry, model } = loaded
    const { capabilities: cap } = entry
    const name = el('h3', entry.title.zh)
    const uri = el('code', entry.uri)
    const chips = el('div', undefined, 'hub-chips')
    const click = entry.ecs?.transfer?.mode ?? cap.click
    if (click !== 'none') chips.append(el('span', '点击' + (actions[click] ?? click)))
    if (cap.rule) chips.append(el('span', '规则可重绑'))
    if (cap.states.length)
      chips.append(el('span', '可读 ' + cap.states.map((k) => facts[k] ?? k).join(' / ')))
    const media = el('div', undefined, 'hub-media')
    if (model) {
      const widget = assetWidget(
        { kind: 'asset', asset: entry.uri, id: 'preview', position: [0, 0] },
        loaded,
      )
      const { app } = forgeWidget.parse(widget.config)
      if (app) {
        media.append(previewButton)
        preview.show({ ...model, app })
      }
    }
    if (!media.childElementCount || previewButton.hidden) {
      if (model) {
        const img = el('img')
        img.src = model.image
        img.alt = entry.title.zh + ' 四视图'
        media.replaceChildren(img)
      } else media.replaceChildren(thumbnail(entry))
    }
    const one = list.childElementCount === 1
    body.classList.toggle('single', one)
    if (one) card.before(media)
    const install = button(
      '装进当前世界',
      () => {
        checkBase()
        editHabitat(owner, (s) => placeAsset(s, loaded, bindings.read()))
        close()
        installed(entry)
        feedback('已装入' + entry.title.zh + '，可一步撤销。', false, 2200)
      },
      Plus,
      'primary',
    )
    install.id = 'asset-install'
    const bindings = binding(view, entry, install)
    const meta = el('div', undefined, 'hub-license')
    const size = entry.size
      ? entry.size.map((v) => +(v * 100).toFixed(1)).join(' × ') + ' cm'
      : types[entry.type]
    const license = entry.license === 'LicenseRef-MITNC-1.0' ? '免费署名 / MITNC-1.0' : entry.license
    meta.append(el('span', size), el('span', license + ' / ' + entry.attribution))
    const row = el('div', undefined, 'hub-actions')
    row.append(install)
    if (entry.uri.startsWith('asset://local/')) {
      const save = button(
        '导出资产包',
        () =>
          download(entry.title.zh + '.asset', assetPackage.parse({ version: 'forma.asset.v1', entry })),
        Download,
      )
      save.id = 'asset-export'
      row.append(save)
    }
    detail.replaceChildren(
      ...(one ? [] : [media]),
      name,
      uri,
      el('p', entry.description.zh),
      chips,
      bindings.root,
      row,
      meta,
    )
  }
  async function select(entry: AssetEntry, card: HTMLButtonElement) {
    const signal = begin()
    list.querySelector('.hub-media')?.remove()
    for (const item of list.querySelectorAll('button'))
      item.setAttribute('aria-pressed', String(item === card))
    if (entry.simready) {
      const { media, details } = simreadyDetail(entry, signal, async () => {
        checkBase()
        const existing = view.spec.widgets?.find((w) => w.asset === entry.uri)
        const loaded = existing
          ? await inspectAsset(localEntry(view.spec, existing.id, entry, entry.uri))
          : await load(entry.uri)
        if (signal.aborted) return
        checkBase()
        editHabitat(owner, (s) => placeAsset(s, loaded))
        close()
        installed(entry)
        feedback('已装入' + entry.title.zh + '。点击物件近看，可一步撤销。', false, 2200)
      })
      const one = list.childElementCount === 1
      body.classList.toggle('single', one)
      if (one) card.before(media)
      detail.replaceChildren(...(one ? [] : [media]), ...details)
      return
    }
    detail.replaceChildren(el('p', '正在核对资产…'))
    try {
      const loaded = await load(entry.uri)
      if (!signal.aborted && active()) show(loaded, card)
    } catch (e) {
      if (!signal.aborted && active()) detail.replaceChildren(el('p', message(e), 'hot'))
    }
  }
  async function browse(prefer?: string, start = 0) {
    const signal = begin()
    const indexed = source.value === simready.id
    filters.hidden = indexed
    category.hidden = !indexed
    const selected = stores.filter((s) => !source.value || s.id === source.value)
    const ordinary = selected.filter((s) => s !== simready)
    const query = input.value.trim()
    list.replaceChildren(el('p', '读取目录…'))
    detail.replaceChildren()
    body.classList.remove('single')
    for (const b of filters.querySelectorAll('button'))
      b.setAttribute('aria-pressed', String(b.dataset.type === type))
    const results = await Promise.allSettled(ordinary.map((store) => assets.search(query, store)))
    if (signal.aborted || !active()) return
    const regularRows = results
      .flatMap((r, i) => {
        if (r.status === 'fulfilled') return r.value
        note.textContent = ordinary[i].title + '：' + message(r.reason)
        return []
      })
      .filter((e) => type === 'all' || e.type === type)
    // Ready-to-place assets stay first. Materialize only the visible slice of the external index.
    const preferred = regularRows.findIndex((entry) => entry.uri === prefer)
    offset = preferred >= 0 ? Math.floor(preferred / pageSize) * pageSize : Math.max(0, start)
    const rows = regularRows.slice(offset, offset + pageSize)
    let total = regularRows.length
    if (selected.includes(simready) && (type === 'all' || type === 'object')) {
      const page = simready.page(query, {
        category: category.value,
        offset: Math.max(0, offset - regularRows.length),
        limit: pageSize - rows.length,
      })
      total += page.total
      rows.push(...page.entries)
    }
    const count = total.toLocaleString('zh-CN') + ' 项'
    range.textContent =
      total > pageSize ? offset + 1 + '–' + (offset + rows.length) + ' / ' + count : count
    previousPage.hidden = nextPage.hidden = total <= pageSize
    previousPage.disabled = offset === 0
    nextPage.disabled = offset + rows.length >= total
    list.replaceChildren()
    if (!rows.length) {
      list.append(el('p', query ? '没有匹配的资产，换个关键词试试。' : '这个分类还没有资产。'))
      return
    }
    const cards = rows.map((entry) => {
      const card = button('', () => select(entry, card), undefined, 'hub-card')
      card.dataset.uri = entry.uri
      const copy = el('span')
      if (entry.simready) {
        card.classList.add('hub-external')
        copy.append(
          el('strong', entry.title.en),
          el('small', entry.simready.categoryZh + ' / NVIDIA SimReady'),
        )
        card.append(copy)
      } else {
        const verb =
          entry.ecs?.transfer?.mode ?? entry.capabilities.rule?.actions[0] ?? entry.capabilities.click
        copy.append(
          el('strong', entry.title.zh),
          el(
            'small',
            types[entry.type] +
              (verb !== 'none' ? ' / ' + (actions[verb] ?? verb) : '') +
              ' / ' +
              assets.provider(entry.uri).title,
          ),
        )
        card.append(thumbnail(entry), copy)
      }
      list.append(card)
      return card
    })
    const idx = Math.max(
      0,
      rows.findIndex((e) => e.uri === prefer),
    )
    list.scrollTop = 0
    await select(rows[idx], cards[idx])
  }
  for (const [id, title] of Object.entries(types)) {
    const b = button(title, () => {
      type = id
      return browse()
    })
    b.dataset.type = id
    filters.append(b)
  }
  if (templates) {
    const enter = button('设计模板', () => {
      checkBase()
      dialog.addEventListener(
        'close',
        () => {
          if (current() === owner && owner.revision === revision) templates()
        },
        { once: true },
      )
      close()
    })
    enter.id = 'asset-templates'
    filters.append(enter)
  }
  input.oninput = category.onchange = () => browse()
  source.onchange = () => {
    type = 'all'
    category.value = ''
    return browse()
  }
  heading.append(filters, category, paging)
  body.append(list, detail)
  root.append(bar, heading, body)
  const objects = view.spec.widgets ?? []
  if (local?.register && objects.length) {
    const footer = el('div', undefined, 'hub-register')
    const item = el('select')
    item.id = 'asset-current'
    item.setAttribute('aria-label', '当前物件')
    for (const w of objects)
      item.add(
        new Option((w.title ?? plugins.widgets.get(w.type)?.title ?? w.type) + ' / ' + w.id, w.id),
      )
    item.selectedIndex = objects.length - 1
    const save = button(
      '注册到我的本地资产库',
      async () => {
        const w = objects[item.selectedIndex]
        checkBase()
        save.disabled = true
        try {
          const previous = job
          const original = w.asset
            ? (embeddedAsset(w.asset) ??
              (w.asset.startsWith('asset://local/') || !offline
                ? await assets.resolve(w.asset)
                : undefined))
            : undefined
          checkBase()
          const entry = localEntry(view.spec, w.id, original)
          await local.register!(entry)
          if (!active() || previous !== job) return
          type = 'all'
          source.value = local.id
          category.value = ''
          input.value = ''
          await browse(entry.uri)
          if (active()) note.textContent = '已注册到此浏览器，可以跨世界复用。'
        } finally {
          save.disabled = false
        }
      },
      Plus,
    )
    save.id = 'asset-register'
    footer.append(el('span', '当前物件'), item, save)
    root.append(footer)
  }
  root.append(note)
  dialog.addEventListener(
    'close',
    () => {
      lifetime.abort()
      job.abort()
      preview.dispose()
      root.remove()
    },
    { once: true },
  )
  sheet('资产库', root)
  input.focus()
  void browse()
}
