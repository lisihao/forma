import { assess, type Rect, type Room } from './floor'
import { assessShape, findPlace, worldParts, type Pose, type Shape } from './footprint'
import { verifyPlacement } from './placement'
import { partRect, settlePart, worldPiece, localPiece, type Body } from './soft-parts'
import { isCushion, type Piece, type Assembly } from './upholstery'
import {
  checkFields,
  type Article,
  type Binding,
  type Definition,
  type Instance,
  type Layout,
  type World,
} from './space-contract'
import type { Actor } from './interior'

export const movable = (p: Piece) => isCushion(p) || p.role === 'module'
const origin = { x: 0, z: 0, yaw: 0 }
export type Projected = {
  id: string
  item: Article
  object: Instance
  actor: Actor
  shape: Shape
  room: Room
  margin: number
  fits: boolean
  blocked: boolean
  inside: boolean
  overlap: boolean
  loose: boolean
}
export type Projection = {
  rows: Projected[]
  room: Room
  clear: boolean
  focus?: Projected
  totalFen: number
}
type Drop = {
  id: string
  index: number
  x: number
  z: number
  yaw: number
  flat: boolean | 'auto'
  host?: string | null
}
export class LayoutKernel {
  readonly definition: Definition
  private catalogue: Map<string, Article>
  constructor(def: Definition) {
    this.definition = def
    this.catalogue = new Map(def.catalogue.map((row) => [row.key, row]))
  }
  item(key: string) {
    const article = this.catalogue.get(key)
    if (!article) throw Error('当前来源中没有这个物件')
    return article
  }
  model(key: string) {
    const model = this.item(key).model
    if (!model) throw Error('缺少可靠尺寸，无法试摆')
    return model
  }
  get(l: Layout, id: string) {
    const ob = l.objects.find((o) => o.id === id)
    if (!ob) throw Error('操作引用的物件已不在场景中')
    return ob
  }
  room(w: World): Room {
    return { ...this.definition.room, clearance: w.clearance }
  }
  /** Bindings always refer to a root object, never another binding. An origin
   * part keeps its index and author even while attached to a different body. */
  piece(l: Layout, b: Binding): Piece {
    const owner = this.get(l, b.id)
    const piece = this.model(owner.key).pieces[b.index]
    if (!piece || !movable(piece)) throw Error('这个部件不能独立移动')
    const { x, y, z, yaw, tilt, roll } = b
    const local = { ...piece, x, y, z, yaw, tilt, roll, ground: b.host === null }
    return b.host === null ? local : worldPiece(local, this.get(l, b.host).pose)
  }
  settle(layout: Layout, change: Drop): Binding {
    const slot = (id: string) => layout.objects.indexOf(this.get(layout, id))
    const bodies: Body[] = layout.objects.map((o, id) => {
      const pieces = this.model(o.key).pieces.slice()
      for (const part of layout.parts)
        if (part.id === o.id && part.index < pieces.length)
          pieces[part.index] = { ...pieces[part.index], y: -1 }
      return { id, pose: o.pose, pieces }
    })
    const item = slot(change.id)
    const result = settlePart({
      room: this.definition.room,
      bodies,
      ref: { item, index: change.index },
      target: change,
      yaw: change.yaw,
      flat: change.flat,
      host: change.host === undefined ? undefined : change.host === null ? -1 : slot(change.host),
    })
    const host = layout.objects[result.host]?.id ?? null
    if (change.host !== undefined && change.host !== host) throw Error('指定的承托面不在落点下方')
    return { ...result, id: change.id, index: change.index, host }
  }
  /** Re-seat dependents after their original support is moved. Only fixed
   * surfaces and original unmoved pads are eligible. No floating stacks. */
  resettle(l: Layout) {
    for (let i = 0; i < l.parts.length; i++) {
      const b = l.parts[i],
        p = this.piece(l, b)
      if (!b.host) continue
      const next = this.settle(l, {
        id: b.id,
        index: b.index,
        x: p.x,
        z: p.z,
        yaw: p.yaw,
        flat: Math.abs(b.tilt - Math.PI / 2) < 0.0001,
        host: b.host,
      })
      if (Math.abs(next.x - b.x) > 0.00001 || Math.abs(next.z - b.z) > 0.00001)
        throw Error('承托物移到墙边后，部件会越界')
      b.y = next.y
    }
  }
  validateLayout(l: Layout, checkSupport = true) {
    if (
      new Set(l.objects.map((o) => o.id)).size !== l.objects.length ||
      new Set(l.parts.map((b) => b.id + '/' + b.index)).size !== l.parts.length
    )
      throw Error('布局内的实例或部件标识重复')
    if (l.focus !== null) this.get(l, l.focus)
    if ((l.focus === null) !== (l.objects.length === 0)) throw Error('布局选择与实例不匹配')
    let lights = 0,
      size = 0,
      parts = 0
    for (const o of l.objects) {
      const model = this.model(o.key)
      const light = this.item(o.key).appearance?.light
      if (light && (++lights > 3 || !Object.hasOwn(o.fields, light.field)))
        throw Error('场景最多支持三盏灯，且每盏灯须绑定有效读数')
      size += model.pieces.length
      parts += model.shape.parts?.length ?? 1
      checkFields(this.definition, o.fields)
      const locked = this.item(o.key).fixedYaw
      if (locked !== undefined && Math.abs(o.pose.yaw - locked) > 1e-8)
        throw Error('物件的朝向已锁定 · ' + o.key)
      const fixed = this.item(o.key).fixedPose
      if (
        fixed &&
        (Math.abs(o.pose.x - fixed.x) > 1e-8 ||
          Math.abs(o.pose.z - fixed.z) > 1e-8 ||
          Math.abs(o.pose.yaw - fixed.yaw) > 1e-8)
      )
        throw Error('物件已固定，不能移动或旋转 · ' + o.key)
      if (fixed && l.parts.some((part) => part.id === o.id))
        throw Error('物件已固定，不能拆装部件 · ' + o.key)
    }
    if (this.definition.movement?.allowParts === false && l.parts.length)
      throw Error('此房间不允许拆装部件')
    if (size > 220 || parts + l.parts.length + this.definition.room.obstacles.length > 252)
      throw Error('场景几何超出渲染或几何预算')
    for (const b of l.parts) {
      const p = this.piece(l, b)
      if (checkSupport) {
        const sync = this.settle(l, {
          id: b.id,
          index: b.index,
          x: p.x,
          z: p.z,
          yaw: p.yaw,
          flat: Math.abs(b.tilt - Math.PI / 2) < 0.0001,
          host: b.host,
        })
        if (
          (['x', 'y', 'z', 'yaw', 'tilt', 'roll'] as const).some(
            (k) => Math.abs(b[k] - sync[k]) > 0.00001,
          )
        )
          throw Error('部件已失去承托，请重新摆放')
      }
    }
  }
  physical(l: Layout) {
    const ground: Rect[] = []
    const entries = l.objects.map((o) => {
      const model = this.model(o.key)
      const shape: Shape = {
        w: model.shape.w,
        d: model.shape.d,
        parts: worldParts(model.shape, origin),
      }
      for (const b of l.parts) {
        if (b.host === o.id) shape.parts!.push(partRect(localPiece(this.piece(l, b), o.pose)))
      }
      return { object: o, model, shape, rects: worldParts(shape, o.pose) }
    })
    for (const b of l.parts) if (!b.host) ground.push(partRect(this.piece(l, b)))
    return { entries, ground }
  }
  environment(room: Room, l: Layout, exclude: string[] = []) {
    const { entries, ground } = this.physical(l)
    return {
      ...room,
      obstacles: [
        ...room.obstacles,
        ...ground,
        ...entries.filter((e) => !exclude.includes(e.object.id)).flatMap((e) => e.rects),
      ],
    }
  }
  trial(room: Room, key: string, prefer: Pose) {
    const model = this.item(key).model
    if (!model) return undefined
    const shape = model.shape
    const margin = this.definition.uncertainty
    const fixedYaw = this.item(key).fixedYaw
    const candidate = findPlace({ ...room, clearance: room.clearance + 2 * margin }, shape, {
      ...prefer,
      yaw: fixedYaw ?? prefer.yaw,
    })
    if (fixedYaw !== undefined && candidate && Math.abs(candidate.yaw - fixedYaw) > 1e-8) return
    if (candidate && verifyPlacement(room, shape, candidate, { extra: 0, error: margin }).ok)
      return candidate
    return undefined
  }
  project(w: World): Projection {
    const l = w.layout,
      room = this.room(w),
      { entries, ground } = this.physical(l)
    const uncertainty = this.definition.uncertainty
    const groundWarnings = ground.map((r, i) => {
      const result = assess(
        {
          ...room,
          obstacles: [
            ...room.obstacles,
            ...entries.flatMap((e) => e.rects),
            ...ground.filter((_, k) => k !== i),
          ],
        },
        r,
      )
      return { ...result, warn: !result.fits || result.gap < room.clearance / 2 + uncertainty - 1e-9 }
    })
    const audit = entries.map(({ object, shape }, i) => {
      const env = {
        ...room,
        obstacles: [
          ...room.obstacles,
          ...ground,
          ...entries.filter((_, k) => k !== i).flatMap((e) => e.rects),
        ],
      }
      const actual = assessShape(env, shape, object.pose)
      const margin = actual.gap - room.clearance / 2 - uncertainty
      const blocked = margin < -1e-9
      return {
        ...actual,
        blocked,
        margin,
        room: env,
        fits: actual.inside && !actual.overlap && !blocked,
      }
    })
    const onFloor = l.parts.filter((b) => !b.host)
    const rows = entries.map(({ object, model, shape }, i): Projected => {
      const check = audit[i]
      const visible: Assembly = { ...model, pieces: model.pieces.slice() }
      let loose = false
      for (const b of l.parts)
        if (b.id === object.id) {
          const p = this.piece(l, b)
          const alert = b.host
            ? !audit[l.objects.findIndex((o) => o.id === b.host)].fits
            : groundWarnings[onFloor.indexOf(b)].warn
          loose ||= !b.host && alert
          visible.pieces[b.index] = { ...localPiece(p, object.pose), alert }
        }
      return {
        id: object.id,
        item: this.item(object.key),
        object,
        shape,
        ...check,
        loose,
        actor: { owner: i + 1, pose: object.pose, model: visible, alert: !check.fits },
      }
    })
    const totalFen = w.basket.reduce((sum, line) => {
      const price = this.item(line.key).priceFen
      if (price === undefined) throw Error('清单价格或币种未知')
      return sum + price
    }, 0)
    return {
      room,
      rows,
      clear: rows.every((e) => e.fits && !e.loose),
      focus: rows.find((row) => row.id === l.focus),
      totalFen,
    }
  }
  facts(w: World, subject?: string) {
    const view = this.project(w)
    const focus = subject ? view.rows.find((e) => e.id === subject) : view.focus
    const vars: Record<string, number> = {
      clear: Number(view.clear),
      budget: w.budgetFen / 100,
      total: view.totalFen / 100,
      count: w.basket.length,
      items: view.rows.length,
    }
    if (focus) {
      const { item, object, shape, margin } = focus
      Object.assign(vars, object.fields, {
        width: shape.w * 100,
        depth: shape.d * 100,
        x: object.pose.x * 100,
        z: object.pose.z * 100,
      })
      if (item.priceFen !== undefined) vars.price = item.priceFen / 100
      if (Number.isFinite(margin)) vars.margin = margin * 100
    }
    for (const [name, c] of Object.entries(this.definition.constants ?? {})) vars[name] = c.value
    for (const [name, s] of Object.entries(this.definition.states ?? {}))
      vars[name] = w.states?.[name] ?? s.value
    for (const [name, ref] of Object.entries(this.definition.references ?? {})) {
      const rows = view.rows.filter((row) => row.item.key === ref.key)
      // Reference resolution must not depend on insertion order. Leave the
      // variable undefined when missing or ambiguous; only actual readers fail.
      if (rows.length !== 1) continue
      const { object, shape, margin, item } = rows[0]
      const values: Record<string, number | undefined> = {
        ...object.fields,
        x: object.pose.x * 100,
        z: object.pose.z * 100,
        width: shape.w * 100,
        depth: shape.d * 100,
        margin: Number.isFinite(margin) ? margin * 100 : undefined,
        price: item.priceFen === undefined ? undefined : item.priceFen / 100,
      }
      const value = values[ref.field]
      if (value !== undefined) vars[name] = value
    }
    return vars
  }
}
