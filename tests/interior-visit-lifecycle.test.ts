import test from 'node:test'
import assert from 'node:assert/strict'
import { assemblySchema } from '../src/composer/assembly'
import { createInteriorVisitApp } from '../src/habitat/interior-visit-app'
import type { InteriorPose } from '../src/habitat/navigation'

function config(width = 3) {
  return assemblySchema.parse({
    scale: 0.1,
    design: {
      parameters: [],
      steps: [
        {
          id: 'floor',
          title: 'Floor',
          pieces: [{ size: [width, 0.2, 3], at: [0, 0, 0], finish: 'stone' }],
        },
      ],
    },
  })
}
test('pause releases control and session save reopens paused at the recorded view', () => {
  let current = config(),
    inside = false,
    restores = 0
  const pose: InteriorPose = { position: [1, 2, 3], quaternion: [0, 0, 0, 1], zoom: 1.2 }
  const app = createInteriorVisitApp({
    current: () => current,
    enter: (_c, restored) => {
      inside = true
      if (restored) {
        assert.deepEqual(restored, pose)
        restores++
      }
      return true
    },
    exit: () => {
      inside = false
    },
    pose: () => (inside ? pose : undefined),
  })
  app.open('model', current)
  assert.equal(app.phase, 'active')
  app.pause()
  assert.equal(inside, false)
  assert.equal(app.phase, 'paused')
  app.save()
  app.resume()
  assert.equal(restores, 1)
  app.close()
  app.reopen()
  assert.equal(app.phase, 'paused')
  assert.equal(inside, false)
  app.resume()
  assert.equal(restores, 2)
  app.close()
  current = config(4)
  assert.throws(() => app.reopen(), /模型已更改/)
  assert.equal(app.phase, 'closed')
  assert.equal(inside, false)
})

test('reopening rejects foreign, malformed and stale records before taking control', () => {
  let current = config(),
    entered = 0
  const pose: InteriorPose = { position: [1, 2, 3], quaternion: [0, 0, 0, 1], zoom: 1 }
  const app = createInteriorVisitApp({
    current: (id) => (id === 'model' ? current : undefined),
    enter: () => {
      entered++
      return true
    },
    exit: () => {},
    pose: () => pose,
  })
  app.open('model', current)
  const record = app.save()
  app.close()
  assert.throws(() => app.reopen({ ...record, objectId: 'different' }), /不匹配/)
  assert.throws(() => app.reopen({ ...record, version: 99 }))
  current = config(4)
  assert.throws(() => app.reopen(record), /模型已更改/)
  assert.equal(entered, 1)
  assert.equal(app.phase, 'closed')
})
