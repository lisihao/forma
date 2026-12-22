import {
  createElement,
  ArrowUp,
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  ArrowUpRight,
  ArrowDownToLine,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  X,
  Check,
  Hand,
  RotateCcw,
  RotateCw,
  Plus,
  Minus,
  Scan,
  Box,
  Boxes,
  Undo2,
  Redo2,
  Backpack,
  CircleHelp,
  SquareCode,
  Sun,
  SunMoon,
  LampDesk,
  MousePointer2,
  MessageCircle,
  BookOpen,
  LibraryBig,
  NotebookPen,
  Amphora as Vase,
  CupSoda,
  Coffee,
  Layers,
  Compass,
  SlidersHorizontal,
  Sprout,
  Play,
  Download,
  Upload,
  CirclePlus,
  ZoomIn,
  PencilLine,
  PersonStanding,
  Footprints,
  Focus,
  ArrowUpFromLine,
  WandSparkles,
  Sparkles,
  Waves,
  Leaf,
  Trees,
  Clock3,
  Home,
  LoaderCircle,
  MoreHorizontal,
  RefreshCw,
  Trash2,
  ShoppingBag,
  Circle,
  ScanLine,
  Cuboid,
  Menu,
  CloudOff,
  CircleStop,
  type IconNode,
} from 'lucide'
import type { Item } from './blueprint'

const all = {
  ArrowUp,
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  ArrowUpRight,
  ArrowDownToLine,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  X,
  Check,
  Hand,
  RotateCcw,
  RotateCw,
  Plus,
  Minus,
  Scan,
  Box,
  Boxes,
  Undo2,
  Redo2,
  Backpack,
  CircleHelp,
  SquareCode,
  Sun,
  SunMoon,
  LampDesk,
  MousePointer2,
  MessageCircle,
  BookOpen,
  LibraryBig,
  NotebookPen,
  Vase,
  CupSoda,
  Coffee,
  Layers,
  Compass,
  SlidersHorizontal,
  Sprout,
  Play,
  Download,
  Upload,
  CirclePlus,
  ZoomIn,
  PencilLine,
  PersonStanding,
  Footprints,
  Focus,
  ArrowUpFromLine,
  WandSparkles,
  Sparkles,
  Waves,
  Leaf,
  Trees,
  Clock3,
  Home,
  LoaderCircle,
  MoreHorizontal,
  RefreshCw,
  Trash2,
  ShoppingBag,
  Circle,
  ScanLine,
  Cuboid,
  Menu,
  CloudOff,
  CircleStop,
} satisfies Record<string, IconNode>
export type Icon = keyof typeof all
export const itemIcon: Record<Item['kind'], Icon> = {
  vase: 'Vase',
  bottle: 'Vase',
  bowl: 'CupSoda',
  cup: 'Coffee',
  lamp: 'LampDesk',
  clock: 'Clock3',
  sculpture: 'Boxes',
  book: 'BookOpen',
  planter: 'Sprout',
  custom: 'Cuboid',
}
export function sym(s: Icon, size = 18) {
  return createElement(all[s], {
    width: size,
    height: size,
    'aria-hidden': 'true',
    'stroke-width': 1.7,
    fill: 'none',
    stroke: 'currentColor',
  })
}
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string) {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}
export const row = (...children: (Node | string)[]) => {
  const e = el('div', 'row')
  e.append(...children)
  return e
}
export function group(cls: string, ...children: (Node | string)[]) {
  const e = el('div', cls)
  e.append(...children)
  return e
}
export function btn(label: string, fn: () => void, icon?: Icon, cls = '', id?: string) {
  const b = el('button', cls)
  b.type = 'button'
  b.setAttribute('aria-label', label)
  if (id) b.dataset.action = id
  if (icon) b.append(sym(icon))
  if (!cls.split(/\s+/).includes('icon')) b.append(el('span', 'caption', label))
  else b.title = label
  b.addEventListener('click', fn)
  return b
}
export function control(label: string, icon: Icon, fn: () => void, id?: string, cls = '') {
  return btn(label, fn, icon, 'icon ' + cls, id)
}
export function form(
  title: string,
  initial: string,
  placeholder: string,
  submit: (v: string) => void,
  max = 300,
) {
  const area = el('form', 'inputline'),
    input = el('input')
  input.setAttribute('aria-label', title)
  input.enterKeyHint = 'send'
  input.autocomplete = 'off'
  input.value = initial
  input.maxLength = max
  input.placeholder = placeholder
  const send = control('发送', 'ArrowUp', () => {}, 'send', 'fill')
  send.type = 'submit'
  area.append(input, send)
  area.addEventListener('submit', (e) => {
    e.preventDefault()
    if (input.value.trim()) submit(input.value.trim())
    else input.focus()
  })
  return { area, input, send }
}
export function stat(k: string, v: string) {
  return group('stat', el('span', 'muted', k), el('strong', '', v))
}
export const errorText = (e: unknown) => (e instanceof Error ? e.message : '操作未完成')
export function filename(s: string) {
  return s.replace(/[\x00-\x1f\\/:*?"<>|]/g, '_').slice(0, 50)
}
export function saveFile(name: string, contents: string | Uint8Array, type: string) {
  const blob = new Blob([typeof contents === 'string' ? contents : contents.slice().buffer], { type })
  const url = URL.createObjectURL(blob),
    a = el('a')
  a.download = name
  a.href = url
  document.body.append(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 15000)
}
export function downloadJson(name: string, payload: unknown) {
  saveFile(filename(name) + '.json', JSON.stringify(payload, null, 2), 'application/json')
}
export function pretty(n: number, digits = 1) {
  return Number(n.toFixed(digits)).toLocaleString('zh-CN', { maximumFractionDigits: digits })
}
export const sizeText = (n: number) => (n > 1023 ? pretty(n / 1024) + ' KiB' : n + ' B')
export function toolbar(name: string, cls: string, ...children: Node[]) {
  const e = group(cls, ...children)
  e.setAttribute('role', 'group')
  e.setAttribute('aria-label', name)
  return e
}
export function describe(label: string, description: string) {
  return group('two', el('b', '', label), el('small', '', description))
}
