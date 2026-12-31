import { authoring } from './authoring-port'
import { assertPlainData } from '../modeling/plain-data'
import { SpatialApplication, type Archive, type ProjectAction } from './application-core'
import type { checkFormulaExamples } from '../modeling/formula-examples'
import type { PendingConfirmation } from './model-first'
import type { ExperimentOracle } from '../modeling/experiment-plan'
export type ApplicationView = Pick<
  SpatialApplication,
  | 'project'
  | 'state'
  | 'view'
  | 'definition'
  | 'result'
  | 'reading'
  | 'assessment'
  | 'outputs'
  | 'revision'
  | 'script'
  | 'characters'
>
export type Turn = Readonly<{ revision: number; signal: AbortSignal }>
export type Approval = Readonly<{
  revision: number
  title: string
  pending: readonly PendingConfirmation[]
}>
type Stage =
  | { status: 'idle' }
  | { status: 'awaiting'; turn: Turn; abort: AbortController }
  | { status: 'preview'; app: SpatialApplication; approval: Approval; sameTimeline: boolean }
type Timeline = { offset: number; events: number[] }
type History = { archive: Archive; timeline: Timeline; cursor: number; group?: string }
const newTimeline = (): Timeline => ({ offset: 0, events: [] })
const cursor = (timeline: Timeline) => timeline.offset + timeline.events.length
const size = (a: Archive) => JSON.stringify(a).length
/** The session is the only writer. Parsing a draft never changes the published
 * world. A turn cannot outlive cancellation, a different request, or undo. */
export class StudioSession {
  private world: SpatialApplication
  private stage: Stage = { status: 'idle' }
  private epoch = 0
  private viewingOnly = false
  /** Irreversible within this session; browsing must not become authoring. */
  lockForViewing() {
    this.close()
    this.viewingOnly = true
  }
  get readOnly() {
    return this.viewingOnly
  }
  private requireEditing() {
    if (this.viewingOnly) throw Error('客户查看版不支持编辑或导出作者版')
  }
  private timeline: Timeline = newTimeline()
  private prior: History[] = []
  private next: History[] = []
  constructor(initial: unknown) {
    this.world = new SpatialApplication(initial)
  }
  static reopen(input: unknown) {
    const world = SpatialApplication.open(input)
    const session = new StudioSession(world.project)
    session.world = world
    return session
  }
  get revision() {
    return this.epoch
  }
  /** Opaque identity for a single world's elapsed time, including undo and redo. */
  get clockIdentity(): object {
    return this.timeline
  }
  get status() {
    return this.stage.status
  }
  get current(): ApplicationView {
    return this.world
  }
  get shown(): ApplicationView {
    return this.stage.status === 'preview' ? this.stage.app : this.world
  }
  get canUndo() {
    return !this.viewingOnly && this.prior.length > 0
  }
  get canRedo() {
    return !this.viewingOnly && this.next.length > 0
  }
  get approval() {
    return this.stage.status === 'preview' ? this.stage.approval : undefined
  }
  save() {
    return this.world.save()
  }
  workspaceSnapshot() {
    return this.world.workspaceSnapshot()
  }
  fork() {
    if (this.status !== 'idle') throw Error('请先完成或取消预览')
    const session = new StudioSession(this.world.project)
    session.world = this.world.fork()
    if (this.viewingOnly) session.lockForViewing()
    return session
  }
  previewValue(id: string, key: string, value: number): ApplicationView {
    if (this.status !== 'idle') throw Error('请先完成或取消其他预览')
    return this.world.previewValue(id, key, value)
  }
  private close() {
    const old = this.stage
    this.stage = { status: 'idle' }
    if (old.status === 'awaiting') old.abort.abort()
  }
  cancel(turn?: Turn) {
    if (turn && !this.awaiting(turn)) return false
    this.close()
    return true
  }
  begin(): Turn {
    this.requireEditing()
    this.close()
    const abort = new AbortController()
    const turn = Object.freeze({ revision: this.epoch, signal: abort.signal })
    this.stage = { status: 'awaiting', abort, turn }
    return turn
  }
  awaiting(turn: Turn) {
    return this.stage.status === 'awaiting' && this.stage.turn === turn && turn.revision === this.epoch
  }
  private prepare(
    t: Turn,
    build: () => SpatialApplication,
    pending: readonly PendingConfirmation[] = [],
    sameTimeline = false,
  ) {
    if (!this.awaiting(t)) throw Error('原请求已过期，请基于当前应用重试')
    try {
      const app = build()
      if (!this.awaiting(t)) throw Error('应用已更新，不能再预览这次结果')
      const approval = Object.freeze({
        revision: this.epoch,
        title: app.project.plan.title,
        pending: Object.freeze(pending.map((entry) => Object.freeze(structuredClone(entry)))),
      })
      this.stage = { status: 'preview', approval, app, sameTimeline }
      return approval
    } catch (e) {
      // Rejected drafts finish normally with the actual validation error.
      // Only supersession, explicit cancellation or a state change aborts
      // the producer. A stale turn must not consume its replacement.
      if (this.awaiting(t)) this.stage = { status: 'idle' }
      throw e
    }
  }
  preview(t: Turn, project: unknown, pending?: readonly PendingConfirmation[]) {
    return this.prepare(t, () => new SpatialApplication(project), pending)
  }
  /** Amendments are separate proposals. Invalid edits cannot replace the current preview. */
  amend(prior: Approval, project: unknown, pending: readonly PendingConfirmation[] = []) {
    this.requireEditing()
    if (
      this.stage.status !== 'preview' ||
      this.stage.approval !== prior ||
      prior.revision !== this.epoch
    )
      throw Error('草案已变，请重新核对')
    const app = new SpatialApplication(project)
    const approval = Object.freeze({
      revision: this.epoch,
      title: app.project.plan.title,
      pending: Object.freeze(pending.map((entry) => Object.freeze(structuredClone(entry)))),
    })
    this.stage = { status: 'preview', approval, app, sameTimeline: false }
    return approval
  }
  formula(t: Turn, label: string, expression: string, examples: unknown, allowAffineRepair = false) {
    let proof!: ReturnType<typeof checkFormulaExamples>
    const approval = this.prepare(t, () => {
      proof = authoring().checkFormulaExamples(
        expression,
        this.current.state.layout.objects.length,
        examples,
        {
          allowAffineRepair,
        },
      )
      return this.world.replaceFormula(proof.formula, label)
    })
    return { approval, proof }
  }
  load(t: Turn, archive: unknown) {
    return this.prepare(t, () => SpatialApplication.open(archive))
  }
  /** Installation replaces only the mathematical program. The model may
   * neither replace the host's observations nor grant itself new writes. */
  installModel(t: Turn, raw: unknown) {
    return this.prepare(
      t,
      () => {
        const archive = this.world.save(),
          p = archive.project
        if (p.kind !== 'script' || !p.model) throw Error('当前空间没有声明可建模的变量')
        assertPlainData(raw)
        p.model.program = authoring().modelProgramSchema.parse(raw)
        delete p.model.comparison
        return SpatialApplication.open(archive)
      },
      [],
      true,
    )
  }
  /** A response can only select an offered aggregate. Original evidence,
   * constraints, dimensions, bindings and the base program stay intact. */
  compareGoal(t: Turn, id: string, source: 'manual' | 'model' = 'manual') {
    const pending: PendingConfirmation[] = []
    return this.prepare(
      t,
      () => {
        const archive = this.world.save(),
          p = archive.project
        if (p.kind !== 'script' || !p.model?.program || !p.model.goal.compare)
          throw Error('此应用未授权比较目标')
        const { controls } = authoring().readModelFrame(p.model, this.current)
        if (id === 'original' && source === 'manual') delete p.model.comparison
        else {
          const option = authoring()
            .goalOptions(controls, p.model.goal.unit)
            .find((o) => o.id === id)
          if (!option) throw Error('请选择本次提供的目标')
          p.model.comparison = option.key
          if (source === 'model')
            pending.push({
              field: 'model.comparison',
              value: option.key,
              reason:
                '模型理解为' +
                (p.model.goal.direction === 'min' ? '最小化' : '最大化') +
                '「' +
                option.label +
                '」，请核对这是否符合你的意思。',
            })
        }
        return SpatialApplication.open(archive)
      },
      pending,
      true,
    )
  }
  /** Compute a proposal from the current world, never from a cached answer.
   * The same approval identity used for every other edit protects adoption. */
  solveModel(t: Turn, oracle?: ExperimentOracle) {
    if (!this.awaiting(t)) throw Error('求解请求已过期')
    try {
      const p = this.world.project
      if (p.kind !== 'script' || !p.model) throw Error('请先打开带有模型的空间')
      const report = authoring().solveSpatialModel(p.model, this.world, oracle)
      if (!this.awaiting(t)) throw Error('求解时应用发生变化')
      if (!report.result.best) {
        this.close()
        return { report, approval: undefined }
      }
      const values = report.result.best.values
      const model = p.model
      const approval = this.prepare(
        t,
        () => {
          const app = SpatialApplication.open(this.world.save())
          app.apply({ op: 'tune', values })
          const after = authoring().readModelFrame(model, app)
          if (
            !after.current?.feasible ||
            after.current.score !== report.result.best!.score ||
            Object.keys(report.inputs).some((k) => report.inputs[k].value !== after.inputs[k].value)
          )
            throw Error('应用方案改变了求解依据，请重新核对')
          return app
        },
        [],
        true,
      )
      return { report, approval }
    } catch (e) {
      if (this.awaiting(t)) this.close()
      throw e
    }
  }
  revise(t: Turn, request: string) {
    let changes: string[] = []
    const approval = this.prepare(t, () => {
      const r = this.world.revise(request)
      changes = r.changes
      return r.app
    })
    return { approval, changes }
  }
  propose(t: Turn, action: ProjectAction, pending?: readonly PendingConfirmation[]) {
    return this.prepare(
      t,
      () => {
        const app = SpatialApplication.open(this.world.save())
        app.apply(action)
        return app
      },
      pending,
      true,
    )
  }
  private keep(stack: History[], entry: History) {
    stack.push(entry)
    if (stack.length > 64) stack.shift()
    let budget = 4_000_000
    for (let i = stack.length - 1; i >= 0; i--) {
      budget -= size(stack[i].archive)
      if (budget < 0 && i < stack.length - 1) {
        stack.splice(0, i + 1)
        break
      }
    }
  }
  adopt(approval: Approval, confirmed = false, group?: string) {
    this.requireEditing()
    if (
      this.stage.status !== 'preview' ||
      this.stage.approval !== approval ||
      approval.revision !== this.epoch
    )
      throw Error('这次预览已失效，请重新确认')
    if (approval.pending.length && confirmed !== true)
      throw Error('请先核对草案中待确认的名称、数字和规则')
    // Adjacent actions in one gesture share its first undo point. An edit,
    // a history step, or another actor starts a new group.
    if (!group || this.next.length || this.prior.at(-1)?.group !== group)
      this.keep(this.prior, {
        archive: this.world.save(),
        timeline: this.timeline,
        cursor: cursor(this.timeline),
        group,
      })
    if (!this.stage.sameTimeline) this.timeline = newTimeline()
    this.world = this.stage.app
    this.next = []
    this.epoch++
    this.close()
  }
  apply(action: ProjectAction) {
    this.requireEditing()
    if (this.status === 'preview') throw Error('先采用或取消当前预览')
    const prior = this.world.save(),
      v = this.world.revision
    this.world.apply(action)
    if (v === this.world.revision) return
    this.keep(this.prior, { archive: prior, timeline: this.timeline, cursor: cursor(this.timeline) })
    this.next = []
    this.epoch++
    this.close()
  }
  /** Timer events are deterministic archive data, not user undo entries.
   * Neither a pending request nor its preview may be superseded by a timer. */
  advance(elapsedSec: number) {
    if (this.viewingOnly) return false
    if (this.stage.status !== 'idle' || !this.world.state.tools.some((t) => t.def.event === 'tick'))
      return false
    // Keep only the ticks needed by a reachable undo/redo snapshot. The limit
    // bounds replay work even when current-world tick compression is possible.
    const needed = [...this.prior, ...this.next]
      .filter((entry) => entry.timeline === this.timeline)
      .map((entry) => entry.cursor)
    const oldest = Math.min(cursor(this.timeline), ...needed)
    const drop = oldest - this.timeline.offset
    if (drop > 0) {
      this.timeline.events.splice(0, drop)
      this.timeline.offset = oldest
    }
    if (this.timeline.events.length >= 4096) throw Error('计时撤销历史已达到上限，请先导出')
    this.world.apply({ op: 'tick', elapsedSec })
    this.timeline.events.push(elapsedSec)
    this.epoch++
    return true
  }
  private step(from: History[], to: History[]) {
    this.requireEditing()
    const last = from.at(-1)
    if (!last) return false
    const next = SpatialApplication.open(last.archive)
    if (last.cursor < last.timeline.offset) throw Error('计时撤销历史不可用')
    // Re-evaluate each actual passive event against the restored world. This
    // preserves stateful event tools even when equal-duration ticks are not
    // equivalent to a single larger one. The disposable app makes failure atomic.
    for (const elapsedSec of last.timeline.events.slice(last.cursor - last.timeline.offset))
      next.apply({ op: 'tick', elapsedSec })
    from.pop()
    this.keep(to, {
      archive: this.world.save(),
      timeline: this.timeline,
      cursor: cursor(this.timeline),
    })
    this.world = next
    this.timeline = last.timeline
    this.epoch++
    this.close()
    return true
  }
  undo() {
    return this.step(this.prior, this.next)
  }
  redo() {
    return this.step(this.next, this.prior)
  }
}
