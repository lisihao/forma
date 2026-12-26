import { hasLocalBackend } from '../site-url'
import { createForma, type Place, type PlaceCommand, type World, type Fact } from '../places'
import type { Ticket } from '../engine/runtime'
import { bytes } from '../engine/runtime'
import { TableScene } from './scene'
import { embedded } from '../spatial/assets'
import {
  display,
  layout,
  stock,
  worldOptions,
  spot,
  returnToStand,
  displaySide,
} from '../catalogue/world'
import { type FrameInfo } from '../places/render'
import {
  ruleSchema,
  zonesEntry,
  type RuleSet,
  rulesOf,
  zoneKey,
  regionRows,
} from '../capabilities/zones'
import {
  compileIntent,
  modeFor,
  shouldInfer,
  requestModel,
  bytesFor,
  type Design,
  type Receipt,
} from './intent'
import { displayNames, isAsset } from '../catalogue/objects'
export const kit = createForma(worldOptions)
export const shelfKey = 'forma:counter:v1'
type Pending = { base: number; ticket: Ticket }
export type IntentState =
  | { kind: 'ready' }
  | ({ kind: 'planning'; text: string } & Pending)
  | ({
      kind: 'review'
      draft: Design
      receipt: Receipt
      preview: Trial[]
      currentTotal?: string
      text: string
    } & Pending)
  | ({ kind: 'loading'; text: string } & Pending)
export type Trial = { label: string; outcome: string; blocked?: boolean }
export const errorText = (e: unknown) => (e instanceof Error ? e.message : '未能完成这次操作')
const summarize = (f: Fact) => display(f.value, f.unit, f.divisor)
export function totals(facts: readonly Fact[], spec: RuleSet) {
  const all = spec.zones.map((zone) => facts.find((f) => f.key === zoneKey(zone.key))!)
  if (all.some((f) => !f)) throw Error('规则没有返回预计的区域读数')
  const total = all.reduce((a, b) => a + b.value, 0)
  return { all, total, text: display(total, all[0].unit, all[0].divisor) }
}
export function trial(w: World, program: RuleSet) {
  const copy = structuredClone(w)
  copy.extensions = [...(copy.extensions ?? []).filter((e) => e.key !== 'zones'), zonesEntry(program)]
  const app = kit.create(copy)
  const proof: Trial[] = []
  // Simulate in a disposable Place. Existing selections survive in the actual world.
  for (const zone of program.zones) {
    const p = kit.create(copy)
    const members = regionRows(p.facts, zone.key)
    const warn = p.facts.find((f) => f.key === zoneKey(zone.key))?.warning
    if (warn) proof.push({ label: displaySide(zone.key), outcome: warn + '，可移出', blocked: true })
    const ordered = [...w.items]
      .filter((i) => !members.some((m) => m.item === i.id))
      .sort((a, b) => {
        const n = (tag?: string) => w.items.filter((i) => i.tag === tag).length
        return n(b.tag) - n(a.tag)
      })
    let previous = ''
    let first: World['items'][number] | undefined
    for (const item of ordered.slice(0, 4)) {
      try {
        const i = p.current.items.find((t) => t.id === item.id)!
        const op = spot(p.current, i, zone.key)
        p.transact([op])
        first ??= i
        const val = p.facts.find((f) => f.key === zoneKey(zone.key))!
        proof.push({ label: displaySide(zone.key) + '放入' + i.name, outcome: summarize(val) })
        previous = val.key
        if (regionRows(p.facts, zone.key).length >= 3 && zone.limit !== 3) break
      } catch (e) {
        proof.push({
          label: displaySide(zone.key) + '再放' + item.name,
          outcome: errorText(e),
          blocked: true,
        })
        break
      }
    }
    if (first && previous) {
      p.transact([returnToStand(first)])
      proof.push({
        label: displaySide(zone.key) + '取回' + first.name,
        outcome: summarize(p.facts.find((f) => f.key === previous)!),
      })
    }
  }
  // A real preview covers the current arrangement as well as the trial rows.
  return { proof, readings: totals(app.facts, program) }
}
export type Update = { render: () => void; frame: (f: FrameInfo) => void; notice: (s: string) => void }
export class Desk {
  readonly place: Place
  readonly scene: TableScene
  readonly started = performance.now()
  private ui: Update
  private generation: IntentState = { kind: 'ready' }
  private lifetime = new AbortController()
  private persist = true
  private readonly activity: Receipt[] = []
  firstFrame?: number
  motion: number[] = []
  clear: number[] = []
  frames = 0
  model = false
  preferModel = true
  last?: string
  restored = false
  get history() {
    return this.activity.slice()
  }
  get state() {
    return this.generation
  }
  get spec() {
    return rulesOf(this.place.current)
  }
  get summary() {
    return totals(this.place.facts, this.spec)
  }
  constructor(canvas: HTMLCanvasElement, ui: Update) {
    this.ui = ui
    let place: Place
    try {
      const raw = localStorage.getItem(shelfKey)
      if (raw === null) place = kit.create(layout(stock))
      else {
        if (raw.length > 128 * 1024) throw Error('本机数据过大')
        const parsed = JSON.parse(raw)
        if (parsed?.version !== 1) throw Error('未知存档版本')
        const restored = kit.compile(parsed.world)
        if (
          !restored.room ||
          restored.items.length > 6 ||
          !restored.items.length ||
          restored.items.some(
            (i) => !isAsset(i.id) || i.look?.assetKey !== i.id || !i.fields || !i.proxy,
          )
        )
          throw Error('无法读取现有物件')
        if (
          rulesOf(restored)
            .zones.map((z) => z.key)
            .join(',') !== 'left,right'
        )
          throw Error('无法读取本机空间')
        place = kit.create(restored)
        this.restored = true
      }
    } catch (e) {
      this.persist = false
      place = kit.create(layout(stock))
      this.last = '本机存档无法载入，已保留原件。本次只在内存中操作。'
    }
    this.place = place
    this.scene = new TableScene(
      canvas,
      place,
      (f) => {
        this.firstFrame ??= performance.now() - this.started
        const samples = f.phase === 'clear' ? this.clear : this.motion
        samples.push(f.ms)
        if (samples.length > 240) samples.shift()
        this.frames++
        ui.frame(f)
      },
      (m) => ui.notice(m),
    )
  }
  async start() {
    const signal = this.lifetime.signal
    if (!embedded && hasLocalBackend())
      void fetch('/api/forma/status', { signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((s) => {
          if (signal.aborted) return
          this.model = s?.available === true
          this.ui.render()
        })
        .catch(() => {})
    await this.scene.start(signal)
    if (this.last) this.ui.notice(this.last)
  }
  private ready() {
    this.generation = { kind: 'ready' }
  }
  private begin(kind: 'planning' | 'loading', text: string) {
    const ticket = this.place.start(),
      base = this.place.revision
    this.generation = { kind, text, ticket, base }
    ticket.signal.addEventListener(
      'abort',
      () => {
        if (this.state.kind !== 'ready' && this.state.ticket === ticket) {
          this.ready()
          if (!this.lifetime.signal.aborted) this.ui.render()
        }
      },
      { once: true },
    )
    this.ui.render()
    return { base, ticket }
  }
  private valid(p: Pending) {
    return (
      !this.lifetime.signal.aborted && this.place.revision === p.base && this.place.active(p.ticket)
    )
  }
  cancel() {
    this.ready()
    this.place.cancel()
    this.ui.render()
  }
  private done(title: string) {
    this.last = title
    if (this.persist)
      try {
        localStorage.setItem(shelfKey, JSON.stringify({ version: 1, world: this.place.current }))
      } catch {
        this.persist = false
        this.ui.notice('无法保存到本机，本次操作只保留在内存中。')
      }
    this.ui.render()
  }
  private record(r: Receipt) {
    this.activity.push(r)
    if (this.activity.length > 64) this.activity.shift()
  }
  command(ops: PlaceCommand[], title: string) {
    if (this.generation.kind !== 'ready') this.cancel()
    this.place.transact(ops, title)
    this.scene.sync()
    this.done(title)
  }
  move(id: string, to: 'left' | 'right' | 'home') {
    const item = this.place.current.items.find((i) => i.id === id)
    if (!item) throw Error('物件已被移走')
    const target = to === 'home' ? returnToStand(item) : spot(this.place.current, item, to)
    this.command([target], item.name + (to === 'home' ? '已归位' : '已放入' + displaySide(to)))
  }
  async plan(text: string, forceLocal = false) {
    text = text.trim()
    if (!text || text.length > 300) throw Error('请用一到三百字描述需要的变化。')
    const kind = modeFor(text),
      ai = this.preferModel && this.model && !forceLocal && shouldInfer(text, kind)
    const pending = this.begin('planning', text),
      start = performance.now()
    const receipt: Receipt = {
      origin: ai ? 'Apple 本机模型' : '本地指令',
      type: kind,
      ms: 0,
      changes: [],
      bytes: 0,
      requestBytes: bytes(ai ? { prompt: text, mode: kind, items: displayNames } : text),
    }
    try {
      const response = ai ? await requestModel(kind, text, pending.ticket.signal) : undefined
      if (response) {
        receipt.usage = response.usage
        receipt.observed = response.draft ?? response.world
      }
      if (!this.valid(pending)) {
        receipt.failed = '请求已失效'
        return
      }
      const { plan, changes } = compileIntent(this.place.current, text, kind, response)
      receipt.bytes = bytesFor(plan)
      receipt.changes = changes
      if (changes.length && response) receipt.origin = '模型与本地校验'
      this.stagePlan(pending, text, plan, receipt)
    } catch (e) {
      receipt.failed = errorText(e)
      if (!this.valid(pending)) return
      this.cancel()
      throw e
    } finally {
      receipt.ms = Math.round(performance.now() - start)
      this.record(receipt)
      if (!this.lifetime.signal.aborted) this.ui.render()
    }
  }
  stagePolicy(raw: unknown, label = '开发者规则') {
    const start = performance.now(),
      policy = ruleSchema.parse(raw)
    const draft: Design = {
      kind: 'rule',
      policy,
      heading: label,
      summary: policy.zones.map((z) => displaySide(z.key) + ' ' + z.label + ' = ' + z.value).join('。'),
    }
    const r: Receipt = {
      origin: '开发者配置',
      type: 'rule',
      changes: [],
      bytes: bytesFor(draft),
      requestBytes: bytes(raw),
      ms: 0,
    }
    const p = this.begin('planning', label)
    try {
      if (
        policy.zones.map((z) => z.key).join(',') !== 'left,right' ||
        policy.zones.some((z) => z.surface !== 'table')
      )
        throw Error('此宿主要求操作台上的 left 和 right 两个区域')
      this.stagePlan(p, label, draft, r)
      r.ms = Math.round(performance.now() - start)
      this.record(r)
      this.ui.render()
    } catch (e) {
      this.cancel()
      throw e
    }
  }
  private stagePlan(p: Pending, text: string, draft: Design, receipt: Receipt) {
    if (!this.valid(p)) return
    const preview = draft.kind === 'rule' ? trial(this.place.current, draft.policy) : undefined
    if (draft.kind === 'world') this.place.compile(draft.scene)
    this.generation = {
      kind: 'review',
      text,
      draft,
      receipt,
      preview: preview?.proof ?? [],
      currentTotal: preview?.readings.text,
      ...p,
    }
  }
  async confirm() {
    const session = this.generation
    if (session.kind !== 'review' || !this.valid(session)) return
    const { draft, ticket, base, receipt } = session
    const changes = {
      ticket,
      expect: base,
      usage: receipt.usage,
      source: receipt.usage ? ('模型' as const) : ('快捷' as const),
    }
    this.generation = { kind: 'loading', ticket, base, text: draft.heading }
    this.ui.render()
    try {
      if (draft.kind === 'world') {
        const world = this.place.compile(draft.scene)
        const ready = await this.scene.prepare(world, ticket.signal)
        if (!this.valid(session)) return
        this.ready()
        if (!this.place.replace(world, draft.heading, changes)) return
        this.scene.activate(ready)
      } else {
        this.ready()
        if (!this.place.configure(zonesEntry(draft.policy), base, draft.heading, changes)) return
        this.scene.sync()
      }
      this.done(draft.heading)
      this.ui.notice(
        draft.kind === 'world'
          ? '新陈列已就绪。可撤销回到原来的摆放。'
          : '规则已生效。拖动物品就能重新计算。',
      )
    } catch (e) {
      if (!this.valid(session)) return
      this.cancel()
      throw e
    }
  }
  async historyMove(dir: 'undo' | 'redo') {
    const w = this.place.peek(dir)
    if (!w) return
    const name = dir === 'undo' ? '撤销' : '重做'
    const req = this.begin('loading', name)
    try {
      const same =
        w.sky === this.place.current.sky &&
        w.items.every((i) =>
          this.place.current.items.some((a) => a.look?.assetKey === i.look?.assetKey),
        )
      const resources = same ? undefined : await this.scene.prepare(w, req.ticket.signal)
      if (!this.valid(req) || this.place.peek(dir) !== w) return
      this.ready()
      if (!this.place[dir]()) return
      if (resources) this.scene.activate(resources)
      else this.scene.sync()
      this.done(name)
    } catch (e) {
      if (this.valid(req)) {
        this.cancel()
        throw e
      }
    }
  }
  async restore() {
    const req = this.begin('loading', '恢复最初的陈列')
    const initial = layout(stock)
    try {
      const next = await this.scene.prepare(this.place.compile(initial), req.ticket.signal)
      if (!this.valid(req)) return
      this.ready()
      if (!this.place.replace(initial, '恢复陈列', { ticket: req.ticket, expect: req.base })) return
      this.scene.activate(next)
      this.done('恢复陈列')
    } catch (e) {
      if (this.valid(req)) {
        this.cancel()
        throw e
      }
    }
  }
  receipt() {
    const w = this.place.current
    return {
      version: 1,
      scene: w.title,
      revision: this.place.revision,
      unit: this.spec.unit,
      zones: this.spec.zones.map((z) => ({
        label: z.label,
        value: z.value,
        ...(z.limit !== undefined ? { limit: z.limit } : {}),
        ...(z.budget !== undefined ? { budget: z.budget } : {}),
        items: regionRows(this.place.facts, z.key).map((row) => {
          const item = w.items.find((i) => i.id === row.item)!
          return { id: item.id, name: item.name, x: item.x, z: item.z, value: row.value }
        }),
        total: this.place.facts.find((f) => f.key === zoneKey(z.key))!.value,
      })),
      total: this.summary.total,
      warning: this.summary.all.flatMap((f) => (f.warning ? [f.warning] : [])),
      world: w,
    }
  }
  close() {
    this.lifetime.abort()
    this.cancel()
    this.scene.close()
  }
}
