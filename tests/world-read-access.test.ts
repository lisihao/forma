import assert from 'node:assert/strict'
import test from 'node:test'
import { createReadAccess } from '../src/world-query/read-access'
import type { SceneEntity, WorldSnapshot } from '../src/world-query/schema'

const entity = (id: string, instanceOf = 'asset://test/object@1'): SceneEntity => ({
  id,
  instanceOf,
  kind: 'panel',
  labels: { zh: id, en: id },
  aliases: { zh: [], en: [] },
  tags: [],
  state: { widthMm: 1800, count: 7, active: true, secret: 'private' },
  position: [0, 0, 0],
  bounds: [1, 1, 1],
  relations: [],
  capabilities: [],
})

function setup() {
  const world: WorldSnapshot = {
    actor: { at: 'origin', origin: [0, 0, 0], reach: 2 },
    entities: [entity('alpha'), entity('beta')],
  }
  return { world, access: createReadAccess(() => world) }
}

test('entity grants limit consumer, target and fields while reading current detached values', () => {
  const { world, access } = setup()
  access.grant('reader', 'alpha', ['id', 'widthMm', 'active'])
  assert.deepEqual(access.read('reader', 'alpha', ['id', 'widthMm']), {
    status: 'ok',
    values: { id: 'alpha', widthMm: 1800 },
  })
  assert.deepEqual(access.read('other', 'alpha', ['widthMm']), { status: 'unauthorized' })
  assert.deepEqual(access.read('reader', 'beta', ['widthMm']), { status: 'unauthorized' })
  assert.deepEqual(access.read('reader', 'alpha', ['secret']), { status: 'unauthorized' })
  assert.throws(() => access.grant('reader', 'alpha', ['unknown']))
  world.entities[0].state.widthMm = 2400
  const result = access.read('reader', 'alpha', ['widthMm'])
  assert.deepEqual(result, { status: 'ok', values: { widthMm: 2400 } })
  if (result.status === 'ok') result.values.widthMm = 42
  assert.equal(world.entities[0].state.widthMm, 2400)
  delete world.entities[0].state.widthMm
  assert.deepEqual(access.read('reader', 'alpha', ['widthMm']), { status: 'missing_data' })
})

test('different consumers can choose independent instances and changing one grant does not expand the other', () => {
  const { access } = setup()
  access.grant('first', 'alpha', ['count'])
  access.grant('second', 'beta', ['widthMm'])
  access.grant('first', 'beta', ['active'])
  assert.deepEqual(access.read('first', 'alpha', ['count']), { status: 'unauthorized' })
  assert.deepEqual(access.read('first', 'beta', ['active']), { status: 'ok', values: { active: true } })
  assert.deepEqual(access.read('second', 'beta', ['widthMm']), {
    status: 'ok',
    values: { widthMm: 1800 },
  })
  assert.deepEqual(access.read('second', 'beta', ['active']), { status: 'unauthorized' })
})

test('removed or replaced target invalidates the grant until explicitly reauthorized', () => {
  const { world, access } = setup()
  access.grant('reader', 'alpha', ['count'])
  world.entities[0].instanceOf = 'asset://test/replacement@1'
  assert.deepEqual(access.read('reader', 'alpha', ['count']), { status: 'stale_target' })
  world.entities[0].instanceOf = 'asset://test/object@1'
  assert.deepEqual(access.read('reader', 'alpha', ['count']), { status: 'stale_target' })
  access.grant('reader', 'alpha', ['count'])
  world.entities.shift()
  assert.deepEqual(access.read('reader', 'alpha', ['count']), { status: 'stale_target' })
  world.entities.unshift(entity('alpha'))
  assert.deepEqual(access.read('reader', 'alpha', ['count']), { status: 'stale_target' })
})

test('CSV and TSV expose only independently granted columns and validate numeric rows', () => {
  const { access } = setup()
  const headers = access.setTable('name,quantity,price\n"first, A",2,2.5\nsecond,-3,1e2\n')
  assert.deepEqual(headers, ['name', 'quantity', 'price'])
  headers[1] = 'tampered'
  access.grantColumn('first', 'quantity')
  access.grantColumn('second', 'price')
  assert.deepEqual(access.readColumn('first', 'quantity'), { status: 'ok', values: [2, -3] })
  assert.deepEqual(access.readColumn('first', 'price'), { status: 'unauthorized' })
  assert.deepEqual(access.readColumn('second', 'quantity'), { status: 'unauthorized' })
  const result = access.readColumn('second', 'price')
  assert.deepEqual(result, { status: 'ok', values: [2.5, 100] })
  if (result.status === 'ok') result.values[0] = 999
  assert.deepEqual(access.readColumn('second', 'price'), { status: 'ok', values: [2.5, 100] })
  assert.deepEqual(access.setTable('kind\tcount\na\t3\nb\tNaN'), ['kind', 'count'])
  assert.deepEqual(access.readColumn('first', 'quantity'), { status: 'stale_target' })
  access.grantColumn('first', 'count')
  assert.deepEqual(access.readColumn('first', 'count'), { status: 'invalid_input' })
})

test('revoke clears both entity and column authorization and table replacement cannot reuse old authority', () => {
  const { access } = setup()
  access.grant('reader', 'alpha', ['count'])
  access.setTable('count\n2')
  access.grantColumn('reader', 'count')
  access.setTable('count\n9')
  assert.deepEqual(access.readColumn('reader', 'count'), { status: 'stale_target' })
  access.grantColumn('reader', 'count')
  assert.deepEqual(access.readColumn('reader', 'count'), { status: 'ok', values: [9] })
  access.revoke('reader')
  assert.deepEqual(access.read('reader', 'alpha', ['count']), { status: 'unauthorized' })
  assert.deepEqual(access.readColumn('reader', 'count'), { status: 'unauthorized' })
  assert.throws(() => access.setTable('duplicate,duplicate\n1,2'))
  assert.throws(() => access.setTable('a,b\n1'))
})

test('empty columns are missing; clearing and malformed replacement invalidate existing grants', () => {
  const { access } = setup()
  access.setTable('quantity\n')
  access.grantColumn('reader', 'quantity')
  assert.deepEqual(access.readColumn('reader', 'quantity'), { status: 'missing_data' })
  assert.throws(() => access.setTable('"unterminated'))
  assert.deepEqual(access.readColumn('reader', 'quantity'), { status: 'stale_target' })
  access.setTable('quantity\n3')
  access.grantColumn('reader', 'quantity')
  access.clearTable()
  assert.deepEqual(access.readColumn('reader', 'quantity'), { status: 'stale_target' })
})
