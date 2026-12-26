import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { readFile } from 'node:fs/promises'
import {
  openHabitat,
  editWidget,
  dispatchWidget,
  includeEntry,
  changeTask,
  saveHabitat,
} from '../src/composer/habitat-session'
import { readHabitat } from '../src/composer/habitat'
import { plugins } from '../src/plugins/catalog'
import { createLibrary, schema, withApp } from '../plugins/forge-sculta/artifact'
import { mountObject } from '../plugins/forge-sculta'
import base from '../examples/habitat/personal-study.json'

const read = (path: string) => readFile(new URL('../public' + path, import.meta.url))
async function sample() {
  const library = createLibrary(read)
  const candidate = await library.recording()
  assert.ok(candidate.ok)
  const review = await library.verify(candidate)
  const config = schema.parse({ design: candidate.design, app: candidate.app })
  return { review, config, library, candidate }
}

test('recorded model result must match GLB, materials, rule checks and successful receipt', async () => {
  const { review, config, library, candidate } = await sample()
  assert.equal(review.app?.receipt.provider, 'device')
  assert.ok(review.app?.receipt.attempts.some((a) => a.error))
  assert.equal(review.receipt.parts.length, candidate.app.materials.length)
  assert.deepEqual(review.receipt.sha256.glb, candidate.app.glb)
  assert.throws(() => withApp(review, { ...candidate.app, glb: '0'.repeat(64) }), /摘要/)
  const bad = structuredClone(candidate)
  bad.checks[0].observed = !bad.checks[0].observed
  await assert.rejects(library.verify(bad), /复核/)
  await assert.rejects(
    createLibrary(async (p) => {
      const bytes = await read(p)
      bytes[0] ^= 1
      return bytes
    }).recording(),
    /摘要/,
  )
  const { app } = candidate
  for (const invalid of [
    { ...config, design: 'mini-pavilion' },
    { ...config, app: { ...app, rule: { ...app.rule, when: 'pending == 1' } } },
    {
      ...config,
      app: { ...app, receipt: { ...app.receipt, attempts: app.receipt.attempts.slice(0, -1) } },
    },
    { ...config, app: { ...app, materials: [{ ...app.materials[0], matter: 'invented' }] } },
    { ...config, app: { ...app, apiKey: 'secret' } },
  ])
    assert.equal(schema.safeParse(invalid).success, false)
})

test('workspace owns placement, guide, click, task outcomes, hot disablement, removal and undo', async () => {
  const { config, candidate } = await sample()
  const { session, skin } = openHabitat(base)
  const view = () => readHabitat(session.current)
  const before = session.save()
  const line = view().line
  const start = session.revision
  editWidget(session, 'forge', config)
  assert.equal(session.revision, start + 1)
  assert.equal(view().line, line)
  const placed = session.save()
  assert.ok(session.undo())
  assert.deepEqual(session.save(), before)
  assert.ok(session.redo())
  assert.deepEqual(session.save(), placed)
  dispatchWidget(session, 'forge', 'turn')
  assert.equal(session.current.state.states?.forge_turn, 1)
  assert.ok(session.undo())
  assert.deepEqual(session.save(), placed)
  for (const task of base.tasks) changeTask(session, task.id, true)
  const triggered = session.save()
  assert.equal(view().line, candidate.app.rule.message)
  assert.equal(view().facts.pending, 0)
  try {
    plugins.disable('forge-sculta')
    assert.equal(view().line, line)
    assert.deepEqual(session.save(), triggered)
  } finally {
    plugins.enable('forge-sculta')
  }
  assert.equal(view().line, candidate.app.rule.message)
  const reopened = openHabitat(saveHabitat(session, skin))
  assert.equal(readHabitat(reopened.session.current).line, candidate.app.rule.message)
  editWidget(session, 'forge', null)
  assert.equal(view().line, line)
  assert.ok(session.undo())
  assert.deepEqual(session.save(), triggered)
  assert.equal(view().line, candidate.app.rule.message)
  assert.ok(session.undo())
  assert.equal(view().facts.pending, 1)
  assert.equal(view().line, line)
})

test('an outstanding geometry read uses the latest facts; equal geometry can change bindings and actions', async () => {
  const { review, candidate } = await sample()
  const { session } = openHabitat(base)
  const view = () => readHabitat(session.current)
  const initial = view()
  const rule = {
    metric: 'over',
    op: '>',
    threshold: 0,
    when: 'over > 0',
    actions: ['spin', 'tilt', 'lift', 'glow'],
    color: 'mint',
    message: '请检查账本',
  }
  const config = schema.parse({ design: review.design, app: { ...candidate.app, rule, click: 'glow' } })
  const owner = new AbortController()
  const root = new THREE.Group()
  let changed = 0,
    requests = 0
  const mounted = mountObject(
    {
      id: 'test',
      title: 'test',
      signal: owner.signal,
      root,
      desk: { x: 0, z: 0, top: 1 },
      dispatch() {},
      request() {
        requests++
      },
      geometryChanged() {
        changed++
      },
    },
    { model: async () => review.asset },
  )
  const state = () =>
    mounted.diagnostics!() as { active: boolean; glow: string; lift: number; tilt: number; yaw: number }
  mounted.update({ config, view: initial })
  includeEntry(session, 'camera', false)
  const within = view()
  assert.equal(within.facts.over, 0)
  mounted.update({ config, view: within })
  await Promise.resolve()
  assert.equal(state().active, false)
  assert.equal(state().glow, '000000')
  assert.equal(changed, 1)
  mounted.update({ config, view: initial })
  assert.equal(state().active, true)
  assert.equal(state().glow, '8bffcf')
  assert.ok(state().tilt < 0 && state().lift > 0.1 && state().yaw > 1)
  assert.equal(changed, 2)
  mounted.update({ config, view: initial })
  assert.equal(changed, 2)
  mounted.update({ config: { ...config, turn: 1 }, view: initial })
  assert.equal(state().glow, '000000')
  assert.equal(changed, 2)
  assert.ok(requests > 0)
  const first = root.children[0]
  const next = structuredClone(config)
  next.app!.materials[0].matter = 'porcelain'
  mounted.update({ config: next, view: within })
  await Promise.resolve()
  assert.notEqual(root.children[0], first)
  assert.equal(root.children.length, 1)
  assert.equal(state().lift, 0)
  assert.equal(state().tilt, 0)
  owner.abort()
  assert.equal(root.children.length, 0)
})
