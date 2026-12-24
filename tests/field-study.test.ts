import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkStack, stackMove, type StackSpec } from '../src/spatial/stacks'
import {
  scoreStudy,
  studyTasks,
  summarizeStudy,
  type StudyEvent,
  type StudyRecord,
} from '../src/field/study'

function shortest(initial: StackSpec, maximum: number): { id: string; dest: number }[] | undefined {
  let frontier = [{ spec: initial, path: [] as { id: string; dest: number }[] }]
  const seen = new Set([JSON.stringify(initial.slots)])
  for (let depth = 0; depth <= maximum; depth++) {
    const next: typeof frontier = []
    for (const { spec, path } of frontier) {
      if (checkStack(spec).complete) return path
      if (depth === maximum) continue
      for (const item of spec.items)
        for (let dest = -1; dest < spec.slots.length; dest++) {
          try {
            const candidate = stackMove(spec, item.id, dest),
              key = JSON.stringify(candidate.slots)
            if (!seen.has(key)) {
              seen.add(key)
              next.push({ spec: candidate, path: [...path, { id: item.id, dest }] })
            }
          } catch {
            /* illegal move */
          }
        }
    }
    frontier = next
  }
}
function record(events: StudyEvent[], id = 'p1A'): StudyRecord {
  return {
    format: 'forma.study/1',
    session: 'aB09_xY2',
    participant: 'human',
    group: 0,
    trials: [{ id, events: events.map((event, at) => ({ at, event })) }],
  }
}
const move = (id: string, dest: number): StudyEvent => ({ type: 'move', id, dest })

test('four balanced assignments and exact minimum solutions for both variants', () => {
  const combinations = new Set<string>()
  for (let group = 0; group < 4; group++) {
    const tasks = studyTasks(group)
    assert.equal(tasks.length, 6)
    combinations.add(`${tasks[0].mode}-${tasks[0].variant}`)
    assert.deepEqual(
      tasks.map((t) => t.pair),
      [1, 2, 3, 1, 2, 3],
    )
    for (let i = 0; i < 3; i++) {
      assert.notEqual(tasks[i].mode, tasks[i + 3].mode)
      assert.notEqual(tasks[i].variant, tasks[i + 3].variant)
      for (const task of [tasks[i], tasks[i + 3]]) {
        assert.equal(shortest(task.spec, task.minimum - 1), undefined)
        assert.equal(shortest(task.spec, task.minimum)?.length, task.minimum)
      }
      const a = [tasks[i], tasks[i + 3]].find((t) => t.variant === 'A')!.spec
      const b = [tasks[i], tasks[i + 3]].find((t) => t.variant === 'B')!.spec
      assert.deepEqual(
        b.items.map((x) => x.massT),
        a.items.map((x) => x.massT * 2),
      )
      assert.deepEqual(
        b.slots.map((s) => s.length),
        a.slots.map((s) => s.length).reverse(),
      )
      assert.ok(b.items.every((x) => !a.items.some((y) => x.id === y.id || x.name === y.name)))
    }
  }
  assert.equal(combinations.size, 4)
  for (const group of [-1, 4, 0.5]) assert.throws(() => studyTasks(group))
})
test('replay counts invalid attempts and preserves history and first legal completion', () => {
  const input = record([
    { type: 'submit' },
    move('CX17', 3),
    move('VN93', 99),
    move('VN93', 4),
    { type: 'undo' },
    { type: 'redo' },
    { type: 'observe' },
    { type: 'select' },
    { type: 'hidden' },
    move('HL06', 2),
    { type: 'submit' },
  ])
  assert.deepEqual(scoreStudy(input).rows[0], {
    id: 'p1A',
    pair: 1,
    mode: '2d',
    variant: 'A',
    outcome: 'passed',
    elapsedMs: 10,
    moves: 2,
    invalid: 3,
    submits: 2,
    extra: 0,
    extraActions: 5,
    observations: 1,
    undos: 1,
    redos: 1,
    selections: 1,
    interrupted: true,
  })
  const stale = record([
    move('VN93', 4),
    { type: 'undo' },
    move('HL06', 2),
    { type: 'redo' },
    { type: 'skip' },
  ])
  assert.equal(scoreStudy(stale).rows[0].invalid, 1)
})
test('rejects malformed, forged, out of order and unfinished records; allows ended prefix and quit', () => {
  const r = record([{ type: 'skip' }])
  assert.equal(scoreStudy(r).rows[0].outcome, 'skipped')
  const bad: unknown[] = [
    { ...r, session: 'name@example.com' },
    { ...r, participant: 'robot' },
    { ...r, score: 10 },
    record([{ type: 'skip' }], 'p2A'),
    record([{ type: 'submit' }]),
    record([{ type: 'skip' }, { type: 'skip' }]),
    { ...r, trials: [{ id: 'p1A', events: [{ at: 180001, event: { type: 'skip' } }] }] },
    { ...r, trials: [{ id: 'p1A', events: [{ at: 179999, event: { type: 'timeout' } }] }] },
    {
      ...r,
      trials: [
        {
          id: 'p1A',
          events: [
            { at: 2, event: { type: 'observe' } },
            { at: 1, event: { type: 'skip' } },
          ],
        },
      ],
    },
    { ...r, trials: [{ id: 'p1A', events: [{ at: 0, event: { type: 'submit', passed: true } }] }] },
    {
      ...r,
      trials: [
        { id: 'p1A', events: [{ at: 0, event: { type: 'quit' } }] },
        { id: 'p2A', events: [{ at: 1, event: { type: 'skip' } }] },
      ],
    },
  ]
  for (const item of bad) assert.throws(() => scoreStudy(item))
  assert.equal(
    scoreStudy({ ...r, trials: [{ id: 'p1A', events: [{ at: 180001, event: { type: 'timeout' } }] }] })
      .rows[0].outcome,
    'timeout',
  )
  assert.equal(scoreStudy(record([{ type: 'quit' }])).rows[0].outcome, 'quit')
})
test('aggregate separates participants, rejects repeated sessions, and includes only successful pairs', () => {
  const tasks = studyTasks(0)
  const trials = tasks.map((task) => {
    const path = shortest(task.spec, task.minimum)!
    return {
      id: task.id,
      events: [
        ...path.map((m, at) => ({ at, event: { type: 'move' as const, ...m } })),
        { at: 10, event: { type: 'submit' as const } },
      ],
    }
  })
  const r: StudyRecord = {
    format: 'forma.study/1',
    session: 'aB09_xY2',
    participant: 'human',
    group: 0,
    trials,
  }
  const summary = summarizeStudy([
    r,
    { ...r, session: 'Cz34_kL9', participant: 'automation', trials: trials.slice(0, 3) },
  ])
  assert.equal(summary.human.trials, 6)
  assert.deepEqual(
    summary.human.pairs.map((p) => p.eligible),
    [1, 1, 1],
  )
  assert.deepEqual(
    summary.automation.pairs.map((p) => p.eligible),
    [0, 0, 0],
  )
  assert.throws(() => summarizeStudy([r, r]))
})

test('extraActions counts attempted business actions only until first compliance', () => {
  const row = scoreStudy(
    record([
      { type: 'observe' },
      { type: 'select' },
      { type: 'hidden' },
      { type: 'undo' },
      { type: 'redo' },
      move('CX17', 3),
      { type: 'submit' },
      move('VN93', 4),
      move('HL06', 2),
      { type: 'undo' },
      { type: 'redo' },
      { type: 'submit' },
    ]),
  ).rows[0]
  assert.equal(row.extraActions, 4)
  assert.equal(row.extra, 0)
  assert.equal(row.invalid, 4)
  assert.equal(
    scoreStudy(record([move('VN93', 4), move('HL06', 2), { type: 'submit' }])).rows[0].extraActions,
    0,
  )
  assert.equal(scoreStudy(record([{ type: 'submit' }, { type: 'skip' }])).rows[0].extraActions, null)
  assert.throws(() => scoreStudy({ ...record([{ type: 'skip' }]), extraActions: 0 }))
  assert.throws(() =>
    scoreStudy(
      record([{ type: 'submit', extraActions: 0 } as unknown as StudyEvent, { type: 'skip' }]),
    ),
  )
})

test('technical interruption is counted separately and absorbs later events and rounds', () => {
  const r = record([move('VN93', 4), { type: 'renderError' }])
  const row = scoreStudy(r).rows[0]
  assert.equal(row.outcome, 'renderError')
  assert.equal(row.moves, 1)
  assert.equal(row.extraActions, null)
  assert.equal(summarizeStudy([r]).human.outcomes.renderError, 1)
  for (const event of ['quit', 'renderError'] as const) {
    assert.throws(() => scoreStudy(record([{ type: event }, { type: 'renderError' }])))
    assert.throws(() =>
      scoreStudy({
        ...r,
        trials: [
          { id: 'p1A', events: [{ at: 0, event: { type: event } }] },
          { id: 'p2A', events: [{ at: 1, event: { type: 'renderError' } }] },
        ],
      }),
    )
  }
})
