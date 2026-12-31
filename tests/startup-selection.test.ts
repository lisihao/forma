import { test } from 'node:test'
import assert from 'node:assert/strict'
import { requestedEntries } from '../src/plugins/selection'

const world = { skin: 'first', character: { name: 'Host', actor: 'author' }, camera: 'air' }
const source = [
  { id: 'presenter', ports: ['actors:author'], requires: ['actors:basic'] },
  { id: 'fallback', ports: ['actors:basic'], requires: ['actors:author'] },
  { id: 'unused', ports: ['worlds:neighbor'], requires: [] },
  { id: 'place', ports: ['worlds:first'], requires: [] },
  { id: 'surface', ports: ['widgets:texture'], requires: [] },
  { id: 'assemble', ports: ['widgets:fixture'], requires: ['widgets:texture'] },
  { id: 'physics', ports: ['physics:kinematic'], requires: [] },
]
test('S0 selection follows declared entries, including circular fallbacks, without pulling unrelated profiles', () => {
  const objects = [{ kind: 'widget', type: 'fixture' }]
  const graph = requestedEntries(source, { world, objects })
  assert.deepEqual(
    graph.map((e) => e.id),
    ['presenter', 'fallback', 'place', 'surface', 'assemble'],
  )
  assert.equal(requestedEntries(source, { world, objects, physics: {} }).at(-1)?.id, 'physics')
  assert.equal(requestedEntries(source, { world, objects: [{ kind: 'asset' }] }), source)
  assert.deepEqual(
    requestedEntries(source, {
      world: { skin: 'neighbor', character: { name: 'Other' } },
      objects: [],
    }).map((e) => e.id),
    ['unused'],
  )
})
