import test from 'node:test'
import assert from 'node:assert/strict'
import { activeWorldClock } from '../src/composer/world-clock'
import { StudioSession } from '../src/composer/studio'
import { authorProject } from '../src/composer/application'
const project = authorProject('展台 每2秒检查通道', {
  kind: 'world',
  title: '小展室',
  widthM: 4,
  depthM: 3.5,
  guideName: '',
  guideRole: '',
  click: 'toggle',
  policy: 'none',
  budgetYuan: 0,
  intervalSec: 2,
  items: [{ name: '展台', asset: 'plinth', zone: 'auto', priceYuan: 0 }],
}).project
test('timers pause for drafts, resume remaining time, and do not eat undo or redo', () => {
  const session = new StudioSession(project)
  let now = 0,
    pending: { due: number; callback: () => void } | undefined,
    updates = 0
  const clock = activeWorldClock(
    session,
    (changed) => {
      updates++
      assert.ok(!changed)
    },
    (e) => {
      throw e
    },
    {
      now: () => now,
      schedule(callback, ms) {
        pending = { due: now + ms, callback }
        return 1 as unknown as ReturnType<typeof setTimeout>
      },
      cancel() {
        pending = undefined
      },
    },
  )
  clock.sync()
  const stale = pending!
  now = 900
  clock.sync()
  assert.equal(pending, stale)
  const turn = session.begin()
  clock.sync()
  now = 4000
  stale.callback()
  assert.equal(session.advance(2), false)
  session.preview(turn, project)
  assert.equal(session.advance(2), false)
  session.cancel()
  clock.sync()
  assert.equal(pending!.due, 5100)
  now = 5100
  pending!.callback()
  assert.equal(updates, 1)
  assert.equal(session.current.state.states!.clearChecks, 1)
  assert.equal(session.canUndo, false)
  session.apply({ op: 'click', id: 'i1' })
  for (let i = 0; i < 269; i++) session.advance(2)
  assert.ok(session.save().actions.length < 10)
  assert.deepEqual(StudioSession.reopen(session.save()).current.state, session.current.state)
  assert.ok(session.undo())
  assert.equal(session.current.state.layout.objects[0].fields.chosen, 0)
  session.advance(2)
  assert.ok(session.redo())
  assert.equal(session.current.state.layout.objects[0].fields.chosen, 1)
  assert.equal(session.current.state.states?.clearChecks, 271)
})

test('elapsed timer events survive undo and redo within a world', () => {
  const s = new StudioSession(project)
  s.advance(2)
  s.apply({ op: 'click', id: 'i1' })
  s.advance(10)
  assert.ok(s.undo())
  assert.equal(s.current.state.clockSec, 12)
  assert.equal(s.current.state.states?.clearChecks, 6)
  assert.equal(s.current.state.layout.objects[0].fields.chosen, 0)
  s.advance(2)
  assert.ok(s.redo())
  assert.equal(s.current.state.clockSec, 14)
  assert.equal(s.current.state.states?.clearChecks, 7)
  assert.equal(s.current.state.layout.objects[0].fields.chosen, 1)
  assert.deepEqual(StudioSession.reopen(s.save()).current.state, s.current.state)
})

test('a replacement world does not receive the prior world clock', () => {
  const s = new StudioSession(project)
  s.advance(8)
  const draft = s.preview(s.begin(), project)
  s.adopt(draft)
  s.advance(2)
  assert.ok(s.undo())
  assert.equal(s.current.state.clockSec, 8)
  s.advance(2)
  assert.ok(s.redo())
  assert.equal(s.current.state.clockSec, 2)
  s.advance(2)
  assert.ok(s.undo())
  assert.equal(s.current.state.clockSec, 10)
})

test('passive ticks do not consume the 256 user operation quota and replay correctly', () => {
  const s = new StudioSession(project)
  for (let i = 0; i < 256; i++) s.apply({ op: 'click', id: 'i1' })
  assert.equal(s.save().format, 'forma.app/1')
  s.advance(2)
  assert.equal(s.save().format, 'forma.app/2')
  assert.equal(s.current.state.states?.clearChecks, 1)
  assert.throws(() => s.apply({ op: 'click', id: 'i1' }), /256/)
  assert.deepEqual(StudioSession.reopen(s.save()).current.state, s.current.state)
})

test('clock flush records a partial deadline and reopening keeps remaining time', () => {
  const s = new StudioSession(project)
  let now = 0,
    pending: { due: number; callback: () => void } | undefined
  const fake = {
    now: () => now,
    schedule(callback: () => void, ms: number) {
      pending = { due: now + ms, callback }
      return 1 as unknown as ReturnType<typeof setTimeout>
    },
    cancel() {
      pending = undefined
    },
  }
  const c = activeWorldClock(
    s,
    () => {},
    (e) => {
      throw e
    },
    fake,
  )
  c.sync()
  now = 900
  assert.equal(c.flush(), true)
  assert.equal(s.current.state.clockSec, 0.9)
  const reopened = StudioSession.reopen(s.save())
  const again = activeWorldClock(
    reopened,
    () => {},
    (e) => {
      throw e
    },
    fake,
  )
  again.sync()
  assert.equal(pending!.due, 2000)
  now = 2000
  pending!.callback()
  assert.equal(reopened.current.state.states?.clearChecks, 1)
})

test('undo recomputes elapsed events against restored layout and remains replayable', () => {
  const s = new StudioSession(project)
  s.apply({ op: 'move', id: 'i1', pose: { x: 3.5, z: 1.5, yaw: 0 } })
  assert.equal(s.current.view().clear, false)
  s.advance(4)
  assert.equal(s.current.state.states?.clearChecks, 0)
  assert.ok(s.undo())
  assert.equal(s.current.state.clockSec, 4)
  assert.equal(s.current.state.states?.clearChecks, 2)
  assert.deepEqual(StudioSession.reopen(s.save()).current.state, s.current.state)
  assert.ok(s.redo())
  assert.equal(s.current.state.clockSec, 4)
  assert.equal(s.current.state.states?.clearChecks, 0)
})

test('flush while previewing does not consume pending visible time', () => {
  const s = new StudioSession(project)
  let now = 0,
    pending: { due: number; callback: () => void } | undefined
  const fake = {
    now: () => now,
    schedule(callback: () => void, ms: number) {
      pending = { due: now + ms, callback }
      return 1 as unknown as ReturnType<typeof setTimeout>
    },
    cancel() {
      pending = undefined
    },
  }
  const c = activeWorldClock(
    s,
    () => {},
    (e) => {
      throw e
    },
    fake,
  )
  c.sync()
  now = 900
  const t = s.begin()
  c.sync()
  assert.equal(c.flush(), false)
  assert.equal(s.current.state.clockSec, undefined)
  s.cancel(t)
  c.sync()
  assert.equal(pending!.due, 2000)
})

test('clock flush on unchanged world does not create a fake tick', () => {
  const s = new StudioSession(project)
  let now = 0
  const fake = {
    now: () => now,
    schedule(_callback: () => void, _ms: number) {
      return 1 as unknown as ReturnType<typeof setTimeout>
    },
    cancel() {},
  }
  const c = activeWorldClock(
    s,
    () => {},
    (e) => {
      throw e
    },
    fake,
  )
  c.sync()
  assert.equal(c.flush(), false)
  assert.equal(s.current.state.clockSec, undefined)
})

test('separate operation budgets remain bounded and old readers reject oversized v1 logs', () => {
  const s = new StudioSession(project)
  for (let i = 0; i < 256; i++) {
    s.advance(2)
    s.apply({ op: 'click', id: 'i1' })
  }
  const archive = s.save()
  assert.equal(archive.format, 'forma.app/2')
  assert.equal(archive.actions.length, 512)
  assert.deepEqual(StudioSession.reopen(archive).current.state, s.current.state)
  assert.throws(() => StudioSession.reopen({ ...archive, format: 'forma.app/1' }))
  const before = s.save()
  assert.throws(() => s.advance(2), /定时记录.*256/)
  assert.throws(() => s.apply({ op: 'click', id: 'i1' }), /256/)
  assert.deepEqual(s.save(), before)
})

test('undo preserves a single nanosecond of committed elapsed time', () => {
  const s = new StudioSession(project)
  s.apply({ op: 'click', id: 'i1' })
  s.advance(0.000000001)
  assert.ok(s.undo())
  assert.equal(s.current.state.clockSec, 0.000000001)
  assert.ok(s.redo())
  assert.equal(s.current.state.clockSec, 0.000000001)
})

test('tick compression retains intermediate stateful readings when merging changes results', () => {
  const p = structuredClone(project)
  if (p.kind !== 'script') throw Error('expected script project')
  p.script.changes.push({
    op: 'install',
    tool: {
      title: 'tick count',
      event: 'tick',
      when: '1',
      action: 'show',
      value: 'previous+1',
      unit: '',
      limit: 1,
      anchor: 'wall',
    },
  })
  const s = new StudioSession(p)
  s.advance(2)
  s.advance(2)
  const result = s.current.state.tools.find((t) => t.def.title === 'tick count')
  assert.equal(result?.reading, 3)
  assert.equal(s.save().actions.length, 2)
  assert.deepEqual(StudioSession.reopen(s.save()).current.state, s.current.state)
})

test('undo preserves every passive tick for stateful event tools', () => {
  const p = structuredClone(project)
  if (p.kind !== 'script') throw Error('expected script')
  p.script.changes.push({
    op: 'install',
    tool: {
      title: 'tick count',
      event: 'tick',
      when: '1',
      action: 'show',
      value: 'previous+1',
      unit: '',
      limit: 1,
      anchor: 'wall',
    },
  })
  const s = new StudioSession(p)
  s.apply({ op: 'click', id: 'i1' })
  for (let i = 0; i < 4; i++) s.advance(2)
  assert.equal(s.current.state.tools.find((t) => t.def.title === 'tick count')?.reading, 5)
  assert.ok(s.undo())
  assert.equal(s.current.state.tools.find((t) => t.def.title === 'tick count')?.reading, 5)
  assert.deepEqual(StudioSession.reopen(s.save()).current.state, s.current.state)
})

test('failed timer replay leaves current state and undo history untouched', () => {
  const p = structuredClone(project)
  if (p.kind !== 'script') throw Error('expected script')
  p.script.changes.push({
    op: 'install',
    tool: {
      title: 'deny ticks on restored selection',
      event: 'change',
      when: 'chosen == 0',
      action: 'deny',
      value: '0',
      unit: '',
      limit: 1,
      anchor: 'wall',
      reason: 'blocked',
    },
  })
  const s = new StudioSession(p)
  s.apply({ op: 'click', id: 'i1' })
  s.advance(2)
  const before = s.save(),
    revision = s.revision
  assert.throws(() => s.undo(), /blocked/)
  assert.deepEqual(s.save(), before)
  assert.equal(s.revision, revision)
  assert.equal(s.canUndo, true)
})
