import { StackSession } from '../spatial/stacks'
import {
  scoreStudy,
  studyTasks,
  type StudyEvent,
  type StudyRecord,
  type StudyScore,
  type TrialTask,
} from './study'

const LIMIT_MS = 180_000
const MAX_EVENTS = 10_000

type Phase = 'brief' | 'running' | 'between' | 'done'
type DispatchResult = { changed: boolean; ended: boolean; message?: string }

/** All changes go through dispatch so the event record and displayed state remain aligned. */
export class TrialController {
  private readonly tasks: TrialTask[]
  private readonly completed: StudyRecord
  private currentIndex = 0
  private currentPhase: Phase = 'brief'
  private currentApp: StackSession
  private publicApp: StackSession
  private events: StudyRecord['trials'][number]['events'] = []
  private startedAt = 0
  private lastNow = -1

  constructor(group: number, participant: 'human' | 'automation', session: string) {
    this.tasks = studyTasks(group)
    this.completed = { format: 'forma.study/1', session, participant, group, trials: [] }
    scoreStudy(this.completed)
    this.currentApp = new StackSession(this.tasks[0].spec)
    this.publicApp = this.readOnlyApp(this.currentApp)
  }
  private readOnlyApp(app: StackSession): StackSession {
    // StackSession has mutating methods: prevent bypassing the recorded transition owner.
    const readable = new Set(['spec', 'assessment', 'revision', 'canUndo', 'canRedo', 'script'])
    return new Proxy(app, {
      get(target, property) {
        if (typeof property === 'string' && readable.has(property))
          return Reflect.get(target, property, target)
        if (property === Symbol.toStringTag) return 'StackSession'
        throw Error('请通过试验控制器执行操作')
      },
      set() {
        throw Error('请通过试验控制器执行操作')
      },
      defineProperty() {
        throw Error('请通过试验控制器执行操作')
      },
      deleteProperty() {
        throw Error('请通过试验控制器执行操作')
      },
      setPrototypeOf() {
        throw Error('请通过试验控制器执行操作')
      },
      preventExtensions() {
        throw Error('请通过试验控制器执行操作')
      },
    })
  }
  get phase(): Phase {
    return this.currentPhase
  }
  get task(): TrialTask {
    return structuredClone(this.tasks[this.currentIndex])
  }
  get index(): number {
    return this.currentIndex
  }
  get app(): StackSession {
    return this.publicApp
  }
  get record(): StudyRecord {
    return structuredClone(this.completed)
  }
  get score(): StudyScore {
    return scoreStudy(this.completed)
  }

  private clock(now: number): void {
    if (
      !Number.isFinite(now) ||
      now < 0 ||
      now < this.lastNow ||
      now > Number.MAX_SAFE_INTEGER - LIMIT_MS
    )
      throw Error('时间无效或发生倒退')
    this.lastNow = now
  }
  start(now: number): void {
    if (this.currentPhase !== 'brief' && this.currentPhase !== 'between')
      throw Error('当前不能开始试验')
    this.clock(now)
    this.startedAt = now
    this.events = []
    this.currentPhase = 'running'
  }
  private finish(event: StudyEvent, at: number): void {
    this.events.push({ at, event })
    this.completed.trials.push({ id: this.tasks[this.currentIndex].id, events: this.events })
    if (
      event.type === 'quit' ||
      event.type === 'renderError' ||
      this.currentIndex === this.tasks.length - 1
    ) {
      this.currentPhase = 'done'
    } else {
      this.currentIndex++
      this.currentApp = new StackSession(this.tasks[this.currentIndex].spec)
      this.publicApp = this.readOnlyApp(this.currentApp)
      this.currentPhase = 'between'
    }
  }
  private expire(now: number): boolean {
    if (this.currentPhase === 'running' && now - this.startedAt >= LIMIT_MS) {
      this.finish({ type: 'timeout' }, LIMIT_MS)
      return true
    }
    return false
  }
  poll(now: number): boolean {
    this.clock(now)
    return this.expire(now)
  }
  remainingMs(now: number): number {
    this.clock(now)
    if (this.currentPhase === 'done') return 0
    if (this.currentPhase !== 'running') return LIMIT_MS
    return Math.max(0, LIMIT_MS - (now - this.startedAt))
  }
  dispatch(event: StudyEvent, now: number): DispatchResult {
    this.clock(now)
    if (this.currentPhase !== 'running')
      return { changed: false, ended: false, message: '当前没有进行中的试验' }
    if (this.expire(now)) return { changed: false, ended: true, message: '本轮已超时' }
    if (!event || typeof event !== 'object' || Array.isArray(event)) throw Error('事件无效')
    const keys = Object.keys(event)
    const allowed = [
      'move',
      'undo',
      'redo',
      'observe',
      'select',
      'hidden',
      'submit',
      'skip',
      'timeout',
      'quit',
      'renderError',
    ]
    if (
      !allowed.includes(event.type) ||
      keys.length !== (event.type === 'move' ? 3 : 1) ||
      !keys.includes('type')
    )
      throw Error('事件无效')
    if (
      event.type === 'move' &&
      (!keys.includes('id') ||
        !keys.includes('dest') ||
        typeof event.id !== 'string' ||
        !/^[A-Za-z][A-Za-z0-9_]{0,30}$/.test(event.id) ||
        !Number.isSafeInteger(event.dest))
    )
      throw Error('移动事件无效')
    if (event.type === 'timeout') return { changed: false, ended: false, message: '本轮尚未超时' }
    const terminal =
      event.type === 'skip' ||
      event.type === 'quit' ||
      event.type === 'renderError' ||
      (event.type === 'submit' && this.currentApp.assessment.complete)
    if (this.events.length >= MAX_EVENTS - 1 && !terminal)
      return { changed: false, ended: false, message: '本轮操作次数已达上限，请提交、放弃或退出' }
    const at = Math.floor(now - this.startedAt)
    if (terminal) {
      this.finish(structuredClone(event), at)
      return { changed: false, ended: true }
    }
    let changed = false,
      message: string | undefined
    switch (event.type) {
      case 'move':
        try {
          this.currentApp.move(event.id, event.dest)
          changed = true
        } catch (error) {
          message = error instanceof Error ? error.message : '移动失败'
        }
        break
      case 'undo':
        changed = this.currentApp.undo()
        if (!changed) message = '没有可撤销的操作'
        break
      case 'redo':
        changed = this.currentApp.redo()
        if (!changed) message = '没有可重做的操作'
        break
      case 'submit':
        message = '尚未满足交付规则'
        break
    }
    this.events.push({ at, event: structuredClone(event) })
    return { changed, ended: false, ...(message ? { message } : {}) }
  }
}
