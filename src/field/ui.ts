import { createElement, type IconNode } from 'lucide'
import type { Cargo } from '../spatial/stacks'
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
export const control = (id: string) => $<HTMLButtonElement>(id)
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, label?: string, classes?: string) {
  const element = document.createElement(tag)
  if (label != null) element.textContent = label
  if (classes) element.className = classes
  return element
}
export function icon(path: IconNode, size = 18) {
  const item = createElement(path)
  item.setAttribute('width', String(size))
  item.setAttribute('height', String(size))
  item.setAttribute('stroke-width', '1.8')
  item.setAttribute('aria-hidden', 'true')
  return item
}
export function setIcon(id: string, path: IconNode, last = false) {
  const b = $(id)
  b.querySelector('svg')?.remove()
  if (last) b.append(icon(path))
  else b.prepend(icon(path))
}
export const modal = $<HTMLDialogElement>('sheet')
let onLeave: (() => void) | undefined
export function leave() {
  const fn = onLeave
  onLeave = undefined
  fn?.()
  if (modal.open) modal.close()
}
export function present(
  title: string,
  rows: HTMLElement[],
  opts?: { close?: () => void; fixed?: boolean },
) {
  onLeave = opts?.close
  $('sheetTitle').textContent = title
  $('panel').replaceChildren(...rows)
  $('panel').scrollTop = 0
  $('dismiss').hidden = !!opts?.fixed
  if (!modal.open) modal.showModal()
  modal.scrollTop = 0
}
$('dismiss').onclick = leave
modal.addEventListener('cancel', (e) => {
  e.preventDefault()
  if (!$('dismiss').hidden) leave()
})
let banner: number | undefined
export function toast(s: string, issue = false, duration = 3300) {
  clearTimeout(banner)
  const slot = $('toast')
  slot.textContent = s
  slot.classList.toggle('issue', issue)
  slot.hidden = !s
  if (s && duration)
    banner = window.setTimeout(() => {
      slot.hidden = true
    }, duration)
}
export function message(err: unknown) {
  return err instanceof Error ? err.message : '操作未完成，请检查输入'
}
export function report(err: unknown) {
  if (!modal.open) {
    toast(message(err), true)
    return
  }
  const body = $('panel'),
    error = el('p', message(err), 'issue')
  error.setAttribute('role', 'alert')
  body.querySelector('[role=alert]')?.remove()
  body.prepend(error)
  body.scrollTop = 0
  modal.scrollTop = 0
}
export function run(fn: () => unknown) {
  try {
    const result = fn()
    if (result instanceof Promise) result.catch(report)
  } catch (e) {
    report(e)
  }
}
export function button(label: string, fn: () => unknown, css?: string, symbol?: IconNode) {
  const b = el('button', label, css)
  b.type = 'button'
  if (symbol) b.prepend(icon(symbol))
  b.onclick = () => run(fn)
  return b
}
export function entry(label: string, desc: string, fn: () => unknown, symbol?: IconNode) {
  const b = button('', fn, 'entry', symbol),
    text = el('div')
  text.append(el('strong', label), el('small', desc))
  b.append(text)
  return b
}
export function facts(values: [string, string | number][]) {
  const list = el('dl', undefined, 'facts')
  for (const [k, v] of values) list.append(el('dt', k), el('dd', String(v)))
  return list
}
export function more(title: string, content: unknown) {
  const box = el('details')
  box.append(
    el('summary', title),
    el('pre', typeof content === 'string' ? content : JSON.stringify(content, null, 2)),
  )
  return box
}
export function download(name: string, value: unknown) {
  const data = new Blob([JSON.stringify(value, null, 2) + '\n'], { type: 'application/json' })
  const a = el('a')
  const url = URL.createObjectURL(data)
  a.href = url
  a.download = name
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 15000)
}
export function thumb(item: Cargo) {
  const canvas = el('canvas', undefined, 'thumb')
  canvas.width = 168
  canvas.height = 105
  const ctx = canvas.getContext('2d')!
  ctx.scale(1.5, 1.5)
  const path = (points: number[], color: string) => {
    ctx.beginPath()
    ctx.moveTo(points[0], points[1])
    for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1])
    ctx.closePath()
    ctx.fillStyle = color
    ctx.fill()
  }
  const p = [2, 18, 33, 4, 109, 13, 109, 50, 78, 66, 2, 55]
  path(p, item.color)
  path([2, 18, 33, 4, 109, 13, 78, 28], '#ffffff50')
  path([78, 28, 109, 13, 109, 50, 78, 66], '#00000039')
  for (let j = 0; j < 15; j++) {
    const x = 6 + j * 4.65,
      y = 21 + j * 0.61
    path([x, y, x + 2, y + 0.3, x + 2, y + 31, x, y + 31], '#00000028')
    path([x + 2, y, x + 3, y + 0.15, x + 3, y + 31, x + 2, y + 31], '#ffffff40')
    path([x, y - 5, x + 29, y - 17, x + 30, y - 17, x + 1, y - 5], '#00000025')
  }
  for (let j = 0; j < 4; j++) {
    const x = 82 + j * 7.2,
      y = 29 - j * 3.45
    path([x, y, x + 1.5, y - 1, x + 1.5, y + 30, x, y + 31], '#f2f4eab0')
  }
  ctx.strokeStyle = '#182e2a50'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(p[0], p[1])
  for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1])
  ctx.closePath()
  ctx.stroke()
  return canvas
}
export const siteName = { vessel: '货船甲板', yard: '露天堆场', rail: '铁路平车' }
export function siteCode(site: keyof typeof siteName) {
  return site === 'vessel' ? '甲板' : site === 'rail' ? '列车' : '堆场'
}
