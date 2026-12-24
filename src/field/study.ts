import brief from '../../examples/field/brief.json'
import { checkStack, parseStackSpec, stackMove, type StackSpec } from '../spatial/stacks'

export type StudyView = '2d' | '3d'
export type TrialTask = {
  id: string
  pair: 1 | 2 | 3
  variant: 'A' | 'B'
  mode: StudyView
  title: string
  goal: string
  minimum: number
  spec: StackSpec
}
export type StudyEvent =
  | { type: 'move'; id: string; dest: number }
  | {
      type:
        | 'undo'
        | 'redo'
        | 'observe'
        | 'select'
        | 'hidden'
        | 'submit'
        | 'skip'
        | 'timeout'
        | 'quit'
        | 'renderError'
    }
export type StudyRecord = {
  format: 'forma.study/1'
  session: string
  participant: 'human' | 'automation'
  group: number
  trials: { id: string; events: { at: number; event: StudyEvent }[] }[]
}
export type StudyScore = {
  participant: 'human' | 'automation'
  session: string
  group: number
  rows: {
    id: string
    pair: number
    mode: StudyView
    variant: 'A' | 'B'
    outcome: 'passed' | 'timeout' | 'skipped' | 'quit' | 'renderError'
    elapsedMs: number
    moves: number
    invalid: number
    submits: number
    extra: number
    extraActions: number | null
    observations: number
    undos: number
    redos: number
    selections: number
    interrupted: boolean
  }[]
}

function base(pair: 1 | 2 | 3): StackSpec {
  const spec = parseStackSpec({
    name: brief.name,
    plan: brief.plan,
    items: brief.items,
    slots: brief.slots,
  })
  if (pair >= 2) {
    spec.slots[4].push('VN93')
    spec.slots[2].push('HL06')
  }
  if (pair === 2) {
    spec.items.find((item) => item.id === 'CX17')!.rank = 1
    spec.items.find((item) => item.id === 'FX24')!.rank = 2
  }
  if (pair === 3) spec.plan.cellLimitT = 14
  return spec
}
function versionB(spec: StackSpec): StackSpec {
  const result = structuredClone(spec)
  const ids = new Map(result.items.map((item, i) => [item.id, `B${String(i + 1).padStart(2, '0')}`]))
  result.name = '配载练习'
  result.plan.cellLimitT *= 2
  result.plan.balanceT *= 2
  result.items.forEach((item, i) => {
    item.id = ids.get(item.id)!
    item.name = `货物 ${String(i + 1).padStart(2, '0')}`
    item.massT *= 2
  })
  result.slots = result.slots
    .slice()
    .reverse()
    .map((slot) => slot.map((id) => ids.get(id)!))
  return parseStackSpec(result)
}
export function studyTasks(group: number): TrialTask[] {
  if (!Number.isInteger(group) || group < 0 || group > 3) throw Error('试验分组无效')
  const firstMode: StudyView = group < 2 ? '2d' : '3d'
  const firstVariant = group % 2 === 0 ? 'A' : 'B'
  const descriptions = [
    ['完成装运', '将待装货物全部装入并满足交付规则。', 2],
    ['纠正卸货顺序', '调整货物，使所有交付规则得到满足。', 1],
    ['临时限重', '调整货物，使所有交付规则得到满足。', 3],
  ] as const
  return [0, 1].flatMap((block) =>
    ([1, 2, 3] as const).map((pair) => {
      const mode: StudyView = block === 0 ? firstMode : firstMode === '2d' ? '3d' : '2d'
      const variant = block === 0 ? firstVariant : firstVariant === 'A' ? 'B' : 'A'
      const [title, goal, minimum] = descriptions[pair - 1]
      const original = base(pair)
      return {
        id: `p${pair}${variant}`,
        pair,
        variant,
        mode,
        title,
        goal,
        minimum,
        spec: variant === 'A' ? original : versionB(original),
      }
    }),
  )
}

const limit = 180_000
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('试验记录格式无效')
  const result = value as Record<string, unknown>
  if (Object.keys(result).length !== keys.length || keys.some((key) => !Object.hasOwn(result, key)))
    throw Error('试验记录字段无效')
  return result
}
function integer(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
}
export function scoreStudy(input: unknown): StudyScore {
  const record = object(input, ['format', 'session', 'participant', 'group', 'trials'])
  if (
    record.format !== 'forma.study/1' ||
    typeof record.session !== 'string' ||
    !/^[A-Za-z0-9_-]{8,32}$/.test(record.session) ||
    (record.participant !== 'human' && record.participant !== 'automation') ||
    !integer(record.group) ||
    record.group < 0 ||
    record.group > 3 ||
    !Array.isArray(record.trials) ||
    record.trials.length > 6
  )
    throw Error('试验记录无效')
  const tasks = studyTasks(record.group)
  const rows: StudyScore['rows'] = []
  for (const [index, value] of record.trials.entries()) {
    const trial = object(value, ['id', 'events']),
      task = tasks[index]
    if (
      trial.id !== task.id ||
      !Array.isArray(trial.events) ||
      trial.events.length === 0 ||
      trial.events.length > 10000 ||
      rows.at(-1)?.outcome === 'quit' ||
      rows.at(-1)?.outcome === 'renderError'
    )
      throw Error('试验顺序或事件无效')
    let spec = task.spec
    const past: StackSpec[] = [],
      future: StackSpec[] = []
    let lastAt = -1,
      moves = 0,
      invalid = 0,
      submits = 0,
      observations = 0,
      undos = 0,
      redos = 0,
      selections = 0,
      interrupted = false
    let firstComplete: number | undefined
    let actions = 0,
      firstCompleteActions: number | null = null
    let outcome: StudyScore['rows'][number]['outcome'] | undefined
    for (const value of trial.events) {
      const entry = object(value, ['at', 'event'])
      if (!integer(entry.at) || entry.at < 0 || entry.at < lastAt || outcome)
        throw Error('时间或终态无效')
      lastAt = entry.at
      if (!entry.event || typeof entry.event !== 'object' || Array.isArray(entry.event))
        throw Error('事件无效')
      const raw = entry.event as Record<string, unknown>
      const event = object(raw, raw.type === 'move' ? ['type', 'id', 'dest'] : ['type'])
      if (
        typeof event.type !== 'string' ||
        ![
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
        ].includes(event.type)
      )
        throw Error('事件类型无效')
      if (event.type === 'timeout' ? entry.at < limit : entry.at > limit) throw Error('事件超出时限')
      if (firstComplete === undefined && ['move', 'undo', 'redo'].includes(event.type)) actions++
      switch (event.type) {
        case 'move':
          if (
            typeof event.id !== 'string' ||
            !/^[A-Za-z][A-Za-z0-9_]{0,30}$/.test(event.id) ||
            !integer(event.dest)
          )
            throw Error('移动事件无效')
          try {
            const next = stackMove(spec, event.id, event.dest)
            past.push(spec)
            if (past.length > 64) past.shift()
            spec = next
            future.length = 0
            moves++
          } catch {
            invalid++
          }
          break
        case 'undo':
          if (!past.length) invalid++
          else {
            future.push(spec)
            spec = past.pop()!
            undos++
          }
          break
        case 'redo':
          if (!future.length) invalid++
          else {
            past.push(spec)
            spec = future.pop()!
            redos++
          }
          break
        case 'observe':
          observations++
          break
        case 'select':
          selections++
          break
        case 'hidden':
          interrupted = true
          break
        case 'submit':
          submits++
          if (checkStack(spec).complete) outcome = 'passed'
          else {
            invalid++
            if (firstComplete === undefined) actions++
          }
          break
        case 'skip':
          outcome = 'skipped'
          break
        case 'timeout':
          outcome = 'timeout'
          break
        case 'quit':
          outcome = 'quit'
          break
        case 'renderError':
          outcome = 'renderError'
          break
      }
      if (firstComplete === undefined && checkStack(spec).complete) {
        firstComplete = moves
        firstCompleteActions = actions - task.minimum
      }
    }
    if (!outcome) throw Error('试验尚未结束')
    rows.push({
      id: task.id,
      pair: task.pair,
      mode: task.mode,
      variant: task.variant,
      outcome,
      elapsedMs: lastAt,
      moves,
      invalid,
      submits,
      extra: firstComplete === undefined ? 0 : Math.max(0, firstComplete - task.minimum),
      extraActions: firstCompleteActions,
      observations,
      undos,
      redos,
      selections,
      interrupted,
    })
  }
  return { participant: record.participant, session: record.session, group: record.group, rows }
}

export type StudyAggregate = {
  sessions: number
  trials: number
  outcomes: Record<StudyScore['rows'][number]['outcome'], number>
  pairs: { pair: number; eligible: number; elapsed2dMs: number; elapsed3dMs: number }[]
}
export function summarizeStudy(records: unknown[]): {
  human: StudyAggregate
  automation: StudyAggregate
} {
  if (!Array.isArray(records)) throw Error('汇总输入无效')
  const empty = (): StudyAggregate => ({
    sessions: 0,
    trials: 0,
    outcomes: { passed: 0, timeout: 0, skipped: 0, quit: 0, renderError: 0 },
    pairs: [1, 2, 3].map((pair) => ({ pair, eligible: 0, elapsed2dMs: 0, elapsed3dMs: 0 })),
  })
  const result = { human: empty(), automation: empty() },
    seen = new Set<string>()
  for (const record of records) {
    const score = scoreStudy(record)
    if (seen.has(score.session)) throw Error('试验会话编号重复')
    seen.add(score.session)
    const aggregate = result[score.participant]
    aggregate.sessions++
    for (const row of score.rows) {
      aggregate.trials++
      aggregate.outcomes[row.outcome]++
    }
    for (const pair of aggregate.pairs) {
      const matched = score.rows.filter((row) => row.pair === pair.pair && row.outcome === 'passed')
      const a = matched.find((row) => row.mode === '2d'),
        b = matched.find((row) => row.mode === '3d')
      if (a && b) {
        pair.eligible++
        pair.elapsed2dMs += a.elapsedMs
        pair.elapsed3dMs += b.elapsedMs
      }
    }
  }
  return result
}
