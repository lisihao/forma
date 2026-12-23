import {
  createElement,
  ArrowUp,
  ArrowUpDown,
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Eye,
  SlidersHorizontal,
  Minus,
  Plus,
  Redo2,
  Undo2,
  Workflow,
  X,
  Scan,
  SquareCode,
} from 'lucide'
const icons = {
  ArrowUp,
  ArrowUpDown,
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Eye,
  SlidersHorizontal,
  Minus,
  Plus,
  Redo2,
  Undo2,
  Workflow,
  X,
  Scan,
  SquareCode,
}
export function icon(k: keyof typeof icons) {
  const s = createElement(icons[k])
  s.setAttribute('aria-hidden', 'true')
  return s
}
export function byId<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T
}
export const btn = (id: string) => byId<HTMLButtonElement>(id)
export const input = (id: string) => byId<HTMLInputElement>(id)
export const fill = (id: string, text: string) => {
  const n = byId(id)
  if (n.textContent !== text) n.textContent = text
}
export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string) {
  const e = document.createElement(tag)
  if (text !== undefined) e.textContent = text
  if (cls) e.className = cls
  return e
}
export function button(label: string, run: () => void, cls?: string) {
  const b = element('button', label, cls)
  b.onclick = run
  return b
}
export function row(title: string, value: string) {
  const line = element('div', undefined, 'row')
  line.append(element('span', title), element('strong', value))
  return line
}
export function group(...nodes: HTMLElement[]) {
  const line = element('div', undefined, 'actions')
  line.append(...nodes)
  return line
}
export function folded(title: string, ...nodes: HTMLElement[]) {
  const wrap = element('details')
  wrap.append(element('summary', title), ...nodes)
  return wrap
}
export function choices(items: Array<[string, () => void]>) {
  return items.map(([label, run]) => {
    const b = button(label, run, 'choice')
    b.append(icon('ChevronRight'))
    return b
  })
}
export function numeric(
  title: string,
  value: number,
  min: number,
  max: number,
  step: number | 'any' = 'any',
) {
  const label = element('label', title)
  const field = element('input')
  field.type = 'number'
  field.required = true
  field.value = String(value)
  field.min = String(min)
  field.max = String(max)
  field.step = String(step)
  label.append(field)
  return {
    label,
    field,
    get value() {
      if (!field.checkValidity()) throw Error(title + ' 取值应在 ' + min + ' 至 ' + max + ' 之间')
      return field.valueAsNumber
    },
  }
}
export function pair(...children: HTMLElement[]) {
  const el = element('div', undefined, 'pair')
  el.append(...children)
  return el
}
export const panel = byId<HTMLDialogElement>('panel')
export function open(title: string, type = 'desk') {
  byId('toast').hidden = true
  const body = byId('body')
  body.replaceChildren()
  panel.dataset.type = type
  fill('panelTitle', title)
  if (!panel.open) panel.showModal()
  body.scrollTop = 0
  return body
}
let timer = 0
export function toast(t: string) {
  clearTimeout(timer)
  fill('toast', t)
  byId('toast').hidden = false
  timer = window.setTimeout(() => {
    byId('toast').hidden = true
  }, 5000)
}
export const reason = (e: unknown) => (e instanceof Error ? e.message : '无法完成本次操作')
export const fmt = (n: number, d = 1) => Number(n.toFixed(d)).toString()
export function init() {
  for (const b of document.querySelectorAll<HTMLButtonElement>('button[data-icon]')) {
    b.prepend(icon(b.dataset.icon as keyof typeof icons))
    b.title = b.getAttribute('aria-label') ?? ''
  }
  btn('close').onclick = () => panel.close()
  panel.addEventListener('click', (e) => {
    if (e.target !== panel) return
    const r = panel.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      panel.close()
  })
}
