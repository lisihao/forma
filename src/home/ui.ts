import {
  createElement,
  ArrowUp,
  ArrowLeft,
  Box,
  Scan,
  Rows3,
  Sofa,
  Armchair,
  Plus,
  Minus,
  RotateCw,
  RotateCcw,
  Move3d,
  Check,
  ZoomIn,
  ShoppingBag,
  X,
  ChevronDown,
  ChevronRight,
  SlidersHorizontal,
  Sparkles,
  SquareCode,
  Undo2,
  Redo2,
  Globe2,
  Layers,
  ImagePlus,
  Trash2,
  Maximize,
  Minimize,
  Ellipsis,
  ArrowUpRight,
  MessageCircle,
  TriangleAlert,
  FileCode,
  Footprints,
  CircleStop,
  UserRound,
  Smile,
  CodeXml,
  Ruler,
  RefreshCcw,
  Hand,
} from 'lucide'
const icons = {
  ArrowUp,
  ArrowLeft,
  Box,
  Scan,
  Rows3,
  Sofa,
  Armchair,
  Plus,
  Minus,
  RotateCw,
  RotateCcw,
  Move3d,
  Check,
  ZoomIn,
  ShoppingBag,
  X,
  ChevronDown,
  ChevronRight,
  SlidersHorizontal,
  Sparkles,
  SquareCode,
  Undo2,
  Redo2,
  Globe2,
  Layers,
  ImagePlus,
  Trash2,
  Maximize,
  Minimize,
  Ellipsis,
  ArrowUpRight,
  MessageCircle,
  TriangleAlert,
  FileCode,
  Footprints,
  CircleStop,
  UserRound,
  Smile,
  CodeXml,
  Ruler,
  RefreshCcw,
  Hand,
}
export type Icon = keyof typeof icons
export function icon(key: Icon) {
  const svg = createElement(icons[key])
  svg.setAttribute('aria-hidden', 'true')
  return svg
}
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string) {
  const e = document.createElement(tag)
  if (text !== undefined) e.textContent = text
  if (cls) e.className = cls
  return e
}
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
export const btn = (id: string) => $<HTMLButtonElement>(id)
export function label(id: string, text: string) {
  const e = $(id)
  if (e.textContent !== text) e.textContent = text
}
export function hide(id: string, hidden = true) {
  $(id).hidden = hidden
}
export function pressed(e: HTMLElement, state: boolean) {
  e.setAttribute('aria-pressed', String(state))
}
export function paintIcon(e: HTMLElement, name: Icon, text?: string) {
  e.replaceChildren(icon(name))
  if (text) e.append(text)
}
export const panel = $<HTMLDialogElement>('panel')
export const content = $('contents')
export const close = () => panel.close()
export function open(title: string, ...body: HTMLElement[]) {
  label('panelTitle', title)
  content.replaceChildren(...body)
  if (!panel.open) panel.showModal()
  panel.scrollTop = 0
}
export function errorText(e: unknown) {
  return e instanceof Error ? e.message : String(e)
}
let timeout = 0
export function clearNotice() {
  window.clearTimeout(timeout)
  hide('notice')
}
export function notice(text: string, warning = false, duration = 3100) {
  window.clearTimeout(timeout)
  const n = $('notice')
  n.hidden = false
  n.classList.toggle('warn', warning)
  n.textContent = text
  timeout = window.setTimeout(() => (n.hidden = true), duration)
}
export function report(e: unknown) {
  const text = errorText(e)
  if (panel.open) {
    content.querySelector('.error')?.remove()
    const row = el('p', text, 'error')
    content.prepend(row)
    panel.scrollTop = 0
  } else notice(text, true, 5200)
}
export function safely(task: () => unknown) {
  try {
    const result = task()
    if (result instanceof Promise) result.catch(report)
  } catch (e) {
    report(e)
  }
}
export const bind = (id: string, task: () => unknown) => (btn(id).onclick = () => safely(task))
export function button(text: string, action: () => unknown, cls = 'action', kind?: Icon) {
  const b = el('button', text, cls)
  b.type = 'button'
  b.onclick = () => safely(action)
  if (kind) b.prepend(icon(kind))
  if (cls === 'choice') b.append(icon('ChevronRight'))
  return b
}
export function tiny(text: string, run: () => unknown, key: Icon) {
  const b = button('', run, '', key)
  b.title = text
  b.setAttribute('aria-label', text)
  return b
}
export const para = (s: string) => el('p', s)
export const help = (s: string) => el('small', s)
export const sub = (s: string) => el('h3', s)
export function group(...nodes: HTMLElement[]) {
  const g = el('div', undefined, 'actions')
  g.append(...nodes)
  return g
}
export function row(title: string, value: string) {
  const r = el('div', undefined, 'row')
  r.append(el('span', title), el('strong', value))
  return r
}
export function details(title: string, ...children: HTMLElement[]) {
  const d = el('details'),
    b = el('div')
  b.append(...children)
  d.append(el('summary', title), b)
  return d
}
export function field<T extends HTMLElement>(title: string, input: T) {
  const l = el('label', title)
  l.append(input)
  return l
}
export function number(title: string, n: number, min: number, max: number, step = 'any') {
  const input = el('input')
  input.type = 'number'
  input.min = String(min)
  input.max = String(max)
  input.value = String(n)
  input.step = step
  return {
    input,
    field: field(title, input),
    get value() {
      if (!input.value.trim() || !input.checkValidity())
        throw Error(title + ' 应在 ' + min + ' 到 ' + max + ' 之间')
      return input.valueAsNumber
    },
  }
}
export function svg<K extends keyof SVGElementTagNameMap>(
  name: K,
  attrs: Record<string, string | number>,
) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', name)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v))
  return e
}
export function init() {
  document
    .querySelectorAll<HTMLElement>('[data-icon]')
    .forEach((e) => e.prepend(icon(e.dataset.icon as Icon)))
  $('source').append(icon('ChevronDown'))
  bind('close', close)
  panel.addEventListener('click', (ev) => {
    const r = panel.getBoundingClientRect()
    if (
      ev.target === panel &&
      (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom)
    )
      close()
  })
}
