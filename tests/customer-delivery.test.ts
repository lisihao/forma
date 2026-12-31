import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { openHabitat, saveHabitat, editHabitat } from '../src/composer/habitat-session'
import { readHabitat } from '../src/composer/habitat'
import {
  assertAuthorExportAllowed,
  customerSnapshot,
  isCustomerViewer,
  viewerRuntime,
} from '../src/composer/customer-delivery'
import { packageHabitat, packageApplication } from '../src/composer/portable'

const fixture = JSON.parse(
  readFileSync(new URL('../examples/habitat/personal-study.json', import.meta.url), 'utf8'),
)

test('customer snapshot removes business data and retains a playable world', () => {
  const opened = openHabitat(fixture)
  assert.ok(readHabitat(opened.session.current).spec.ledger.length)
  const customer = customerSnapshot(saveHabitat(opened.session, opened.skin))
  const reopened = openHabitat(JSON.parse(JSON.stringify(customer)))
  const spec = readHabitat(reopened.session.current).spec
  assert.equal(spec.ledger.length, 0)
  assert.equal(spec.tasks.length, 0)
  assert.equal(spec.capabilityState, undefined)
  assert.equal(spec.meta.id, readHabitat(opened.session.current).spec.meta.id)
})

test('viewer mode survives HTML creation and rejects normal author-export path', () => {
  const runtime = '<head><meta name="forma-runtime" content="1"></head>'
  const withScript =
    runtime + `<script>const example='<meta name="forma-delivery" content="viewer/1">'</script>`
  assert.doesNotThrow(() => assertAuthorExportAllowed(withScript))
  const viewer = viewerRuntime(runtime)
  assert.match(viewer, /name="forma-delivery" content="viewer\/1"/)
  assert.equal(viewerRuntime(viewer), viewer)
  assert.throws(() => assertAuthorExportAllowed(viewer), /查看版/)
  assert.throws(() => packageHabitat({}, viewer, {}), /查看版/)
  assert.throws(() => packageApplication({}, viewer, {}), /查看版/)
  assert.doesNotThrow(() => assertAuthorExportAllowed(runtime))
  assert.equal(isCustomerViewer({ querySelector: () => ({}) } as unknown as Document), true)
})

test('view session cannot mutate or create writable fork while normal author remains editable', () => {
  const author = openHabitat(fixture).session
  const viewer = openHabitat(fixture).session
  viewer.lockForViewing()
  assert.equal(viewer.readOnly, true)
  assert.throws(() => viewer.begin(), /查看版/)
  assert.throws(
    () =>
      editHabitat(viewer, (spec) => {
        spec.meta.budget += 1
      }),
    /查看版/,
  )
  assert.throws(() => viewer.undo(), /查看版/)
  assert.throws(() => viewer.fork().begin(), /查看版/)
  assert.equal(viewer.advance(1), false)
  editHabitat(author, (spec) => {
    spec.meta.budget += 1
  })
  assert.equal(author.canUndo, true)
})
