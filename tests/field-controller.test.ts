import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TrialController } from '../src/field/trial-controller'
import { scoreStudy } from '../src/field/study'

const make = () => new TrialController(0, 'human', 'aB09_xY2')

test('phase, actual session, immutable public snapshots, undo and submit', () => {
  const c = make()
  assert.equal(c.phase, 'brief')
  assert.equal(c.task.id, 'p1A')
  assert.equal(c.index, 0)
  assert.throws(() => c.app.move('VN93', 4), /控制器/)
  assert.throws(() => Object.defineProperty(c.app, 'workspace', { value: null }), /控制器/)
  const task = c.task
  task.spec.slots[0] = []
  assert.equal(c.task.spec.slots[0].length, 2)
  c.start(100.5)
  assert.throws(() => c.start(101), /不能开始/)
  assert.equal(c.dispatch({ type: 'submit' }, 101).message, '尚未满足交付规则')
  assert.match(c.dispatch({ type: 'move', id: 'CX17', dest: 3 }, 102).message!, /顶层/)
  assert.equal(c.dispatch({ type: 'move', id: 'VN93', dest: 4 }, 103).changed, true)
  assert.equal(c.dispatch({ type: 'undo' }, 104).changed, true)
  assert.equal(c.dispatch({ type: 'redo' }, 105).changed, true)
  c.dispatch({ type: 'hidden' }, 106)
  c.dispatch({ type: 'move', id: 'HL06', dest: 2 }, 107)
  assert.equal(c.app.assessment.complete, true)
  assert.equal(c.record.trials.length, 0)
  assert.deepEqual(c.dispatch({ type: 'submit' }, 108), { changed: false, ended: true })
  assert.equal(c.phase, 'between')
  assert.equal(c.index, 1)
  assert.equal(c.task.id, 'p2A')
  assert.equal(c.app.assessment.complete, false)
  assert.equal(c.score.rows[0].invalid, 2)
  assert.equal(c.score.rows[0].interrupted, true)
  assert.equal(c.score.rows[0].elapsedMs, 7)
  const record = c.record
  record.trials[0].events.length = 0
  assert.ok(c.record.trials[0].events.length > 0)
  assert.deepEqual(c.dispatch({ type: 'submit' }, 109), {
    changed: false,
    ended: false,
    message: '当前没有进行中的试验',
  })
  assert.equal(c.record.trials.length, 1)
})

test('timeout takes priority, poll and remaining respect monotonic clock and next round', () => {
  const c = make()
  assert.equal(c.remainingMs(10), 180000)
  c.start(10)
  assert.equal(c.dispatch({ type: 'timeout' }, 11).ended, false)
  assert.equal(c.remainingMs(100.5), 179909.5)
  assert.throws(() => c.poll(100), /倒退/)
  assert.throws(() => c.remainingMs(NaN), /时间/)
  assert.equal(c.poll(180009), false)
  assert.deepEqual(c.dispatch({ type: 'move', id: 'VN93', dest: 4 }, 180010), {
    changed: false,
    ended: true,
    message: '本轮已超时',
  })
  assert.equal(c.score.rows[0].outcome, 'timeout')
  assert.equal(c.score.rows[0].elapsedMs, 180000)
  assert.equal(c.score.rows[0].moves, 0)
  assert.equal(c.poll(180011), false)
  c.start(180012)
  assert.equal(c.poll(360012), true)
  assert.equal(c.score.rows[1].outcome, 'timeout')
})

test('quit and normal completion absorb events and preserve last task', () => {
  const q = make()
  q.start(1)
  q.dispatch({ type: 'quit' }, 2)
  assert.equal(q.phase, 'done')
  assert.equal(q.index, 0)
  assert.equal(q.score.rows[0].outcome, 'quit')
  assert.equal(q.remainingMs(3), 0)
  assert.equal(q.dispatch({ type: 'submit' }, 4).ended, false)
  assert.throws(() => q.start(5), /不能开始/)
  const c = make()
  for (let i = 0; i < 6; i++) {
    c.start(i * 10)
    c.dispatch({ type: 'skip' }, i * 10 + 1)
  }
  assert.equal(c.phase, 'done')
  assert.equal(c.index, 5)
  assert.equal(c.task.id, 'p3B')
  assert.equal(c.record.trials.length, 6)
  assert.equal(c.score.rows.length, 6)
})

test('workspace and replay agree after undo history overflow', () => {
  const c = make()
  c.start(0)
  for (let i = 0; i < 65; i++)
    assert.equal(
      c.dispatch({ type: 'move', id: 'FX24', dest: i % 2 === 0 ? 3 : 0 }, i + 1).changed,
      true,
    )
  for (let i = 0; i < 64; i++) assert.equal(c.dispatch({ type: 'undo' }, i + 66).changed, true)
  assert.equal(c.app.canUndo, false)
  assert.equal(c.dispatch({ type: 'undo' }, 130).changed, false)
  assert.deepEqual(c.app.spec.slots[3], ['FX24'])
  c.dispatch({ type: 'skip' }, 131)
  const row = scoreStudy(c.record).rows[0]
  assert.equal(row.moves, 65)
  assert.equal(row.undos, 64)
  assert.equal(row.invalid, 1)
})

test('event cap reserves a terminal entry and rejects malformed input without recording', () => {
  assert.throws(() => new TrialController(4, 'human', 'aB09_xY2'))
  assert.throws(() => new TrialController(0, 'human', 'person@example.com'))
  const c = make()
  c.start(0)
  assert.throws(() => c.dispatch({ type: 'move', id: 'bad id', dest: 1 }, 1), /无效/)
  for (let i = 0; i < 9999; i++) c.dispatch({ type: 'observe' }, i + 2)
  assert.match(c.dispatch({ type: 'observe' }, 10001).message!, /上限/)
  assert.match(c.dispatch({ type: 'submit' }, 10002).message!, /上限/)
  assert.equal(c.dispatch({ type: 'skip' }, 10003).ended, true)
  assert.equal(c.record.trials[0].events.length, 10000)
  assert.equal(c.score.rows[0].observations, 9999)
})

test('renderError preserves prior rounds and current attempts and stops the session', () => {
  const c = make()
  c.start(0)
  c.dispatch({ type: 'skip' }, 1)
  c.start(2)
  c.dispatch({ type: 'observe' }, 3)
  c.dispatch({ type: 'move', id: 'CX17', dest: 3 }, 4)
  assert.deepEqual(c.dispatch({ type: 'renderError' }, 5), { changed: false, ended: true })
  assert.equal(c.phase, 'done')
  assert.equal(c.index, 1)
  assert.deepEqual(
    c.score.rows.map((row) => row.outcome),
    ['skipped', 'renderError'],
  )
  assert.equal(c.score.rows[1].observations, 1)
  assert.equal(c.score.rows[1].invalid, 1)
  assert.equal(c.score.rows[1].extraActions, null)
  assert.equal(c.dispatch({ type: 'renderError' }, 6).ended, false)
  assert.equal(c.record.trials.length, 2)
  assert.throws(() => c.start(7))
})

test('controller records extra attempts and freezes extraActions on first compliance', () => {
  const c = make()
  c.start(0)
  c.dispatch({ type: 'submit' }, 1)
  c.dispatch({ type: 'move', id: 'CX17', dest: 3 }, 2)
  c.dispatch({ type: 'move', id: 'VN93', dest: 4 }, 3)
  c.dispatch({ type: 'undo' }, 4)
  c.dispatch({ type: 'redo' }, 5)
  c.dispatch({ type: 'move', id: 'HL06', dest: 2 }, 6)
  c.dispatch({ type: 'undo' }, 7)
  c.dispatch({ type: 'redo' }, 8)
  c.dispatch({ type: 'submit' }, 9)
  assert.equal(c.score.rows[0].extraActions, 4)
})
