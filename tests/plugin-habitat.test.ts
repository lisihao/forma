import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { plugins } from '../src/plugins/catalog'
import { planWithModel } from '../src/plugins/plan'
import {
  describeHabitat,
  parseHabitat,
  readHabitat,
  habitatSource,
  compileHabitat,
} from '../src/composer/habitat'
import {
  dispatchWidget,
  editHabitat,
  openHabitat,
  previewLaw,
  saveHabitat,
} from '../src/composer/habitat-session'
import { packageHabitat } from '../src/composer/portable'
import {
  assertWorldResource,
  habitatResourcePaths,
} from '../src/composer/world-resources'
import focus from '../examples/habitat/focus-desk.json'
import type { FormaPlugin } from '../src/plugins/types'

// Measured against a fresh archive of Phase 4 commit e705eaa. Includes the
// entire envelope with the original compiled script and saved workspace.
const legacy = {
  'hello-world': '8f08b6c225aaad6066a86d1d716e85f5cc0f727d8f9333089fdfda801c5a4f37',
  'personal-study': '2e225b91cf3c6510c9ba594ba3bcf7f314693a7da16a81df2c8b4a483a699bb9',
  'sprint-board': '460039c430503cf36c4c03ed0599c023c04d36a91286b6b90ec9962061f7cfab',
  'cafe-day': 'f40138c059b77babf08e993109a767faf9d3059eb3dfcd141189cf92be4acc3f',
  'studio-ops': '05260a397254960aadd2e32484ffc97059a4dfd2ed1f0c23c18ab5a388be9834',
}
test('all five unedited legacy declarations retain byte-identical Phase 4 archives', () => {
  for (const [name, digest] of Object.entries(legacy)) {
    const json = JSON.parse(readFileSync('examples/habitat/' + name + '.json', 'utf8'))
    const { session, skin } = openHabitat(json)
    const bytes = JSON.stringify(saveHabitat(session, skin))
    assert.equal(createHash('sha256').update(bytes).digest('hex'), digest, name)
    assert.deepEqual(JSON.parse(habitatSource(json)), json)
    const copy = openHabitat(JSON.parse(bytes))
    assert.deepEqual(copy.session.workspaceSnapshot(), session.workspaceSnapshot())
  }
})

test('actions, bindings, rule effects, undo, redo and a detached re-open share one authoritative revision', () => {
  const { session: s, skin } = openHabitat(focus)
  const v = () => readHabitat(s.current)
  const start = s.workspaceSnapshot()
  assert.equal(skin, 'night-atelier')
  assert.equal(s.current.state.states?.focus_minutes, 25)
  assert.equal(v().environment.weather, 0)
  dispatchWidget(s, 'focus', 'cycle')
  const after = s.workspaceSnapshot()
  assert.notDeepEqual(start, after)
  assert.deepEqual(s.current.state.states, { focus_minutes: 45, focus_running: 0 })
  assert.equal(v().environment.weather, 1)
  assert.ok(s.undo())
  assert.deepEqual(s.workspaceSnapshot(), start)
  assert.ok(s.redo())
  assert.deepEqual(s.workspaceSnapshot(), after)
  dispatchWidget(s, 'focus', 'toggle', 100)
  assert.equal(v().environment.lampGlow, 1)
  const copy = openHabitat(saveHabitat(s, 'jiangnan-study'))
  assert.deepEqual(copy.session.workspaceSnapshot(), s.workspaceSnapshot())
  assert.deepEqual(copy.session.current.state.states, { focus_minutes: 45, focus_running: 1 })
  dispatchWidget(s, 'focus', 'toggle', 60100)
  assert.equal(v().environment.lampGlow, 0)
  assert.equal(s.current.state.states?.focus_running, 0)
  const stable = s.save()
  for (const action of ['missing', 'constructor', '__proto__']) {
    assert.throws(() => dispatchWidget(s, 'focus', action))
    assert.deepEqual(s.save(), stable)
    assert.equal(s.status, 'idle')
  }
  assert.throws(
    () =>
      editHabitat(s, (d) => {
        d.widgets![0].config = { minutes: 14 }
      }),
    /widgets/,
  )
  assert.deepEqual(s.save(), stable)
  assert.deepEqual(JSON.parse(habitatSource(v().spec)), v().spec)
  assert.ok(habitatSource(focus).split('\n').length <= 45)
})

test('only registered schemas can provide unique, finite, namespaced scalar bindings', () => {
  assert.throws(() => parseHabitat({ ...focus, widgets: [...focus.widgets, ...focus.widgets] }), /重复/)
  assert.throws(
    () => parseHabitat({ ...focus, widgets: [{ type: 'not-installed', id: 'item' }] }),
    /未知控件/,
  )
  assert.throws(() => parseHabitat({ ...focus, widgets: [] }))
  assert.throws(() => openHabitat({ ...focus, meta: { ...focus.meta, skin: 'indigo' } }), /skin/)
  const manifest: FormaPlugin = {
    id: 'new-extensions',
    apiVersion: 1,
    version: '1.0.0',
    title: 'External',
    description: 'No core edits',
    register(host) {
      host.worlds.register({
        id: 'indigo',
        title: 'Indigo',
        scale: 'room',
        mount: () => ({ update() {}, dispose() {} }),
      })
      host.lenses.register({ id: 'lens-x', title: 'A lens', mode: 2, barrel: 0.01 })
      host.actors.register({
        id: 'guest',
        title: 'Guest',
        mount: () => ({ update() {}, dispose() {} }),
      })
      host.widgets.register({
        id: 'meter',
        title: 'Meter',
        schema: z.strictObject({ n: z.number() }),
        bindings: { amount: (c) => c.n },
        actions: { next: (c) => ({ n: c.n + 1 }) },
        mount: () => ({ update() {}, dispose() {} }),
      })
    },
  }
  assert.ok(plugins.install(manifest))
  const spec = {
    ...focus,
    meta: { ...focus.meta, skin: 'indigo', camera: 'lens-x' },
    character: { ...focus.character, actor: 'guest' },
    widgets: [
      { type: 'meter', id: 'a', config: { n: 2 } },
      { type: 'meter', id: 'b', config: { n: 2 } },
    ],
    envBindings: [
      {
        id: 'test',
        title: 'Independent meters',
        when: 'a_amount > b_amount',
        target: 'weather',
        value: '1',
      },
    ],
  }
  try {
    const info = describeHabitat()
    assert.ok(
      info.cameras.includes('lens-x') && info.skins.includes('indigo') && info.actors.includes('guest'),
    )
    const { session, skin } = openHabitat(spec)
    assert.equal(readHabitat(session.current).environment.weather, 0)
    dispatchWidget(session, 'a', 'next')
    assert.equal(readHabitat(session.current).environment.weather, 1)
    assert.deepEqual(session.current.state.states, { a_amount: 3, b_amount: 2 })
    const archive = saveHabitat(session, skin)
    assert.ok(plugins.disable(manifest.id))
    assert.equal(plugins.widgets.get('meter'), undefined)
    assert.throws(() => dispatchWidget(session, 'a', 'next'), /Unavailable/)
    assert.deepEqual(openHabitat(archive).session.save(), session.save())
    assert.ok(session.undo())
    assert.ok(plugins.enable(manifest.id))
    assert.ok(session.redo())
    assert.deepEqual(session.save(), archive.app)
  } finally {
    plugins.uninstall(manifest.id)
  }
  assert.throws(() => compileHabitat(spec))
  assert.equal(plugins.widgetCodec('meter'), undefined)
})

test('registered asset bytes are included during hot disable and forgotten on uninstall', () => {
  const before = habitatResourcePaths()
  const path = '/plugins/sample/texture.bin'
  const asset: FormaPlugin = {
    id: 'resource-plugin',
    apiVersion: 1,
    version: '0.1.0',
    title: 'Sample',
    description: 'Sample resource',
    register(host) {
      host.actors.register({
        id: 'asset-reader',
        title: 'Sample',
        resources: [path],
        mount() {
          throw Error('unused')
        },
      })
    },
  }
  assert.throws(() => assertWorldResource(path))
  assert.ok(plugins.install(asset))
  try {
    assert.ok(plugins.disable(asset.id))
    assert.doesNotThrow(() => assertWorldResource(path))
    const template =
      '<head><meta name="forma-runtime" content="1"><meta name="forma-habitat" content="1"></head><script type="application/json" id="portable">null</script><script type="application/json" id="forma-world-resources">null</script>'
    const resources = Object.fromEntries(before.map((key) => [key, new Uint8Array([42])]))
    assert.throws(() => packageHabitat(focus, template, resources), /texture.bin/)
    assert.ok(habitatResourcePaths().includes(path))
    const html = packageHabitat(focus, template, { ...resources, [path]: new Uint8Array([1, 2, 3]) })
    assert.ok(html.includes('"' + path + '":"AQID"'))
  } finally {
    plugins.uninstall(asset.id)
  }
  assert.throws(() => assertWorldResource(path))
  assert.deepEqual(habitatResourcePaths(), before)
})

test('the registered offline backend produces a draft, verified by the common law engine', async () => {
  const { session } = openHabitat(focus)
  const turn = session.begin(),
    prompt = '待办超过1项时，桌面起雾'
  const raw = await planWithModel('rules', prompt, turn.signal)
  assert.ok(raw && typeof raw === 'object')
  const law = previewLaw(session, turn, prompt, raw)
  assert.deepEqual(
    law.checks.map((c) => c.observed),
    [false, false, true],
  )
  assert.equal(readHabitat(session.current).environment.deskFog, 0)
  session.adopt(law.approval)
  assert.equal(readHabitat(session.current).environment.deskFog, 1)
  assert.ok(session.undo())
})
