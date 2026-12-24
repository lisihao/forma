import '@fontsource-variable/geist'
import { embedded } from '../spatial/assets'
import {
  ChevronDown,
  Undo2,
  Redo2,
  ReceiptText,
  SquareCode,
  CircleHelp,
  Scan,
  Plus,
  Minus,
  Sparkles,
  ArrowUp,
  X,
  ChevronRight,
  CircleCheck,
  RotateCcw,
  ArrowLeft,
  ArrowRight,
  Download,
  Layers3,
  ArrowUpRight,
  createElement,
  type IconNode,
} from 'lucide'
import { Desk, errorText } from './session'
import { type Item } from '../places/blueprint'
import { position } from '../places/place'
import { bytes } from '../engine/runtime'
import { display, displaySide, sideOf, stock, boardY, boardZ } from '../catalogue/world'
import { isAsset, displayNames } from '../catalogue/objects'
import { zoneKey, regionRows, type Zone } from '../capabilities/zones'
import { controlTable } from './controls'
import { describeZone, samples, type Receipt } from './intent'

const by = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const create = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, css?: string) => {
  const elem = document.createElement(tag)
  if (css) elem.className = css
  if (text !== undefined) elem.textContent = text
  return elem
}
const node = (className: string, ...children: (Node | string)[]) => {
  const d = create('div', undefined, className)
  d.append(...children)
  return d
}
const icons = {
  ChevronDown,
  Undo2,
  Redo2,
  ReceiptText,
  SquareCode,
  CircleHelp,
  Scan,
  Plus,
  Minus,
  Sparkles,
  ArrowUp,
  X,
  ChevronRight,
  CircleCheck,
  RotateCcw,
  ArrowLeft,
  ArrowRight,
  Download,
  Layers3,
  ArrowUpRight,
}
function icon(name: keyof typeof icons, n = 18) {
  const svg = createElement(icons[name] as IconNode)
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('width', String(n))
  svg.setAttribute('height', String(n))
  svg.setAttribute('stroke-width', '1.8')
  return svg
}
const drawer = by<HTMLDialogElement>('drawer'),
  sheet = by('sheet'),
  canvas = by<HTMLCanvasElement>('counter')
const request = by<HTMLInputElement>('request'),
  dock = by('dock'),
  preview = by('preview'),
  card = by('inspect')
let timer = 0
function notice(text: string) {
  clearTimeout(timer)
  const elem = by('notice')
  elem.textContent = text
  elem.hidden = false
  timer = window.setTimeout(() => (elem.hidden = true), 3900)
}
function fail(e: unknown) {
  const s = errorText(e)
  if (drawer.open) {
    let warning = sheet.querySelector<HTMLParagraphElement>('[data-problem]')
    if (!warning) {
      warning = create('p', '', 'warning-text')
      warning.setAttribute('role', 'alert')
      warning.dataset.problem = ''
      sheet.prepend(warning)
    }
    warning.textContent = s
    drawer.scrollTop = 0
  } else notice(s)
}
function run(action: () => unknown) {
  try {
    Promise.resolve(action()).catch(fail)
  } catch (e) {
    fail(e)
  }
}
function bind(id: string, action: () => unknown) {
  by(id).addEventListener('click', () => run(action))
}
function button(label: string, action: () => unknown, css = 'quiet', glyph?: keyof typeof icons) {
  const b = create('button', undefined, css)
  if (glyph) b.append(icon(glyph))
  b.append(label)
  b.addEventListener('click', () => run(action))
  return b
}
function pair(k: string, v: string) {
  return node('pair', create('span', k), create('b', v))
}
const note = (text: string) => create('p', text, 'note')
function block(title: string, ...elements: Node[]) {
  return node('block', create('h3', title), ...elements)
}
function fold(label: string, ...children: Node[]) {
  const d = create('details')
  d.append(create('summary', label), ...children)
  return d
}
function show(label: string, ...elements: Node[]) {
  sheet.replaceChildren(...elements)
  by('sheet-title').textContent = label
  if (!drawer.open) drawer.showModal()
  drawer.scrollTop = 0
}
function save(data: unknown, name: string) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  )
  const a = create('a')
  a.href = url
  a.download = name
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 2000)
}
function usage(r: Receipt) {
  return r.usage
    ? `输入 ${r.usage.input}，输出 ${r.usage.output} token`
    : r.origin.includes('模型')
      ? '模型用量未报告'
      : '未调用模型'
}
const app = new Desk(canvas, {
  render,
  frame: (f) => {
    by('loading').hidden = true
    arrange()
    window.dispatchEvent(new CustomEvent('forma:frame', { detail: { ...f } }))
  },
  notice,
})
const scene = app.scene
const world = () => app.place.current
const spec = () => app.spec
const mm = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 1 })
const itemFor = (id: string) => world().items.find((x) => x.id === id)!
function val(i: Item) {
  return spec().unit === 'cent' ? display(i.fields!.price, '元', 100) : display(i.fields!.mass, '克')
}
function enter(id: string) {
  const i = itemFor(id)
  if (!i || app.state.kind !== 'ready') return
  by('notice').hidden = true
  scene.inspect(i)
  render()
}
function dismiss() {
  scene.leave()
  render()
  canvas.focus({ preventScroll: true })
}
function escape() {
  if (drawer.open) drawer.close()
  else if (app.state.kind !== 'ready') {
    app.cancel()
    request.focus()
  } else if (scene.view.kind !== 'table') dismiss()
  else if (document.activeElement === request) request.blur()
  else {
    scene.reset()
    render()
  }
}
function toTray(i: Item, k: 'left' | 'right' | 'home') {
  app.move(i.id, k)
  canvas.focus({ preventScroll: true })
}
function inspect(i: Item) {
  const amount = val(i)
  const reset = button('放回原位', dismiss, 'quiet', 'X')
  reset.setAttribute('aria-label', '结束查看')
  const top = node('row', create('h2', i.name), create('strong', amount), reset)
  const line = create('p', '拖动翻转，滚轮或双指缩放。' + (i.info ?? ''), 'desc')
  const options = node('group')
  const current = sideOf(world(), i)
  for (const z of spec().zones) {
    const role = z.key as 'left' | 'right'
    if (current === z.key) continue
    const b = button(
      displaySide(role) + '　' + z.label,
      () => toTray(i, role),
      role === 'right' ? 'primary' : 'quiet',
      role === 'left' ? 'ArrowLeft' : 'ArrowRight',
    )
    b.dataset.move = role
    options.append(b)
  }
  if (current) {
    const b = button('移出托盘', () => toTray(i, 'home'), 'quiet', 'RotateCcw')
    b.dataset.move = 'home'
    options.append(b)
  }
  card.replaceChildren(top, line, options)
}
function previewState() {
  const g = app.state
  if (g.kind === 'ready') return
  const close = button(g.kind === 'review' ? '修改描述' : '取消', () => {
    app.cancel()
    request.focus()
  })
  if (g.kind !== 'review') {
    const heading = g.kind === 'loading' ? '正在准备三维物件' : '正在生成预览'
    preview.replaceChildren(node('row', create('h2', heading), close), note(g.text))
    return
  }
  const { draft, receipt: r } = g
  const use = button(
    draft.kind === 'world' ? '进入新场景' : '应用规则',
    async () => {
      await app.confirm()
      if (app.state.kind === 'ready') request.value = ''
    },
    'primary',
    'CircleCheck',
  )
  use.dataset.apply = 'true'
  const summary = note(`${r.origin}，${usage(r)}，${r.ms} ms`)
  preview.replaceChildren(node('row', create('h2', draft.heading)), create('p', draft.summary))
  if (r.changes.length) preview.append(create('p', r.changes.join('。'), 'warning-text'))
  if (g.currentTotal && app.place.facts.some((f) => f.item))
    preview.append(pair('当前清单试算', app.summary.text + ' → ' + g.currentTotal))
  if (g.preview.length) {
    const ops = g.preview.map((row) => pair(row.label, row.outcome))
    const trial = fold(
      '完整试算与公式',
      ...ops,
      create('pre', JSON.stringify(draft.kind === 'rule' ? draft.policy : {}, null, 2)),
    )
    const sample =
      g.preview.find((v) => v.label.startsWith(g.text.includes('右') ? '右' : '左')) ?? g.preview[0]
    preview.append(note('试算　' + sample.label + '，' + sample.outcome), trial)
  }
  if (r.observed)
    preview.append(fold('查看模型原始草案', create('pre', JSON.stringify(r.observed, null, 2))))
  preview.append(summary, node('actions', close, use))
}
let shownRevision = -1,
  lastStyle = '',
  lastPrompt: unknown
function render() {
  if (!app) return
  const { place } = app,
    current = world(),
    state = app.state,
    view = scene.view
  const ready = state.kind === 'ready'
  const changed = shownRevision !== place.revision
  if (changed) {
    shownRevision = place.revision
    by('title').textContent = current.title
    document.title = current.title + ' | Forma'
    by('amount').textContent = app.summary.text
    request.placeholder =
      spec().unit === 'gram' ? '左盘限重 900 克，右盘限重 2500 克' : '右盘的铜器靠在一起打八折'
    by('basket').setAttribute('aria-label', `查看清单，${app.summary.text}`)
    by('goods').replaceChildren(
      ...current.items.map((i) => {
        const t = button('', () => enter(i.id), 'tag')
        t.dataset.id = i.id
        t.append(create('span', i.name), create('b', val(i)))
        t.setAttribute('aria-label', `拿起${i.name}，${val(i)}`)
        return t
      }),
    )
    by('zones').replaceChildren(
      ...spec().zones.map((zone) => {
        const t = create('div', undefined, 'tray')
        t.dataset.zone = zone.key
        t.append(create('strong'), create('span'))
        return t
      }),
    )
  }
  by<HTMLButtonElement>('undo').disabled = !place.canUndo || !ready
  by<HTMLButtonElement>('redo').disabled = !place.canRedo || !ready
  by('model').textContent = app.model && app.preferModel ? '本机 AI' : '本地指令'
  dock.hidden = !ready || view.kind !== 'table'
  card.hidden = !ready || view.kind !== 'inspect'
  preview.hidden = ready
  by('sight').hidden = !ready || view.kind === 'drag'
  by('above').hidden = view.kind !== 'table'
  by('goods').hidden = by('zones').hidden = !ready || view.kind === 'inspect'
  const style = view.kind === 'inspect' ? view.item.id : view.kind
  if (view.kind === 'inspect' && (style !== lastStyle || changed)) inspect(itemFor(view.item.id))
  if (!ready && (lastPrompt !== state || state.kind === 'review')) previewState()
  lastPrompt = state
  lastStyle = style
  arrange()
}
function pin(elem: HTMLElement, x: number, y: number, offset: number = 0, middle = false) {
  const left = x * canvas.clientWidth,
    top = y * canvas.clientHeight + offset
  elem.style.transform = `translate3d(${left}px,${top}px,0) translate(-50%,${middle ? '-50%' : '0%'})`
  elem.hidden = x < 0.025 || x > 0.975 || y < 0.025 || y > 0.965
}
function arrange() {
  if (!scene.frame || scene.view.kind === 'inspect' || app.state.kind !== 'ready') return
  const drag = scene.view.kind === 'drag' ? scene.view.drag : undefined
  const compact = canvas.clientWidth < 700
  const narrow = scene.aspect < 1.22 || compact
  const program = spec(),
    snapshot = world()
  for (const elem of by('goods').querySelectorAll<HTMLElement>('.tag')) {
    const i = itemFor(elem.dataset.id!)
    const posed = i ? scene.center(i.id, narrow ? 1 : 0) : undefined
    if (!i || !posed || drag?.id === i.id || i.stored || i.loaned) {
      elem.hidden = true
      continue
    }
    const picked = !!sideOf(snapshot, i)
    const activeRow = picked ? app.place.facts.find((f) => f.item === i.id) : undefined
    const cost = elem.querySelector('b')!
    const amount = activeRow ? display(activeRow.value, activeRow.unit, activeRow.divisor) : val(i)
    if (cost.textContent !== amount) cost.textContent = amount
    const cover = scene.painter.hit({
      x: posed.x,
      y: posed.y + (narrow ? -24 : 18) / canvas.clientHeight,
    })
    if (cover && cover.id !== i.id && isAsset(cover.id) && cover.depth < posed.z - 0.01) {
      elem.hidden = true
      continue
    }
    pin(elem, posed.x, posed.y, narrow ? (compact ? -52 : -39) : picked ? 6 : 8)
    elem.classList.toggle('active', picked)
    if (picked && compact) elem.hidden = true
  }
  for (const elem of by('zones').querySelectorAll<HTMLElement>('.tray')) {
    const zone = program.zones.find((z) => z.key === elem.dataset.zone)!
    const [x, z, , d] = zone.rect
    const busy = drag?.zone === zone.key,
      qty = regionRows(app.place.facts, zone.key).length
    const fact = app.place.facts.find((f) => f.key === zoneKey(zone.key))!
    const error = busy ? drag?.error : fact.warning
    const projected = scene.screen([x, boardY + 0.008, boardZ + z + (qty || busy ? d * 0.535 : 0)])
    if (!projected) {
      elem.hidden = true
      continue
    }
    elem.classList.toggle('occupied', !!qty)
    elem.classList.toggle('over', busy)
    elem.classList.toggle('bad', !!error)
    elem.classList.toggle('warning', !!fact.warning)
    const label = elem.querySelector('strong')!,
      extra = elem.querySelector('span')!
    const next = busy && drag?.pending && !error ? calcPreview(zone, drag.pending) : undefined
    const total = display(next?.value ?? fact.value, fact.unit, fact.divisor)
    const link = (next ?? fact).proximity
    const relation = link
      ? mm(link.meters * 100) +
        ' cm ' +
        (link.meters <= link.limit + 1e-9 ? '≤' : '>') +
        ' ' +
        mm(link.limit * 100) +
        ' cm'
      : ''
    label.textContent = relation || zone.label
    extra.textContent = error ? '已超限' : qty || busy ? total : describeZone(zone, program)
    elem.setAttribute('aria-label', zone.label + ' ' + extra.textContent)
    pin(elem, projected.x, projected.y, qty || busy ? 11 : 0, !qty && !busy)
    if ((qty || busy) && projected.y > 0.805 && !narrow) pin(elem, projected.x, projected.y, -27, true)
  }
}
function calcPreview(z: Zone, op: Parameters<Desk['command']>[0][number]) {
  try {
    return app.place.check([op]).facts.find((f) => f.key === zoneKey(z.key))
  } catch {
    return
  }
}
function runPrompt(forceLocal = false) {
  if (!request.value.trim()) {
    ideas()
    return
  }
  if (scene.view.kind === 'inspect') dismiss()
  return app.plan(request.value, forceLocal)
}
function suggest(s: string) {
  drawer.close()
  if (scene.view.kind !== 'table') dismiss()
  request.value = s
  request.focus()
  request.setSelectionRange(0, 0)
}
function ideas() {
  const rows = samples.map((s) => {
    const b = button(s, () => suggest(s), 'sample')
    b.append(icon('ChevronRight', 16))
    return b
  })
  show(
    '试试一句话',
    block('现场改规则', note('点选一句，改掉数字或物件名，再按回车预览。'), ...rows.slice(0, 3)),
    block('把桌子搬到别处', ...rows.slice(3)),
    block('物件目录', note(displayNames.join('、') + '。每次可陈列一到六件。')),
  )
}
function roomMenu() {
  const refresh = (text: string) => {
    drawer.close()
    request.value = text
    return runPrompt(true)
  }
  const gram = spec().unit === 'gram'
  const a = button(
    '借展与购买',
    () => refresh('切换购物，恢复原价'),
    'switch',
    gram ? 'ReceiptText' : 'CircleCheck',
  )
  const b = button('装箱与限重', () => refresh(samples[2]), 'switch', gram ? 'CircleCheck' : 'Layers3')
  a.setAttribute('aria-pressed', String(!gram))
  b.setAttribute('aria-pressed', String(gram))
  const link = create('a', '打开陶坊、书房与人物交互示例')
  link.href = './places.html'
  link.target = '_blank'
  link.rel = 'noopener'
  const lab = create('a', '打开空间建模实验室 · 画廊、摆钟与步道')
  const home = create('a', '打开客厅试摆 · 宜家家具、导购与现场工具')
  home.href = './home.html'
  home.target = '_blank'
  home.rel = 'noopener'
  lab.href = './lab.html'
  lab.target = '_blank'
  lab.rel = 'noopener'
  const studio = create('a', '打开空间创作台 · 描述并生成应用')
  studio.href = './studio.html'
  studio.target = '_blank'
  studio.rel = 'noopener'
  const optics = create('a', '日光摄影棚 · 移动灯架，换目标，重新求解')
  optics.href = './studio.html?optics'
  optics.target = '_blank'
  optics.rel = 'noopener'
  show(
    '桌上的应用',
    block('同一批物件，换一种用途', a, b, note('仅替换业务规则，物件留在原位。')),
    block(
      '重新布置',
      button('海岸木台', () => refresh('海岸木台，用半弧展示' + stock.items.join('、'))),
      button('黄昏码头', () => refresh(samples[4])),
      button('窗边画室', () => refresh(samples[3])),
      button('指定其他物件和陈列方式', ideas, 'sample', 'Sparkles'),
    ),
    block(
      '视角与历史',
      node(
        'group',
        button(
          '撤销',
          () => {
            drawer.close()
            return app.historyMove('undo')
          },
          'quiet',
          'Undo2',
        ),
        button(
          '重做',
          () => {
            drawer.close()
            return app.historyMove('redo')
          },
          'quiet',
          'Redo2',
        ),
      ),
      button(
        '恢复最初的陈列',
        () => {
          drawer.close()
          return app.restore()
        },
        'quiet',
        'RotateCcw',
      ),
      note('完整换景会重置陈列位置。以上操作均可撤销。'),
    ),
    block(
      '同一框架的其他示例',
      ...(embedded
        ? [note('下载开发包可打开客厅试摆、画廊、摆钟、步道和其他示例。')]
        : [studio, optics, home, lab, link]),
      button('查看使用方法', help),
    ),
  )
}
function cart() {
  const p = spec(),
    summary = app.summary,
    gram = p.unit === 'gram'
  const rows = p.zones.map((z, k) => {
    const f = summary.all[k]
    const group = block(displaySide(z.key) + '　' + z.label, note(describeZone(z, p)))
    const entries = regionRows(app.place.facts, z.key)
    if (!entries.length) group.append(note('托盘还是空的。'))
    for (const row of entries) {
      const remove = button('取回', () => {
        app.move(row.item!, 'home')
        cart()
      })
      remove.setAttribute('aria-label', '取回' + row.label)
      group.append(
        node(
          'receiptRow',
          create('span', row.label),
          create('strong', display(row.value, row.unit, row.divisor)),
          remove,
        ),
      )
    }
    group.append(pair('小计', display(f.value, f.unit, f.divisor)))
    if (f.proximity)
      group.append(
        note(
          '最近一对间距 ' +
            mm(f.proximity.meters * 100) +
            ' 厘米，规则距离 ' +
            mm(f.proximity.limit * 100) +
            ' 厘米。',
        ),
      )
    if (f.warning) group.append(create('p', f.warning, 'warning-text'))
    return group
  })
  const file = button(
    '导出清单和场景',
    () => save(app.receipt(), 'Forma-' + (gram ? '装箱清单' : '选购清单') + '.json'),
    'primary',
    'Download',
  )
  show(
    gram ? '装箱清单' : '选购清单',
    ...rows,
    pair(gram ? '总重' : '合计', summary.text),
    file,
    note('商品价格和重量均为演示数据。清单保存在本机，不会下单或扣款。'),
  )
}
function configure() {
  const toggle = button(
    app.model && app.preferModel ? '切换到本地指令' : '启用本机模型',
    () => {
      app.preferModel = !app.preferModel
      drawer.close()
      render()
    },
    'primary',
  )
  toggle.disabled = !app.model
  show(
    '意图处理方式',
    block(
      'Apple 本机模型',
      note(
        app.model
          ? '这台 Mac 可以在设备上提取场地、物件和简单计价参数。模型不参与绘制。'
          : '当前未连接本机适配器。模型可在支持 Apple Intelligence 的 Mac 上通过本机服务器启用。',
      ),
      toggle,
    ),
    block(
      '本地指令',
      note('场景名、物件名、比例、件数、重量和同类间距可在本地解析。复杂的组合规则直接走框架编译。'),
      button('查看输入示例', ideas),
    ),
    block('每次都要确认', note('预览显示输入来源、公式和试算。未确认的草案不改变当前陈列。')),
  )
}
function developer() {
  const f = scene.frame,
    p = app.place
  const current = p.snapshot()
  const tx = p.report
  const visual = block(
    '这帧由框架绘制',
    pair('物件与解析部件', current.items.length + ' 件 / ' + (f?.solids ?? 0) + ' 个'),
    pair('三角形', mm(f?.triangles ?? 0)),
    pair('软件渲染', f ? f.w + ' × ' + f.h + '，' + mm(f.ms) + ' ms' : '尚未返回'),
    pair('并行工作线程', String(f?.workers ?? 0)),
    pair('首帧', app.firstFrame ? mm(app.firstFrame) + ' ms' : '未记录'),
    pair('世界修订', String(p.revision)),
    note(
      'Rust 与 WebAssembly 在 CPU 上绘制解析体、SDF 与网格。远景使用全景摄影。静止时停止重绘。屏幕合成与模型的硬件使用另计。',
    ),
  )
  const choose = node('group')
  for (const [key, label] of [
    ['eco', '节能'],
    ['balanced', '均衡'],
    ['fine', '高精度'],
  ] as const) {
    const b = button(
      label,
      () => {
        scene.quality(key)
        drawer.close()
      },
      scene.painter.mode === key ? 'primary' : 'quiet',
    )
    b.setAttribute('aria-pressed', String(scene.painter.mode === key))
    choose.append(b)
  }
  visual.append(choose)
  const calls = app.history.filter((x) => x.origin.includes('模型'))
  const usageTotal = calls.reduce((n, r) => n + (r.usage ? r.usage.input + r.usage.output : 0), 0)
  const inference = block(
    '谁做了什么',
    note(
      '模型只提交简短草案。框架计算物件位置、承托和距离，校验规则，结算并绘制。拖动一次只产生一笔摆放事务。',
    ),
    pair('已记录的模型请求', String(calls.length)),
    pair('模型用量', calls.some((r) => !r.usage) ? '有未报告的用量' : usageTotal + ' token'),
    pair('当前场景描述', bytes(current).toLocaleString('zh-CN') + ' B'),
    pair('最近提交的指令', tx.deltaBytes + ' B'),
    pair('最近提交耗时', mm(tx.compileMs) + ' ms'),
  )
  if (app.history.length === 0)
    inference.append(note('还没有提交描述。试一次生成，这里会出现本次用量和原始草案。'))
  for (const r of app.history.slice(-8).reverse()) {
    inference.append(
      fold(
        (r.failed ? '未应用，' : '') + r.origin + '，' + r.ms + ' ms',
        note(usage(r)),
        pair('请求 / 草案字节', r.requestBytes + ' / ' + r.bytes),
        create('pre', JSON.stringify(r, null, 2)),
      ),
    )
  }
  const source = create('textarea')
  source.id = 'rule-source'
  source.value = JSON.stringify(spec(), null, 2)
  source.spellcheck = false
  source.setAttribute('aria-label', '编辑空间规则 JSON')
  const validate = button(
    '校验并试算',
    () => {
      app.stagePolicy(JSON.parse(source.value))
      drawer.close()
    },
    'primary',
  )
  const program = block(
    '改写当前规则',
    note(
      '数值以分或克计。price 是标价，mass 是重量。near 是同类近邻数，size 是盘内总件数。可组合算术、比较、min 和 max 等表达式。',
    ),
    source,
    validate,
    fold('完整场景描述', create('pre', JSON.stringify(current, null, 2))),
    button('导出场景 JSON', () => save(current, 'Forma-Scene.json'), 'quiet', 'Download'),
  )
  const demo = create('a', '打开独立的发货台示例')
  demo.href = './scale.html'
  demo.target = '_blank'
  demo.rel = 'noopener'
  const repo = create('a', '查看源代码和开发示例')
  repo.href = 'https://github.com/lisihao/forma'
  repo.target = '_blank'
  repo.rel = 'noopener'
  show(
    '开发台',
    inference,
    program,
    visual,
    block(
      '开发者入口',
      embedded ? note('当前为独立单文件版，开发包另含发货台和本机模型适配器。') : demo,
      repo,
      note('示例使用独立的 CC0 三维资产与环境图。模型来源及授权见仓库中的素材说明。'),
    ),
  )
}
function help() {
  show(
    '如何操作',
    block('拿起来看看', create('p', '点物件或价签，拖动翻转，滚轮或双指缩放。点“放回原位”退出近看。')),
    block(
      '用摆放做决定',
      create('p', '把物件拖进托盘。换边、移回后排，盘上读数随位置更新。也可以拿起后直接选左盘或右盘。'),
    ),
    block(
      '改变用途',
      create('p', '在下方输入一句要求，核对试算后应用。没有模型时可改示例中的数字和物件名称。'),
      button('查看示例', ideas, 'primary', 'Sparkles'),
    ),
    block(
      '视角与键盘',
      create(
        'p',
        '按住桌面空白处拖动可以环看，或点右侧叠层图标俯看。方向键转动，+ 和 − 缩放，0 复位。Tab 选择，回车拿起，Esc 放回。',
      ),
    ),
    block(
      '原型说明',
      note('场景来自有限的可重组物件库。世界和清单只在当前浏览器保存，价格、重量为示例。'),
      button('查看框架与成本', developer),
    ),
  )
}
for (const button of document.querySelectorAll<HTMLButtonElement>('button[data-icon]')) {
  const glyph = button.dataset.icon as keyof typeof icons
  button.prepend(icon(glyph, button.id === 'location' ? 14 : 18))
  if (!button.title && button.getAttribute('aria-label'))
    button.title = button.getAttribute('aria-label')!
}
bind('location', roomMenu)
bind('basket', cart)
bind('close', () => drawer.close())
bind('examples', ideas)
bind('help', help)
bind('dev', developer)
bind('model', configure)
bind('send', () => runPrompt())
bind('undo', () => app.historyMove('undo'))
bind('redo', () => app.historyMove('redo'))
bind('above', () => {
  scene.above()
  render()
})
bind('closer', () => scene.magnify(-154))
bind('farther', () => scene.magnify(154))
bind('reset', () => {
  scene.reset()
  render()
})
request.addEventListener('keydown', (e) => {
  if (!e.isComposing && e.key === 'Enter') {
    e.preventDefault()
    run(() => runPrompt(e.shiftKey))
  }
})
drawer.addEventListener('click', (e) => {
  if (e.target === drawer && e.clientX < drawer.getBoundingClientRect().left) drawer.close()
})
controlTable(app, {
  inspect: enter,
  render,
  notice,
  fail,
  escape,
  hint: (s) => {
    const h = by('hover')
    h.hidden = !s
    h.textContent = s ?? ''
  },
})
render()
app.start().catch((e) => {
  const o = by('loading')
  o.hidden = false
  o.replaceChildren(
    create('h2', '无法布置陈列'),
    note(errorText(e)),
    button('重新载入', () => location.reload()),
  )
})
window.addEventListener('pagehide', (e) => {
  if (!e.persisted) app.close()
})
// Public camera control and read-only observations for performance tools and the tutorial.
Object.defineProperty(window, 'forma', {
  value: Object.freeze({
    get frame() {
      return scene.frame ? { ...scene.frame } : undefined
    },
    quality: (q: Parameters<typeof scene.quality>[0]) => scene.quality(q),
    look: (yaw: number, pitch: number) => scene.look(yaw, pitch),
    get idle() {
      return scene.idle && app.state.kind === 'ready'
    },
    get state() {
      return app.state.kind
    },
    get revision() {
      return app.place.revision
    },
    get frames() {
      return app.frames
    },
    get view() {
      return scene.view.kind
    },
    get receipts() {
      return structuredClone(app.history)
    },
    get firstFrame() {
      return app.firstFrame
    },
    snapshot: () => app.place.snapshot(),
    statement: () => structuredClone(app.receipt()),
    center: (id: string) => scene.center(id),
    surfacePoint: (key: string, x: number, z: number) =>
      scene.screen(position(app.place.room, { surface: key, x, z, yaw: 0 }).at),
  }),
})
