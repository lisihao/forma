import { hasLocalBackend } from '../site-url'
import { readFurniture, type FurnitureItem } from './furniture-page'

type ReadPage = (url: string, signal: AbortSignal) => Promise<{ url: string; html: string }>
type Failure = { url: string; message: string }
export type Acquisition = {
  elapsedMs: number
  parseMs: number
  bytes: number
  pages: number
  requests: number
}
type FurnitureResult = {
  stats: Acquisition
  title: string
  url: string
  items: FurnitureItem[]
  total?: number
  failed: number
  skipped: number
  errors?: Failure[]
}

async function defaultRead(url: string, signal: AbortSignal): Promise<{ url: string; html: string }> {
  if (!hasLocalBackend()) throw Error('本机服务不可用')
  const response = await fetch('/api/home/read', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url }),
    signal,
  })
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw new Error(typeof data?.error === 'string' ? data.error : `读取失败，HTTP ${response.status}`)
  }
  const data = await response.json()
  if (typeof data?.html !== 'string' || typeof data?.url !== 'string' || data.html.length > 4_000_000)
    throw new Error('网页读取结果无效或超出大小限制')
  return { url: data.url, html: data.html }
}

function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}
function requestUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('请输入有效的公开 HTTPS 网页地址')
  }
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new Error('请输入不带登录信息的公开 HTTPS 网页地址')
  return url.href
}
function sameProductUrl(href: string, pageUrl: string): boolean {
  const normalize = (value: string) => {
    const url = new URL(value)
    url.hash = ''
    for (const key of [...url.searchParams.keys()])
      if (!/^(?:id|sku|product(?:_id)?|variant(?:_id)?|article(?:_id)?|item(?:_id)?)$/i.test(key))
        url.searchParams.delete(key)
    url.searchParams.sort()
    return url.href
  }
  return normalize(href) === normalize(pageUrl)
}
function merge(original: FurnitureItem, detail: FurnitureItem): FurnitureItem {
  const result = { ...original }
  for (const [key, value] of Object.entries(detail)) {
    if (
      key !== 'id' &&
      key !== 'href' &&
      key !== 'price' &&
      key !== 'currency' &&
      value !== undefined &&
      value !== ''
    )
      Object.assign(result, { [key]: value })
  }
  if (detail.price !== undefined) {
    result.price = detail.price
    // A detail price without a currency must not inherit the card's currency.
    result.currency = detail.currency
  }
  return result
}

/** Read one page and at most 30 same-origin product details; imported HTML never triggers requests. */
export async function loadFurniture(
  input: { url: string; html?: string },
  signal: AbortSignal,
  progress?: (done: number, total: number) => void,
  read: ReadPage = defaultRead,
): Promise<FurnitureResult> {
  signal.throwIfAborted()
  const started = performance.now()
  const stats: Acquisition = {
    elapsedMs: 0,
    parseMs: 0,
    bytes: 0,
    pages: 0,
    requests: input.html === undefined ? 1 : 0,
  }
  const parse = (html: string, url: string) => {
    stats.pages++
    stats.bytes += new TextEncoder().encode(html).byteLength
    const at = performance.now()
    try {
      return readFurniture(html, url)
    } finally {
      stats.parseMs += performance.now() - at
    }
  }
  const requested = requestUrl(input.url)
  const page =
    input.html === undefined
      ? await withAbort(read(requested, signal), signal)
      : { url: requested, html: input.html }
  signal.throwIfAborted()
  const url = requestUrl(page.url)
  if (typeof page.html !== 'string' || page.html.length > 4_000_000)
    throw new Error('网页读取结果无效或超出大小限制')
  const parsed = parse(page.html, url)
  const sourceOrigin = new URL(url).origin
  if (!parsed.items.length && !parsed.links.length)
    throw new Error('此页面没有可识别的沙发商品；页面格式可能不受支持')
  const items = new Map(parsed.items.map((item) => [item.id, item]))
  const queue: string[] = []
  const canonical = new Map<string, string>()
  let skipped = 0
  for (const href of new Set(parsed.links)) {
    const matches = [...items.values()].filter((item) => item.href === href)
    const original = matches[0]
    if (sameProductUrl(href, url) || (original?.width !== undefined && original?.depth !== undefined))
      continue
    if (new URL(href).origin !== sourceOrigin) {
      skipped++
      continue
    }
    if (matches.length > 1) {
      skipped++
      continue
    }
    if (!original) items.set(href, { id: href, href, name: '', description: '' })
    if (input.html !== undefined || queue.length >= 30) {
      skipped++
      continue
    }
    queue.push(href)
  }
  progress?.(0, queue.length)
  let done = 0
  let cursor = 0
  const errors: Failure[] = []
  function originalKey(href: string): string {
    return [...items.entries()].find(([, item]) => item.href === href)?.[0] ?? href
  }
  async function work() {
    while (cursor < queue.length) {
      signal.throwIfAborted()
      const href = queue[cursor++]
      try {
        stats.requests++
        const detailPage = await withAbort(read(href, signal), signal)
        signal.throwIfAborted()
        const target = requestUrl(detailPage.url)
        if (new URL(target).origin !== sourceOrigin)
          throw new Error('商品详情重定向到其他站点，已拒绝解析')
        if (typeof detailPage.html !== 'string' || detailPage.html.length > 4_000_000)
          throw new Error('商品详情无效或超出大小限制')
        const detail = parse(detailPage.html, target)
        const product =
          detail.items.find((item) => item.href === target || item.href === href) ??
          (detail.items.length === 1 ? detail.items[0] : undefined)
        if (!product) throw new Error('商品详情中没有找到可识别的商品')
        if (new URL(product.href).origin !== sourceOrigin)
          throw new Error('商品详情指向其他站点，已拒绝解析')
        canonical.set(href, product.href)
        const itemKey = originalKey(href)
        items.set(itemKey, merge(items.get(itemKey)!, product))
      } catch (error) {
        signal.throwIfAborted()
        errors.push({ url: href, message: error instanceof Error ? error.message : String(error) })
      } finally {
        done++
        if (!signal.aborted) progress?.(done, queue.length)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, () => work()))
  signal.throwIfAborted()
  const unique = new Map<string, FurnitureItem>()
  for (const [, item] of items) {
    const key = item.id === item.href ? (canonical.get(item.href) ?? item.id) : item.id
    const old = unique.get(key)
    unique.set(key, old ? merge(old, item) : item)
  }
  return {
    stats: { ...stats, elapsedMs: performance.now() - started },
    title: parsed.title,
    url,
    items: [...unique.values()].filter((item) => item.name),
    ...(parsed.total !== undefined ? { total: parsed.total } : {}),
    failed: errors.length,
    skipped,
    ...(errors.length ? { errors } : {}),
  }
}
