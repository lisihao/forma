import { z } from 'zod'
import { reconcileTargets, trackTargetInstances } from '../world-capabilities/targets'
import { afterRoomPreview } from '../world-capabilities/pending-edge'
import { assetUri, restoreModels, separateModels } from '../assets-hub/uri'
import { restoreAssemblyConfigs } from './assembly-archive'
import { parseWorldIR, worldIRSchema, type WorldIR } from '../world-ir/ir'
import { planPhysics } from './mechanics'
import type { PhysicsCommand } from '../physics/types'
import { planTransfer } from './interaction'
import { compileExpression } from '../engine/expression'
import { environmentCondition } from '../spatial/environment'
import { plugins } from '../plugins/catalog'
import { StudioSession, type Turn } from './studio-core'
import {
  desk,
  skin,
  widgetConfig,
  widgetRule,
  habitatProject,
  parseHabitat,
  readHabitat,
  type HabitatSpec,
  type WorldSkinId,
} from './habitat'
import { measureRule } from './measure-rule'
import { draftEnvironmentRule } from './environment-law'
import { parseLedgerTable } from './habitat-table'
import { assertPlainData } from '../modeling/plain-data'

export function previewHabitat(session: StudioSession, turn: Turn, input: unknown) {
  try {
    if (!session.awaiting(turn)) throw Error('这次编辑已过期')
    const spec = parseHabitat(input)
    const before = readHabitat(session.current)
    reconcileTargets(before.spec, spec)
    if (
      before.environment.blockNewTasks &&
      spec.tasks.some((t) => !before.tasks.some((b) => b.id === t.id))
    )
      throw Error('当前规则禁止新增待办，请先完成任务或撤销规则')
    const approval = session.preview(turn, habitatProject(spec))
    afterRoomPreview(session, before.spec, input)
    return approval
  } catch (e) {
    session.cancel(turn)
    throw e
  }
}
export function editHabitat(
  session: StudioSession,
  edit: (draft: HabitatSpec) => void,
  group?: string,
) {
  if (session.status !== 'idle') throw Error('请先结束当前预览')
  const { spec: next, facts } = readHabitat(session.current)
  const observeReplacements = trackTargetInstances(next)
  edit(next)
  observeReplacements?.()
  if (next.portals.some((p) => !next.ledger.some((r) => r.id === p.ledgerId))) next.portals = []
  let review = previewHabitat(session, session.begin(), next)
  // Evaluate only rising edges while this edit is still a detached preview.
  // Undo, reopening and rendering never emit business actions.
  try {
    for (const actor of next.ecs ?? []) {
      if (!actor.transfer?.when) continue
      const test = environmentCondition(actor.transfer.when)
      if (test.evaluate(facts) || !test.evaluate(readHabitat(session.shown).facts)) continue
      const plan = planTransfer(next.ecs!, actor.id)
      if (!plan) continue
      next.ecs = plan.settled
      review = session.amend(review, habitatProject(next))
      session.adopt(review, false, group)
      return plan.animation
    }
    session.adopt(review, false, group)
  } catch (error) {
    session.cancel()
    throw error
  }
}

export function triggerPhysics(session: StudioSession, command: PhysicsCommand, provider?: string) {
  let motion: ReturnType<typeof planPhysics>['motion']
  editHabitat(session, (spec) => {
    const plan = planPhysics(spec, command, provider)
    spec.physicsState = plan.settled
    motion = plan.motion
  })
  return motion!
}

export function triggerTransfer(session: StudioSession, id: string, project?: string) {
  if (session.status !== 'idle') throw Error('请先结束当前预览')
  const { spec, projects } = readHabitat(session.current)
  if (id === spec.board?.source) {
    const next = projects?.find((p) => (project ? p.id === project : p.next))?.next
    if (next) return changeTask(session, next.id, true)
    return
  }
  if (!spec.ecs?.some((row) => row.id === id && row.transfer)) throw Error('未知的交互物件')
  const plan = planTransfer(spec.ecs, id)
  if (!plan) return
  spec.ecs = plan.settled
  // Ordinary pours remain one serving round. A destination observed by a law
  // or another widget needs its own undo point, including its previous level.
  const target = plan.animation.find((row) => row.id === id)!.motion!.target
  const level = target.replace('/', '_') + '_level'
  const watched =
    spec.envBindings.some((b) =>
      [b.when, b.value].some((expr) => compileExpression(expr).names.includes(level)),
    ) || spec.widgets?.some((w) => widgetRule(w, spec.widgets)?.metric === level)
  const review = previewHabitat(session, session.begin(), spec)
  session.adopt(review, false, watched ? undefined : 'transfer/' + id)
  return plan.animation
}
/** Scope an editor to its own first instance. Existing IDs, titles and rule
 * references survive replacement. Invalid changes fail before adoption. */
export function editWidget(session: StudioSession, type: string, config: unknown) {
  if (!plugins.widgets.get(type)?.editor) throw Error('控件编辑器不可用')
  assertPlainData(config)
  const next = z.json().parse(config)
  editHabitat(session, (spec) => {
    const widgets = (spec.widgets ??= [])
    const index = widgets.findIndex((w) => w.type === type)
    // Editing the original must not replace resources on its other instances.
    const owner = widgets[index]
    if (owner) {
      const keepers = new Map<string, string>()
      for (const instance of widgets) {
        if (instance.shared?.from !== owner.id) continue
        const { field } = instance.shared
        const keeper = keepers.get(field)
        if (keeper) instance.shared.from = keeper
        else {
          instance.config = z.json().parse(widgetConfig(instance, widgets))
          delete instance.shared
          keepers.set(field, instance.id)
        }
      }
      delete owner.shared
      delete owner.asset
    }
    if (next === null) {
      if (index < 0) throw Error('桌上没有这件物品')
      const [removed] = widgets.splice(index, 1)
      if (spec.ecs) {
        spec.ecs = spec.ecs.filter((row) => row.id.split('/')[0] !== removed.id)
        if (!spec.ecs.length) delete spec.ecs
      }
      if (!widgets.length) delete spec.widgets
    } else if (index >= 0) widgets[index].config = next
    else {
      const stem = type.replaceAll('-', '_').slice(0, 14)
      let id = stem
      for (let i = 2; widgets.some((w) => w.id === id); i++) id = stem + i
      widgets.push({ type, id, config: next })
    }
  })
}
export function dispatchWidget(session: StudioSession, id: string, action: string, now = Date.now()) {
  if (!Number.isSafeInteger(now) || now < 0) throw Error('无效的控件时间')
  editHabitat(session, (spec) => {
    const w = spec.widgets?.find((item) => item.id === id)
    if (!w) throw Error('控件不存在')
    w.config = plugins.widgets.invoke(
      w.type,
      (def) => {
        if (!def.actions || !Object.hasOwn(def.actions, action)) throw Error('未知控件操作')
        const config = widgetConfig(w, spec.widgets)
        const next = def.actions[action](structuredClone(config), now)
        assertPlainData(next)
        const saved = z.json().parse(next)
        if (w.shared) {
          const { field } = w.shared
          if (
            saved &&
            typeof saved === 'object' &&
            !Array.isArray(saved) &&
            config &&
            typeof config === 'object' &&
            field in config &&
            Reflect.get(config, field) === saved[field]
          )
            delete saved[field]
          else delete w.shared
        }
        return saved
      },
      'action',
    )
  })
}
export function replaceLedger(session: StudioSession, source: string) {
  const rows = parseLedgerTable(source)
  editHabitat(session, (s) => {
    s.ledger = rows
    s.portals = []
  })
}
export function includeEntry(session: StudioSession, id: string, include: boolean) {
  const { ledger, spec } = readHabitat(session.current)
  const row = ledger.find((r) => r.id === id)
  if (!row) throw Error('没有该账目')
  if (spec.ecs?.some((r) => r.transfer?.when))
    return editHabitat(session, (s) => {
      s.ledger.find((r) => r.id === id)!.included = include
    })
  session.apply({ op: 'basket', id: row.instance, include })
}
export function changeTask(session: StudioSession, id: string, change: boolean | [number, number]) {
  const { tasks, spec, projects } = readHabitat(session.current)
  const task = tasks.find((t) => t.id === id)
  if (!task) throw Error('没有该待办')
  if (typeof change === 'boolean' && spec.board && projects) {
    if (change === task.done) return
    const cup = projects.find((p) => p.id === task.project)!
    // Only the picture needs a transfer. The Workspace commits the exact
    // fraction from all tasks, including when a change is undone mid-pour.
    let animation
    if (change) {
      const source = spec.board.source
      const rows = spec.ecs!
      const target = rows.find((r) => r.id === cup.id)!.container!
      const level = target.capacity * ((cup.completed + 1) / cup.items.length)
      animation = planTransfer(rows, source, { target: cup.id, level })?.animation
    }
    editHabitat(session, (s) => {
      s.tasks.find((t) => t.id === id)!.done = change
    })
    return animation
  }
  if (typeof change === 'boolean' && spec.ecs?.some((r) => r.transfer?.when))
    return editHabitat(session, (s) => {
      s.tasks.find((t) => t.id === id)!.done = change
    })
  if (typeof change === 'boolean')
    session.apply({ op: 'set', id: task.instance, fields: { done: Number(change) } })
  else {
    const [x, z] = change
    if (!Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > 1.43 || Math.abs(z) > 0.59)
      throw Error('请放在桌面内')
    session.apply({ op: 'move', id: task.instance, pose: { x: desk.x + x, z: desk.z + z, yaw: 0 } })
  }
}

export function previewLaw(session: StudioSession, turn: Turn, prompt: string, raw?: unknown) {
  try {
    if (!session.awaiting(turn)) throw Error('模型回执已过期')
    const spec = readHabitat(session.current).spec
    const draft = draftEnvironmentRule(measureRule(prompt, spec.meta.measure), raw)
    const ids = new Set(draft.bindings.map((b) => b.id))
    spec.envBindings = [...spec.envBindings.filter((b) => !ids.has(b.id)), ...draft.bindings]
    const approval = previewHabitat(session, turn, spec)
    return { ...draft, approval }
  } catch (e) {
    session.cancel(turn)
    throw e
  }
}

/** A fork owns two detached Studio sessions. Adoption revalidates the exact base
 * and replays one archive into Studio's existing preview/undo boundary. */
export class FutureBranchController {
  private origin: StudioSession
  private revision: number
  private phase: 'open' | 'closed' = 'open'
  readonly branches: readonly { title: string; session: StudioSession }[]
  constructor(origin: StudioSession) {
    this.origin = origin
    this.revision = origin.revision
    const { spec, focus, tasks, projects } = readHabitat(origin.current)
    if (projects) {
      const plan = origin.fork()
      const risks = projects.flatMap((p) => p.atRisk)
      const next = risks.length ? risks : tasks.filter((t) => !t.done).slice(0, 1)
      if (next.length)
        editHabitat(plan, (draft) => {
          for (const task of draft.tasks) if (next.some((n) => n.id === task.id)) task.done = true
        })
      this.branches = Object.freeze([
        { title: '当前排期', session: origin.fork() },
        { title: '调配资源', session: plan },
      ])
      return
    }
    const book = tasks[0]
    const choices = spec.portals.length
      ? spec.portals
      : [true, false].map((included) => ({
          title: focus
            ? (included ? '计入' : '移出') + focus.name
            : book
              ? (included ? '待办' : '完成') + book.name
              : '自定义方案',
          ledgerId: focus?.id,
          included,
        }))
    this.branches = choices.map((choice) => {
      const session = origin.fork()
      if (choice.ledgerId) includeEntry(session, choice.ledgerId, choice.included)
      else if (book && book.done === choice.included) changeTask(session, book.id, !choice.included)
      return Object.freeze({ session, title: choice.title })
    })
    Object.freeze(this.branches)
  }
  inspect() {
    return this.branches.map(({ title, session }) => {
      const { facts, environment } = readHabitat(session.current)
      return { title, ...facts, weather: environment.weather, fruitCount: environment.fruitCount }
    })
  }
  close() {
    this.phase = 'closed'
  }
  private checkedBranch(index: number) {
    const branch = index === 0 || index === 1 ? this.branches[index] : undefined
    if (
      !branch ||
      this.phase !== 'open' ||
      branch.session.status !== 'idle' ||
      this.origin.status !== 'idle' ||
      this.origin.revision !== this.revision
    )
      throw Error('分叉点已变或未来已关闭，请重新对比')
    return branch.session
  }
  /** Copy one object's live state into the other branch as a single undo step.
   * Resolve by stable key, not instance order. Task coordinates in HabitatView
   * are rounded for display, so take the exact pose from the workspace. */
  transfer(from: number, key: string): boolean {
    const source = this.checkedBranch(from)
    const target = this.checkedBranch(1 - from)
    if (typeof key !== 'string' || !/^(entry|task)\/[a-z][a-z0-9_]{0,23}$/.test(key))
      throw Error('无效的跨门条目')
    const [kind, id] = key.split('/')
    const read = (session: StudioSession) => {
      const view = readHabitat(session.current)
      const value =
        kind === 'entry'
          ? view.ledger.find((x) => x.id === id)?.included
          : view.tasks.find((x) => x.id === id)?.done
      const obj = session.current.state.layout.objects.find((x) => x.key === key)
      if (value === undefined || !obj) throw Error('未来中缺少该条目')
      return { value, instance: obj.id, pose: obj.pose }
    }
    const item = read(source),
      before = read(target)
    const samePose = ({ pose }: typeof item) =>
      kind === 'entry' ||
      (item.pose.x === pose.x && item.pose.z === pose.z && item.pose.yaw === pose.yaw)
    if (item.value === before.value && samePose(before)) return false

    // Validate the whole edit before publishing either the flag or the pose.
    const draft = target.fork()
    if (item.value !== before.value) {
      if (kind === 'entry') includeEntry(draft, id, item.value)
      else changeTask(draft, id, item.value)
    }
    if (!samePose(before)) draft.apply({ op: 'move', id: before.instance, pose: { ...item.pose } })
    const after = read(draft)
    if (after.value !== item.value || !samePose(after)) throw Error('无法同步该条目')
    const archive = draft.save()
    target.adopt(target.load(target.begin(), archive))
    return true
  }
  commit(index: number) {
    const archive = this.checkedBranch(index).save()
    const approval = this.origin.load(this.origin.begin(), archive)
    this.origin.adopt(approval)
    this.close()
  }
}
const envelope = z.strictObject({
  format: z.literal('forma.habitat/1'),
  models: z.record(assetUri, z.string().startsWith('v1.').max(1_500_000)).optional(),
  worldIR: worldIRSchema.optional(),
  app: z.unknown(),
  skin,
})
export function saveHabitat(
  session: StudioSession,
  world: WorldSkinId,
  options: { worldIR?: WorldIR; stripBusiness?: boolean } = {},
) {
  const id = skin.parse(world)
  if (session.status !== 'idle') throw Error('请先采纳或取消草案')
  const { spec } = readHabitat(session.current)
  const worldIR = options.worldIR && parseWorldIR(options.worldIR)
  if (options.stripBusiness) {
    // Compile a new archive. The old script, operation log and ledger-linked
    // portals can identify individual rows even if the table itself is empty.
    delete spec.capabilityState
    spec.ledger = []
    spec.tasks = []
    spec.portals = []
    session = new StudioSession(habitatProject(spec))
    if (worldIR) {
      worldIR.domain.ledger = []
      worldIR.domain.tasks = []
      if (worldIR.domain.board)
        for (const obj of worldIR.objects)
          if (obj.ecs?.container && worldIR.domain.board.cups.includes(obj.id))
            obj.ecs.container.level = 0
    }
  }
  const app = session.save()
  const models = separateModels(app.project.kind === 'script' && app.project.plan.habitat)
  return {
    format: 'forma.habitat/1' as const,
    app,
    skin: id,
    ...(worldIR ? { worldIR } : {}),
    ...(Object.keys(models).length ? { models } : {}),
  }
}
export function openHabitat(input: unknown) {
  assertPlainData(input)
  if (input && typeof input === 'object' && 'format' in input) {
    const { app, skin, models, worldIR } = envelope.parse(structuredClone(input))
    if (models) {
      const archived = z
        .object({ project: z.object({ plan: z.object({ habitat: z.unknown() }) }) })
        .parse(app)
      restoreModels(archived.project.plan.habitat, models)
    }
    restoreAssemblyConfigs(app, worldIR)
    const session = StudioSession.reopen(app)
    const { spec } = readHabitat(session.current)
    if (worldIR && (worldIR.world.id ?? 'forma-world') !== spec.meta.id)
      throw Error('源蓝图与当前世界的标识不匹配')
    return { session, skin, worldIR }
  }
  const spec = parseHabitat(input)
  return { session: new StudioSession(habitatProject(spec)), skin: spec.meta.skin, worldIR: undefined }
}
