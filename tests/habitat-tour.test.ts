import { test } from 'node:test'
import assert from 'node:assert/strict'
import { liveTour, story, type TourCue, type TourState } from '../src/habitat/tour'

function player(reject?: TourCue) {
  let t = 0
  const timers = new Set<{ at: number; fn: () => void }>()
  const states: TourState[] = []
  const applied: TourCue[] = []
  const failures: unknown[] = []
  const tour = liveTour(
    (cue) => {
      applied.push(cue)
      if (cue === reject) throw Error('step failed')
    },
    (s) => states.push(s),
    (e) => failures.push(e),
    {
      now: () => t,
      after(ms, fn) {
        const entry = { at: t + ms, fn }
        timers.add(entry)
        return () => {
          timers.delete(entry)
        }
      },
    },
  )
  const next = () => {
    assert.equal(timers.size, 1)
    const [timer] = timers
    timers.delete(timer)
    t = timer.at
    timer.fn()
  }
  return { tour, states, applied, failures, timers, next }
}
test('tour has one live timer, a bounded duration, deterministic actions and no finish heartbeat', () => {
  const p = player()
  assert.equal(p.tour.read().phase, 'idle')
  p.tour.play()
  for (let i = 1; i < story.length; i++) {
    assert.ok(story[i][0] > story[i - 1][0])
    p.next()
  }
  assert.deepEqual(
    p.applied,
    story.map((s) => s[1]),
  )
  const end = p.tour.read()
  assert.equal(end.phase, 'finished')
  assert.ok(end.elapsed >= 60000 && end.elapsed <= 90000)
  assert.equal(p.timers.size, 0)
  assert.deepEqual(p.failures, [])
})
test('interruption, replay and exit invalidate even an already queued callback', () => {
  const p = player()
  p.tour.play()
  p.next()
  const [old] = p.timers
  p.tour.interrupt()
  assert.equal(p.tour.read().phase, 'interrupted')
  assert.equal(p.timers.size, 0)
  old.fn()
  assert.equal(p.applied.at(-1), 'enter')
  p.tour.play()
  const [second] = p.timers
  p.tour.play()
  old.fn()
  second.fn()
  assert.equal(p.timers.size, 1)
  assert.deepEqual(p.applied, ['table', 'enter', 'table', 'table'])
  const [last] = p.timers
  p.tour.exit()
  last.fn()
  assert.equal(p.timers.size, 0)
  assert.equal(p.tour.read().phase, 'idle')
})
test('a failed proof cannot advance to adoption', () => {
  const p = player('proof')
  p.tour.play()
  for (let i = 1; i < story.length && p.timers.size; i++) p.next()
  assert.equal(p.applied.at(-1), 'proof')
  assert.equal(p.timers.size, 0)
  assert.equal(p.tour.read().phase, 'interrupted')
  assert.equal(p.failures.length, 1)
})
