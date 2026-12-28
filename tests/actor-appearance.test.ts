import assert from 'node:assert/strict'
import { test } from 'node:test'
import sample from '../examples/habitat/midnight-cafe.world.json'
import { appearanceSchema } from '../src/composer/appearance'
import { parseHabitat, readHabitat } from '../src/composer/habitat'
import { editHabitat, openHabitat, saveHabitat } from '../src/composer/habitat-session'
import { habitatFor, parseWorldIR } from '../src/world-ir/ir'
import { liveWorldIR } from '../src/world-ir/source'
import { palette } from '../plugins/actor-anime-code/palette'

test('appearance accepts only the bounded optional fields and full hex colors', () => {
  assert.deepEqual(appearanceSchema.parse({}), {})
  assert.deepEqual(
    appearanceSchema.parse({
      preset: 'mint',
      iris: '#aB12Cd',
      hair: '#000000',
      highlight: '#ffffff',
      outfit: 'breeze',
      pistol: true,
    }),
    {
      preset: 'mint',
      iris: '#aB12Cd',
      hair: '#000000',
      highlight: '#ffffff',
      outfit: 'breeze',
      pistol: true,
    },
  )
  for (const bad of [
    { preset: 'other' },
    { outfit: 'other' },
    { iris: '#abc' },
    { hair: '#12345678' },
    { highlight: '#abc' },
    { pistol: 'true' },
    { iris: '123456' },
    { iris: '#12345g' },
    { unknown: 'x' },
    null,
  ])
    assert.equal(appearanceSchema.safeParse(bad).success, false)
})

test('palette retains old explicit presets and defaults to the original pilot', () => {
  assert.deepEqual(palette(), {
    preset: 'ocean',
    iris: '#8c9bcf',
    hair: '#373f60',
    highlight: '#3f62b6',
    outfit: 'tide',
    pistol: false,
  })
  assert.deepEqual(palette({ preset: 'ocean' }), {
    preset: 'ocean',
    iris: '#4f86f7',
    hair: '#35416b',
    highlight: '#3f62b6',
    outfit: 'tide',
    pistol: false,
  })
  assert.deepEqual(palette({ preset: 'mint', iris: '#123456', highlight: '#abcdef', pistol: true }), {
    preset: 'mint',
    iris: '#123456',
    hair: '#386268',
    highlight: '#abcdef',
    outfit: 'breeze',
    pistol: true,
  })
})

test('World IR, Workspace, export and offline archive preserve appearance across one undo', () => {
  const ir = parseWorldIR({ ...sample, physics: { gravity: [0, -9.81, 0] } })
  const legacy = habitatFor(ir, [])
  assert.equal(legacy.character.actor, 'lin')
  assert.equal(legacy.character.appearance, undefined)
  const withAppearance = structuredClone(ir)
  withAppearance.world.character.appearance = { preset: 'ocean', iris: '#12AbCD' }
  const parsed = parseWorldIR(withAppearance)
  const spec = habitatFor(parsed, [])
  assert.deepEqual(spec.character.appearance, withAppearance.world.character.appearance)
  const { session, skin } = openHabitat(spec)
  const before = session.save()
  editHabitat(session, (draft) => {
    draft.character.appearance = {
      preset: 'amber',
      iris: '#123456',
      hair: '#abcdef',
      highlight: '#654321',
      outfit: 'maple',
      pistol: true,
    }
  })
  const current = readHabitat(session.current).spec
  const live = liveWorldIR(parsed, current, skin)
  assert.deepEqual(live.world.character.appearance, {
    preset: 'amber',
    iris: '#123456',
    hair: '#abcdef',
    highlight: '#654321',
    outfit: 'maple',
    pistol: true,
  })
  assert.deepEqual(live.domain.tasks, current.tasks)
  assert.deepEqual(live.physics, parsed.physics)
  const archive = JSON.parse(JSON.stringify(saveHabitat(session, skin, { worldIR: live })))
  const reopened = openHabitat(archive)
  assert.deepEqual(reopened.worldIR?.world.character.appearance, live.world.character.appearance)
  assert.deepEqual(
    readHabitat(reopened.session.current).spec.character.appearance,
    live.world.character.appearance,
  )
  assert.ok(session.undo())
  assert.deepEqual(session.save(), before)
  assert.deepEqual(
    readHabitat(session.current).spec.character.appearance,
    parsed.world.character.appearance,
  )
  assert.ok(session.redo())
  assert.deepEqual(
    readHabitat(session.current).spec.character.appearance,
    live.world.character.appearance,
  )
  assert.ok(session.undo())
  const removed = structuredClone(readHabitat(session.current).spec)
  delete removed.character.appearance
  delete removed.character.actor
  const clean = liveWorldIR(live, parseHabitat(removed), skin)
  assert.equal('appearance' in clean.world.character, false)
  assert.equal('actor' in clean.world.character, false)
  assert.equal(habitatFor(parseWorldIR(clean), []).character.actor, 'lin')
  const oldOtherActor = structuredClone(live)
  oldOtherActor.world.character.actor = 'anime-code'
  removed.character.actor = 'lin'
  assert.equal(liveWorldIR(oldOtherActor, parseHabitat(removed), skin).world.character.actor, 'lin')
})

test('both World IR and Habitat reject invalid appearance', () => {
  const ir = structuredClone(sample) as any
  ir.world.character.appearance = { iris: '#fff' }
  assert.throws(() => parseWorldIR(ir))
  const spec = habitatFor(parseWorldIR(sample), [])
  assert.throws(() =>
    parseHabitat({ ...spec, character: { ...spec.character, appearance: { extra: 1 } } }),
  )
})
