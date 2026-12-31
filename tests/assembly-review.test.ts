import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import speaker from '../examples/habitat/seaside-speaker.world.json'
import residence from '../examples/habitat/seaside-residence.world.json'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { openHabitat } from '../src/composer/habitat-session'
import { editAssembly } from '../src/world-planner/assembly'
import { assemblyReviewData } from '../src/habitat/assembly-review-data'
import { mountAssemblyReview } from '../src/habitat/assembly-review'
import { domFixture } from './dom-fixture'

async function make(raw: unknown) {
  const { spec } = await assembleAssets(parseWorldIR(raw))
  return { session: openHabitat(spec).session, id: spec.widgets![0].id }
}

test('review reuses true resolved geometry and live dimensions for both assembly objects', async () => {
  const a = await make(speaker)
  assert.equal(assemblyReviewData(a.session, a.id).steps[0].pieces[0].size[0], 0.92)
  editAssembly(a.session, a.id, { values: { cabinet_width: 0.8 } })
  assert.equal(assemblyReviewData(a.session, a.id).steps[0].pieces[0].size[0], 0.8)
  const b = await make(residence)
  assert.equal(assemblyReviewData(b.session, b.id).steps[0].pieces[0].size[0], 14)
})

test('same object-app lifecycle opens, pauses, saves, restores, rechecks and returns control', async (t) => {
  const document = domFixture(t, '<div id="dock"></div><div id="overlay"></div>', [
    'document',
    'Option',
  ])
  const a = await make(speaker),
    b = await make(residence)
  let selected = a,
    allowed = true
  const marks: string[] = [],
    ownership: boolean[] = []
  const view = mountAssemblyReview({
    dock: document.querySelector('#dock')!,
    overlay: document.querySelector('#overlay')!,
    current: () => selected.session,
    selectedObject: () => selected.id,
    stage: () => ({
      inspectParts: (id, _open, part) => marks.push(id + '/' + (part ?? '')),
      frameWidget() {},
    }),
    canTakeControl: () => allowed,
    controlChanged: (active) => ownership.push(active),
  })
  view.sync()
  view.open()
  assert.equal(view.phase, 'active')
  assert.match(document.querySelector('.assembly-review-size')!.textContent!, /0.92/)
  assert.equal(marks.at(-1), 'soundbox/cabinet')
  editAssembly(a.session, a.id, { values: { cabinet_width: 0.8 } })
  view.sync()
  assert.match(document.querySelector('.assembly-review-size')!.textContent!, /0.8/)
  const select = document.querySelector<HTMLSelectElement>('.assembly-review-step')!
  select.value = 'woofer'
  select.dispatchEvent(new document.defaultView!.Event('change'))
  assert.equal(marks.at(-1), 'soundbox/woofer')
  const pause = document.querySelector<HTMLButtonElement>('[data-action=toggle]')!
  pause.click()
  assert.equal(view.phase, 'paused')
  assert.equal(ownership.at(-1), false)
  const saved = JSON.parse(JSON.stringify(view.save()))
  document.querySelector<HTMLButtonElement>('[data-action=close]')!.click()
  assert.equal(view.phase, 'closed')
  view.restore(saved)
  assert.equal(view.phase, 'paused')
  allowed = false
  pause.click()
  assert.equal(view.phase, 'paused')
  allowed = true
  pause.click()
  assert.equal(view.phase, 'active')
  assert.equal(marks.at(-1), 'soundbox/woofer')
  selected = b
  view.sync()
  assert.equal(view.phase, 'closed', 'world switch must relinquish control')
  assert.throws(() => view.restore(saved), /世界|物件/)
  view.open()
  assert.equal(view.phase, 'active')
  assert.match(document.querySelector('.assembly-review-size')!.textContent!, /14/)
  view.dispose()
  assert.equal(ownership.at(-1), false)
})
