import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { ObjectAppController, type ObjectAppAdapter } from '../src/composer/object-app'

test('one reusable lifecycle controls two different object apps and reopens without taking control', () => {
  const calls: string[] = []
  const make = (name: string): ObjectAppAdapter => ({
    enter: (s) => calls.push(name + ':enter:' + JSON.stringify(s)),
    pause: () => calls.push(name + ':pause'),
    resume: () => calls.push(name + ':resume'),
    exit: () => calls.push(name + ':exit'),
    save: () => ({ page: 2 }),
  })
  const adapters = new Map([
    ['building', make('building')],
    ['document', make('document')],
  ])
  const a = new ObjectAppController((id) => adapters.get(id))
  a.open({
    version: 1,
    appId: 'building',
    objectId: 'model-a',
    controller: 'userAvatar',
    state: { room: 1 },
  })
  assert.equal(a.owner, 'userAvatar')
  assert.throws(() =>
    a.open({ version: 1, appId: 'document', objectId: 'book', controller: 'userAvatar', state: {} }),
  )
  a.pause()
  assert.equal(a.owner, undefined)
  const saved = JSON.parse(JSON.stringify(a.save()))
  a.resume()
  a.close()
  const b = new ObjectAppController((id) => adapters.get(id))
  b.restore(saved)
  assert.equal(b.phase, 'paused')
  assert.equal(b.owner, undefined)
  b.resume()
  assert.equal(b.owner, 'userAvatar')
  b.close()
  b.open({
    version: 1,
    appId: 'document',
    objectId: 'book',
    controller: 'aiCompanion',
    state: { page: 1 },
  })
  assert.equal(b.owner, 'aiCompanion')
  b.close()
  assert.deepEqual(calls, [
    'building:enter:{"room":1}',
    'building:pause',
    'building:resume',
    'building:exit',
    'building:enter:{"page":2}',
    'building:exit',
    'document:enter:{"page":1}',
    'document:exit',
  ])
})

test('reject unknown versions, unknown apps and non-JSON state without claiming control', () => {
  const c = new ObjectAppController(() => undefined)
  assert.throws(() =>
    c.restore({ version: 2, appId: 'x', objectId: 'y', controller: 'userAvatar', state: {} }),
  )
  assert.throws(() =>
    c.restore({
      version: 1,
      appId: 'x',
      objectId: 'y',
      controller: 'userAvatar',
      state: { x: undefined },
    }),
  )
  assert.throws(() =>
    c.restore({ version: 1, appId: 'x', objectId: 'y', controller: 'userAvatar', state: {} }),
  )
  assert.equal(c.phase, 'closed')
})
