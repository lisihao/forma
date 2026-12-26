import { hasLocalBackend } from '../site-url'
import { createElement as draw, type IconNode, X } from 'lucide'
import { z } from 'zod'
import type { Project } from '../composer/application'
import type { WorldPlan } from '../composer/world-plan'
export function byId<T extends HTMLElement = HTMLElement>(id: string) {
  const el = document.getElementById(id)
  if (!el) throw Error('缺少界面元素 ' + id)
  return el as T
}
export const btn = (id: string) => byId<HTMLButtonElement>(id)
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, s?: string, css?: string) {
  const e = document.createElement(tag)
  if (s !== undefined) e.textContent = s
  if (css) e.className = css
  return e
}
export function icon(node: IconNode, size = 18) {
  const img = draw(node)
  img.setAttribute('width', String(size))
  img.setAttribute('height', String(size))
  img.setAttribute('aria-hidden', 'true')
  return img
}
export const message = (e: unknown) =>
  e instanceof z.ZodError
    ? '声明中有无效字段 · ' + e.issues[0].path.join('.') + ' ' + e.issues[0].message
    : typeof e === 'string'
      ? e
      : e instanceof Error
        ? e.message
        : '无法应用这次变更'
export function button(s: string, cb: () => unknown, svg?: IconNode, css?: string) {
  const b = el('button', s, css)
  b.type = 'button'
  if (svg) b.prepend(icon(svg))
  b.onclick = () => {
    try {
      const r = cb()
      if (r instanceof Promise) r.catch(report)
    } catch (e) {
      report(e)
    }
  }
  return b
}
const modal = byId<HTMLDialogElement>('sheet')
export function close() {
  modal.close()
}
export function sheet(title: string, ...rows: HTMLElement[]) {
  byId('dialogTitle').textContent = title
  byId('panel').replaceChildren(...rows)
  if (!modal.open) modal.showModal()
  modal.scrollTop = 0
}
btn('close').append(icon(X))
btn('close').onclick = close
modal.onclick = (e) => {
  if (e.target === modal) {
    const b = modal.getBoundingClientRect()
    if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) close()
  }
}
export function entry(label: string, desc: string, cb: (() => unknown) | string) {
  const row = typeof cb === 'string' ? el('a') : button('', cb)
  if (row instanceof HTMLAnchorElement && typeof cb === 'string') row.href = cb
  row.className = 'action-row'
  row.append(el('strong', label), el('span', desc))
  return row
}
export function facts(pairs: [string, string | number][]) {
  const dl = el('dl')
  for (const [k, v] of pairs) dl.append(el('dt', k), el('dd', String(v)))
  return dl
}
export function source(title: string, value: unknown) {
  const d = el('details')
  d.append(el('summary', title), el('pre', JSON.stringify(value, null, 2)))
  return d
}
const banner = byId('feedback')
let timer = 0
export function feedback(text: string, issue = false, delay = 4300) {
  clearTimeout(timer)
  banner.textContent = text
  banner.classList.toggle('issue', issue)
  banner.hidden = !text
  if (delay > 0) timer = window.setTimeout(() => (banner.hidden = true), delay)
}
export function report(e: unknown) {
  const msg = message(e)
  if (modal.open) {
    const wrap = byId('panel')
    wrap.querySelector('[role=alert]')?.remove()
    const alert = el('p', msg, 'hot')
    alert.setAttribute('role', 'alert')
    wrap.prepend(alert)
    modal.scrollTop = 0
  } else feedback(msg, true, 7500)
}
export function download(name: string, content: unknown) {
  const blob = new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' })
  const a = el('a'),
    url = URL.createObjectURL(blob)
  a.href = url
  a.download = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_') + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}
export const utf8 = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).byteLength
const usage = z
  .strictObject({
    input: z.number().int().nonnegative(),
    output: z.number().int().nonnegative(),
    cached: z.number().int().nonnegative(),
  })
  .refine((u) => u.cached <= u.input)
export type Receipt = {
  source:
    | '本机模型'
    | '本地规则'
    | '本地修改'
    | '打开文件'
    | '编辑声明'
    | '本地求解'
    | '标定推导'
    | '导入公式'
    | '批量重排'
    | '模型重放'
  request: string
  outcome: string
  elapsed: number
  raw?: unknown
  worldDraft?: WorldPlan
  modelMs?: number
  compileMs?: number
  readyMs?: number
  pending?: readonly { field: string; value: unknown; reason: string }[]
  usage?: z.infer<typeof usage>
  normalized?: Project
  checks?: number
  changes?: string[]
  notes?: string[]
  evidence?: unknown
}
export async function model(
  prompt: string,
  kind: Project['kind'] | 'environment' | 'relation' | 'app' | 'tool' | 'optimize' | 'choose',
  turn: AbortSignal,
  receipt: Receipt,
  variables?: { name: string; label: string; unit: string }[],
  optimization?: { inputs: { name: string; label: string; unit: string }[]; objectiveUnit: string },
  options?: { id: string; label: string }[],
) {
  const start = performance.now()
  if (typeof location !== 'undefined' && !hasLocalBackend()) throw Error('本机服务不可用')
  const reply = await fetch('/api/models/author', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      mode: kind,
      prompt,
      ...(variables ? { variables } : {}),
      ...(kind === 'optimize' ? optimization : {}),
      ...(kind === 'choose' ? { options } : {}),
    }),
    signal: turn,
  })
  if (!reply.headers.get('content-type')?.includes('application/json'))
    throw Error('本机服务未启用，选用本地规则或打开应用文件')
  const data = z
    .object({ available: z.boolean(), usage: usage.optional(), error: z.string().optional() })
    .passthrough()
    .parse(await reply.json())
  if (data.usage) receipt.usage = data.usage
  receipt.modelMs = performance.now() - start
  if (data.rawApp ?? data[kind]) receipt.raw = data.rawApp ?? data[kind]
  if (!reply.ok || !data.available || data.error || !data.usage || !data[kind])
    throw Error(data.error || '本机模型没有给出有效草案')
  return data[kind]
}
export function showReceipt(r: Receipt) {
  const box = el('section', undefined, 'receipt')
  box.append(el('strong', r.source + ' · ' + r.outcome), el('p', r.request))
  const pairs: [string, string | number][] = [
    ['用时', r.elapsed < 100 ? r.elapsed.toFixed(1) + ' ms' : (r.elapsed / 1000).toFixed(2) + ' 秒'],
  ]
  if (r.usage)
    pairs.push(
      ['输入 / 输出', r.usage.input + ' / ' + r.usage.output + ' tokens'],
      ['缓存输入', r.usage.cached + ' tokens'],
    )
  else pairs.push(['推理', r.source === '本机模型' ? '用量未知' : '本次未调用模型'])
  if (r.raw) pairs.push(['模型草案', utf8(r.raw) + ' 字节'])
  if (r.modelMs !== undefined) pairs.push(['本机生成与传输', Math.round(r.modelMs) + ' ms'])
  if (r.compileMs !== undefined) pairs.push(['框架编译与复核', r.compileMs.toFixed(1) + ' ms'])
  if (r.readyMs !== undefined) pairs.push(['从提交到预览可操作', Math.round(r.readyMs) + ' ms'])
  if (r.normalized) pairs.push(['应用声明', utf8(r.normalized) + ' 字节'])
  if (r.checks)
    pairs.push([r.normalized?.kind === 'experiment' ? '复核候选' : '核对数据与试算', r.checks])
  box.append(facts(pairs))
  for (const p of r.pending ?? []) box.append(el('p', p.reason, 'note'))
  for (const note of [...(r.changes ?? []), ...(r.notes ?? [])]) box.append(el('p', note, 'note'))
  if (r.raw) box.append(source('模型返回的草案', r.raw))
  if (r.evidence) box.append(source('独立验算明细', r.evidence))
  if (r.normalized) box.append(source('框架采用的表达形式', r.normalized))
  return box
}
