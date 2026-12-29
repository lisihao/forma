import { homeConfig } from '../../plugins/world-co-built-home/config'
import { readHabitat } from '../composer/habitat'
import { previewHabitat } from '../composer/habitat-session'
import type { StudioSession } from '../composer/studio'
import { companionFrame, companionRegistry, projectRoom } from '../habitat/home-room'
import { executeAction, queryWorld, verifyAction, type WorldSnapshot } from '../world-query'
import { adoptRoom } from '../world-skills/execution'

type Goal = 'close_book' | 'store_cup'
type Pending = { goal: Goal; on: string; instance: string }
type Active = Pending & { phase: 'approaching' | 'acting'; revision: number }
type AtHome =
  | { phase: 'idle' | 'disposed' }
  | Active
  | (Pending & { phase: 'paused' })
  | { phase: 'finished'; outcome: 'completed' | 'skipped' | 'blocked'; revision: number }
type State = AtHome | { phase: 'away'; home: AtHome }
type Options = {
  schedule?(callback: () => void, ms: number): () => void
  changed?(): void
}
const targets = { close_book: 'desk_book', store_cup: 'desk_cup' } as const
const active = (s: State): s is Active => s.phase === 'approaching' || s.phase === 'acting'
const surface = (e: ReturnType<typeof queryWorld>[number]) =>
  e.relations.find((r) => r.kind === 'on')?.targetId
const schedule = (callback: () => void, ms: number) => {
  const timer = setTimeout(callback, ms)
  return () => clearTimeout(timer)
}

/** Only exact local control utterances bypass the planner. In particular, “暂停唱机” stays
 * an ordinary command. A partially typed sentence cannot grant an action. */
export const isTakeover = (text: string) =>
  /^(?:请)?(?:等一下(?:[，,]先别收)?|先别收(?:书|杯子)?|暂停|我来接管|接管)[。！!]?$/u.test(text.trim())

/** Choose one chore per invitation. Resuming that chore never silently selects a new one. */
function inspect(world: WorldSnapshot, pending?: Pending) {
  const [book] = queryWorld(world, { id: targets.close_book, kind: 'book' })
  const [cup] = queryWorld(world, { id: targets.store_cup, kind: 'cup' })
  const goal = pending?.goal ?? (book?.state.open ? 'close_book' : 'store_cup')
  const item = goal === 'close_book' ? book : cup
  const on = item && surface(item)
  if (!item || !on || (pending && item.instanceOf !== pending.instance))
    return { outcome: 'blocked', reason: '找不到原物件，已停止整理。' } as const
  if (goal === 'close_book' && !book.state.open)
    return { outcome: 'skipped', reason: '书已经合上了，不用再收。' } as const
  if (goal === 'store_cup') {
    if (on === 'window_shelf') return { outcome: 'skipped', reason: '茶杯已经在窗边了。' } as const
    if (queryWorld(world, { relation: { kind: 'on', targetId: 'window_shelf' } }).length)
      return { outcome: 'blocked', reason: '窗边矮柜已满，茶杯留在原处。' } as const
  }
  const [place] = queryWorld(world, { id: on })
  const reason =
    goal === 'close_book'
      ? '书还摊在' + place.labels.zh + '上，我来合上它。'
      : '把茶杯收到窗边，给书桌腾点地方。'
  return { goal, instance: item.instanceOf, on, item, reason } as const
}

/** Session-local intention and stance. Each live phase owns exactly one one-shot callback.
 * Releasing the phase invalidates even an already queued callback, including after resume.
 * No routine state is inferred from a frame, stored in the archive or replayed by undo. */
export class CompanionRoutine {
  private readonly session: StudioSession
  private readonly options: Options
  private readonly host: ReturnType<typeof companionFrame>
  private state: State = { phase: 'idle' }
  private cancel?: () => void
  private reason = ''
  private observations = 0
  private steps: string[] = []
  constructor(session: StudioSession, options: Options = {}) {
    this.session = session
    this.options = options
    const config = homeConfig(readHabitat(session.current).spec)!
    this.host = companionFrame(session, config)
  }
  get running() {
    return active(this.state)
  }
  snapshot() {
    const state = this.state.phase === 'away' ? this.state.home : this.state
    return {
      phase: state.phase,
      reason: this.reason,
      stance: structuredClone(this.host.stance),
      goal: active(state) ? state.goal : null,
      pausedGoal: state.phase === 'paused' ? state.goal : null,
      target: active(state) ? targets[state.goal] : null,
      // A private reservation after a successful reach check. The cup stays on
      // its original support until the atomic move; interruption drops the claim.
      held: state.phase === 'acting' && state.goal === 'store_cup' ? targets.store_cup : null,
      on: 'on' in state ? state.on : null,
      outcome: state.phase === 'finished' ? state.outcome : undefined,
      observations: this.observations,
      steps: [...this.steps],
    }
  }
  private transition(next: State, reason: string) {
    this.cancel?.()
    this.cancel = undefined
    this.state = next
    this.reason = reason
    if (!active(next)) return
    this.cancel = (this.options.schedule ?? schedule)(
      () => {
        if (this.state !== next) return
        this.cancel = undefined
        if (!this.sync()) this.advance(next)
        this.options.changed?.()
      },
      next.phase === 'approaching' ? 2400 : 2800,
    )
  }
  /** A different revision includes undo and redo, even if the facts look identical. */
  sync() {
    const state = this.state
    if (state.phase === 'finished' && state.revision !== this.session.revision)
      this.transition({ phase: 'idle' }, '')
    if (!active(state)) return false
    if (this.session.status === 'idle' && this.session.revision === state.revision) return false
    return this.pause('房间已变化，等你确认后再整理。')
  }
  pause(reason = '我先停下，交给你。') {
    if (!active(this.state)) return false
    const { goal, instance, on } = this.state
    this.transition({ phase: 'paused', goal, instance, on }, reason)
    return true
  }
  start() {
    if (this.state.phase !== 'idle' && this.state.phase !== 'finished') return
    this.steps = []
    this.plan()
  }
  resume() {
    if (this.state.phase === 'paused') this.plan(this.state)
  }
  depart() {
    if (this.state.phase === 'away' || this.state.phase === 'disposed') return
    this.pause('先去渡口，回来再看要不要整理。')
    this.transition({ phase: 'away', home: this.state }, this.reason)
  }
  returned() {
    if (this.state.phase === 'away') this.state = this.state.home
    if (this.state.phase === 'paused') this.plan(this.state, true)
  }
  dispose() {
    this.transition({ phase: 'disposed' }, '')
  }
  private read(pending?: Pending) {
    const view = readHabitat(this.session.current)
    const config = homeConfig(view.spec)
    if (!config || this.host.pair !== config.userAvatar.id + '/' + config.aiCompanion.id)
      throw Error('房间成员已变更，请重新开始。')
    const registry = companionRegistry(view, this.host.stance)
    this.observations++
    const decision = inspect(registry.snapshot(), pending)
    if (decision.outcome) {
      this.transition(
        { phase: 'finished', revision: this.session.revision, outcome: decision.outcome },
        decision.reason,
      )
      return
    }
    return { view, registry, decision }
  }
  private plan(pending?: Pending, returning = false) {
    if (this.session.status !== 'idle') return
    try {
      const live = this.read(pending)
      if (!live) return
      const { goal, instance, on, reason } = live.decision
      const note = pending && pending.on !== on ? '位置变了。' : ''
      if (returning) {
        this.transition({ phase: 'paused', goal, instance, on }, note + reason + '等你点「继续整理」。')
      } else {
        this.transition(
          { phase: 'approaching', goal, instance, on, revision: this.session.revision },
          note + reason,
        )
      }
    } catch (error) {
      this.block(error)
    }
  }
  private block(error: unknown) {
    this.transition(
      { phase: 'finished', revision: this.session.revision, outcome: 'blocked' },
      error instanceof Error ? error.message : String(error),
    )
  }
  private advance(state: Active) {
    try {
      const live = this.read(state)
      if (!live) return
      const { view, registry, decision } = live
      const target = decision.item.id
      const book = state.goal === 'close_book'
      const action = book
        ? { target, action: 'close_book' }
        : { target, action: 'move_to_surface', params: { surfaceId: 'window_shelf' } }
      const request = state.phase === 'approaching' ? { target, action: 'approach' } : action
      const result = executeAction(registry, request)
      if (result.status !== 'ok') return this.block(result.reason)
      this.steps.push(request.action)
      const stance = registry.snapshot().actor
      if (state.phase === 'approaching') {
        this.host.stance = stance
        if (!book) {
          const hold = verifyAction(registry, action)
          if (hold.status !== 'ok') return this.block(hold.reason)
        }
        this.transition({ ...state, phase: 'acting' }, book ? '我来把书合上。' : '我把茶杯移到窗边。')
        return
      }
      projectRoom(view, registry, undefined, 'aiCompanion')
      const approval = previewHabitat(this.session, this.session.begin(), view.spec)
      adoptRoom(this.session, approval, undefined, stance, 'aiCompanion')
      const after = inspect(
        companionRegistry(readHabitat(this.session.current), this.host.stance).snapshot(),
        state,
      )
      const done = 'outcome' in after && after.outcome === 'skipped'
      this.transition(
        { phase: 'finished', revision: this.session.revision, outcome: done ? 'completed' : 'blocked' },
        done ? (book ? '书已经合好了。' : '茶杯收到了窗边。') : '房间规则改变了结果，已停止整理。',
      )
    } catch (error) {
      this.block(error)
    }
  }
}
