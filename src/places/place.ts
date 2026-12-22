import { z } from 'zod'
import {
  Session,
  bytes,
  type Patch,
  type Op,
  type Source,
  type Ticket,
  type Usage,
} from '../engine/runtime'
import { registry, type PlaceOptions, type Fact } from './capability'
export type { PlaceOptions, Fact } from './capability'
import { architecture } from './architecture'
import { layoutRoom } from './room'
import {
  abilities,
  attach,
  proxyOf,
  people,
  globals,
  hash,
  inflate,
  invoke,
  kinds,
  parsePlace,
  readings,
  statement,
  tones,
  type World,
  type Item,
  type ItemSpec,
  type PlaceSpec,
} from './blueprint'
import { vesselStats, type Vessel } from './pottery'
import type { Pose, SetDesign, Surface, Vec } from './solid'

type Slot = { surface: Item['surface']; x: number; z: number; yaw: number }
type Circle = Slot & { radius: number; name: string; id: string }
const gap = 0.007
const number = z.number().finite()
const id = z.string().min(1).max(32)
const angle = number.min(-100).max(100)
const surfaceKey = id
const makeRoom = (w: World) =>
  w.room ? layoutRoom(w.room, w.sky) : architecture(w.layout, w.sky, w.seed)
const command = z.union([
  z.tuple([z.literal('put'), id, surfaceKey, number, number, angle]),
  z.tuple([z.literal('turn'), id, angle]),
  z.tuple([z.literal('paint'), id, z.enum(tones)]),
  z.tuple([z.literal('shape'), id, number, number, number, number, number, number]),
  z.tuple([z.literal('invoke'), id, id]),
  z.tuple([z.literal('attach'), id, id, id, number, number, number, id]),
  z.tuple([z.enum(['switch', 'borrow', 'return', 'store', 'take', 'remove']), id]),
  z.tuple([z.literal('spawn'), z.enum(kinds), id, z.enum(tones)]),
  z.tuple([z.literal('invite'), z.enum(['potter', 'reader']), id]),
  z.tuple([z.literal('sky'), z.enum(['coast', 'grove', 'dusk'])]),
  z.tuple([z.literal('layout'), z.enum(['pavilion', 'loft', 'court'])]),
  z.tuple([z.literal('name'), id, id]),
  z.tuple([z.literal('write'), id, z.number().int().min(0).max(15), z.string().max(256)]),
])
export type PlaceCommand = z.infer<typeof command>
export type Change = {
  expect?: number
  ticket?: Ticket
  group?: string
  usage?: Usage
  start?: number
  source?: Source
}
export function reshape(i: Item, v: Vessel): PlaceCommand {
  return ['shape', i.id, v.height, v.base, v.belly, v.lip, v.waistHeight, v.wall]
}
export function getItem(w: World, id: string) {
  const i = w.items.find((q) => q.id === id)
  if (!i) throw Error('找不到物件 ' + id)
  return i
}
export function surface(room: SetDesign, key: string): Surface {
  const s = room.surfaces.find((s) => s.key === key)
  if (!s) throw Error('找不到放置面 ' + key)
  return s
}
export function position(room: SetDesign, p: Slot): Pose {
  const s = surface(room, p.surface),
    c = Math.cos(s.yaw),
    k = Math.sin(s.yaw)
  return { at: [s.at[0] + p.x * c + p.z * k, s.at[1], s.at[2] - p.x * k + p.z * c], yaw: p.yaw + s.yaw }
}
export function toLocal(s: Surface, point: Vec) {
  const x = point[0] - s.at[0],
    z = point[2] - s.at[2]
  return { x: x * Math.cos(s.yaw) - z * Math.sin(s.yaw), z: x * Math.sin(s.yaw) + z * Math.cos(s.yaw) }
}
function footprint(w: World, i: Item): Circle {
  const { radius } = proxyOf(w, i)
  return { radius, x: i.x, z: i.z, yaw: i.yaw, id: i.id, name: i.name, surface: i.surface }
}
function obstruction(target: Circle, s: Surface, circles: Circle[]) {
  if (
    Math.abs(target.x) + target.radius > s.w / 2 + 0.000001 ||
    Math.abs(target.z) + target.radius > s.d / 2 + 0.000001
  )
    return '「' + target.name + '」会伸到' + s.label + '外'
  const other = circles.find(
    (q) =>
      q.id !== target.id &&
      q.surface === target.surface &&
      Math.hypot(q.x - target.x, q.z - target.z) < q.radius + target.radius + gap,
  )
  if (other) return '「' + target.name + '」和「' + other.name + '」靠得太近'
}
export function checkDrop(w: World, room: SetDesign, i: Item, target: Slot) {
  return obstruction(
    { ...footprint(w, i), ...target },
    surface(room, target.surface),
    w.items.map((o) => footprint(w, o)),
  )
}
// Minimal descriptions may omit all positions. Explicit positions are pinned
// first. Prefer a visible front row, then a second row and side consoles.
function assign(w: World, room: SetDesign, pins: Map<Item, ItemSpec>) {
  const done: Circle[] = []
  const sorted = [...w.items].sort(
    (a, b) => Number(pins.get(a)?.x === undefined) - Number(pins.get(b)?.x === undefined),
  )
  for (const i of sorted) {
    const it = footprint(w, i),
      spec = pins.get(i)
    if (!spec || spec.x !== undefined) {
      const reason = obstruction(it, surface(room, it.surface), done)
      if (reason) throw Error(reason)
      done.push(it)
      continue
    }
    const refs = spec.surface ? [surface(room, spec.surface)] : room.surfaces
    const free = refs.some((s) => {
      const first = [
        [0, 0.075],
        [-0.48, 0.02],
        [0.48, 0.015],
        [-0.96, -0.1],
        [0.96, -0.1],
        [-0.25, -0.32],
        [0.25, -0.32],
        [-0.77, -0.35],
        [0.77, -0.35],
      ]
      for (let row = 0; row < 12; row++)
        for (let col = 0; col < 32; col++) first.push([(col - 15.5) * 0.08, (5.5 - row) * 0.078])
      for (const [x, z] of first) {
        const target = { ...it, x, z, surface: s.key as Item['surface'] }
        if (obstruction(target, s, done)) continue
        Object.assign(i, { x, z, surface: target.surface })
        done.push(target)
        return true
      }
      return false
    })
    if (!free) throw Error('没有足够的桌面空间摆放「' + i.name + '」')
  }
}
function validate(w: World, room: SetDesign) {
  if (bytes(w) > 128 * 1024) throw Error('存档将超过 128 KiB，请先减少物件或书页')
  statement(w)
  const circles = w.items.map((i) => footprint(w, i))
  const duplicate = Object.keys(w.state).find((k) => Object.hasOwn(globals(w), k))
  if (duplicate) throw Error('状态名和测量量冲突 ' + duplicate)
  for (const [k, i] of w.items.entries()) {
    const reason = obstruction(circles[k], surface(room, i.surface), circles)
    if (reason) throw Error(reason)
    if (i.vessel) vesselStats(i.vessel)
    readings(w, i)
    abilities(w, i)
  }
}
function assemble(raw: unknown): World {
  const spec = parsePlace(raw)
  const w: World = {
    ...spec,
    version: 1,
    layout: spec.layout ?? 'pavilion',
    sky: spec.sky ?? 'coast',
    style: spec.style ?? 'potter',
    seed: spec.seed ?? hash(spec.title),
    state: spec.state ?? {},
    items: [],
  }
  const pins = new Map<Item, ItemSpec>()
  for (const entry of spec.items) {
    const i = inflate(entry, w)
    if (!entry.surface && w.room) i.surface = w.room.stations[0].key
    pins.set(i, entry)
    w.items.push(i)
  }
  const room = makeRoom(w)
  assign(w, room, pins)
  validate(w, room)
  return w
}
export function compilePlace(raw: unknown, options: PlaceOptions = {}): World {
  const world = assemble(raw)
  if (world.extensions?.length || world.items.some((i) => i.look))
    registry(options).project(immutable(structuredClone(world)))
  return world
}
export function definePlace<const T extends PlaceSpec>(spec: T, options: PlaceOptions = {}): T {
  compilePlace(spec, options)
  return structuredClone(spec)
}
function apply(w: World, raw: Op, roomFor: (w: World) => SetDesign) {
  const parsed = command.safeParse(raw)
  if (!parsed.success) throw Error('无法识别这一动作或参数超出范围')
  const op = parsed.data
  if (op[0] === 'sky') {
    w.sky = op[1]
    return
  }
  if (op[0] === 'layout') {
    if (w.room) throw Error('自定义平面请在空间定义中调整')
    w.layout = op[1]
    return
  }
  if (op[0] === 'spawn') {
    if (w.items.length >= 16) throw Error('空间已满，最多支持 16 件物品')
    const spec = parsePlace({ title: '新增', items: [{ kind: op[1], name: op[2], tone: op[3] }] })
      .items[0]
    const i = inflate(spec, w)
    w.items.push(i)
    assign(w, roomFor(w), new Map([[i, spec]]))
    return
  }
  if (op[0] === 'invite') {
    const p = parsePlace({ title: '邀请', resident: op[2], items: [] }).resident!
    if (!w.resident) {
      w.resident = p
      w.style = op[1]
    } else {
      if ((w.guests?.length ?? 0) >= 2) throw Error('一处空间最多邀请三个人')
      ;(w.guests ??= []).push({ style: op[1], name: p })
    }
    return
  }
  const i = getItem(w, op[1])
  switch (op[0]) {
    case 'put':
      if (i.loaned) throw Error('请先归还这本书')
      Object.assign(i, { surface: op[2], x: op[3], z: op[4], yaw: op[5] })
      if (i.stored) i.stored = false
      break
    case 'turn':
      i.yaw = op[2]
      break
    case 'paint':
      i.tone = op[2]
      break
    case 'switch':
      if (i.kind !== 'lamp') throw Error('只有灯可以开关')
      i.lit = !i.lit
      break
    case 'borrow':
    case 'return':
      if (i.kind !== 'book' || i.stored) throw Error('请先把书放在桌上')
      if (!!i.loaned === (op[0] === 'borrow'))
        throw Error(i.loaned ? '这本书已经借出' : '这本书尚未借出')
      i.loaned = !i.loaned
      break
    case 'store':
    case 'take':
      if (i.loaned) throw Error('借阅中的书请使用归还')
      if (!!i.stored === (op[0] === 'store')) throw Error('物件位置没有变化')
      i.stored = !i.stored
      break
    case 'remove':
      if (i.loaned) throw Error('请先归还借阅中的书')
      w.items.splice(w.items.indexOf(i), 1)
      break
    case 'name':
      i.name = parsePlace({ title: op[2], items: [] }).title
      break
    case 'shape':
      if (!i.vessel) throw Error('这件物品没有可塑的轮廓')
      i.vessel = {
        height: op[2],
        base: op[3],
        belly: op[4],
        lip: op[5],
        waistHeight: op[6],
        wall: op[7],
      }
      vesselStats(i.vessel)
      break
    case 'invoke':
      invoke(w, i, op[2])
      break
    case 'attach':
      attach(w, i, { label: op[2], unit: op[3], start: op[4], step: op[5], goal: op[6], action: op[7] })
      break
    case 'write':
      if (i.kind !== 'book') throw Error('请先选择一本书')
      if (op[2] > (i.pages?.length ?? 0)) throw Error('请按顺序写入')
      ;(i.pages ??= [])[op[2]] = (op[2] && i.continuous ? '\n\n' : '') + op[3]
      break
  }
}
function immutable<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) immutable(child)
  }
  return value
}
/** World data is serializable. Only the bounded action surface can modify it.
 * Validated full replacements and small edits use the same transactional history. */
export class Place {
  private activeRoom?: { key: string; value: SetDesign }
  private staged?: World
  private session: Session<World>
  private readonly catalog: ReturnType<typeof registry>
  // A per-object epoch survives unrelated business writes. Replacing a world or
  // moving through history gives all its objects new identities for picking.
  private lineage = new Map<string, number>()
  readonly options: PlaceOptions
  constructor(spec: PlaceSpec, options: PlaceOptions = {}) {
    this.catalog = registry(options)
    this.options = this.catalog.config
    const base = assemble(spec)
    this.session = new Session<World>(
      {
        dials: {},
        transition: (a, b) => this.catalog.transition(immutable(a), immutable(b)),
        create: () => structuredClone(this.staged ?? base),
        extend: (w, op) => {
          if (op.length === 1 && op[0] === 'open') return
          apply(w, op, (w) => this.roomFor(w))
        },
        derive: (w) => {
          validate(w, this.roomFor(w))
          this.catalog.project(immutable(w))
          return globals(w)
        },
      },
      [['open']],
    )
    this.rebase()
  }
  compile(spec: unknown) {
    const world = immutable(assemble(spec))
    this.catalog.project(world)
    return world
  }
  get revision() {
    return this.session.revision
  }
  get facts(): readonly Fact[] {
    return this.catalog.project(this.current)
  }
  peek(direction: 'undo' | 'redo') {
    const doc = this.session.peek(direction)
    return doc ? immutable(doc.domain) : undefined
  }
  private rebase() {
    const w = this.current
    this.lineage = new Map([...w.items, ...people(w)].map((item) => [item.id, this.revision]))
  }
  currentTarget(id: string, fromRevision: number) {
    const start = this.lineage.get(id)
    return (
      start !== undefined &&
      Number.isSafeInteger(fromRevision) &&
      fromRevision >= start &&
      fromRevision <= this.revision
    )
  }
  private track(before: World, ops: PlaceCommand[]) {
    const w = this.current
    const removed = new Set(ops.filter((o) => o[0] === 'remove').map((o) => o[1]))
    const live = new Set([...w.items, ...people(w)].map((i) => i.id))
    for (const key of this.lineage.keys()) if (!live.has(key)) this.lineage.delete(key)
    if (before.layout !== w.layout) {
      this.rebase()
      return
    }
    for (const item of w.items) {
      const old = before.items.find((i) => i.id === item.id)
      if (
        !old ||
        removed.has(item.id) ||
        old.x !== item.x ||
        old.z !== item.z ||
        old.yaw !== item.yaw ||
        old.surface !== item.surface ||
        !!old.loaned !== !!item.loaned ||
        !!old.stored !== !!item.stored
      ) {
        this.lineage.set(item.id, this.revision)
        continue
      }
    }
    for (const actor of people(w))
      if (!this.lineage.has(actor.id)) this.lineage.set(actor.id, this.revision)
  }
  private roomFor(w: World) {
    const key = [w.layout, w.sky, w.seed, JSON.stringify(w.room)].join('/')
    if (this.activeRoom?.key !== key) this.activeRoom = { key, value: makeRoom(w) }
    return this.activeRoom.value
  }
  get room() {
    return immutable(this.roomFor(this.current))
  }
  get current() {
    return immutable(this.session.doc.domain)
  }
  get canUndo() {
    return this.session.canUndo
  }
  get canRedo() {
    return this.session.canRedo
  }
  get report() {
    return this.session.report
  }
  get pending() {
    return this.session.pending
  }
  snapshot() {
    return structuredClone(this.current)
  }
  start() {
    return this.session.start()
  }
  active(t: Ticket) {
    return this.session.active(t)
  }
  cancel() {
    this.session.cancel()
  }
  endGroup() {
    this.session.endGroup()
  }
  private validateOps(ops: PlaceCommand[]) {
    if (
      !Array.isArray(ops) ||
      ops.length > 32 ||
      !ops.length ||
      !ops.every((op) => command.safeParse(op).success)
    )
      throw Error('请提交 1 到 32 条有效的空间指令')
  }
  check(ops: PlaceCommand[]) {
    this.validateOps(ops)
    const world = immutable(this.session.runtime.apply(this.session.doc, ops).domain)
    return { world, facts: this.catalog.project(world) }
  }
  transact(ops: PlaceCommand[], title = '操作', options: Change = {}) {
    this.validateOps(ops)
    const before = this.current
    const ok = this.session.commit(ops as Patch, options.source ?? '操作', title, options)
    if (ok) this.track(before, ops)
    return ok
  }
  replace(spec: unknown, title = '切换空间', options: Change = {}) {
    if (
      (options.expect !== undefined && options.expect !== this.revision) ||
      (options.ticket && !this.active(options.ticket))
    )
      return false
    const start = options.start ?? performance.now()
    try {
      this.staged = assemble(spec)
      const ok = this.session.commit([['open']], options.source ?? '编辑器', title, {
        ...options,
        start,
        fresh: true,
      })
      if (ok) this.rebase()
      return ok
    } finally {
      this.staged = undefined
    }
  }
  /** Replace one configuration only. The previous arrangement and every other capability stay intact. */
  configure(
    entry: NonNullable<PlaceSpec['extensions']>[number],
    expect: number,
    title = '修改规则',
    options: Omit<Change, 'expect'> = {},
  ) {
    if (expect !== this.revision) return false
    const w = this.snapshot()
    w.extensions = [...(w.extensions ?? []).filter((x) => x.key !== entry.key), entry]
    return this.replace(w, title, { ...options, expect })
  }
  private history(dir: 'undo' | 'redo') {
    const ok = this.session.move(dir)
    if (ok) this.rebase()
    return ok
  }
  undo() {
    return this.history('undo')
  }
  redo() {
    return this.history('redo')
  }
}
