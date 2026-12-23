import { LayoutKernel } from './layout'
import { compileTool } from './program'
import {
  defaultSearch,
  jointPlacement,
  JointPlacementError,
  searchPoses,
  verifyPlacement,
} from './placement'
import {
  operation,
  customUnits,
  saveSchema,
  validateDefinition,
  worldSchema,
  type Definition,
  type Layout,
  type Change,
  type Review,
  type World,
} from './space-contract'
import { clampPose, type Pose } from './footprint'
import { bindBatch, type BatchMacro, type BatchBindings } from './batch'

/** No mutable references across the preview boundary. */
function immutable<T>(x: T): T {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) {
    for (const value of Object.values(x)) immutable(value)
    Object.freeze(x)
  }
  return x
}
function canonical(value: unknown) {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  )
}
const fingerprint = (l: Layout, by: 'layout' | 'positions' = 'layout') =>
  canonical({
    objects: l.objects
      .slice()
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((o) => (by === 'layout' ? o : { id: o.id, key: o.key, x: o.pose.x, z: o.pose.z })),
    parts: l.parts.slice().sort((a, b) => a.id.localeCompare(b.id) || a.index - b.index),
  })
const labels: Record<Change['op'], string> = {
  trial: '试摆一件',
  add: '加入房间',
  focus: '切换选择',
  remove: '移出房间',
  move: '调整位置',
  place: '采用可行位置',
  drop: '移动部件',
  return: '部件归位',
  basket: '更新购物篮',
  rules: '更新约束',
  set: '更新测量',
  install: '启用工具',
  forget: '移除工具和记录',
  restore: '恢复场景',
}
function capture(layout: Layout, placementOnly: boolean) {
  const copy = structuredClone(layout)
  if (placementOnly) for (const object of copy.objects) object.fields = {}
  return copy
}
export type OptionStatus = 'ready' | 'aside' | 'unknown' | 'unpriced' | 'unmeasured'
export type Fit = { key: string; status: OptionStatus; spot?: Pose }
export type BatchReview = {
  revision: number
  changes: Change[]
  after: World
  summary: string
  examined: number
}
type Pending = { after: World; sequence: number; focusOnly: boolean }
export class Workspace {
  readonly kernel: LayoutKernel
  readonly definition: Definition
  private dependencies: string
  private value: World
  private sequence = 0
  private epoch = 0
  private proposals = new WeakMap<Review | BatchReview, Pending>()
  private stagingBatch = false
  private past: World[] = []
  private future: World[] = []
  constructor(definition: Definition, save?: unknown) {
    validateDefinition(definition)
    this.definition = immutable(structuredClone(definition))
    this.kernel = new LayoutKernel(this.definition)
    // Store the complete normalized dependency material, not a short hash of
    // mutable names. Reordering a catalogue is allowed, altering a part isn't.
    this.dependencies = canonical({
      ...definition,
      catalogue: definition.catalogue
        .slice()
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
    })
    this.value = immutable({
      layout: { objects: [], parts: [], focus: null },
      tools: [],
      budgetFen: definition.budgetFen,
      clearance: definition.room.clearance,
      basket: [],
    })
    if (save !== undefined) {
      const result = saveSchema.safeParse(save)
      if (!result.success)
        throw Error('无法读取此版本的存档 · ' + result.error.issues[0].path.join('.'))
      const s = result.data
      if (s.dependencies !== this.dependencies)
        throw Error('照片、标定或物件规格已变，需要从新的布局开始')
      this.validate(s.world, s.sequence, true)
      this.value = immutable(s.world)
      this.sequence = s.sequence
    }
  }
  get revision() {
    return this.epoch
  }
  get state() {
    return this.value
  }
  get canUndo() {
    return this.past.length > 0
  }
  get canRedo() {
    return this.future.length > 0
  }
  save() {
    return {
      format: 'forma.room/1',
      dependencies: this.dependencies,
      sequence: this.sequence,
      world: structuredClone(this.value),
    }
  }
  project(world: World = this.value) {
    return this.kernel.project(world)
  }
  options(prefer?: (key: string) => Pose): Fit[] {
    const w = this.value,
      r = this.kernel.room(w)
    return this.definition.catalogue.map((item) => {
      const key = item.key
      if (!item.model) return { key, status: 'unmeasured' }
      const spot = this.kernel.trial(r, key, prefer?.(key) ?? { x: r.w / 2, z: r.d / 2, yaw: 0 })
      return {
        key,
        spot,
        status: !spot
          ? 'unknown'
          : item.priceFen === undefined
            ? 'unpriced'
            : item.priceFen > w.budgetFen
              ? 'aside'
              : 'ready',
      }
    })
  }
  private compile(input: unknown) {
    const program = compileTool(input, customUnits(this.definition))
    if (
      program.definition.scope &&
      !this.definition.catalogue.some((a) => a.key === program.definition.scope!.key)
    )
      throw Error('拒绝规则作用的物件不存在')
    if (program.metric?.names.some((name) => this.definition.references?.[name]?.field === 'margin'))
      throw Error('布局读数不能引用随通道设置变化的余量')
    return program
  }
  private validate(w: World, sequence: number, fromDisk = false) {
    const result = worldSchema.safeParse(w)
    if (!result.success) throw Error('变更超出应用限制 · ' + result.error.issues[0].path.join('.'))
    const seen = new Map<string, string>()
    const check = (id: string, key: string) => {
      if (seen.has(id) && seen.get(id) !== key) throw Error('实例不允许更换身份')
      if (Number(id.slice(1)) > sequence) throw Error('实例序号无效')
      seen.set(id, key)
    }
    const checkLayout = (layout: Layout) => {
      this.kernel.validateLayout(layout, fromDisk)
      for (const o of layout.objects) check(o.id, o.key)
    }
    checkLayout(w.layout)
    if (new Set(w.basket.map((b) => b.id)).size !== w.basket.length) throw Error('购物篮中有重复实例')
    for (const line of w.basket) {
      check(line.id, line.key)
      if (this.kernel.item(line.key).priceFen === undefined) throw Error('请核实币种和价格后再保存')
    }
    if (new Set(w.tools.map((t) => t.id)).size !== w.tools.length) throw Error('工具编号重复')
    for (const t of w.tools) {
      const compiled = this.compile(t.def)
      if (Number(t.id.slice(1)) > sequence) throw Error('工具序号无效')
      if (
        t.memory.length > (t.def.action === 'remember' ? t.def.limit : 0) ||
        (t.def.action === 'remember' && t.reading !== undefined) ||
        (t.def.action === 'deny' && (t.reading !== undefined || t.subject !== undefined)) ||
        (t.previous !== undefined && t.def.action !== 'show') ||
        (t.def.action === 'propose' && t.reading !== undefined && (t.reading < 0 || t.reading > 1000))
      )
        throw Error('存档中的工具数据无效')
      if (t.subject && !w.layout.objects.some((o) => o.id === t.subject))
        throw Error('工具引用的实例无效')
      if (fromDisk) {
        t.memory.forEach(checkLayout)
        if (
          t.def.capture === 'placement' &&
          t.memory.some((l) => l.objects.some((o) => Object.keys(o.fields).length))
        )
          throw Error('仅记录摆位的快照不能携带测量')
        if (new Set(t.memory.map((l) => fingerprint(l, t.def.distinctBy))).size !== t.memory.length)
          throw Error('工具含重复布局')
        for (const { metric, ...layout } of t.memory) {
          if (compiled.metric?.evaluate(this.kernel.facts({ ...w, layout })) !== metric)
            throw Error('布局记录的读数与其现场数据不一致')
        }
        if (
          t.def.action === 'propose' &&
          t.reading !== undefined &&
          compiled.evaluate(this.kernel.facts(w, t.subject)) !== t.reading
        )
          throw Error('旧的摆放建议需要重新计算')
      }
    }
  }
  private run(w: World, change: Change, batch?: Change[]) {
    if (change.op === 'focus' || change.op === 'forget') return
    const events = new Set(
      (batch ?? [change]).map((c) =>
        c.op === 'move' || c.op === 'place'
          ? 'move'
          : c.op === 'drop' || c.op === 'return'
            ? 'drop'
            : c.op === 'basket'
              ? 'basket'
              : 'change',
      ),
    )
    for (const t of w.tools) {
      if (t.def.action === 'deny') continue
      if (t.subject && !w.layout.objects.some((o) => o.id === t.subject)) {
        delete t.subject
        delete t.reading
        delete t.previous
      }
      if (change.op === 'restore' && !(t.def.capture === 'placement' && t.id === change.tool)) {
        // Restoring does not append a memory or accumulate another reading.
        // Formula projections still reflect the newly restored coordinates.
        if (t.def.action === 'propose') {
          delete t.reading
          delete t.subject
        }
        if (t.def.action === 'show') {
          const program = this.compile(t.def)
          if (!program.stateful) {
            t.previous = t.reading
            t.reading = program.evaluate(this.kernel.facts(w))
            t.subject = t.reading === undefined ? undefined : (w.layout.focus ?? undefined)
          }
        }
        continue
      }
      if (change.op === 'install' && t !== w.tools.at(-1)) continue
      const setup = change.op === 'install'
      if (!setup && t.def.event !== 'change' && !events.has(t.def.event)) {
        if (t.def.action === 'propose') {
          delete t.reading
          delete t.subject
        }
        continue
      }
      if (setup && t.def.action === 'remember' && !t.def.includeInitial) continue
      const program = this.compile(t.def)
      const result = program.evaluate(this.kernel.facts(w), t.reading)
      if (result === undefined) {
        if (t.def.action !== 'remember') {
          delete t.reading
          delete t.subject
          delete t.previous
        }
        continue
      }
      if (t.def.action === 'remember') {
        const by = t.def.distinctBy
        const snapshot = capture(w.layout, t.def.capture === 'placement')
        const key = fingerprint(snapshot, by)
        if (by === 'positions' && t.memory[0] && fingerprint(t.memory[0], by) === key) continue
        const entry = { ...snapshot, ...(program.metric ? { metric: result } : {}) }
        t.memory = [entry, ...t.memory.filter((l) => fingerprint(l, by) !== key)].slice(0, t.def.limit)
      } else {
        if (t.def.action === 'show' && t.reading !== undefined) t.previous = t.reading
        t.reading = result
        t.subject = w.layout.focus ?? undefined
      }
    }
  }
  private guard(w: World, changes: Change[]) {
    for (const change of changes) {
      const event =
        change.op === 'move' || change.op === 'place'
          ? 'move'
          : change.op === 'drop' || change.op === 'return'
            ? 'drop'
            : change.op === 'basket'
              ? 'basket'
              : change.op === 'set'
                ? 'change'
                : undefined
      if (!event) continue
      const ids = change.op === 'place' ? change.ids : 'id' in change ? [change.id] : []
      for (const id of ids) {
        const object = w.layout.objects.find((o) => o.id === id)
        const key = object?.key ?? this.value.basket.find((line) => line.id === id)?.key
        for (const tool of w.tools) {
          if (tool.def.action !== 'deny' || (tool.def.event !== 'change' && tool.def.event !== event))
            continue
          if (tool.def.scope && key !== tool.def.scope.key) continue
          try {
            if (this.compile(tool.def).evaluate(this.kernel.facts(w, id)) !== undefined)
              throw Error('操作被拒绝 · ' + tool.def.reason)
          } catch (error) {
            if (error instanceof Error && error.message.startsWith('操作被拒绝 · ')) throw error
            throw Error(
              '无法核验拒绝规则「' +
                tool.def.title +
                '」：' +
                (error instanceof Error ? error.message : String(error)),
            )
          }
        }
      }
    }
  }
  /** A proposal belongs to this exact runtime and revision, including after undo. */
  preview(input: Change): Review {
    const parsed = operation.safeParse(input)
    if (!parsed.success) throw Error('操作格式无效 · ' + parsed.error.issues[0].path.join('.'))
    const c = parsed.data,
      w = structuredClone(this.value),
      l = w.layout,
      k = this.kernel,
      room = k.room(w)
    let sequence = this.sequence,
      examined = 0
    switch (c.op) {
      case 'trial':
      case 'add': {
        const article = k.item(c.key),
          model = k.model(c.key)
        if (c.op === 'trial') {
          l.objects = []
          l.parts = []
        }
        const initial =
          c.pose ?? k.trial(k.environment(room, l), c.key, { x: room.w / 2, z: room.d / 2, yaw: 0 })
        if (!initial) throw Error('这次搜索没有找到可行位置，请保留原布局或改用单件试摆')
        const pose =
          this.definition.boundsPolicy === 'report' ? initial : clampPose(room, model.shape, initial)
        const id = 'i' + ++sequence
        l.objects.push({ id, key: c.key, pose, fields: { ...article.fields } })
        l.focus = id
        break
      }
      case 'focus':
        l.focus = k.get(l, c.id).id
        break
      case 'remove': {
        k.get(l, c.id)
        l.objects = l.objects.filter((o) => o.id !== c.id)
        // Any borrowed piece goes to its actual owner's canonical slot.
        l.parts = l.parts.filter((b) => b.id !== c.id && b.host !== c.id)
        if (l.focus === c.id) l.focus = l.objects.at(-1)?.id ?? null
        k.resettle(l)
        break
      }
      case 'move': {
        const o = k.get(l, c.id)
        const shape = k.physical(l).entries.find((e) => e.object === o)!.shape
        o.pose = this.definition.boundsPolicy === 'report' ? c.pose : clampPose(room, shape, c.pose)
        l.focus = o.id
        break
      }
      case 'place': {
        const search = {
          ...defaultSearch,
          error: this.definition.uncertainty,
          extra: c.extra,
          radius: Math.hypot(room.w, room.d),
          quarterTurn: !c.ids.some((id) => k.item(k.get(l, id).key).fixedYaw !== undefined),
        }
        const env = k.environment(room, l, c.ids)
        const physical = k.physical(l)
        const items = c.ids.map((id) => {
          const object = k.get(l, id)
          return {
            id,
            shape: physical.entries.find((e) => e.object === object)!.shape,
            prefer: object.pose,
          }
        })
        if (items.length === 1) {
          const item = items[0]
          const plan = searchPoses(env, item.shape, item.prefer, search)
          const best = plan.candidates[0]
          if (!best) throw Error('在搜索范围内没有找到合适的位置，原布局未变')
          examined = plan.examined
          k.get(l, item.id).pose = best.pose
        } else {
          const plan = jointPlacement(env, items, search)
          if (plan.kind === 'unknown') throw new JointPlacementError(plan.evidence)
          examined = plan.examined
          for (const item of items) k.get(l, item.id).pose = plan.poses[item.id]
        }
        for (const { id, shape } of items) {
          const check = verifyPlacement(k.environment(room, l, [id]), shape, k.get(l, id).pose, search)
          if (!check.ok) throw Error('位置复核失败 · ' + check.reason)
        }
        l.focus = c.ids[0]
        break
      }
      case 'drop': {
        const next = k.settle(l, c)
        l.parts = l.parts.filter((b) => !(b.id === c.id && b.index === c.index))
        l.parts.push(next)
        l.focus = c.id
        k.resettle(l)
        break
      }
      case 'return':
        k.get(l, c.id)
        l.parts = l.parts.filter((b) => b.id !== c.id || (c.index !== undefined && b.index !== c.index))
        l.focus = c.id
        k.resettle(l)
        break
      case 'basket': {
        if (c.include) {
          const obj = k.get(l, c.id)
          if (k.item(obj.key).priceFen === undefined) throw Error('本地购物篮需要已核实的人民币价格')
          if (!w.basket.some((line) => line.id === obj.id)) w.basket.push({ id: obj.id, key: obj.key })
        } else w.basket = w.basket.filter((row) => row.id !== c.id)
        break
      }
      case 'rules':
        w.budgetFen = c.budgetFen
        w.clearance = c.clearance
        break
      case 'set':
        Object.assign(k.get(l, c.id).fields, c.fields)
        l.focus = c.id
        break
      case 'install': {
        const def = this.compile(c.tool).definition
        if (w.tools.some((t) => canonical(t.def) === canonical(def))) throw Error('相同工具已在房间内')
        w.tools.push({ id: 't' + ++sequence, def, memory: [] })
        break
      }
      case 'forget': {
        if (!w.tools.some((t) => t.id === c.tool)) throw Error('没有这个工具')
        w.tools = w.tools.filter((t) => t.id !== c.tool)
        break
      }
      case 'restore': {
        const tool = w.tools.find((t) => t.id === c.tool)
        if (!tool || tool.def.action !== 'remember') throw Error('缩影已失效')
        const placementOnly = tool.def.capture === 'placement'
        const current = fingerprint(capture(l, placementOnly), tool.def.distinctBy)
        const layout =
          c.at === 'different'
            ? tool.memory.find((entry) => fingerprint(entry, tool.def.distinctBy) !== current)
            : tool.memory[c.at]
        if (!layout && c.at === 'different') throw Error('没有与当前摆位不同的记录')
        if (!layout) throw Error('缩影已失效')
        w.layout = structuredClone({
          objects: layout.objects,
          parts: layout.parts,
          focus: layout.focus,
        })
        if (placementOnly) {
          if (l.objects.length !== w.layout.objects.length) throw Error('仅恢复摆位需要完全相同的实例')
          for (const item of w.layout.objects) {
            const live = l.objects.find((o) => o.id === item.id && o.key === item.key)
            if (!live) throw Error('仅恢复摆位需要完全相同的实例')
            item.fields = structuredClone(live.fields)
          }
          w.layout.focus = l.focus
        }
        const condition = this.compile(tool.def)
        if (condition.evaluate(k.facts(w)) === undefined) throw Error('该布局已不符合当前条件，未恢复')
        break
      }
    }
    if (!this.stagingBatch && canonical(w) !== canonical(this.value)) {
      this.guard(w, [c])
      this.run(w, c)
    }
    this.validate(w, sequence)
    const review = immutable({
      revision: this.epoch,
      change: c,
      after: w,
      summary: labels[c.op],
      examined,
    })
    this.proposals.set(review, { after: w, sequence, focusOnly: c.op === 'focus' })
    return review
  }
  /** A batch is simulated entirely on a disposable workspace and committed once. */
  previewBatch(macro: BatchMacro, bindings: BatchBindings): BatchReview {
    const changes = bindBatch(macro, bindings, this.definition, this.value)
    const scratch = new Workspace(this.definition, this.save())
    scratch.stagingBatch = true
    let examined = 0
    for (const change of changes) {
      const step = scratch.preview(change)
      examined += step.examined
      scratch.adopt(step)
    }
    const final = structuredClone(scratch.value)
    // A partial layout must never leak through a remembered scene or previous reading.
    if (canonical(final) !== canonical(this.value)) {
      this.guard(final, changes)
      this.run(final, changes[changes.length - 1], changes)
    }
    this.validate(final, scratch.sequence)
    const after = immutable(final)
    const review = immutable({ revision: this.epoch, changes, after, summary: '批量操作', examined })
    this.proposals.set(review, { after, sequence: scratch.sequence, focusOnly: false })
    return review
  }
  adopt(review: Review | BatchReview) {
    const pending = this.proposals.get(review)
    if (!pending || review.revision !== this.epoch) throw Error('场景已更新，原提议失效，请重新预览')
    this.proposals.delete(review)
    if (canonical(this.value) === canonical(pending.after)) return this.value
    if (!pending.focusOnly) {
      this.past.push(this.value)
      if (this.past.length > 64) this.past.shift()
      this.future = []
    }
    this.value = pending.after
    this.sequence = pending.sequence
    this.invalidate()
    return this.value
  }
  apply(change: Change) {
    return this.adopt(this.preview(change))
  }
  private invalidate() {
    this.epoch++
    this.proposals = new WeakMap()
  }
  private step(from: World[], to: World[]) {
    const target = from.at(-1)
    if (!target) return false
    this.validate(target, this.sequence, true)
    from.pop()
    to.push(this.value)
    this.value = target
    this.invalidate()
    return true
  }
  undo() {
    return this.step(this.past, this.future)
  }
  redo() {
    return this.step(this.future, this.past)
  }
}
export function createSpace(def: Definition, save?: unknown) {
  return new Workspace(def, save)
}
