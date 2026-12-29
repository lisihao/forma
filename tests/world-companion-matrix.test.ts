import assert from 'node:assert/strict'
import test from 'node:test'
import world from '../examples/habitat/co-built-home.world.json'
import { homeConfig } from '../plugins/world-co-built-home/config'
import { readHabitat } from '../src/composer/habitat'
import { editHabitat, openHabitat, saveHabitat } from '../src/composer/habitat-session'
import {
  changeHome,
  emptyMemories,
  HomeVisit,
  resolveReward,
  roomRegistry,
  runHomeAction,
} from '../src/habitat/home-runtime'
import { CompanionRoutine } from '../src/world-companion'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { planIntent } from '../src/world-planner/planner'
import { skillActivity } from '../src/world-skills'
import { publicHub } from '../tools/world-compiler'

const ir = parseWorldIR(world)
type Session = ReturnType<typeof openHabitat>['session']
const config = (session: Session) => homeConfig(readHabitat(session.current).spec)!
const room = (session: Session) => roomRegistry(readHabitat(session.current)).snapshot()
const state = (session: Session, id: string) => room(session).entities.find((e) => e.id === id)!.state
const act = (session: Session, target: string, action: string, params = {}) => {
  const result = runHomeAction(session, { target, action, params })
  assert.equal(result.status, 'ok')
  return result
}
const book = (session: Session, action: 'open_book' | 'close_book') => {
  act(session, 'desk_book', 'approach')
  act(session, 'desk_book', action)
}
function queue() {
  const jobs: { run: () => void; cancelled: boolean }[] = []
  return {
    schedule(callback: () => void, _ms: number) {
      const job = { run: callback, cancelled: false }
      jobs.push(job)
      return () => {
        job.cancelled = true
      }
    },
    next() {
      while (jobs.length) {
        const job = jobs.shift()!
        if (!job.cancelled) return job.run()
      }
      assert.fail('expected a scheduled companion action')
    },
    drain() {
      let count = 0
      while (jobs.length) {
        const job = jobs.shift()!
        if (!job.cancelled) job.run()
        assert.ok(++count < 20, 'routine must settle without a loop')
      }
    },
  }
}

async function nightReading(session: Session, style: 'anime' | 'cinema' | 'glamour') {
  act(session, 'desk_lamp', 'approach')
  act(session, 'desk_lamp', 'toggle_light', { on: false })
  const draft = await planIntent(session, ir, '以后晚上我翻开书，就用这只杯子把灯点亮', {
    hub: publicHub,
  })
  assert.equal(draft.status, 'ok')
  if (draft.status !== 'ok') throw Error('planning failed')
  draft.accept()
  assert.equal(state(session, 'desk_lamp').on, false)
  assert.equal(skillActivity(session).count, 0)
  for (const time of ['day', 'dusk'] as const) {
    changeHome(session, { time })
    book(session, 'open_book')
    assert.equal(state(session, 'desk_book').open, true)
    assert.equal(state(session, 'desk_lamp').on, false)
    assert.equal(skillActivity(session).count, 0)
    if (time === 'day') book(session, 'close_book')
  }
  // Entering night with an already-open book is not a new opening edge.
  changeHome(session, { time: 'night' })
  assert.equal(state(session, 'desk_lamp').on, false)
  assert.equal(skillActivity(session).count, 0)
  book(session, 'close_book')
  changeHome(session, { time: 'day' })
  // Nor is entering night with a closed book an opening edge.
  changeHome(session, { time: 'night' })
  assert.equal(state(session, 'desk_lamp').on, false)
  assert.equal(skillActivity(session).count, 0)
  book(session, 'open_book')
  assert.equal(state(session, 'desk_lamp').on, true)
  act(session, 'desk_lamp', 'approach')
  act(session, 'desk_lamp', 'toggle_light', { on: false })
  assert.equal(skillActivity(session).count, 1)
  act(session, 'desk_cup', 'approach')
  act(session, 'desk_cup', 'move_to_surface', { surfaceId: 'window_shelf' })
  changeHome(session, { style: style === 'anime' ? 'cinema' : 'anime' })
  changeHome(session, { style })
  assert.equal(state(session, 'desk_lamp').on, false)
  assert.equal(skillActivity(session).count, 1)
  const reopened = openHabitat(saveHabitat(session, 'co-built-home')).session
  assert.equal(
    readHabitat(reopened.current).spec.character.actor,
    readHabitat(session.current).spec.character.actor,
  )
  assert.equal(state(reopened, 'desk_lamp').on, false)
  assert.equal(skillActivity(reopened).count, 0)
  act(reopened, 'desk_book', 'approach')
  act(reopened, 'desk_book', 'close_book')
  assert.equal(skillActivity(reopened).count, 0)
  const userStance = room(reopened).actor
  act(reopened, 'desk_book', 'open_book')
  assert.equal(state(reopened, 'desk_lamp').on, true)
  assert.equal(skillActivity(reopened).count, 1)
  const trace = skillActivity(reopened).traces[0]
  assert.equal(trace.status, 'ok')
  assert.deepEqual(
    trace.steps.map((s) => [s.target, s.action]),
    [
      ['desk_cup', 'approach'],
      ['desk_cup', 'lamp_remote'],
    ],
  )
  assert.equal(trace.steps[1].on, 'window_shelf')
  assert.deepEqual(room(reopened).actor, userStance)
  assert.equal(
    runHomeAction(reopened, { target: 'desk_book', action: 'open_book' }).status,
    'precondition_failed',
  )
  assert.equal(skillActivity(reopened).count, 1)
  // Undo/redo must restore the settled result without replaying the trigger.
  assert.ok(reopened.undo())
  assert.equal(state(reopened, 'desk_book').open, false)
  assert.equal(state(reopened, 'desk_lamp').on, false)
  assert.ok(reopened.redo())
  assert.equal(state(reopened, 'desk_book').open, true)
  assert.equal(state(reopened, 'desk_lamp').on, true)
  assert.equal(skillActivity(reopened).count, 1)
  return reopened
}

async function interruption(session: Session, skip: boolean) {
  const tasks = queue()
  const routine = new CompanionRoutine(session, { schedule: tasks.schedule })
  const visit = new HomeVisit(routine)
  const before = room(session).actor
  const activity = skillActivity(session).count
  routine.start()
  assert.equal(routine.snapshot().goal, 'close_book')
  assert.equal(routine.snapshot().phase, 'approaching')
  tasks.next()
  assert.equal(routine.snapshot().phase, 'acting')
  assert.equal(state(session, 'desk_book').open, true)
  if (!skip) {
    routine.pause()
    assert.equal(routine.snapshot().phase, 'paused')
    assert.equal(routine.snapshot().pausedGoal, 'close_book')
    assert.equal(routine.snapshot().held, null)
    tasks.drain()
    assert.equal(state(session, 'desk_book').open, true)
  }
  const home = config(session)
  const trip = visit.enter(home, home.cartridges[0].id)
  assert.equal(routine.snapshot().phase, 'paused')
  assert.equal(routine.snapshot().pausedGoal, 'close_book')
  assert.equal(routine.snapshot().held, null)
  tasks.drain()
  assert.equal(state(session, 'desk_book').open, true)
  assert.equal(visit.current.control, 'user')
  assert.equal(visit.control(trip, home, 'companion-guided'), true)
  assert.equal(visit.current.control, 'companion-guided')
  routine.resume()
  routine.start()
  assert.equal(routine.snapshot().phase, 'paused')
  assert.equal(visit.control(trip, home, 'user'), true)
  assert.equal(visit.current.control, 'user')
  if (skip) book(session, 'close_book')
  const reward = await resolveReward(home.cartridges[0].reward, publicHub)
  visit.leave(trip, { outcome: 'exit', score: 0 }, home, reward, emptyMemories())
  assert.equal(visit.current.control, 'user')
  if (skip) {
    assert.equal(routine.snapshot().phase, 'finished')
    assert.equal(routine.snapshot().outcome, 'skipped')
  } else {
    assert.equal(routine.snapshot().phase, 'paused')
    routine.resume()
  }
  tasks.drain()
  assert.equal(state(session, 'desk_book').open, false)
  assert.equal(routine.snapshot().outcome, skip ? 'skipped' : 'completed')
  assert.deepEqual(room(session).actor, before)
  assert.equal(skillActivity(session).count, activity)
  if (!skip) {
    assert.ok(session.undo())
    assert.equal(state(session, 'desk_book').open, true)
    assert.ok(session.redo())
    assert.equal(state(session, 'desk_book').open, false)
    assert.equal(skillActivity(session).count, activity)
    tasks.drain()
    assert.equal(state(session, 'desk_book').open, false)
  }
  const outcome = {
    open: state(session, 'desk_book').open,
    lamp: state(session, 'desk_lamp').on,
    activity: skillActivity(session).count,
    outcome: routine.snapshot().outcome,
    control: visit.current.control,
  }
  routine.dispose()
  tasks.drain()
  return outcome
}

test('night reading and interrupted companion work have the same business result for four actors and three styles', async () => {
  let baseline: unknown
  for (const actor of ['anime-code', 'vrm', 'turntable', 'splat-gnm']) {
    for (const style of ['anime', 'cinema', 'glamour'] as const) {
      const session = openHabitat((await assembleAssets(ir, publicHub)).spec).session
      editHabitat(session, (spec) => {
        spec.character.actor = actor
      })
      changeHome(session, { style })
      const reopened = await nightReading(session, style)
      const completed = await interruption(reopened, false)
      // Reopen the book for a second interruption where the user completes the goal while away.
      book(reopened, 'open_book')
      const skipped = await interruption(reopened, true)
      const outcome = { completed, skipped }
      if (!baseline) baseline = outcome
      else assert.deepEqual(outcome, baseline, `${actor}/${style}`)
    }
  }
})
