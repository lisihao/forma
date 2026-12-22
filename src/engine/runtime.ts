import { z } from 'zod'
import { compileExpression } from './expression'

/** The wire format is a list of short, flat instructions. No HTML or executable JS. */
const text = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .regex(/^[^\u0000-\u001f]+$/u)
const name = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/)
  .refine((s) => !(s in Object.prototype) && s !== 'prototype')
const number = z.number().finite().min(-1e8).max(1e8)
const unit = z.string().trim().max(12)
const expr = z.string().trim().min(1).max(256)
const knob = z.tuple([z.literal('dial'), name])
const custom = z.tuple([z.literal('dial'), name, text, number, number, number, number, unit])
const standard = z.union([
  knob,
  custom,
  z.tuple([z.literal('set'), name, number]),
  z.tuple([z.literal('meter'), text, expr, unit]),
  z.tuple([z.literal('rule'), text, expr]),
  z.tuple([z.literal('button'), text, name, expr]),
  z.tuple([z.literal('lift'), name]),
  z.tuple([z.literal('pin'), name, text, expr, unit]),
  z.tuple([z.literal('unpin'), name]),
  z.tuple([z.literal('clear')]),
  z.tuple([z.literal('hide'), text]),
])
const wire = z
  .array(
    z
      .array(z.union([z.string().max(256), number]))
      .min(1)
      .max(10),
  )
  .min(1)
export type Patch = z.infer<typeof wire>
export type Op = Patch[number]
export type Dial = {
  title: string
  min: number
  max: number
  step: number
  initial: number
  unit: string
}
export type Numbers = Readonly<Record<string, number>>
export type Widget =
  | { kind: 'dial'; key: string; title: string }
  | { kind: 'meter'; title: string; expr: string; unit: string }
  | { kind: 'rule'; title: string; expr: string }
  | { kind: 'button'; title: string; key: string; expr: string }
export type Mount =
  | { kind: 'lift'; key: string; anchor: 'lift' }
  | { kind: 'pin'; anchor: string; title: string; expr: string; unit: string }
export interface Document<D> {
  version: 1
  domain: D
  dials: Record<string, Dial>
  values: Record<string, number>
  widgets: Widget[]
  mounts: Mount[]
}
export interface Kit<D> {
  dials: Record<string, Dial>
  /** Construct a fresh domain. extend receives only a private copy, never the current live document. */
  create: () => D
  extend?: (domain: D, op: Op) => void
  anchors?: (domain: D) => readonly string[]
  derive?: (domain: D, data: Numbers) => Numbers
  /** Check a proposed final state after the whole batch, never halfway through. */
  transition?: (before: D, after: D) => void
  /** Every subject a shared binding can reach, including those currently outside the camera. */
  validationScopes?: (domain: D) => readonly D[]
}
type Formula = ReturnType<typeof compileExpression>
export type Reading = { item: Widget; value: number }
function checkDial(key: string, d: Dial) {
  if (
    !name.safeParse(key).success ||
    !text.safeParse(d.title).success ||
    !unit.safeParse(d.unit).success ||
    ![d.min, d.max, d.step, d.initial].every((n) => number.safeParse(n).success) ||
    d.min >= d.max ||
    d.step <= 0 ||
    d.max - d.min < d.step ||
    (d.max - d.min) / d.step > 1e5 ||
    d.initial < d.min ||
    d.initial > d.max
  )
    throw new Error('请检查「' + d.title + '」的名称、上下限、初值和步长')
}
export function bytes(data: unknown) {
  return new TextEncoder().encode(JSON.stringify(data)).length
}

export function makeRuntime<D>(kit: Kit<D>) {
  const formulas = new Map<string, Formula>()
  function compile(source: string) {
    let f = formulas.get(source)
    if (!f) {
      f = compileExpression(source)
      if (formulas.size >= 128) formulas.delete(formulas.keys().next().value!)
      formulas.set(source, f)
    }
    return f
  }
  function create(): Document<D> {
    const values: Record<string, number> = {}
    for (const [k, d] of Object.entries(kit.dials)) {
      checkDial(k, d)
      values[k] = d.initial
    }
    return {
      version: 1,
      domain: kit.create(),
      dials: structuredClone(kit.dials),
      values,
      widgets: [],
      mounts: [],
    }
  }
  function environment(doc: Document<D>) {
    const derived = kit.derive?.(doc.domain, doc.values) ?? {}
    for (const [key, v] of Object.entries(derived)) {
      if (!Number.isFinite(v) || Object.hasOwn(doc.values, key))
        throw new Error('派生变量冲突或数值无效：' + key)
    }
    return { ...doc.values, ...derived }
  }
  function read(doc: Document<D>, env = environment(doc)): Reading[] {
    return doc.widgets.map((item) => ({
      item,
      value: item.kind === 'dial' ? env[item.key] : compile(item.expr).evaluate(env),
    }))
  }
  function mounted(doc: Document<D>, env = environment(doc)) {
    return doc.mounts.map((item) => ({
      item,
      value: item.kind === 'lift' ? env[item.key] : compile(item.expr).evaluate(env),
    }))
  }
  function apply(current: Document<D>, raw: unknown, restore = false) {
    const limit = restore ? 128 : 32
    const parsed = wire.max(limit).safeParse(raw)
    if (!parsed.success) throw new Error('请提供 1 到 ' + limit + ' 条指令，每条只包含文字和有限数字')
    const doc = structuredClone(current)
    const getDial = (key: string) => {
      if (!Object.hasOwn(doc.dials, key)) throw new Error('找不到可以调节的变量「' + key + '」')
      return doc.dials[key]
    }
    function put(item: Widget) {
      if (
        item.kind === 'dial' &&
        doc.widgets.some((w) => w.kind === 'dial' && w.title === item.title && w.key !== item.key)
      )
        throw new Error('两个调节器不能同名')
      const i = doc.widgets.findIndex(
        (w) =>
          w.title === item.title || (item.kind === 'dial' && w.kind === 'dial' && w.key === item.key),
      )
      if (i >= 0) doc.widgets[i] = item
      else doc.widgets.push(item)
      if (doc.widgets.length > 16) throw new Error('最多同时显示 16 个工具，请先移除部分工具')
    }
    for (const [index, rawOp] of parsed.data.entries()) {
      try {
        const result = standard.safeParse(rawOp)
        if (!result.success) {
          if (
            typeof rawOp[0] !== 'string' ||
            !kit.extend ||
            [
              'set',
              'dial',
              'meter',
              'rule',
              'button',
              'clear',
              'hide',
              'lift',
              'pin',
              'unpin',
            ].includes(rawOp[0])
          )
            throw new Error('未知指令或参数格式不正确')
          kit.extend(doc.domain, rawOp)
          continue
        }
        const op = result.data
        switch (op[0]) {
          case 'pin':
          case 'lift':
          case 'unpin': {
            const anchor = op[0] === 'lift' ? 'lift' : op[1]
            if (!kit.anchors?.(doc.domain).includes(anchor) || (op[0] === 'pin' && anchor === 'lift'))
              throw new Error('没有可以挂载到的场景位置：' + anchor)
            doc.mounts = doc.mounts.filter((m) => m.anchor !== anchor)
            if (op[0] === 'pin')
              doc.mounts.push({ kind: 'pin', anchor, title: op[2], expr: op[3], unit: op[4] })
            else if (op[0] === 'lift') {
              getDial(op[1])
              doc.mounts.push({ kind: 'lift', key: op[1], anchor: 'lift' })
            }
            break
          }
          case 'clear': {
            doc.widgets = []
            doc.mounts = []
            for (const k of Object.keys(doc.dials))
              if (!Object.hasOwn(kit.dials, k)) {
                delete doc.dials[k]
                delete doc.values[k]
              }
            break
          }
          case 'hide': {
            const filtered = doc.widgets.filter((w) => w.title !== op[1])
            if (filtered.length === doc.widgets.length) throw new Error('没有这件工具')
            doc.widgets = filtered
            break
          }
          case 'dial': {
            const key = op[1]
            if (op.length === 8) {
              if (Object.hasOwn(kit.dials, key)) throw new Error('内置变量请用 ["dial","' + key + '"]')
              const [, , title, min, max, step, initial, unit] = op
              const d = { title, min, max, step, initial, unit }
              checkDial(key, d)
              if (Object.entries(doc.dials).some(([id, v]) => id !== key && v.title === title))
                throw new Error('调节器标题已被使用')
              if (Math.abs((initial - min) / step - Math.round((initial - min) / step)) > 1e-6)
                throw new Error('初值必须落在刻度上')
              if (
                Object.keys(doc.dials).length >= Object.keys(kit.dials).length + 16 &&
                !Object.hasOwn(doc.dials, key)
              )
                throw new Error('自定义变量已达上限，请清空工具')
              doc.dials[key] = d
              doc.values[key] = initial
            }
            put({ kind: 'dial', key, title: getDial(key).title })
            break
          }
          case 'set': {
            const d = getDial(op[1]),
              v = op[2]
            if (v < d.min || v > d.max)
              throw new Error(d.title + '应在 ' + d.min + ' 到 ' + d.max + ' ' + d.unit + ' 之间')
            const ticks = (v - d.min) / d.step
            if (Math.abs(ticks - Math.round(ticks)) > 1e-6)
              throw new Error(d.title + '的步长为 ' + d.step)
            doc.values[op[1]] = v
            break
          }
          case 'meter':
            put({ kind: 'meter', title: op[1], expr: op[2], unit: op[3] })
            break
          case 'rule':
            put({ kind: 'rule', title: op[1], expr: op[2] })
            break
          case 'button':
            getDial(op[2])
            put({ kind: 'button', title: op[1], key: op[2], expr: op[3] })
            break
        }
      } catch (e) {
        throw new Error(
          '第 ' + (index + 1) + ' 条指令：' + (e instanceof Error ? e.message : String(e)),
        )
      }
    }
    const scopes = kit.validationScopes?.(doc.domain)
    for (const domain of scopes?.length ? scopes : [doc.domain]) {
      const subject = { ...doc, domain }
      const env = environment(subject)
      read(subject, env)
      mounted(subject, env)
    }
    kit.transition?.(current.domain, doc.domain)
    return doc
  }
  return { create, apply, environment, read, mounted }
}

export type Source = '模型' | '快捷' | '缓存' | '编辑器' | '操作' | '起始' | '导入' | '撤销' | '重做'
export type Usage = { input: number; output: number; cached: number }
export type Report = {
  usage?: Usage
  source: Source
  title: string
  patch: Patch
  duration: number
  compileMs: number
  deltaBytes: number
  fullBytes: number
}
type Version<D> = { doc: Document<D>; report: Report }
type Generation =
  { kind: 'idle' } | { kind: 'planning'; ticket: number; revision: number; controller: AbortController }
export type Ticket = { id: number; signal: AbortSignal }
/** One writer. A direct edit, history navigation or a newer intent invalidates any outstanding plan. */
export class Session<D> {
  private before: Version<D>[] = []
  private after: Version<D>[] = []
  private latest: Version<D>
  private state: Generation = { kind: 'idle' }
  private sequence = 0
  private generation = 0
  get revision() {
    return this.generation
  }
  peek(direction: 'undo' | 'redo') {
    return (direction === 'undo' ? this.before : this.after).at(-1)?.doc
  }
  private coalescing?: string
  readonly runtime: ReturnType<typeof makeRuntime<D>>
  constructor(kit: Kit<D>, initial: Patch) {
    this.runtime = makeRuntime(kit)
    this.latest = this.stage(this.runtime.create(), initial, '起始', '打开工作区', performance.now())
  }
  get doc() {
    return this.latest.doc
  }
  get report() {
    return this.latest.report
  }
  get canUndo() {
    return this.before.length > 0
  }
  get canRedo() {
    return this.after.length > 0
  }
  get pending() {
    return this.state.kind === 'planning'
  }
  start(): Ticket {
    this.cancel()
    const controller = new AbortController()
    this.state = { kind: 'planning', ticket: ++this.sequence, revision: this.revision, controller }
    return { id: this.sequence, signal: controller.signal }
  }
  active(t: Ticket) {
    return (
      this.state.kind === 'planning' &&
      this.state.ticket === t.id &&
      this.state.revision === this.revision &&
      t.signal === this.state.controller.signal
    )
  }
  cancel() {
    const old = this.state
    this.state = { kind: 'idle' }
    if (old.kind === 'planning') old.controller.abort()
  }
  private stage(
    base: Document<D>,
    ops: unknown,
    source: Source,
    title: string,
    start: number,
    restore = false,
  ): Version<D> {
    const at = performance.now(),
      doc = this.runtime.apply(base, ops, restore)
    const done = performance.now()
    return {
      doc,
      report: {
        source,
        title,
        patch: structuredClone(ops) as Patch,
        duration: done - start,
        compileMs: done - at,
        deltaBytes: bytes(ops),
        fullBytes: bytes(doc),
      },
    }
  }
  commit(
    ops: unknown,
    source: Source,
    title: string,
    options: {
      ticket?: Ticket
      expect?: number
      start?: number
      group?: string
      fresh?: boolean
      usage?: Usage
    } = {},
  ) {
    if (
      (options.expect !== undefined && this.revision !== options.expect) ||
      (options.ticket && !this.active(options.ticket))
    )
      return false
    const next = this.stage(
      options.fresh ? this.runtime.create() : this.doc,
      ops,
      source,
      title,
      options.start ?? performance.now(),
      source === '导入',
    )
    if (options.usage) next.report.usage = options.usage
    this.cancel()
    if (!options.group || this.coalescing !== options.group) this.before.push(this.latest)
    if (this.before.length > 60) this.before.shift()
    this.coalescing = options.group
    this.latest = next
    this.after = []
    this.generation++
    return true
  }
  endGroup() {
    this.coalescing = undefined
  }
  move(direction: 'undo' | 'redo') {
    const [from, to] = direction === 'undo' ? [this.before, this.after] : [this.after, this.before]
    const previous = from.pop()
    if (!previous) return false
    this.cancel()
    this.endGroup()
    to.push(this.latest)
    this.latest = previous
    this.generation++
    return true
  }
}
