import { ModelFault } from './contract'

/** Versioned virtual state. User actions change the world. Changes to evidence
 * invalidate pending work but are never rewound by undoing a user action. */
export type Decision<W, R> = { kind: 'ready'; next: W; report: R } | { kind: 'blocked'; report: R }
export type Preview<W, R> = Decision<W, R> & { revision: number }
type ReviewConfig<W, D, Q, R> = {
  initial: W
  dependencies: D
  decide: (world: W, dependencies: D, request: Q) => Decision<W, R>
  // Re-check facts at adoption without repeating generation or search.
  assert: (next: W, dependencies: D, request: Q, report: R) => void
  history?: number
  /** Command history can replay only a still-current, rechecked command.
   * Input history is for read-only calculators that recompute via peek(). */
  historyMode?: 'commands' | 'inputs'
}
type Phase<W, Q, R> =
  { kind: 'idle' } | { kind: 'preview'; ticket: Preview<W, R>; request: Q; result: Decision<W, R> }
const copy = <T>(v: T) => structuredClone(v)
const stale = () => new ModelFault('stale', 'revision', '条件已变化，请重新预览')
export function createReview<W, D, Q, R>(config: ReviewConfig<W, D, Q, R>) {
  const { decide, assert, history = 32, historyMode = 'commands' } = config
  if (historyMode !== 'commands' && historyMode !== 'inputs') throw Error('未知的历史模式')
  if (!Number.isInteger(history) || history < 1 || history > 256)
    throw RangeError('历史长度必须在 1 到 256 之间')
  type Entry = { world: W; receipt?: { facts: number; request: Q; report: R } }
  let current: Entry = { world: copy(config.initial) }
  let deps = copy(config.dependencies),
    revision = 0,
    facts = 0
  const past: Entry[] = [],
    future: Entry[] = []
  let phase: Phase<W, Q, R> = { kind: 'idle' }
  function invalidate() {
    revision++
    phase = { kind: 'idle' }
  }
  const move = (from: Entry[], to: Entry[]) => {
    const target = from.at(-1)
    if (!target) return false
    if (from === future && historyMode === 'commands') {
      const receipt = target.receipt
      if (!receipt || receipt.facts !== facts) throw stale()
      const at = revision
      assert(copy(target.world), copy(deps), copy(receipt.request), copy(receipt.report))
      if (at !== revision) throw stale()
    }
    to.push(current)
    current = from.pop()!
    invalidate()
    return true
  }
  return {
    get world() {
      return copy(current.world)
    },
    get evidence() {
      if (!current.receipt) return 'unverified' as const
      return current.receipt.facts === facts ? ('current' as const) : ('stale' as const)
    },
    get dependencies() {
      return copy(deps)
    },
    get revision() {
      return revision
    },
    get canUndo() {
      return past.length > 0
    },
    get canRedo() {
      return future.length > 0 && (historyMode === 'inputs' || future.at(-1)?.receipt?.facts === facts)
    },
    peek(direction: 'undo' | 'redo') {
      return copy((direction === 'undo' ? past : future).at(-1)?.world)
    },
    replaceDependencies(next: D) {
      deps = copy(next)
      facts++
      invalidate()
    },
    dismiss: invalidate,
    preview(request: Q, base = revision): Preview<W, R> {
      if (base !== revision) throw stale()
      invalidate()
      const at = revision
      const result = copy(decide(copy(current.world), copy(deps), copy(request)))
      if (at !== revision) throw stale()
      const ticket = { ...copy(result), revision: at }
      phase = { kind: 'preview', ticket, request: copy(request), result }
      return ticket
    },
    adopt(ticket: Preview<W, R>) {
      if (phase.kind !== 'preview' || ticket !== phase.ticket || ticket.revision !== revision)
        throw stale()
      const { request, result } = phase
      if (result.kind !== 'ready') throw new ModelFault('checker', 'adopt', '未通过检查，无法应用')
      const at = revision
      try {
        assert(copy(result.next), copy(deps), copy(request), copy(result.report))
      } catch (e) {
        if (at === revision) invalidate()
        throw e
      }
      if (at !== revision) throw stale()
      past.push(current)
      if (past.length > history) past.shift()
      current = { world: result.next, receipt: { facts, request, report: result.report } }
      future.length = 0
      invalidate()
      return copy(current.world)
    },
    undo: () => move(past, future),
    redo: () => move(future, past),
  }
}
