import { test } from 'node:test'
import assert from 'node:assert/strict'
import personal from '../examples/habitat/personal-study.json'
import { parseHabitat, readHabitat } from '../src/composer/habitat'
import { openHabitat, previewHabitat, previewLaw } from '../src/composer/habitat-session'
import { plugins } from '../src/plugins/catalog'
import { findImporter, importHabitat, inferImport, prepareImport } from '../src/plugins/import'
import type { FormaPlugin } from '../src/plugins/types'

const base = parseHabitat(personal)
test('built-in CSV, TSV and Markdown use the shared importer', () => {
  for (const [name, text] of [
    ['a.csv', '名称,金额\n车票,12'],
    ['a.tsv', '名称\t金额\n车票\t12'],
    ['a.md', '| 名称 | 金额 |\n| --- | --- |\n| 车票 | 12 |'],
  ]) {
    assert.equal(findImporter({ name, text }), 'table')
    const result = importHabitat(base, text, name)
    assert.equal(result.ledger[0].amount, 12)
  }
})

test('custom importer goes through preview, atomic adoption and undo', () => {
  const plugin: FormaPlugin = {
    id: 'test-import',
    apiVersion: 1,
    version: '1.0.0',
    title: 'Test',
    description: 'Test',
    register(host) {
      const registration = host.importers.register<{ title: string }>({
        id: 'test-input',
        title: 'Test',
        accept: (input) => input.name === 'test.bin',
        infer: (input) => ({ title: String(input.bytes?.[0]) }),
        shape: (spec, inference) => ({ ...spec, meta: { ...spec.meta, title: inference.title } }),
      })
      return () => registration.dispose()
    },
  }
  assert.equal(plugins.install(plugin), true)
  try {
    const input = { text: '', name: 'test.bin', bytes: new Uint8Array([42]) }
    const id = findImporter(input)
    const inference = inferImport(id, input)
    const { session } = openHabitat(base)
    const before = session.save()
    const spec = prepareImport(readHabitat(session.current), id, inference)
    const review = previewHabitat(session, session.begin(), spec)
    assert.deepEqual(session.save(), before)
    assert.equal(readHabitat(session.shown).spec.meta.title, '42')
    session.adopt(review)
    assert.equal(readHabitat(session.current).spec.meta.title, '42')
    assert.ok(session.undo())
    assert.deepEqual(session.save(), before)
  } finally {
    plugins.uninstall(plugin.id)
  }
})

test('invalid plugin output fails closed and cannot mutate the current declaration', () => {
  const plugin: FormaPlugin = {
    id: 'bad-import',
    apiVersion: 1,
    version: '1.0.0',
    title: 'Bad',
    description: 'Test',
    register(host) {
      const registration = host.importers.register({
        id: 'bad-input',
        title: 'Bad',
        accept: (input) => input.name === 'bad.bin',
        infer: () => ({ value: 1 }),
        shape: (spec) => {
          spec.meta.title = 'mutated'
          return { ...spec, tasks: 'invalid' }
        },
      })
      return () => registration.dispose()
    },
  }
  assert.equal(plugins.install(plugin), true)
  try {
    const { session } = openHabitat(base)
    const before = session.save()
    assert.throws(
      () => prepareImport(readHabitat(session.current), 'bad-input', { value: 1 }),
      /声明无效/,
    )
    assert.deepEqual(session.save(), before)
    assert.ok(plugins.errors.some((e) => e.pluginId === plugin.id && e.phase === 'shape'))
  } finally {
    plugins.uninstall(plugin.id)
  }
})

test('accessors in inference are rejected without executing them', () => {
  let accessed = false
  const plugin: FormaPlugin = {
    id: 'evil-import',
    apiVersion: 1,
    version: '1.0.0',
    title: 'Evil',
    description: 'Test',
    register(host) {
      const registration = host.importers.register({
        id: 'evil-input',
        title: 'Evil',
        accept: () => true,
        infer: () =>
          Object.defineProperty({}, 'value', {
            enumerable: true,
            get() {
              accessed = true
              return 1
            },
          }),
        shape: (spec) => spec,
      })
      return () => registration.dispose()
    },
  }
  assert.equal(plugins.install(plugin), true)
  try {
    assert.throws(() => inferImport('evil-input', { text: 'x' }), /访问器/)
    assert.equal(accessed, false)
    assert.ok(plugins.errors.some((e) => e.pluginId === plugin.id && e.phase === 'infer'))
  } finally {
    plugins.uninstall(plugin.id)
  }
})

test('an importer that throws during matching does not block another importer', () => {
  const plugin: FormaPlugin = {
    id: 'broken-match',
    apiVersion: 1,
    version: '1.0.0',
    title: 'Broken',
    description: 'Test',
    register(host) {
      const registration = host.importers.register({
        id: 'broken-match',
        title: 'Broken',
        accept: () => {
          throw Error('match failed')
        },
        infer: () => ({}),
        shape: (spec) => spec,
      })
      return () => registration.dispose()
    },
  }
  assert.equal(plugins.install(plugin), true)
  try {
    assert.equal(findImporter({ text: '名称,金额\n车票,12', name: 'a.csv' }), 'table')
    assert.ok(plugins.errors.some((e) => e.pluginId === plugin.id && e.phase === 'accept'))
    assert.throws(() => findImporter({ text: 'x', name: 'unknown.bin' }), /match failed/)
  } finally {
    plugins.uninstall(plugin.id)
  }
})

test('custom import cannot bypass a rule blocking new tasks', () => {
  const plugin: FormaPlugin = {
    id: 'rule-import',
    apiVersion: 1,
    version: '1.0.0',
    title: 'Rule',
    description: 'Test',
    register(host) {
      const registration = host.importers.register({
        id: 'rule-input',
        title: 'Rule',
        accept: () => true,
        infer: () => ({}),
        shape: (spec) => spec,
      })
      return () => registration.dispose()
    },
  }
  assert.equal(plugins.install(plugin), true)
  try {
    const table = inferImport('table', { text: '名称,状态\n演练,待办', name: 'a.csv' })
    const seed = openHabitat(base).session
    const shaped = prepareImport(readHabitat(seed.current), 'table', table)
    const { session } = openHabitat(shaped)
    session.adopt(previewLaw(session, session.begin(), '待办超过0项时，禁止新增待办').approval)
    const before = session.save()
    assert.throws(() => prepareImport(readHabitat(session.current), 'rule-input', {}), /禁止新增/)
    assert.deepEqual(session.save(), before)
  } finally {
    plugins.uninstall(plugin.id)
  }
})
