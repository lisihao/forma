import { test } from 'node:test'
import assert from 'node:assert/strict'
import { companionFiles } from '../src/habitat/companion-batch'

const file = (name: string) => new File(['example'], name)
const a = file('左.spz'),
  b = file('right.SPZ'),
  v = file('workshop.VRM')
const named = file('Right.SPLAT-rig.JSON'),
  generic = file('splat-rig.json')

test('a mixed batch pairs each rig with exactly its model and preserves model order', () => {
  assert.deepEqual(companionFiles([named, a, v, b]), [
    { file: a, sidecar: undefined },
    { file: v, sidecar: undefined },
    { file: b, sidecar: named },
  ])
  assert.equal(companionFiles([v, generic, a])[1].sidecar, generic)
})

test('a mismatched or ambiguous rig cannot be silently applied to an unrelated point order', () => {
  for (const inputs of [
    [b, a, generic],
    [a, named],
    [v, generic],
    [b, named, generic],
    [b, file('Right.spz'), named],
  ])
    assert.throws(() => companionFiles(inputs), /无法唯一匹配/)
  assert.throws(() => companionFiles([v, file('private.rig')]), /不支持/)
  assert.throws(() => companionFiles([named]), /请选择/)
})
