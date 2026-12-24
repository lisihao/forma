import { z } from 'zod'
import { openScript, type SceneScript } from './script'
import { Workspace } from './workspace'
import type { Review } from './space-contract'

export const stackPlanSchema = z.strictObject({
  kind: z.literal('stack'),
  site: z.enum(['vessel', 'yard', 'rail']),
  columns: z.number().int().min(2).max(5),
  tiers: z.number().int().min(1).max(3),
  cellLimitT: z.number().int().min(8).max(60),
  balanceT: z.number().int().min(0).max(20),
  order: z.boolean(),
  heavyBelow: z.boolean(),
})
export type StackPlan = z.infer<typeof stackPlanSchema>
export type Cargo = { id: string; name: string; massT: number; rank: number; color: string }
export type StackSpec = { name: string; plan: StackPlan; items: Cargo[]; slots: string[][] }
export type StackAssessment = {
  totals: [number, number]
  delta: number
  pending: string[]
  issues: { slot: number; code: 'mass' | 'rank' | 'heavy'; message: string }[]
  complete: boolean
}
const id = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,30}$/)
  .refine((s) => !Object.hasOwn(Object.prototype, s) && s !== 'prototype')
const specSchema = z.strictObject({
  name: z.string().trim().min(1).max(500),
  plan: stackPlanSchema,
  items: z
    .array(
      z.strictObject({
        id,
        name: z.string().trim().min(1).max(500),
        massT: z.number().int().min(1).max(60),
        rank: z.number().int().min(1).max(9),
        color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      }),
    )
    .min(1)
    .max(16),
  slots: z.array(z.array(id)),
})
export function parseStackSpec(input: unknown): StackSpec {
  const result = specSchema.safeParse(input)
  if (!result.success) throw Error('装载清单无效 · ' + result.error.issues[0].path.join('.'))
  const spec = result.data
  if (spec.slots.length !== 2 * spec.plan.columns) throw Error('货位数量与每排格数不符')
  const ids = new Set(spec.items.map((item) => item.id))
  if (ids.size !== spec.items.length) throw Error('货物编号重复')
  const placed = new Set<string>()
  for (const slot of spec.slots) {
    if (slot.length > spec.plan.tiers) throw Error('货位层数超出上限')
    for (const item of slot) {
      if (!ids.has(item)) throw Error('货位引用了不存在的货物')
      if (placed.has(item)) throw Error('货物不能重复放置')
      placed.add(item)
    }
  }
  return spec
}
export function checkStack(input: StackSpec): StackAssessment {
  const spec = parseStackSpec(input),
    byId = new Map(spec.items.map((item) => [item.id, item]))
  const totals: [number, number] = [0, 0]
  const issues: StackAssessment['issues'] = []
  spec.slots.forEach((slot, index) => {
    const cargo = slot.map((id) => byId.get(id)!)
    const mass = cargo.reduce((sum, item) => sum + item.massT, 0)
    totals[index < spec.plan.columns ? 0 : 1] += mass
    if (mass > spec.plan.cellLimitT) issues.push({ slot: index, code: 'mass', message: '该垛超过限重' })
    if (spec.plan.order && cargo.some((item, i) => i > 0 && cargo[i - 1].rank < item.rank))
      issues.push({ slot: index, code: 'rank', message: '早取货物被晚取货物压住' })
    if (spec.plan.heavyBelow && cargo.some((item, i) => i > 0 && cargo[i - 1].massT < item.massT))
      issues.push({ slot: index, code: 'heavy', message: '重物不能放在轻物上' })
  })
  const placed = new Set(spec.slots.flat()),
    pending = spec.items.filter((item) => !placed.has(item.id)).map((item) => item.id)
  const delta = Math.abs(totals[0] - totals[1])
  return {
    totals,
    delta,
    pending,
    issues,
    complete: !pending.length && !issues.length && delta <= spec.plan.balanceT,
  }
}
export function stackMove(input: StackSpec, id: string, dest: number): StackSpec {
  const spec = parseStackSpec(input)
  if (!spec.items.some((item) => item.id === id)) throw Error('货物不存在')
  if (!Number.isInteger(dest) || dest < -1 || dest >= spec.slots.length) throw Error('目标货位无效')
  const source = spec.slots.findIndex((slot) => slot.includes(id))
  if (source === dest) throw Error('货物已经在目标位置')
  if (source >= 0 && spec.slots[source].at(-1) !== id) throw Error('只能移动顶层货物')
  if (dest >= 0) {
    const slot = spec.slots[dest]
    if (slot.length >= spec.plan.tiers) throw Error('目标货位已满')
    const candidate = structuredClone(spec)
    if (source >= 0) candidate.slots[source].pop()
    candidate.slots[dest].push(id)
    const problem = checkStack(candidate).issues.find((issue) => issue.slot === dest)
    if (problem) throw Error('违反叠放规则 · ' + problem.message)
  }
  if (source >= 0) spec.slots[source].pop()
  if (dest >= 0) spec.slots[dest].push(id)
  return spec
}
export function compileStack(input: StackSpec): SceneScript {
  const spec = parseStackSpec(input)
  return {
    version: 1,
    definition: {
      space: spec.name,
      room: { w: 8, d: 8, clearance: 0, route: [], obstacles: [] },
      budgetFen: 0,
      uncertainty: 0,
      measurements: {
        cell: { unit: 'scalar', min: -1, max: 9, integer: true },
        tier: { unit: 'scalar', min: -1, max: 2, integer: true },
        massT: { unit: 'scalar', min: 1, max: 60, integer: true },
        rank: { unit: 'scalar', min: 1, max: 9, integer: true },
        colorCase: { unit: 'scalar', min: 0, max: 63, integer: true },
      },
      constants: {
        stackVersion: { unit: 'scalar', value: 1 },
        stackSite: { unit: 'scalar', value: ['vessel', 'yard', 'rail'].indexOf(spec.plan.site) },
        stackColumns: { unit: 'scalar', value: spec.plan.columns },
        stackTiers: { unit: 'scalar', value: spec.plan.tiers },
        stackCellLimitT: { unit: 'scalar', value: spec.plan.cellLimitT },
        stackBalanceT: { unit: 'scalar', value: spec.plan.balanceT },
        stackOrder: { unit: 'scalar', value: Number(spec.plan.order) },
        stackHeavyBelow: { unit: 'scalar', value: Number(spec.plan.heavyBelow) },
      },
      catalogue: spec.items.map((item) => {
        const cell = spec.slots.findIndex((slot) => slot.includes(item.id))
        return {
          key: item.id,
          name: item.name,
          fields: {
            cell,
            tier: cell < 0 ? -1 : spec.slots[cell].indexOf(item.id),
            massT: item.massT,
            rank: item.rank,
            colorCase: [...item.color.slice(1)].reduce(
              (bits, char, i) => (/[A-F]/.test(char) ? bits | (1 << i) : bits),
              0,
            ),
          },
          parts: [
            {
              role: 'module',
              x: 0,
              y: 0.2,
              z: 0,
              w: 0.6,
              h: 0.4,
              d: 0.6,
              color: parseInt(item.color.slice(1), 16),
            },
          ],
        }
      }),
    },
    changes: spec.items.map((item, index) => ({
      op: 'add' as const,
      key: item.id,
      pose: { x: 1 + (index % 4) * 2, z: 1 + Math.floor(index / 4) * 2, yaw: 0 },
    })),
  }
}
export class StackSession {
  private readonly base: StackSpec
  private readonly workspace: Workspace
  private readonly proposals = new WeakMap<object, Review>()
  constructor(input: unknown) {
    this.base = parseStackSpec(input)
    const initial = openScript(compileStack(this.base))
    this.workspace = new Workspace(initial.definition, initial.save())
  }
  get spec(): StackSpec {
    const result = structuredClone(this.base)
    result.slots = Array.from({ length: result.plan.columns * 2 }, () => [])
    const objects = this.workspace.state.layout.objects
    for (const [cell, slot] of result.slots.entries()) {
      objects
        .filter((o) => o.fields.cell === cell)
        .sort((a, b) => a.fields.tier - b.fields.tier)
        .forEach((o) => slot.push(o.key))
    }
    return result
  }
  get assessment() {
    return checkStack(this.spec)
  }
  get revision() {
    return this.workspace.revision
  }
  get canUndo() {
    return this.workspace.canUndo
  }
  get canRedo() {
    return this.workspace.canRedo
  }
  get script(): SceneScript {
    return compileStack(this.spec)
  }
  preview(id: string, dest: number): { after: StackSpec } {
    const after = stackMove(this.spec, id, dest)
    const object = this.workspace.state.layout.objects.find((o) => o.key === id)!
    const review = this.workspace.preview({
      op: 'set',
      id: object.id,
      fields: { cell: dest, tier: dest < 0 ? -1 : after.slots[dest].length - 1 },
    })
    const proposal = { after }
    this.proposals.set(proposal, review)
    return proposal
  }
  adopt(review: ReturnType<StackSession['preview']>): void {
    const proposal = this.proposals.get(review)
    if (!proposal) throw Error('提议无效或已失效，请重新预览')
    this.proposals.delete(review)
    this.workspace.adopt(proposal)
  }
  move(id: string, dest: number): void {
    this.adopt(this.preview(id, dest))
  }
  undo(): boolean {
    return this.workspace.undo()
  }
  redo(): boolean {
    return this.workspace.redo()
  }
}

// Recover only the canonical compiler format. This structural comparison also
// rejects extra properties and sparse arrays, including properties JSON omits.
function sameStructure(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b) || Object.getOwnPropertySymbols(a).length)
    return false
  const left = Object.getOwnPropertyNames(a).sort(),
    right = Object.getOwnPropertyNames(b).sort()
  if (left.length !== right.length || left.some((key, i) => key !== right[i])) return false
  if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) return false
  return left.every((key) =>
    sameStructure((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  )
}
const stackScriptData = z.object({
  definition: z.object({
    space: z.string(),
    constants: z.object({
      stackVersion: z.object({ value: z.literal(1) }),
      stackSite: z.object({ value: z.number().int().min(0).max(2) }),
      stackColumns: z.object({ value: z.number().int().min(2).max(5) }),
      stackTiers: z.object({ value: z.number().int().min(1).max(3) }),
      stackCellLimitT: z.object({ value: z.number().int().min(8).max(60) }),
      stackBalanceT: z.object({ value: z.number().int().min(0).max(20) }),
      stackOrder: z.object({ value: z.union([z.literal(0), z.literal(1)]) }),
      stackHeavyBelow: z.object({ value: z.union([z.literal(0), z.literal(1)]) }),
    }),
    catalogue: z
      .array(
        z.object({
          key: id,
          name: z.string(),
          fields: z.object({
            cell: z.number().int().min(-1).max(9),
            tier: z.number().int().min(-1).max(2),
            massT: z.number().int().min(1).max(60),
            rank: z.number().int().min(1).max(9),
            colorCase: z.number().int().min(0).max(63),
          }),
          parts: z.tuple([z.object({ color: z.number().int().min(0).max(0xffffff) })]),
        }),
      )
      .min(1)
      .max(16),
  }),
})
export function openStackScript(input: unknown): StackSession {
  const parsed = stackScriptData.safeParse(input)
  if (!parsed.success) throw Error('分层场景脚本无效 · ' + parsed.error.issues[0].path.join('.'))
  const { space, constants: c, catalogue } = parsed.data.definition
  const sites = ['vessel', 'yard', 'rail'] as const
  const plan: StackPlan = {
    kind: 'stack',
    site: sites[c.stackSite.value],
    columns: c.stackColumns.value,
    tiers: c.stackTiers.value,
    cellLimitT: c.stackCellLimitT.value,
    balanceT: c.stackBalanceT.value,
    order: c.stackOrder.value === 1,
    heavyBelow: c.stackHeavyBelow.value === 1,
  }
  const slots: Array<Array<{ id: string; tier: number }>> = Array.from(
    { length: 2 * plan.columns },
    () => [],
  )
  const items = catalogue.map((item) => {
    const { cell, tier, massT, rank, colorCase } = item.fields
    if (cell === -1 ? tier !== -1 : cell >= slots.length || tier < 0 || tier >= plan.tiers)
      throw Error('分层场景货位或层数无效')
    if (cell >= 0) slots[cell].push({ id: item.key, tier })
    const digits = item.parts[0].color.toString(16).padStart(6, '0')
    const color =
      '#' + [...digits].map((char, i) => (colorCase & (1 << i) ? char.toUpperCase() : char)).join('')
    return { id: item.key, name: item.name, massT, rank, color }
  })
  const placement = slots.map((slot) => {
    slot.sort((a, b) => a.tier - b.tier)
    if (slot.some((entry, i) => entry.tier !== i)) throw Error('分层场景存在重复层或空层')
    return slot.map((entry) => entry.id)
  })
  const spec = parseStackSpec({ name: space, plan, items, slots: placement })
  const canonical = compileStack(spec)
  if (!sameStructure(input, canonical)) throw Error('分层场景脚本不是规范格式')
  openScript(input)
  return new StackSession(spec)
}
