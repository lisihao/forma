import assert from 'node:assert/strict'
import test from 'node:test'
import world from '../examples/habitat/co-built-home.world.json'
import { homeConfig, homeSchema, type HomeConfig } from '../plugins/world-co-built-home/config'
import { readHabitat } from '../src/composer/habitat'
import { editHabitat, openHabitat } from '../src/composer/habitat-session'
import { companionRegistry, roomRegistry } from '../src/habitat/home-room'
import { HomeVisit, runHomeAction, shareHome } from '../src/habitat/home-runtime'
import { CompanionRoutine, isTakeover } from '../src/world-companion'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { verifyAction } from '../src/world-query'
import { invokeSkill, saveSkill, skillActivity } from '../src/world-skills'
import { publicHub } from '../tools/world-compiler'

const source = parseWorldIR(world)
async function setup(prepare?: (config: HomeConfig) => void) {
  const { session } = openHabitat((await assembleAssets(source, publicHub)).spec)
  const change = (update: (config: HomeConfig) => void) =>
    editHabitat(session, (spec) => {
      const config = homeConfig(spec)!
      update(config)
      spec.widgets!.find((w) => w.id === 'home_console')!.config = homeSchema.parse(config)
    })
  if (prepare) change(prepare)
  const view = () => readHabitat(session.current)
  const user = () => roomRegistry(view()).snapshot().actor
  const facts = () => homeConfig(view().spec)!.entities!
  const act = (target: string, action: string, params = {}) => {
    const result = runHomeAction(session, { target, action, params })
    assert.equal(result.status, 'ok', result.status === 'ok' ? '' : result.reason)
  }
  // Keep cancelled functions addressable to simulate a callback that was already queued.
  const jobs: Array<{ run(): void; cancelled: boolean }> = []
  let notifications = 0
  const routine = new CompanionRoutine(session, {
    schedule(run) {
      const job = { run, cancelled: false }
      jobs.push(job)
      return () => {
        job.cancelled = true
      }
    },
    changed() {
      notifications++
    },
  })
  return { session, change, view, user, facts, act, routine, jobs, notified: () => notifications }
}

test('companion reach never borrows the traveller, even when the user is beside the book', async () => {
  const { session, view, user, facts, act, routine, jobs } = await setup((config) => {
    config.aiCompanion.home.origin = [6, 1, 1]
    config.aiCompanion.capabilities.reach = 0.1
    config.userAvatar.capabilities.reach = 10
  })
  act('desk_book', 'open_book')
  const request = { target: 'desk_book', action: 'close_book' }
  assert.equal(verifyAction(roomRegistry(view()), request).status, 'ok')
  const host = companionRegistry(view())
  assert.equal(verifyAction(host, request).status, 'unreachable')
  assert.deepEqual(host.snapshot().actor.origin, [6, 1, 1])
  const before = session.save(),
    stance = user(),
    revision = session.revision
  routine.start()
  jobs[0].run()
  jobs[1].run()
  assert.equal(routine.snapshot().outcome, 'blocked')
  assert.match(routine.snapshot().reason, /超出可达范围/)
  assert.equal(facts().open, true)
  assert.deepEqual(user(), stance)
  assert.deepEqual(session.save(), before)
  assert.equal(session.revision, revision)
  assert.equal(jobs.length, 2)
})

test('a queued callback cannot escape a pause, resume, history change, busy preview or disposal', async () => {
  const { session, act, routine, jobs, notified } = await setup()
  act('desk_book', 'open_book')
  const before = session.save()
  const visit = new HomeVisit(routine)
  routine.start()
  routine.start()
  assert.equal(visit.current.control, 'autonomous')
  assert.equal(jobs.length, 1)
  jobs[0].run()
  assert.equal(routine.snapshot().phase, 'acting')
  assert.ok(routine.pause())
  assert.ok(!routine.pause())
  assert.equal(visit.current.control, 'user')
  assert.equal(routine.snapshot().target, null)
  assert.equal(routine.snapshot().held, null)
  assert.ok(jobs[1].cancelled)
  routine.resume()
  jobs[1].run()
  jobs[0].run()
  assert.equal(notified(), 1)
  assert.deepEqual(session.save(), before)
  assert.equal(routine.snapshot().phase, 'approaching')
  jobs[2].run()
  assert.ok(session.undo())
  assert.ok(session.redo())
  jobs[3].run()
  assert.deepEqual(session.save(), before)
  assert.equal(routine.snapshot().phase, 'paused')
  routine.resume()
  const turn = session.begin()
  jobs[4].run()
  assert.equal(routine.snapshot().phase, 'paused')
  assert.ok(session.awaiting(turn))
  session.cancel(turn)
  routine.resume()
  routine.dispose()
  assert.ok(jobs[5].cancelled)
  jobs[5].run()
  routine.resume()
  routine.start()
  assert.equal(jobs.length, 6)
  assert.deepEqual(session.save(), before)
})

test('new shelf location is approached before closing, even while the user sits far away', async () => {
  const { session, act, routine, jobs, facts, user } = await setup()
  act('desk_book', 'open_book')
  routine.start()
  routine.pause()
  act('desk_book', 'move_to_surface', { surfaceId: 'window_shelf' })
  act('reading_chair', 'approach')
  act('reading_chair', 'sit')
  const stance = user(),
    moved = session.save()
  routine.returned()
  assert.equal(routine.snapshot().phase, 'paused')
  assert.equal(routine.snapshot().on, 'window_shelf')
  assert.match(routine.snapshot().reason, /位置变了/)
  assert.equal(routine.snapshot().target, null)
  assert.equal(session.revision, 4)
  routine.resume()
  jobs[1].run()
  assert.equal(routine.snapshot().stance.at, 'shelf')
  assert.deepEqual(session.save(), moved)
  jobs[2].run()
  assert.equal(routine.snapshot().outcome, 'completed')
  assert.equal(facts().open, false)
  assert.equal(facts().bookOn, 'window_shelf')
  assert.deepEqual(user(), stance)
  assert.ok(session.undo())
  assert.deepEqual(session.save(), moved)
  assert.ok(session.redo())
  assert.equal(facts().open, false)
  assert.equal(jobs.length, 3)
})

test('cup already put away is skipped; an occupied shelf is not overwritten; a fresh task is undoable', async () => {
  const { session, routine, jobs, act, user, facts } = await setup()
  routine.start()
  jobs[0].run()
  assert.equal(routine.snapshot().goal, 'store_cup')
  assert.equal(routine.snapshot().held, 'desk_cup')
  routine.pause()
  assert.equal(routine.snapshot().held, null)
  act('desk_cup', 'move_to_surface', { surfaceId: 'window_shelf' })
  const saved = session.save()
  routine.resume()
  assert.equal(routine.snapshot().outcome, 'skipped')
  assert.deepEqual(session.save(), saved)
  assert.ok(session.undo())
  act('desk_book', 'move_to_surface', { surfaceId: 'window_shelf' })
  routine.start()
  assert.equal(routine.snapshot().outcome, 'blocked')
  assert.equal(facts().cupOn, 'study_desk')
  assert.ok(session.undo())
  const before = user()
  routine.start()
  jobs[2].run()
  jobs[3].run()
  assert.deepEqual(routine.snapshot().steps, ['approach', 'move_to_surface'])
  assert.equal(facts().cupOn, 'window_shelf')
  assert.equal(routine.snapshot().stance.at, 'shelf')
  assert.deepEqual(user(), before)
  assert.ok(session.undo())
  assert.deepEqual(user(), before)
  assert.ok(session.redo())
  assert.equal(facts().cupOn, 'window_shelf')
  assert.equal(jobs.length, 4)
})

test('a companion commit and derived rules share one undo; a counter-rule cannot restart the routine', async () => {
  const { session, act, routine, jobs, facts, user } = await setup()
  act('desk_book', 'open_book')
  act('reading_chair', 'approach')
  saveSkill(
    session,
    { steps: [{ op: 'act', target: 'desk_book', action: 'open_book' }] },
    {
      executor: 'aiCompanion',
      trigger: { type: 'entity_state_changed', target: 'desk_book', field: 'open', to: false },
    },
  )
  const stance = user()
  const before = session.save(),
    rev = session.revision
  routine.start()
  jobs[0].run()
  jobs[1].run()
  const activity = skillActivity(session)
  assert.equal(activity.count, 1)
  assert.equal(activity.traces[0].executor, 'aiCompanion')
  assert.equal(activity.traces[0].status, 'ok')
  assert.equal(facts().open, true)
  assert.equal(routine.snapshot().outcome, 'blocked')
  assert.equal(session.revision, rev + 1)
  assert.deepEqual(user(), stance)
  assert.ok(session.undo())
  assert.deepEqual(session.save(), before)
  assert.ok(session.redo())
  assert.deepEqual(skillActivity(session), activity)
  assert.equal(jobs.length, 2)
})

test('an interrupted goal belongs to the original identity pair and never to the shared archive', async () => {
  const { session, routine, change, jobs } = await setup()
  routine.start()
  routine.pause('private-routine-sentinel')
  const shared = shareHome(session, 'co-built-home', source)
  assert.doesNotMatch(JSON.stringify(shared), /private-routine-sentinel|pausedGoal|store_cup/)
  assert.equal(new CompanionRoutine(openHabitat(shared).session).snapshot().phase, 'idle')
  change((config) => {
    config.aiCompanion.id = 'someone_else'
  })
  routine.resume()
  assert.equal(routine.snapshot().outcome, 'blocked')
  assert.equal(jobs.length, 1)
})

test('local takeover is an exact utterance and cannot consume ordinary planner commands', () => {
  for (const text of ['等一下', '先别收', '请先别收书。', '接管', '暂停']) assert.ok(isTakeover(text))
  for (const text of ['暂停唱机', '不要暂停', '先别收书然后关灯', '等一下再给我开灯'])
    assert.ok(!isTakeover(text))
})

test('legacy v1 rules keep traveller reach when a companion action creates the edge', async () => {
  const { session, act, routine, jobs, user } = await setup((config) => {
    config.userAvatar.capabilities.reach = 10
    config.aiCompanion.capabilities.reach = 1.2
  })
  act('desk_book', 'open_book')
  saveSkill(
    session,
    { steps: [{ op: 'act', target: 'reading_chair', action: 'sit' }] },
    {
      trigger: { type: 'entity_state_changed', target: 'desk_book', field: 'open', to: false },
    },
  )
  const before = session.save()
  routine.start()
  jobs[0].run()
  jobs[1].run()
  assert.equal(skillActivity(session).traces[0].status, 'ok')
  assert.equal(user().at, 'seated')
  assert.equal(routine.snapshot().stance.at, 'desk')
  assert.ok(session.undo())
  assert.deepEqual(session.save(), before)
})

test('explicit companion rules use the last live stance, with no leaked movement from rejected drafts', async () => {
  const { session, act, routine, jobs, facts, user } = await setup()
  act('desk_book', 'open_book')
  routine.start()
  jobs[0].run()
  jobs[1].run()
  assert.equal(routine.snapshot().stance.at, 'desk')
  const stance = user()
  const refused = saveSkill(
    session,
    {
      steps: [
        { op: 'act', target: 'reading_chair', action: 'approach' },
        { op: 'act', target: 'desk_book', action: 'open_book' },
      ],
    },
    { executor: 'aiCompanion' },
  )
  const revision = session.revision
  assert.equal(invokeSkill(session, refused.id).status, 'unreachable')
  assert.equal(routine.snapshot().stance.at, 'desk')
  assert.equal(session.revision, revision)
  saveSkill(
    session,
    { steps: [{ op: 'act', target: 'desk_book', action: 'close_book' }] },
    {
      executor: 'aiCompanion',
      trigger: { type: 'entity_state_changed', target: 'desk_book', field: 'open', to: true },
    },
  )
  act('desk_book', 'open_book')
  assert.equal(skillActivity(session).traces[0].status, 'ok')
  assert.equal(facts().open, false)
  assert.deepEqual(user(), stance)
})

test('autonomous companion actions match aiCompanion triggers and never fire userAvatar triggers', async () => {
  const { session, act, routine, jobs } = await setup()
  act('desk_book', 'open_book')
  const userRule = saveSkill(
    session,
    { steps: [{ op: 'act', target: 'desk_lamp', action: 'toggle_light', params: { on: false } }] },
    {
      trigger: {
        type: 'entity_state_changed',
        target: 'desk_book',
        field: 'open',
        to: false,
        actor: 'userAvatar',
      },
    },
  )
  const companionRule = saveSkill(
    session,
    { steps: [{ op: 'act', target: 'desk_lamp', action: 'toggle_light', params: { on: false } }] },
    {
      trigger: {
        type: 'entity_state_changed',
        target: 'desk_book',
        field: 'open',
        to: false,
        actor: 'aiCompanion',
      },
    },
  )
  routine.start()
  jobs[0].run()
  jobs[1].run()
  assert.equal(skillActivity(session).count, 1)
  assert.equal(skillActivity(session).traces[0].id, companionRule.id)
  assert.notEqual(skillActivity(session).traces[0].id, userRule.id)

  // Reset lamp and book, then let the user close the book: only userRule fires.
  act('desk_lamp', 'approach')
  act('desk_lamp', 'toggle_light', { on: true })
  act('desk_book', 'approach')
  act('desk_book', 'open_book')
  const beforeUserClose = skillActivity(session).count
  act('desk_book', 'close_book')
  assert.equal(skillActivity(session).count, beforeUserClose + 1)
  assert.equal(skillActivity(session).traces[0].id, userRule.id)
})
