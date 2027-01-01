import test from 'node:test'
import assert from 'node:assert/strict'
import { fitCircle, showcaseSchema, skillSchema } from '../src/showcase/contracts'
import world from '../examples/habitat/dusk-showcase.world.json'
import { collectSkills } from '../tools/showcase/installed'
test('ground fit preserves metric centre and radius with uneven sampling and rejects drags', () => {
  const ring = Array.from({ length: 65 }, (_, i) => {
    const a = (i / 64) ** 1.5 * 2 * Math.PI
    return { x: 1.2 + 0.61 * Math.cos(a), z: -0.3 + 0.61 * Math.sin(a) }
  })
  const s = fitCircle(ring)!
  assert.ok(Math.hypot(s.x - 1.2, s.z + 0.3, s.radius - 0.61) < 1e-6)
  assert.equal(fitCircle(ring.slice(0, 23)), undefined)
  assert.equal(fitCircle(ring.map(({ x }) => ({ x, z: 2 * x }))), undefined)
})
test('only data is portable in a skill and a taught design', () => {
  const config = showcaseSchema.parse(world.objects[0].config)
  for (const skill of collectSkills()) {
    const effect = skillSchema.parse(skill).effect
    assert.doesNotThrow(() =>
      showcaseSchema.parse({ ...config, learned: { ...effect, x: 1, z: 0, radius: 0.5 } }),
    )
    assert.throws(() => skillSchema.parse({ ...skill, run: 'fetch()' }))
  }
})
