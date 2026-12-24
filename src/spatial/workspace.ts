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
  checkFields,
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
import { compileExpression } from '../engine/expression'
import { units } from './program'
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
export function sameWorld(left: World, right: World) {
  return canonical(left) === canonical(right)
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
  click: '点击交互',
  tick: '定时更新',
  setState: '更新状态',
  moveCharacter: '移动人物',
  action: '执行自定义动作',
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
    const initialStates = definition.states
      ? Object.fromEntries(Object.entries(definition.states).map(([k, v]) => [k, v.value]))
      : undefined
    const initialChars = definition.characters?.length
      ? definition.characters.map((c) => ({ id: c.id, pose: { ...c.pose }, lastLine: c.greeting }))
      : undefined
    this.value = immutable({
      layout: { objects: [], parts: [], focus: null },
      tools: [],
      budgetFen: definition.budgetFen,
      clearance: definition.room.clearance,
      basket: [],
      ...(initialStates ? { states: initialStates } : {}),
      ...(initialChars ? { characters: initialChars } : {}),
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
      program.definition.action === 'set' &&
      (!program.definition.targetField ||
        !Object.hasOwn(this.definition.measurements ?? {}, program.definition.targetField))
    )
      throw Error('写入动作的目标字段未在 measurements 中声明')
    if (
      program.definition.action === 'state' &&
      (!program.definition.targetState ||
        !Object.hasOwn(this.definition.states ?? {}, program.definition.targetState))
    )
      throw Error('状态写入动作的目标状态未在 states 中声明')
    if (
      program.definition.scope &&
      !this.definition.catalogue.some((a) => a.key === program.definition.scope!.key)
    )
      throw Error('规则作用的物件不存在')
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
    if (this.definition.movement?.keepClear && !this.kernel.project(w).clear)
      throw Error('操作会造成重叠、越界或阻挡通道')
    for (const item of this.definition.catalogue) {
      if (!item.fixedPose) continue
      const count = w.layout.objects.filter((object) => object.key === item.key).length
      if (count > 1 || (fromDisk && count !== 1))
        throw Error('存档中缺少固定物件或固定物件重复 · ' + item.key)
    }
    if (new Set(w.basket.map((b) => b.id)).size !== w.basket.length) throw Error('购物篮中有重复实例')
    for (const line of w.basket) {
      check(line.id, line.key)
      if (this.kernel.item(line.key).priceFen === undefined) throw Error('请核实币种和价格后再保存')
    }
    for (const [name, val] of Object.entries(w.states ?? {})) {
      const spec = this.definition.states?.[name]
      if (
        !Object.hasOwn(this.definition.states ?? {}, name) ||
        !spec ||
        !Number.isFinite(val) ||
        val < spec.min ||
        val > spec.max
      )
        throw Error('命名状态超出范围 · ' + name)
    }
    if (new Set((w.characters ?? []).map((ch) => ch.id)).size !== (w.characters ?? []).length)
      throw Error('人物实例重复')
    for (const ch of w.characters ?? []) {
      const spec = this.definition.characters?.find((c) => c.id === ch.id)
      if (!spec) throw Error('未知的人物实例 · ' + ch.id)
      if (
        ch.pose.x < 0 ||
        ch.pose.x > this.definition.room.w ||
        ch.pose.z < 0 ||
        ch.pose.z > this.definition.room.d
      )
        throw Error('人物位置超出房间范围 · ' + ch.id)
      if (ch.sittingOn && (!spec.canSit || !w.layout.objects.some((o) => o.id === ch.sittingOn)))
        throw Error('人物落座目标无效 · ' + ch.sittingOn)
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
          // Historical snapshots predate named state and do not contain its old value.
          // Validate layout-only metrics, but never compare a historical state metric
          // against today's unrelated state.
          if (
            !compiled.metric?.names.some((name) => Object.hasOwn(this.definition.states ?? {}, name)) &&
            compiled.metric?.evaluate(this.kernel.facts({ ...w, layout })) !== metric
          )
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
              : c.op === 'click'
                ? 'click'
                : c.op === 'tick'
                  ? 'tick'
                  : 'change',
      ),
    )
    for (const t of w.tools) {
      if (t.def.action === 'deny') continue
      if (t.def.action === 'set' || t.def.action === 'state') continue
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
              : change.op === 'set' ||
                  change.op === 'click' ||
                  change.op === 'setState' ||
                  change.op === 'tick'
                ? 'change'
                : undefined
      if (!event) continue
      const ids =
        change.op === 'place'
          ? change.ids
          : 'id' in change
            ? [change.id]
            : w.layout.focus
              ? [w.layout.focus]
              : w.layout.objects.map((o) => o.id)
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
      case 'click': {
        const obj = k.get(l, c.id)
        l.focus = obj.id
        for (const t of w.tools) {
          if (t.def.event !== 'click') continue
          if (t.def.scope && t.def.scope.key !== obj.key) continue
          const program = this.compile(t.def)
          const nextVal = program.evaluate(k.facts(w, obj.id), t.reading)
          if (nextVal === undefined) continue
          if (t.def.action === 'set' && t.def.targetField) {
            checkFields(this.definition, { [t.def.targetField]: nextVal })
            obj.fields[t.def.targetField] = nextVal
          } else if (t.def.action === 'state' && t.def.targetState) {
            const spec = this.definition.states?.[t.def.targetState]
            if (!spec || nextVal < spec.min || nextVal > spec.max)
              throw Error('点击动作状态值超出声明范围 · ' + t.def.targetState)
            w.states = { ...(w.states ?? {}), [t.def.targetState]: nextVal }
          }
        }
        break
      }
      case 'tick': {
        // Normalize additions at nanosecond precision so common fractional advances
        // produce the same clock and boundaries irrespective of segmentation.
        const normalize = (n: number) => Math.round(n * 1e9) / 1e9
        const prevClock = w.clockSec ?? 0
        const nextClock = normalize(prevClock + c.elapsedSec)
        if (nextClock <= prevClock) throw Error('定时时间精度不足，无法推进')
        const due: Array<{ at: number; order: number; t: World['tools'][number] }> = []
        for (const [order, t] of w.tools.entries()) {
          if (t.def.event !== 'tick' || (t.def.action !== 'state' && t.def.action !== 'set')) continue
          const interval = t.def.intervalSec ?? 1
          const stepsAt = (time: number) => {
            const ratio = time / interval
            return Math.floor(ratio + Number.EPSILON * 4 * Math.max(1, Math.abs(ratio)))
          }
          const prevSteps = stepsAt(prevClock)
          const nextSteps = stepsAt(nextClock)
          const count = Math.max(0, nextSteps - prevSteps)
          if (due.length + count > 64) throw Error('定时触发次数超过单次上限')
          for (let step = prevSteps + 1; step <= nextSteps; step++)
            due.push({ at: normalize(step * interval), order, t })
        }
        due.sort((a, b) => a.at - b.at || a.order - b.order)
        w.clockSec = nextClock
        for (const { t } of due) {
          if (t.def.scope && (!l.focus || k.get(l, l.focus).key !== t.def.scope.key)) continue
          const program = this.compile(t.def)
          const nextVal = program.evaluate(k.facts(w), t.reading)
          if (nextVal === undefined) continue
          if (t.def.action === 'state' && t.def.targetState) {
            const spec = this.definition.states?.[t.def.targetState]
            if (!spec) throw Error('定时状态未声明 · ' + t.def.targetState)
            const clamped = Math.max(spec.min, Math.min(spec.max, nextVal))
            w.states = { ...(w.states ?? {}), [t.def.targetState]: clamped }
          } else if (t.def.action === 'set' && t.def.targetField && l.focus) {
            const target = k.get(l, l.focus)
            checkFields(this.definition, { [t.def.targetField]: nextVal })
            target.fields[t.def.targetField] = nextVal
          }
        }
        break
      }
      case 'setState': {
        const spec = this.definition.states?.[c.name]
        if (
          !Object.hasOwn(this.definition.states ?? {}, c.name) ||
          !spec ||
          c.value < spec.min ||
          c.value > spec.max
        )
          throw Error('命名状态不存在或超出范围 · ' + c.name)
        w.states = { ...(w.states ?? {}), [c.name]: c.value }
        break
      }
      case 'moveCharacter': {
        const spec = this.definition.characters?.find((ch) => ch.id === c.characterId)
        if (!spec) throw Error('人物不存在 · ' + c.characterId)
        const old = w.characters?.find((ch) => ch.id === c.characterId)
        const oldPose = old?.pose ?? spec.pose
        if (spec.canWalk === false && (c.pose.x !== oldPose.x || c.pose.z !== oldPose.z))
          throw Error('该人物不支持行走移动')
        if (c.pose.x < 0 || c.pose.x > room.w || c.pose.z < 0 || c.pose.z > room.d)
          throw Error('人物目标位置超出房间范围')
        if (c.sittingOn) {
          if (!spec.canSit) throw Error('该人物不支持落座')
          k.get(l, c.sittingOn)
        }
        const facts = k.facts(w)
        const allUnits = { ...units, ...customUnits(this.definition) }
        let line = spec.greeting
        for (const rule of spec.lines) {
          if (compileExpression(rule.when, allUnits).evaluate(facts)) {
            line = rule.say
            break
          }
        }
        const list = (w.characters ?? []).slice()
        const idx = list.findIndex((ch) => ch.id === c.characterId)
        const entry = {
          id: c.characterId,
          pose: { ...c.pose },
          ...(c.sittingOn !== undefined ? { sittingOn: c.sittingOn } : {}),
          lastLine: line,
        }
        if (idx >= 0) list[idx] = entry
        else list.push(entry)
        w.characters = list
        break
      }
      case 'action': {
        const actionDef = this.definition.actions?.find((a) => a.name === c.name)
        if (!actionDef) throw Error('自定义动作不存在 · ' + c.name)
        const scratch = new Workspace(this.definition, this.save())
        for (const step of actionDef.steps) {
          const r = scratch.preview(step)
          examined += r.examined
          scratch.adopt(r)
        }
        const nextWorld = structuredClone(scratch.value)
        sequence = scratch.sequence
        w.layout = nextWorld.layout
        w.budgetFen = nextWorld.budgetFen
        w.clearance = nextWorld.clearance
        w.basket = nextWorld.basket
        w.tools = nextWorld.tools
        if (nextWorld.states !== undefined) w.states = nextWorld.states
        if (nextWorld.clockSec !== undefined) w.clockSec = nextWorld.clockSec
        if (nextWorld.characters !== undefined) w.characters = nextWorld.characters
        break
      }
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
    for (const object of this.value.layout.objects) {
      if (
        k.item(object.key).fixedPose &&
        !w.layout.objects.some((next) => next.id === object.id && next.key === object.key)
      )
        throw Error('物件已固定，不能移出房间 · ' + object.key)
    }
    // A seat reference is only valid while its host geometry remains unchanged.
    if (c.op !== 'action' && w.characters?.length) {
      for (const ch of w.characters) {
        if (!ch.sittingOn) continue
        const oldHost = this.value.layout.objects.find((o) => o.id === ch.sittingOn)
        const newHost = w.layout.objects.find((o) => o.id === ch.sittingOn)
        const hostParts = (layout: Layout) =>
          layout.parts.filter((p) => p.id === ch.sittingOn || p.host === ch.sittingOn)
        if (
          !newHost ||
          (oldHost &&
            (oldHost.key !== newHost.key ||
              canonical(oldHost.pose) !== canonical(newHost.pose) ||
              canonical(hostParts(this.value.layout)) !== canonical(hostParts(w.layout))))
        )
          delete ch.sittingOn
      }
    }
    if (!this.stagingBatch && c.op !== 'action' && canonical(w) !== canonical(this.value)) {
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
