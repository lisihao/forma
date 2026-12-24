import { SpatialApplication, type Archive, type ProjectAction } from './application'
import { checkFormulaExamples } from '../modeling/formula-examples'
import type { PendingConfirmation } from './model-first'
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
type History = { archive: Archive; timeline: Timeline; cursor: number }
const newTimeline = (): Timeline => ({ offset: 0, events: [] })
const cursor = (timeline: Timeline) => timeline.offset + timeline.events.length
const size = (a: Archive) => JSON.stringify(a).length
/** The session is the only writer. Parsing a draft never changes the published
 * world. A turn cannot outlive cancellation, a different request, or undo. */
export class StudioSession {
  private world: SpatialApplication
  private stage: Stage = { status: 'idle' }
  private epoch = 0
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
    return this.prior.length > 0
  }
  get canRedo() {
    return this.next.length > 0
  }
  get approval() {
    return this.stage.status === 'preview' ? this.stage.approval : undefined
  }
  save() {
    return this.world.save()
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
      proof = checkFormulaExamples(expression, this.current.state.layout.objects.length, examples, {
        allowAffineRepair,
      })
      return this.world.replaceFormula(proof.formula, label)
    })
    return { approval, proof }
  }
  load(t: Turn, archive: unknown) {
    return this.prepare(t, () => SpatialApplication.open(archive))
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
  adopt(approval: Approval, confirmed = false) {
    if (
      this.stage.status !== 'preview' ||
      this.stage.approval !== approval ||
      approval.revision !== this.epoch
    )
      throw Error('这次预览已失效，请重新确认')
    if (approval.pending.length && confirmed !== true)
      throw Error('请先核对草案中待确认的名称、数字和规则')
    this.keep(this.prior, {
      archive: this.world.save(),
      timeline: this.timeline,
      cursor: cursor(this.timeline),
    })
    if (!this.stage.sameTimeline) this.timeline = newTimeline()
    this.world = this.stage.app
    this.next = []
    this.epoch++
    this.close()
  }
  apply(action: ProjectAction) {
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
