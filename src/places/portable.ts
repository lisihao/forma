import { compileExpression } from '../engine/expression'
import { parsePlace, tones, type ItemSpec, type World, type PlaceSpec } from './blueprint'
import { compilePlace, getItem, type PlaceOptions } from './place'

/** Carry the behaviour of a thing with it. Only named formula dependencies
 * travel. Other state and the rest of the room remain private to the source. */
export function copyInto(
  target: World,
  source: World,
  id: string,
  options: PlaceOptions = {},
): { world: World; id: string } {
  const from = getItem(source, id)
  if (from.loaned) throw Error('借阅中的书只能在原空间归还')
  const w = structuredClone(target)
  const item: ItemSpec = structuredClone(from)
  for (const key of ['id', 'surface', 'x', 'z', 'stored'] as const) delete item[key]
  const map = new Map<string, string>()
  function owned(k: string) {
    if (!Object.hasOwn(source.state, k)) return k
    if (map.has(k)) return map.get(k)!
    let key = k,
      n = 1
    while (Object.hasOwn(w.state, key)) key = 'carried' + n++
    map.set(k, key)
    w.state[key] = source.state[k]
    return key
  }
  function rename(expr: string): string {
    const names = new Set(compileExpression(expr).names)
    return expr.replace(/\b[a-zA-Z][a-zA-Z0-9_]*\b(?!\s*\()/g, (k) => (names.has(k) ? owned(k) : k))
  }
  const value = (v: number | string) => (typeof v === 'string' ? rename(v) : v)
  const triple = (v: [number | string, number | string, number | string]) => v.map(value) as typeof v
  for (const p of item.parts ?? []) {
    p.size = triple(p.size)
    p.at = triple(p.at)
    if (p.rot) p.rot = triple(p.rot)
    if (p.round !== undefined) p.round = value(p.round)
    if (p.show) p.show = rename(p.show)
  }
  for (const a of item.actions ?? []) {
    if (a.when) a.when = rename(a.when)
    a.set = Object.fromEntries(Object.entries(a.set).map(([k, x]) => [owned(k), value(x)]))
  }
  for (const m of item.metrics ?? []) m.value = rename(m.value)
  if (item.include) item.include = rename(item.include)
  const world = compilePlace({ ...w, items: [...w.items, item] }, options)
  return { world, id: world.items.at(-1)!.id }
}
export function textBook(title: string, text: string): ItemSpec {
  const clean = title
    .trim()
    .replace(/[\p{Cc}]/gu, '')
    .slice(0, 32)
  if (!clean || !text.trim()) throw Error('请使用有正文和标题的文本')
  if (text.length > 12000 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text))
    throw Error('请使用 12000 字以内的 UTF-8 纯文本')
  const pages: string[] = []
  // Storage chunks are transparent to the reader. Never split a grapheme.
  let segment = ''
  for (const { segment: s } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(
    text,
  )) {
    if (s.length > 800) throw Error('单个字形过长')
    if (segment.length + s.length > 800) {
      pages.push(segment)
      segment = ''
    }
    segment += s
  }
  if (segment) pages.push(segment)
  if (pages.length > 16) throw Error('请缩短文本')
  return {
    name: clean,
    kind: 'book',
    tone: 'jade',
    pages,
    continuous: true,
    info: '来自本机文本，可在书末追加笔记。',
  }
}
export function addText(w: World, title: string, text: string, options: PlaceOptions = {}) {
  const item = textBook(title, text)
  item.tone = tones[w.items.filter((i) => i.kind === 'book').length % tones.length]
  const world = compilePlace({ ...w, items: [...w.items, item] }, options)
  return { world, id: world.items.at(-1)!.id }
}
/** Turn a stated display intent into real traversable space. The local planner
 * still returns only names and item families. One generic arrangement fits the
 * number of objects. Unrequested worlds keep their own authored furniture. */
export function arrange(spec: PlaceSpec, prompt: string): PlaceSpec {
  if (spec.room || !/(展厅|展台|展廊|画廊|展馆|独立陈列|分开展示|gallery|showroom)/iu.test(prompt))
    return spec
  const next = parsePlace(spec)
  const n = Math.max(1, Math.min(12, next.items.length))
  const rows = Math.ceil(n / 3)
  const size = rows * 1.85 + 4.8
  const front = size * 0.5 - 2.8
  const stations = Array.from({ length: n }, (_, k) => {
    const row = Math.floor(k / 3),
      r = k % 3
    const pos = r === 0 ? 0 : r === 1 ? -1 : 1
    const depth = front - 2 * row - (r === 0 ? 0 : 0.85)
    return {
      key: 'display' + (k + 1),
      label: '展台 ' + (k + 1),
      at: [1.4 * pos, 0.81 + (k % 3) * 0.08, depth] as [number, number, number],
      size: [0.86, 0.86] as [number, number],
      yaw: -pos * 0.19,
      form: 'plinth' as const,
      finish: (r === 1 ? 'wood' : r === 0 ? 'plaster' : 'stone') as 'wood' | 'plaster' | 'stone',
    }
  })
  next.room = {
    width: 8.2,
    depth: size,
    shell: /室内|展馆|展厅/.test(prompt) ? 'hall' : 'arcade',
    stations,
    people: [[0.79, front - 1.68, -0.22]],
    camera: { at: [0, 1.46, size * 0.5 - 0.52], look: [0, 1.05, front - 0.55], fov: 47 },
  }
  for (const [k, i] of next.items.entries())
    if (stations[k]) Object.assign(i, { surface: stations[k].key, x: 0, z: 0 })
  return next
}
