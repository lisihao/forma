import '../plugins/forge-sculta/selftest.test'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import base from '../examples/habitat/hello-world.json'
import { readHabitat } from '../src/composer/habitat'
import {
  dispatchWidget,
  editHabitat,
  editWidget,
  openHabitat,
  saveHabitat,
} from '../src/composer/habitat-session'
import { createLibrary, readBounded, schema } from '../plugins/forge-sculta/artifact'

test('placement, turn, replacement, removal and rules join one reversible Studio session', () => {
  const { session, skin } = openHabitat(base)
  const start = session.save()
  const item = () => readHabitat(session.current).spec.widgets?.[0]
  assert.throws(() => editWidget(session, 'forge', { design: 'invalid' }))
  assert.deepEqual(session.save(), start)
  editWidget(session, 'forge', { design: 'espresso-pot' })
  const pot = session.save()
  assert.equal(item()?.id, 'forge')
  assert.equal(session.current.state.states?.forge_turn, 0)
  dispatchWidget(session, 'forge', 'turn')
  const turned = session.save()
  assert.equal(session.current.state.states?.forge_turn, 1)
  editWidget(session, 'forge', { design: 'mini-pavilion', turn: 1 })
  const pavilion = session.save()
  assert.equal(item()?.id, 'forge')
  const branch = session.fork()
  editHabitat(branch, (s) => {
    s.envBindings = [
      { id: 'lamp', title: '转动亮灯', target: 'lampGlow', when: 'forge_turn >= 2', value: '1' },
    ]
  })
  assert.equal(readHabitat(branch.current).environment.lampGlow, 0)
  dispatchWidget(branch, 'forge', 'turn')
  assert.equal(readHabitat(branch.current).environment.lampGlow, 1)
  const active = branch.save()
  assert.throws(() => editWidget(branch, 'forge', null))
  assert.deepEqual(branch.save(), active)
  assert.deepEqual(openHabitat(saveHabitat(branch, skin)).session.save(), active)
  assert.deepEqual(session.save(), pavilion)
  editWidget(session, 'forge', null)
  assert.equal(item(), undefined)
  const removed = session.save()
  for (const old of [pavilion, turned, pot, start]) {
    assert.ok(session.undo())
    assert.deepEqual(session.save(), old)
  }
  for (const next of [pot, turned, pavilion, removed]) {
    assert.ok(session.redo())
    assert.deepEqual(session.save(), next)
  }
})

test('a native response is validated and reopens from a bounded portable revision with no resource requests', async () => {
  const path = 'public/plugins/forge-sculta/espresso-pot'
  const { source, format, sha256, lint, ...data } = JSON.parse(await readFile(path + '.json', 'utf8'))
  assert.equal(format, 1)
  const response = {
    ...data,
    lint: { ...lint, contacts: [], findings: [], warnings: [] },
    glb: (await readFile(path + '.glb')).toString('base64'),
    quad: (await readFile(path + '.quad.png')).toString('base64'),
  }
  const lib = createLibrary(() => {
    throw Error('unexpected resource')
  })
  for (const bad of [
    { version: '0.5.0' },
    { watertight: false },
    { triangles: 12 },
    { lint: { ...response.lint, clean: false } },
    { unit: 'm' },
    { quad: 'abc' },
    { parts: ['fake'] },
  ])
    await assert.rejects(lib.compile(source, { ...response, ...bad }))
  const saved = await lib.compile(source, response)
  const { session, skin } = openHabitat(base)
  editWidget(session, 'forge', schema.parse({ design: saved.design }))
  assert.equal(session.current.state.states?.forge_custom, 1)
  const reloaded = openHabitat(JSON.parse(JSON.stringify(saveHabitat(session, skin))))
  const config = schema.parse(readHabitat(reloaded.session.current).spec.widgets![0].config)
  const copy = await lib.inspect(config.design)
  assert.equal(copy.asset.digest, sha256.glb)
  assert.equal(copy.receipt.source, source)
  assert.equal(copy.receipt.sha256.quad, sha256.quad)
  await assert.rejects(lib.inspect('v1.AAAA'))
  await assert.rejects(readBounded(new Blob(['too large']).stream(), 3), /容量/)
})
