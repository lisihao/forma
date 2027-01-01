import test from 'node:test'
import assert from 'node:assert/strict'
import { decodePack } from '../plugins/actor-gnm-real/pack'
import { resources } from '../plugins/actor-gnm-real'
import { readLook, writeLook } from '../src/composer/appearance'
import { plugins } from '../src/plugins/catalog'
import {
  actorResourcePaths,
  scopedHabitatResources,
  habitatResourcePaths,
} from '../src/composer/world-resources'
import { readFileSync } from 'node:fs'

test('GNM is selected by actor, not by the world, editor or legacy export registry', () => {
  const a = plugins.actors.get('gnm-real')!
  assert.equal(a.selectionOnly, true)
  assert.deepEqual(actorResourcePaths('gnm-real'), resources)
  assert.equal(habitatResourcePaths().includes(resources[0]), false)
  assert.ok(habitatResourcePaths(undefined, 'gnm-real').includes(resources[0]))
  for (const skin of ['coastal-valley', 'co-built-home']) {
    const paths = (actor: string) => scopedHabitatResources({ skin, actor, widgets: [] })
    const gnm = paths('gnm-real')
    assert.ok(resources.every((key) => gnm.includes(key)))
    assert.ok(!gnm.some((key) => key.endsWith('lin.fgp') || key.includes('/actor-anime-code/')))
    for (const actor of ['anime-code', 'lin', 'turntable'])
      assert.ok(!paths(actor).includes(resources[0]))
  }
  const source = readFileSync('public' + resources[0])
  const unaligned = new Uint8Array(source.length + 1)
  unaligned.set(source, 1)
  assert.equal(decodePack(unaligned.subarray(1)).h.bones.length, 88)
})
test('a separate S0 namespace preserves both appearances across a switch and serialization', () => {
  const pilot = {
    hair: '#503422',
    morphs: { waistCurve: 0.12 },
    garments: { outerwear: 'cropped-jacket' },
  }
  const realistic = { skin: '#cb8e74', lips: '#844444', iris: '#785d39', morphs: { waistCurve: -0.94 } }
  const both = writeLook(pilot, realistic, 'gnm-real')
  const json = JSON.parse(JSON.stringify(both))
  assert.deepEqual(readLook(json), pilot)
  assert.deepEqual(readLook(json, 'gnm-real'), realistic)
  assert.throws(() => writeLook(both, { skin: 'url(invalid)' }, 'gnm-real'))
})
