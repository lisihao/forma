import { SpatialApplication, type Archive, type ProjectAction } from './application'
import { checkFormulaExamples } from '../modeling/formula-examples'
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
>
export type Turn = Readonly<{ revision: number; signal: AbortSignal }>
export type Approval = Readonly<{ revision: number; title: string }>
type Stage =
  | { status: 'idle' }
  | { status: 'awaiting'; turn: Turn; abort: AbortController }
  | { status: 'preview'; app: SpatialApplication; approval: Approval }
const size = (a: Archive) => JSON.stringify(a).length
/** The session is the only writer. Parsing a draft never changes the published
 * world. A turn cannot outlive cancellation, a different request, or undo. */
export class StudioSession {
  private world: SpatialApplication
  private stage: Stage = { status: 'idle' }
  private epoch = 0
  private prior: Archive[] = []
  private next: Archive[] = []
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
  private prepare(t: Turn, build: () => SpatialApplication) {
    if (!this.awaiting(t)) throw Error('原请求已过期，请基于当前应用重试')
    try {
      const app = build()
      if (!this.awaiting(t)) throw Error('应用已更新，不能再预览这次结果')
      const approval = Object.freeze({ revision: this.epoch, title: app.project.plan.title })
      this.stage = { status: 'preview', approval, app }
      return approval
    } catch (e) {
      // Rejected drafts finish normally with the actual validation error.
      // Only supersession, explicit cancellation or a state change aborts
      // the producer. A stale turn must not consume its replacement.
      if (this.awaiting(t)) this.stage = { status: 'idle' }
      throw e
    }
  }
  preview(t: Turn, project: unknown) {
    return this.prepare(t, () => new SpatialApplication(project))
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
  propose(t: Turn, action: ProjectAction) {
    return this.prepare(t, () => {
      const app = SpatialApplication.open(this.world.save())
      app.apply(action)
      return app
    })
  }
  private keep(stack: Archive[], entry: Archive) {
    stack.push(entry)
    if (stack.length > 64) stack.shift()
    let budget = 4_000_000
    for (let i = stack.length - 1; i >= 0; i--) {
      budget -= size(stack[i])
      if (budget < 0 && i < stack.length - 1) {
        stack.splice(0, i + 1)
        break
      }
    }
  }
  adopt(approval: Approval) {
    if (
      this.stage.status !== 'preview' ||
      this.stage.approval !== approval ||
      approval.revision !== this.epoch
    )
      throw Error('这次预览已失效，请重新确认')
    this.keep(this.prior, this.world.save())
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
    this.keep(this.prior, prior)
    this.next = []
    this.epoch++
    this.close()
  }
  private step(from: Archive[], to: Archive[]) {
    const last = from.at(-1)
    if (!last) return false
    const next = SpatialApplication.open(last)
    from.pop()
    this.keep(to, this.world.save())
    this.world = next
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
