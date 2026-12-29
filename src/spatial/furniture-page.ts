import { compile } from 'css-select'
import type { Element, ParentNode } from 'domhandler'
import { find, findOne, nextElementSibling, textContent } from 'domutils'
import { ElementType, parseDocument } from 'htmlparser2'

export type FurnitureItem = {
  id: string
  name: string
  description: string
  href: string
  image?: string
  price?: number
  currency?: string
  width?: number
  depth?: number
  height?: number
  color?: string
  material?: string
  seats?: number
  sku?: string
  cornerSides?: { leftWidth: number; rightWidth: number }
  measurements?: Record<string, number>
}
type ObjectValue = Record<string, unknown>
const object = (v: unknown): ObjectValue | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as ObjectValue) : undefined
const clean = (v: unknown, max = 500): string =>
  typeof v === 'string' || typeof v === 'number'
    ? String(v)
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
    : ''
const text = (v: unknown): string => {
  if (Array.isArray(v)) return v.map(text).filter(Boolean).join(', ').slice(0, 500)
  const o = object(v)
  return clean(o ? (o.name ?? o.value) : v)
}
// Never return a local or IP-literal URL. Strip product queries to avoid retaining identifiers.
function safeUrl(v: unknown, base: string, image = false): string | undefined {
  if (typeof v !== 'string' || !v || v.length > 4096) return
  try {
    const u = new URL(v, base)
    const host = u.hostname.toLowerCase()
    if (
      u.protocol !== 'https:' ||
      u.username ||
      u.password ||
      u.port ||
      !host.includes('.') ||
      /(^|\.)(localhost|local|internal|lan|home|test|invalid|example)$/.test(host) ||
      /^[\d.]+$/.test(host) ||
      host.includes(':')
    )
      return
    u.hash = ''
    if (!image) {
      for (const key of [...u.searchParams.keys()]) {
        if (!/^(?:id|sku|product(?:_id)?|variant(?:_id)?|article(?:_id)?|item(?:_id)?)$/i.test(key))
          u.searchParams.delete(key)
      }
      u.searchParams.sort()
    }
    return u.href
  } catch {
    return
  }
}
function metres(v: unknown, unit?: unknown): number | undefined {
  const o = object(v)
  if (o) return metres(o.value, o.unitCode ?? o.unitText ?? unit)
  const value = clean(v, 80)
  const m = value.match(/^\s*(\d+(?:\.\d+)?)\s*(mm|cm|m|毫米|厘米|米)?\s*$/i)
  if (!m) return
  const u = clean(unit ?? m[2]).toLowerCase()
  const factor = ['mm', 'mmt', '毫米'].includes(u)
    ? 0.001
    : ['cm', 'cmt', '厘米'].includes(u)
      ? 0.01
      : ['m', 'mtr', '米'].includes(u)
        ? 1
        : 0
  const n = Number(m[1]) * factor
  return n >= 0.1 && n <= 10 ? Math.round(n * 10000) / 10000 : undefined
}
function money(v: unknown): number | undefined {
  const s = clean(v, 80)
    .replace(/(?:RMB|CNY|人民币|[¥￥元])/gi, '')
    .trim()
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(s)) return
  const [whole, fraction = ''] = s.replaceAll(',', '').split('.')
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return Number.isSafeInteger(cents) && cents > 0 && cents <= 1_000_000_000 ? cents / 100 : undefined
}
const noSofa =
  /沙发套|沙发罩|靠垫|抱枕|脚凳|扶手椅|单人椅|茶几|coffee table|cushion|pillow|sofa cover|slipcover|armchair/i
const sofaEvidence =
  /沙发|沙發|\b(?:sofas?|couches|couch|settees?|sectionals?|loveseats?|daybeds?|sofabed)\b/i
const productPath = /\/(?:p|product|products)\//i
const seatsFromName = (name: string): number | undefined => {
  const m =
    name.match(/([1-9])\s*(?:人|座|[- ]?seat(?:er)?\b)/i) || name.match(/([一二三四五六七八九])人/)
  if (!m) return
  return /\d/.test(m[1]) ? Number(m[1]) : '一二三四五六七八九'.indexOf(m[1]) + 1
}

// Compile only our own selectors. Let domutils walk deep trees iteratively and
// stop at each extraction limit instead of collecting every match first.
const inTemplate = compile('template *')
function select(root: ParentNode, selector: string, limit: number) {
  const matches = compile(selector)
  return find((node): node is Element => matches(node) && !inTemplate(node), root.children, true, limit)
}
function first(root: ParentNode, selector: string, accept?: (element: Element) => boolean) {
  const matches = compile(selector)
  return findOne(
    (node) => matches(node) && (!accept || accept(node)) && !inTemplate(node),
    root.children,
  )
}
const content = (root: ParentNode, selector: string) => textContent(first(root, selector) ?? [])

export function readFurniture(
  html: string,
  base: string,
): { title: string; items: FurnitureItem[]; links: string[]; total?: number } {
  if (typeof html !== 'string' || html.length > 4_000_000 || !safeUrl(base, base))
    return { title: '', items: [], links: [] }
  const document = parseDocument(html)
  const title = clean(content(document, 'title') || content(document, 'h1'), 240)
  const meta = (name: string) =>
    clean(first(document, `meta[name="${name}"],meta[property="${name}"]`)?.attribs.content, 1200)
  const items: FurnitureItem[] = []
  const links: string[] = []
  const seenItems = new Map<string, FurnitureItem>()
  const seenLinks = new Set<string>()
  let total: number | undefined
  const addLink = (href?: string) => {
    if (href && !seenLinks.has(href) && links.length < 200) {
      seenLinks.add(href)
      links.push(href)
    }
  }
  const add = (item: FurnitureItem, category = '') => {
    if (
      !item.name ||
      !item.href ||
      noSofa.test(item.name) ||
      !sofaEvidence.test(item.name + ' ' + category)
    )
      return
    const existing = seenItems.get(item.id)
    if (existing) {
      for (const key of Object.keys(item) as (keyof FurnitureItem)[]) {
        if (
          (existing[key] === undefined || existing[key] === '') &&
          item[key] !== undefined &&
          item[key] !== ''
        )
          Object.assign(existing, { [key]: item[key] })
      }
      return
    }
    if (items.length >= 100) return
    seenItems.set(item.id, item)
    items.push(item)
    addLink(item.href)
  }
  const applyProperty = (item: FurnitureItem, name: string, value: unknown, unit?: unknown) => {
    const key = name.trim().toLowerCase()
    if (/^(?:width|宽|宽度)$/.test(key)) item.width ??= metres(value, unit)
    else if (/^(?:depth|深|深度)$/.test(key)) item.depth ??= metres(value, unit)
    else if (/^(?:height|高|高度)$/.test(key)) item.height ??= metres(value, unit)
    else if (/^(?:color|colour|颜色)$/.test(key)) item.color ||= text(value) || undefined
    else if (/^(?:material|材质|材料)$/.test(key)) item.material ||= text(value) || undefined
    else if (/^(?:seats|seating capacity|座位数)$/.test(key)) {
      const n = Number(text(value))
      if (Number.isInteger(n) && n > 0 && n <= 20) item.seats ??= n
    }
  }
  const walk = (v: unknown, depth = 0) => {
    if (depth > 14 || items.length >= 100) return
    if (Array.isArray(v)) {
      for (const x of v.slice(0, 300)) walk(x, depth + 1)
      return
    }
    const o = object(v)
    if (!o) return
    const types = (Array.isArray(o['@type']) ? o['@type'] : [o['@type']]).map((t) =>
      clean(t).split('/').pop()?.toLowerCase(),
    )
    if (types.includes('itemlist')) {
      const n = o.numberOfItems == null ? NaN : Number(o.numberOfItems)
      if (Number.isSafeInteger(n) && n >= 0 && n <= 1000000) total ??= n
    }
    if (types.includes('listitem')) {
      const named = text(o.name)
      const linked = object(o.item)
      const href = safeUrl(linked?.url ?? linked?.['@id'] ?? o.url ?? o.item, base)
      if (
        href &&
        !noSofa.test(named) &&
        (/沙发|sofa|couch|settee/i.test(named) || productPath.test(new URL(href).pathname))
      ) {
        addLink(href)
        if (/沙发|sofa|couch|settee/i.test(named)) add({ id: href, href, name: named, description: '' })
      }
    }
    if (types.includes('product')) {
      const offer = object(
        Array.isArray(o.offers) ? (o.offers.length === 1 ? o.offers[0] : undefined) : o.offers,
      )
      const href = safeUrl(o.url ?? offer?.url ?? base, base)
      const name = text(o.name)
      if (href && !noSofa.test(`${name} ${text(o.category)} ${text(o.additionalType)}`)) {
        const item: FurnitureItem = { id: href, name, description: text(o.description), href }
        const image = Array.isArray(o.image) ? o.image[0] : o.image
        const imageObj = object(image)
        item.image = safeUrl(imageObj?.url ?? imageObj?.contentUrl ?? image, base, true)
        item.price = money(offer?.price)
        const currency = clean(offer?.priceCurrency, 8).toUpperCase()
        if (item.price !== undefined && /^[A-Z]{3}$/.test(currency)) item.currency = currency
        else if (item.price !== undefined && /¥|￥|RMB|人民币/i.test(clean(offer?.price)))
          item.currency = 'CNY'
        for (const k of ['width', 'depth', 'height'] as const) item[k] = metres(o[k])
        item.color = text(o.color) || undefined
        item.material = text(o.material) || undefined
        item.sku = text(o.sku) || undefined
        if (item.sku) item.id = `${href}#sku=${encodeURIComponent(item.sku)}`
        item.seats = seatsFromName(name)
        const props = Array.isArray(o.additionalProperty)
          ? o.additionalProperty
          : o.additionalProperty
            ? [o.additionalProperty]
            : []
        for (const p of props.slice(0, 100)) {
          const prop = object(p)
          if (prop)
            applyProperty(
              item,
              text(prop.name ?? prop.propertyID),
              prop.value,
              prop.unitCode ?? prop.unitText,
            )
        }
        add(item, text(o.category) + ' ' + text(o.additionalType))
      }
    }
    for (const key of ['@graph', 'itemListElement', 'item', 'mainEntity', 'hasPart', 'hasVariant'])
      if (o[key]) walk(o[key], depth + 1)
  }
  for (const script of select(document, 'script[type="application/ld+json"]', 30)) {
    const raw = textContent(script)
    if (raw.length > 1_000_000) continue
    try {
      walk(JSON.parse(raw))
    } catch {
      /* Invalid JSON-LD is ignored. */
    }
  }
  // IKEA China renders product cards and the product-size section on the server.
  for (const card of select(document, 'a.i-product-card-main[href]', 200)) {
    const href = safeUrl(card.attribs.href, base)
    const name = clean(
      [content(card, '.i-product-card-main__name'), content(card, '.i-product-card-main__spec')]
        .filter(Boolean)
        .join(' '),
    )
    if (!href || !productPath.test(new URL(href).pathname)) continue
    const priceText = clean(content(card, '.i-product-price--main .i-price__sr-text'))
    const price = money(priceText)
    add({
      id: href,
      href,
      name,
      description: '',
      ...(price !== undefined
        ? { price, ...(/[¥￥]|CNY|RMB|人民币/i.test(priceText) ? { currency: 'CNY' } : {}) }
        : {}),
      ...(seatsFromName(name) ? { seats: seatsFromName(name) } : {}),
    })
  }
  const baseHref = safeUrl(base, base)!
  if (
    /\/(?:cn\/zh\/)?p\//i.test(new URL(baseHref).pathname) &&
    /(?:^|\.)ikea\.cn$/i.test(new URL(baseHref).hostname)
  ) {
    const name =
      meta('og:title').replace(/\s*-\s*IKEA\s*$/i, '') || title.replace(/\s*-\s*IKEA\s*$/i, '')
    const item: FurnitureItem = {
      id: baseHref,
      name,
      description: meta('og:description') || meta('description'),
      href: baseHref,
    }
    item.image = safeUrl(meta('og:image'), base, true)
    item.sku = clean(content(document, '.i-product-identifier__value'), 40) || undefined
    item.seats = seatsFromName(name)
    const priceText = clean(content(document, '.i-product-price--main .i-price__sr-text'))
    const p = money(priceText)
    if (p !== undefined) {
      item.price = p
      if (/[¥￥]|CNY|RMB|人民币/i.test(priceText)) item.currency = 'CNY'
    }
    const color = name.match(/(?:^|[\s,，])([^\s,，/]{1,8}色)$/)?.[1]
    if (color) item.color = color
    const material = select(document, '.environment-section__material', 12)
      .map((row) =>
        row.children
          .filter(ElementType.isTag)
          .map((e) => clean(textContent(e), 200))
          .filter(Boolean)
          .join(' '),
      )
      .filter(Boolean)
      .join('；')
      .slice(0, 1200)
    if (material) item.material = material
    const direction = first(
      document,
      'p,li,div',
      (e) =>
        !e.children.some(ElementType.isTag) &&
        /贵妃椅.{0,30}(左右侧|左侧.{0,8}右侧|右侧.{0,8}左侧)/.test(textContent(e)),
    )
    if (direction)
      item.description = [item.description, clean(textContent(direction), 300)]
        .filter(Boolean)
        .join(' ')
    const subtitle = first(document, '.section-subtitle', (e) => clean(textContent(e)) === '商品尺寸')
    const measurements: Record<string, number> = {}
    const section = subtitle?.parent
    const rows =
      section && ElementType.isTag(section) ? select(section, '.section__detail-item', 40) : []
    for (const row of rows) {
      const [key, value] = row.children.filter(ElementType.isTag)
      const label = clean(key && textContent(key)),
        amount = clean(value && textContent(value))
      const distance = metres(amount)
      if (label && distance !== undefined) measurements[label] = distance
      applyProperty(item, label, amount)
    }
    if (Object.keys(measurements).length) item.measurements = measurements
    item.height ??= measurements['含靠垫高度']
    const leftWidth = measurements['左侧宽度'],
      rightWidth = measurements['右侧宽度']
    if (/转角|corner/i.test(name) && leftWidth !== undefined && rightWidth !== undefined) {
      item.cornerSides = { leftWidth, rightWidth }
      item.width = Math.max(leftWidth, rightWidth)
      item.depth = Math.min(leftWidth, rightWidth)
    }
    add(item)
  }
  for (const a of select(document, 'a[href]', 3000)) {
    const href = safeUrl(a.attribs.href, base)
    if (href && productPath.test(new URL(href).pathname) && !noSofa.test(clean(textContent(a), 300)))
      addLink(href)
  }
  if (total === undefined && /(?:^|\.)ikea\.cn$/i.test(new URL(baseHref).hostname)) {
    // As with document.body, count only the first element after the optional
    // head of the document element. A detached body fragment is not a page.
    const root = findOne(() => true, document.children, false)
    if (!root) throw new TypeError('宜家商品页面缺少 HTML 根元素')
    const start = findOne(() => true, root.children, false)
    const body = start?.name === 'head' ? nextElementSibling(start) : start
    const match =
      body?.name === 'body' && clean(textContent(body), 10000).match(/(?:^|\s)(\d{1,6})\s*件商品/)
    if (match) total = Number(match[1])
  }
  return { title, items, links, ...(total !== undefined ? { total } : {}) }
}
