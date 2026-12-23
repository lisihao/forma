import { verifyPlacement } from '../spatial/placement'
import { resource } from '../spatial/assets'
import { productPreviews } from '../spatial/previews'
import { type Choice, label, priceOf, sizeOf, yuan } from './selection'
import { type UI, cm } from './context'
import {
  $,
  button,
  el,
  help,
  icon,
  open,
  para,
  pressed,
  row,
  group,
  notice,
  close,
  paintIcon,
} from './ui'

const previews = new WeakMap<Choice, string>()
const badges = {
  aside: '超预算',
  unpriced: '待核价',
  unmeasured: '待测量',
  unknown: '待复核',
  ready: '',
}
let service: ReturnType<typeof productPreviews> | undefined
let renderId = 0
export function prepareShelf(ui: UI) {
  const seq = ++renderId
  service?.stop()
  service = undefined
  const local = ui.session.source.kind === 'snapshot'
  if (local)
    for (const c of ui.session.choices) previews.set(c, resource('/home/views/' + c.item.id + '.webp'))
  if (!local) {
    const queue = ui.session.choices.filter((c) => c.model)
    if (queue.length) {
      const batch = productPreviews()
      service = batch
      void (async () => {
        try {
          for (const c of queue) {
            if (seq !== renderId) return
            const url = await batch.render(c.model!)
            if (seq !== renderId) return
            previews.set(c, url)
            for (const e of document.querySelectorAll<HTMLElement>('[data-product]')) {
              if (e.dataset.product === c.item.id)
                e.querySelector('.placeholder')?.replaceWith(thumbnail(c))
            }
          }
        } catch (e) {
          if (seq === renderId) notice(e instanceof Error ? e.message : '预览生成失败', true)
        } finally {
          batch.stop()
          if (service === batch) service = undefined
        }
      })()
    }
  }
  $('vendor').textContent = ui.session.source.name
}
function thumbnail(c: Choice) {
  const src = previews.get(c)
  if (!src) {
    const fallback = el('div', undefined, 'placeholder')
    fallback.append(icon(c.model ? 'Sofa' : 'Ruler'))
    return fallback
  }
  const img = el('img')
  img.alt = ''
  img.draggable = false
  img.src = src
  return img
}
function updateStepper() {
  const rail = $('catalogue')
  const action = $<HTMLButtonElement>('coverage')
  const overflow = rail.scrollWidth > rail.clientWidth + 2
  const end = rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 4
  action.disabled = !overflow
  action.classList.toggle('at-end', end)
  const label = action.querySelector('span')!.textContent
  action.setAttribute('aria-label', label + (overflow ? (end ? '，返回首批商品' : '，下一批商品') : ''))
}
export function bindShelf() {
  const rail = $('catalogue')
  $('coverage').onclick = () => {
    const end = rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 4
    rail.scrollTo({
      left: end ? 0 : rail.scrollLeft + rail.clientWidth,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
  }
  rail.addEventListener('scroll', updateStepper, { passive: true })
  new ResizeObserver(updateStepper).observe(rail)
}
export function shelf(ui: UI) {
  const { choices, options, world } = ui.session
  const n = options.filter((o) => o.status === 'ready').length
  const roomKeys = new Set(ui.view.rows.map((e) => e.item.key))
  const coverage = $('coverage')
  coverage.querySelector('span')!.textContent =
    innerWidth < 761 ? n + ' 款可试' : choices.length + ' 款 · ' + n + ' 款预算内可试'
  if (!coverage.querySelector('svg')) coverage.append(icon('ChevronRight'))
  coverage.title =
    ui.session.source.kind === 'snapshot' ? '宜家中国本地采样，非全站库存' : '仅统计已读商品'
  paintIcon($('rules'), 'SlidersHorizontal', yuan(world.state.budgetFen / 100))
  pressed($('pair'), ui.multi)
  const rack = $('rack'),
    aside = $('aside'),
    container = $('catalogue')
  const x = container.scrollLeft
  rack.replaceChildren()
  aside.replaceChildren()
  choices.forEach((c, i) => {
    const status = options[i].status,
      item = c.item,
      selected = ui.view.focus?.item.key === item.id
    const b = button('', () => ui.choose(item.id), 'product')
    pressed(b, selected)
    b.dataset.product = item.id
    b.title = item.name + ' · ' + sizeOf(item) + ' · ' + priceOf(item)
    b.append(thumbnail(c), el('span', label(item), 'productName'), el('strong', priceOf(item)))
    if (roomKeys.has(item.id)) {
      const m = el('span', undefined, 'check')
      m.append(icon('Check'))
      b.append(m)
    }
    if (badges[status]) b.append(el('span', badges[status], 'flag'))
    ;(status === 'aside' ? aside : rack).append(b)
  })
  container.scrollLeft = x
  updateStepper()
  const cart = world.state.basket
  $('count').textContent = String(cart.length)
  $('basket').setAttribute('aria-label', '购物篮，' + cart.length + ' 件')
}
export function showDetails(ui: UI, key: string) {
  const c = ui.choice(key),
    i = c.item,
    r = ui.view.focus
  const model = c.model
  const nodes: HTMLElement[] = []
  if (previews.has(c)) {
    const img = thumbnail(c)
    img.classList.add('cover')
    nodes.push(img)
  }
  const fit = ui.session.options.find((o) => o.key === key)!
  nodes.push(
    el('p', priceOf(i), 'lead'),
    para(i.description || i.name),
    row('宽 × 深' + (i.height ? ' × 高' : ''), sizeOf(i)),
    row('筛选结果', badges[fit.status] || '预算内，找到单件摆法'),
  )
  if (i.sku) nodes.push(row('货号', i.sku))
  if (model)
    nodes.push(
      row('场景部件', String(model.pieces.length) + ' 个'),
      help(
        c.profile
          ? '根据商品尺寸和外观描述生成。坐垫可拆和背面细节是模拟效果，购买前请核实实物。'
          : '尺寸来自网页或手动补测。未给出的细节由通用家具规则估计。',
      ),
    )
  if (i.evidence) nodes.push(help(i.evidence))
  if (i.observedAt)
    nodes.push(
      help(
        '网页采样于 ' + new Date(i.observedAt).toLocaleString('zh-CN') + '。价格和库存以商品页为准。',
      ),
    )
  const a = el('a', '访问商品来源 ↗')
  a.href = i.href
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  nodes.push(a)
  if (r?.item.key === key) {
    nodes.push(
      group(
        button(
          '查看细节',
          () => {
            close()
            ui.show('inspect')
          },
          'action',
          'ZoomIn',
        ),
        button(
          '移出房间',
          () => {
            ui.commit({ op: 'remove', id: r.id })
            close()
          },
          'action',
          'Trash2',
        ),
      ),
    )
    if (!model) nodes.push(para('这件商品缺少试摆所需的尺寸。'))
  } else if (model && fit.spot) {
    nodes.push(
      button(
        '单件试摆',
        () => {
          close()
          ui.multi = false
          ui.choose(key)
        },
        'primary',
      ),
    )
  }
  open([label(i), i.cn].filter(Boolean).join(' '), ...nodes)
}
export function basket(ui: UI) {
  const lines = ui.session.world.state.basket
  const nodes: HTMLElement[] = [
    el('p', yuan(ui.view.totalFen / 100), 'lead'),
    help('本机购物篮 · ' + lines.length + ' 件，试摆不计费。按整件商品计价，散垫不单独出售。'),
  ]
  for (const [index, line] of lines.entries()) {
    const c = ui.choice(line.key)
    const matching = ui.view.rows.some((r) => r.id === line.id)
    nodes.push(
      row(index + 1 + ' · ' + label(c.item), priceOf(c.item)),
      help(sizeOf(c.item) + (matching ? ' · 正在房间内' : ' · 已保留在购物篮')),
      group(
        button('查看商品', () => showDetails(ui, line.key)),
        button(
          '移除',
          () => {
            ui.commit({ op: 'basket', id: line.id, include: false })
            basket(ui)
          },
          'action',
          'Trash2',
        ),
      ),
    )
  }
  const focus = ui.view.focus
  if (focus && focus.item.priceFen !== undefined && !lines.some((i) => i.id === focus.id))
    nodes.push(
      button(
        '加入选中的 ' + label(ui.choice(focus.item.key).item),
        () => {
          ui.commit({ op: 'basket', include: true, id: focus.id })
          basket(ui)
        },
        'primary',
        'ShoppingBag',
      ),
    )
  if (lines.length)
    nodes.push(
      button('导出清单', () => {
        const data = lines.map((b) => ui.choice(b.key).item)
        const a = el('a')
        a.download = 'Forma-购物清单.json'
        const src = URL.createObjectURL(
          new Blob(
            [
              JSON.stringify(
                { format: 'forma.list/1', currency: 'CNY', totalFen: ui.view.totalFen, items: data },
                null,
                2,
              ),
            ],
            { type: 'application/json' },
          ),
        )
        a.href = src
        a.click()
        setTimeout(() => URL.revokeObjectURL(src), 1500)
      }),
    )
  nodes.push(help('这里只保存挑选结果。未连接商家的账号、下单或支付系统。'))
  open('购物篮', ...nodes)
}
export function compare(ui: UI) {
  const host = $('comparison')
  host.replaceChildren()
  const table = el('table'),
    head = el('thead'),
    h = el('tr'),
    body = el('tbody')
  for (const name of ['商品', '价格', '宽 × 深', '余量', '单件试摆', '选择']) h.append(el('th', name))
  head.append(h)
  table.append(head, body)
  for (const [i, c] of ui.session.choices.entries()) {
    const f = ui.session.options[i],
      tr = el('tr'),
      action = el('td')
    const g =
      f.spot && c.model
        ? cm(
            verifyPlacement(ui.view.room, c.model.shape, f.spot, {
              extra: 0,
              error: ui.session.home.error,
            }).margin - ui.session.home.error,
          )
        : null
    const status = badges[f.status] || '可试摆'
    if (ui.view.focus?.item.key === c.item.id) tr.className = 'focus'
    tr.append(
      ...[
        label(c.item),
        priceOf(c.item),
        c.model ? cm(c.model.shape.w) + ' × ' + cm(c.model.shape.d) + ' cm' : '待补测',
        g === null ? '—' : g + ' cm',
        status,
      ].map((x) => el('td', x)),
    )
    action.append(button(f.spot ? '试摆' : '详情', () => ui.choose(c.item.id)))
    tr.append(action)
    body.append(tr)
  }
  host.append(table)
}
